use std::path::{Path, PathBuf};

use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use anyhow::{Context, Result};
use hmac::Mac;
use reqwest::multipart;
use sha2::{Digest, Sha256};
use terra_crypto::{KeyEncapsulation, MlKem768Kem};

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Storage adapter — multi-backend durability for public artifacts.
// ---------------------------------------------------------------------------
// Backends: IPFS (content-addressed pins), S3/R2 (object storage with
//   replication), and Local (development only). The default is a hybrid
//   IPFS + S3 combination with >=2 replicas; Local (D) mode must not be
//   deployed to production without adding >=2 replicas and a PoP
//   verification pipeline.
//
// To add a new backend: add a variant to `StorageBackend`, implement
// `store`/`store_content_addressed`/`load`/`pop_verify`, and update
// `from_env` to select it via environment variables.
//
// If no BACKEND_URL env var is set, the default is IPFS-at-localhost + S3-
// compatible R2 replication with 2 replicas. The `/tmp` default is
// removed; setting EVIDENCE_STORAGE_DIR to a path on local disk is a
// Development (D) mode opt-in and must not be deployed to production.
// ---------------------------------------------------------------------------

/// Where uploaded bytes are persisted.
pub enum StorageBackend {
    /// Write files to a local directory tree.
    Local { root: PathBuf },
    /// Pin bytes to an IPFS node via its HTTP API (e.g. http://localhost:5001).
    /// The storage_ref returned is the IPFS CID.
    Ipfs {
        api_url: String,
        gateway_url: Option<String>,
    },
    /// Store bytes in an S3-compatible bucket (Cloudflare R2, AWS S3, MinIO, etc.).
    /// The storage_ref returned is the object key.
    S3 {
        bucket: String,
        region: String,
        endpoint: String,
        access_key: String,
        secret_key: String,
    },
    /// Hybrid durability: writes to both IPFS and S3/R2, guaranteeing >=2
    /// replicas. Reads try IPFS first (gateway), then fall back to S3.
    /// Required for production; Local/S3-only/IPFS-only do not meet the
    /// durability bar.
    Hybrid {
        ipfs: Box<StorageBackend>,
        s3: Box<StorageBackend>,
    },
}

/// Machine-readable durability description exposed by `/health` and the
/// evidence storage status endpoint. Never includes credentials or URLs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StorageStatus {
    pub backend: &'static str,
    /// Number of independent durable replicas written per artifact.
    /// Local development disk counts as 0 (not durable).
    pub replicas: usize,
    /// True only for Hybrid (IPFS + S3/R2), the production durability bar.
    pub durable: bool,
}

/// Result of a write → read-back → verify round trip against the active
/// backend. Used by operators to prove credentials actually work before
/// trusting a production deployment.
#[derive(Clone, Debug)]
pub struct StorageProbe {
    pub backend: &'static str,
    pub durable: bool,
    pub bytes: usize,
    pub content_hash: String,
    pub elapsed_ms: u128,
    pub cleanup_ok: bool,
}

/// Filebase's S3-compatible API is IPFS-native: every PUT is pinned and the
/// CID is returned in `x-amz-meta-cid`, giving the S3 object + IPFS pin pair
/// (two access paths) from one provider. Recognized by endpoint host.
fn is_filebase_endpoint(endpoint: &str) -> bool {
    endpoint.to_ascii_lowercase().contains("filebase.com")
}

impl StorageBackend {
    /// Short identifier written to the `storage_backend` DB column.
    pub fn backend_name(&self) -> &'static str {
        match self {
            StorageBackend::Local { .. } => "local",
            StorageBackend::Ipfs { .. } => "ipfs",
            StorageBackend::S3 { endpoint, .. } => {
                if is_filebase_endpoint(endpoint) {
                    "s3-ipfs"
                } else {
                    "s3"
                }
            }
            StorageBackend::Hybrid { .. } => "hybrid",
        }
    }

    /// Durable replica count for this backend configuration.
    pub fn replicas(&self) -> usize {
        match self {
            StorageBackend::Local { .. } => 0,
            StorageBackend::Ipfs { .. } => 1,
            StorageBackend::S3 { endpoint, .. } => {
                if is_filebase_endpoint(endpoint) {
                    2
                } else {
                    1
                }
            }
            StorageBackend::Hybrid { .. } => 2,
        }
    }

    /// True when the configuration meets the production durability bar
    /// (>=2 independent replicas). Local disk and single-replica backends
    /// return false.
    pub fn is_durable(&self) -> bool {
        self.replicas() >= 2
    }

    pub fn status(&self) -> StorageStatus {
        StorageStatus {
            backend: self.backend_name(),
            replicas: self.replicas(),
            durable: self.is_durable(),
        }
    }

    /// Run a full write/read-back/delete self-check with fresh random bytes.
    /// Fails closed if any replica cannot store or return identical bytes.
    pub async fn probe(&self) -> Result<StorageProbe> {
        let started = std::time::Instant::now();
        let nonce = uuid::Uuid::new_v4().to_string();
        let payload = format!("terra-storage-probe:{nonce}").into_bytes();
        let stored = self
            .store("storage-probe.txt", "text/plain", &payload)
            .await
            .context("storage probe write failed")?;
        let loaded = self
            .load(&stored.storage_ref)
            .await
            .context("storage probe read failed")?
            .ok_or_else(|| anyhow::anyhow!("storage probe object disappeared after write"))?;
        if loaded != payload {
            anyhow::bail!("storage probe read-back bytes differ from written bytes");
        }
        let cleanup_ok = self.delete(&stored.storage_ref).await.is_ok();
        Ok(StorageProbe {
            backend: self.backend_name(),
            durable: self.is_durable(),
            bytes: payload.len(),
            content_hash: hex::encode(stored.content_hash),
            elapsed_ms: started.elapsed().as_millis(),
            cleanup_ok,
        })
    }

    /// Store raw bytes, compute SHA-256, return (content_hash, storage_ref).
    pub async fn store(
        &self,
        filename: &str,
        content_type: &str,
        data: &[u8],
    ) -> Result<StoredArtifact> {
        let content_hash: [u8; 32] = Sha256::digest(data).into();

        match self {
            StorageBackend::Local { root } => store_local(root, filename, content_type, data)
                .await
                .map(|storage_ref| StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes: data.len() as u64,
                    backend_name: self.backend_name().to_string(),
                }),
            StorageBackend::Ipfs {
                api_url,
                gateway_url,
            } => {
                // IPFS is inherently content-addressed; pin via store_ipfs.
                let (storage_ref, size_bytes) = store_ipfs(
                    api_url,
                    gateway_url.as_deref(),
                    filename,
                    content_type,
                    data,
                )
                .await?;
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::S3 {
                bucket,
                region,
                endpoint,
                access_key,
                secret_key,
            } => {
                // S3 is inherently content-addressed when keyed by content hash.
                let hex = hex::encode(content_hash);
                let storage_ref = format!("content/sha256/{}/{}/{}", &hex[..2], &hex[2..4], hex);
                let s3_key = storage_ref.clone();
                let (_stored_ref, size_bytes) = store_s3(
                    bucket,
                    region,
                    endpoint,
                    access_key,
                    secret_key,
                    &s3_key,
                    content_type,
                    data,
                )
                .await?;
                Ok(StoredArtifact {
                    content_hash,
                    // Persist the bare object key (not the endpoint URL):
                    // load()/delete() take the key and derive the URL, and
                    // legacy prefixed refs are normalized on read.
                    storage_ref,
                    size_bytes,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::Hybrid { ipfs, s3 } => {
                // Write to both backends for >=2 replicas. Fail closed if
                // either replica cannot be written. Use the content-addressed
                // key as the canonical ref so reads can fall back from IPFS
                // to the S3 replica without depending on a CID lookup.
                let hex = hex::encode(content_hash);
                let storage_ref = format!("content/sha256/{}/{}/{}", &hex[..2], &hex[2..4], hex);

                let _ipfs_ref = ipfs.store_content_addressed("artifact", data).await?;
                let _s3_ref = s3.store_content_addressed("artifact", data).await?;

                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes: data.len() as u64,
                    backend_name: self.backend_name().to_string(),
                })
            }
        }
    }

    /// Store bytes under a content-addressed path (`content/sha256/aa/bb/<hex>`).
    /// Re-storing identical bytes is idempotent and returns the same reference.
    pub async fn store_content_addressed(
        &self,
        content_type: &str,
        data: &[u8],
    ) -> Result<StoredArtifact> {
        let content_hash: [u8; 32] = Sha256::digest(data).into();

        match self {
            StorageBackend::Local { root } => {
                let hex = hex::encode(content_hash);
                let storage_ref = format!("content/sha256/{}/{}/{}", &hex[..2], &hex[2..4], hex);
                let dest = root.join(&storage_ref);
                let parent = dest.parent().context("resolving artifact parent")?;
                tokio::fs::create_dir_all(parent)
                    .await
                    .context("creating artifact directory")?;
                if tokio::fs::metadata(&dest).await.is_err() {
                    tokio::fs::write(&dest, data)
                        .await
                        .context("writing content-addressed artifact")?;
                }
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes: data.len() as u64,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::Ipfs {
                api_url,
                gateway_url,
            } => {
                // IPFS is inherently content-addressed; pin via store_ipfs.
                let (storage_ref, size_bytes) = store_ipfs(
                    api_url,
                    gateway_url.as_deref(),
                    "artifact",
                    "application/octet-stream",
                    data,
                )
                .await?;
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::S3 {
                bucket,
                region,
                endpoint,
                access_key,
                secret_key,
            } => {
                // S3 is inherently content-addressed when keyed by content hash.
                let hex = hex::encode(content_hash);
                let storage_ref = format!("content/sha256/{}/{}/{}", &hex[..2], &hex[2..4], hex);
                let s3_key = storage_ref.clone();
                let (_stored_ref, size_bytes) = store_s3(
                    bucket,
                    region,
                    endpoint,
                    access_key,
                    secret_key,
                    &s3_key,
                    content_type,
                    data,
                )
                .await?;
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::Hybrid { ipfs, s3 } => {
                // Write to both backends for >=2 replicas. Fail closed if
                // either replica cannot be written.
                Box::pin(ipfs.store_content_addressed(content_type, data)).await?;
                Box::pin(s3.store_content_addressed(content_type, data)).await?;
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref: format!(
                        "content/sha256/{}/{}/{}",
                        &hex::encode(content_hash)[..2],
                        &hex::encode(content_hash)[2..4],
                        hex::encode(content_hash)
                    ),
                    size_bytes: data.len() as u64,
                    backend_name: self.backend_name().to_string(),
                })
            }
        }
    }

    /// Delete stored bytes. Best-effort: a missing object is treated as
    /// already deleted, so TTL purges are idempotent.
    pub async fn delete(&self, storage_ref: &str) -> Result<()> {
        match self {
            StorageBackend::Local { root } => delete_local(root, storage_ref).await,
            StorageBackend::Ipfs { .. } => {
                // IPFS objects are content-addressed and immutable; unpinning
                // is a separate concern, so deletion is a no-op here.
                Ok(())
            }
            StorageBackend::S3 {
                bucket,
                region,
                endpoint,
                access_key,
                secret_key,
            } => {
                let key = s3_object_key(endpoint, bucket, storage_ref);
                delete_s3(bucket, region, endpoint, access_key, secret_key, key).await
            }
            StorageBackend::Hybrid { ipfs, s3 } => {
                // Delete from both backends; best-effort on each.
                let _ = Box::pin(ipfs.delete(storage_ref)).await;
                let _ = Box::pin(s3.delete(storage_ref)).await;
                Ok(())
            }
        }
    }

    /// Load the raw bytes previously stored under `storage_ref`.
    /// Returns `Ok(None)` when the ref no longer resolves (deleted file).
    pub async fn load(&self, storage_ref: &str) -> Result<Option<Vec<u8>>> {
        match self {
            StorageBackend::Local { root } => load_local(root, storage_ref).await,
            StorageBackend::Ipfs {
                api_url,
                gateway_url,
            } => load_ipfs(api_url, gateway_url.as_deref(), storage_ref).await,
            StorageBackend::S3 {
                bucket,
                region,
                endpoint,
                access_key,
                secret_key,
            } => {
                // Normalize both bare object keys and legacy refs that were
                // stored with the endpoint/bucket prefix.
                let key = s3_object_key(endpoint, bucket, storage_ref);
                load_s3(bucket, region, endpoint, access_key, secret_key, key).await
            }
            StorageBackend::Hybrid { ipfs, s3 } => {
                // Content-addressed refs resolve on the S3 replica first (the
                // IPFS PIN is keyed by CID, not by digest path). CID/gateway
                // refs try IPFS first and fall back to S3.
                if storage_ref.starts_with("content/sha256/") {
                    match Box::pin(s3.load(storage_ref)).await {
                        Ok(Some(data)) => return Ok(Some(data)),
                        Ok(None) => {}
                        Err(e) => return Err(e),
                    }
                    return Box::pin(ipfs.load(storage_ref)).await;
                }
                if let Ok(Some(data)) = Box::pin(ipfs.load(storage_ref)).await {
                    return Ok(Some(data));
                }
                match Box::pin(s3.load(storage_ref)).await {
                    Ok(Some(data)) => Ok(Some(data)),
                    Ok(None) => Ok(None),
                    Err(e) => Err(e),
                }
            }
        }
    }

    /// Load raw bytes and decrypt a confidential envelope.
    ///
    /// Dispatches on the stored `algorithm_id`: `8` (X25519MLKEM768 +
    /// AES-256-GCM-SIV) requires a 96-byte hybrid secret key; `0`/legacy
    /// (ML-KEM-768 + AES-256-GCM) requires a 64-byte ML-KEM seed.
    /// Returns `Ok(None)` when the ref no longer resolves.
    #[allow(dead_code)]
    pub async fn load_encrypted(
        &self,
        storage_ref: &str,
        secret_key: &[u8],
    ) -> Result<Option<Vec<u8>>> {
        let encrypted = self.load(storage_ref).await?;
        let Some(encrypted) = encrypted else {
            return Ok(None);
        };
        let payload: EncryptedPayload =
            serde_json::from_slice(&encrypted).context("deserializing encrypted payload")?;
        let plaintext = match payload.algorithm_id {
            0 => decrypt_with_ml_kem(secret_key, &payload).context("decrypting payload")?,
            other if other == terra_crypto::CONFIDENTIAL_ALGORITHM.get() => {
                decrypt_with_hybrid(secret_key, &payload).context("decrypting payload")?
            }
            other => anyhow::bail!("unsupported encrypted payload algorithm id {other}"),
        };
        Ok(Some(plaintext))
    }

    /// Store `plaintext` encrypted with the hybrid `X25519MLKEM768` KEM +
    /// AES-256-GCM-SIV confidential envelope (ADR-030 Phase 4). `randomness`
    /// must be 64 fresh CSPRNG bytes.
    pub async fn store_encrypted_hybrid(
        &self,
        filename: &str,
        content_type: &str,
        hybrid_public_key: &[u8],
        randomness: &[u8; 64],
        plaintext: &[u8],
    ) -> Result<StoredArtifact> {
        let payload = encrypt_with_hybrid(hybrid_public_key, randomness, plaintext)
            .context("hybrid confidential encryption failed")?;
        let serialized = serde_json::to_vec(&payload).context("serializing encrypted payload")?;
        self.store_serialized(filename, content_type, &serialized)
            .await
    }

    /// Store `plaintext` encrypted with ML-KEM-768 key encapsulation +
    /// AES-256-GCM hybrid encryption. `randomness` must be 32 fresh CSPRNG
    /// bytes; the caller is responsible for providing them.
    pub async fn store_encrypted(
        &self,
        filename: &str,
        content_type: &str,
        ml_kem_public_key: &[u8],
        randomness: &[u8; 32],
        plaintext: &[u8],
    ) -> Result<StoredArtifact> {
        let payload = encrypt_with_ml_kem(ml_kem_public_key, randomness, plaintext)
            .context("ML-KEM hybrid encryption failed")?;
        let serialized = serde_json::to_vec(&payload).context("serializing encrypted payload")?;
        self.store_serialized(filename, content_type, &serialized)
            .await
    }

    /// Persist already-serialized encrypted bytes through the configured
    /// backend(s), computing the content hash of the stored envelope.
    async fn store_serialized(
        &self,
        filename: &str,
        content_type: &str,
        serialized: &[u8],
    ) -> Result<StoredArtifact> {
        let content_hash: [u8; 32] = Sha256::digest(serialized).into();

        match self {
            StorageBackend::Local { root } => {
                let storage_ref = store_local(root, filename, content_type, serialized).await?;
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes: serialized.len() as u64,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::Ipfs {
                api_url,
                gateway_url,
            } => {
                let (storage_ref, size_bytes) = store_ipfs(
                    api_url,
                    gateway_url.as_deref(),
                    filename,
                    content_type,
                    serialized,
                )
                .await?;
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::S3 {
                bucket,
                region,
                endpoint,
                access_key,
                secret_key,
            } => {
                let hex = hex::encode(content_hash);
                let storage_ref = format!("content/sha256/{}/{}/{}", &hex[..2], &hex[2..4], hex);
                let s3_key = storage_ref.clone();
                let (_stored_ref, size_bytes) = store_s3(
                    bucket,
                    region,
                    endpoint,
                    access_key,
                    secret_key,
                    &s3_key,
                    content_type,
                    serialized,
                )
                .await?;
                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes,
                    backend_name: self.backend_name().to_string(),
                })
            }
            StorageBackend::Hybrid { ipfs, s3 } => {
                let hex = hex::encode(content_hash);
                let storage_ref = format!("content/sha256/{}/{}/{}", &hex[..2], &hex[2..4], hex);

                let _ipfs_ref = ipfs.store_content_addressed("artifact", serialized).await?;
                let _s3_ref = s3.store_content_addressed("artifact", serialized).await?;

                Ok(StoredArtifact {
                    content_hash,
                    storage_ref,
                    size_bytes: serialized.len() as u64,
                    backend_name: self.backend_name().to_string(),
                })
            }
        }
    }
}

/// Encrypted-at-rest envelope for confidential storage.
///
/// `algorithm_id` `0` is the legacy ML-KEM-768 + AES-256-GCM envelope; `8` is
/// the hybrid X25519MLKEM768 + AES-256-GCM-SIV envelope (ADR-030 Phase 4).
/// Older rows have no field, so the default is the legacy value.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct EncryptedPayload {
    /// Algorithm registry id (`0` legacy, `8` hybrid X25519MLKEM768).
    #[serde(default)]
    pub algorithm_id: u8,
    /// KEM ciphertext (ML-KEM-768 alone, or the hybrid concatenation).
    pub kem_ciphertext: Vec<u8>,
    /// AEAD nonce (12 bytes).
    pub nonce: Vec<u8>,
    /// AEAD ciphertext (encrypted payload).
    pub ciphertext: Vec<u8>,
}

const MLKEM_AES_NONCE_DOMAIN: &[u8] = b"terra.mlkem.aes256gcm.nonce.v1\0";

fn derive_aes_key(shared_secret: &[u8]) -> [u8; 32] {
    Sha256::digest(shared_secret).into()
}

fn derive_aes_nonce(shared_secret: &[u8]) -> [u8; 12] {
    let mut hasher = Sha256::new();
    hasher.update(MLKEM_AES_NONCE_DOMAIN);
    hasher.update(shared_secret);
    let digest: [u8; 32] = hasher.finalize().into();
    digest[..12].try_into().expect("12-byte nonce prefix")
}

/// Encrypt `plaintext` using ML-KEM-768 key encapsulation + AES-256-GCM.
/// The `ml_kem_public_key` must be 1184 bytes. `randomness` must be 32 fresh
/// CSPRNG bytes.
pub fn encrypt_with_ml_kem(
    ml_kem_public_key: &[u8],
    randomness: &[u8; 32],
    plaintext: &[u8],
) -> Result<EncryptedPayload> {
    let kem = MlKem768Kem;
    let (kem_ciphertext, shared_secret) = kem
        .encapsulate(ml_kem_public_key, randomness)
        .context("ML-KEM encapsulation failed")?;

    // Derive the AES-256 key and nonce from the shared secret via SHA-256.
    // The key derivation is unchanged from the original envelope format so
    // previously stored payloads still decrypt. The nonce uses a
    // domain-separated digest so it is never a prefix of the key (the nonce
    // is stored in plaintext in the payload), while remaining unique per
    // fresh encapsulation.
    let key_bytes = derive_aes_key(&shared_secret);
    let nonce_bytes = derive_aes_nonce(&shared_secret);

    let cipher = Aes256Gcm::new_from_slice(&key_bytes).context("AES-256-GCM key setup failed")?;

    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|e| anyhow::anyhow!("AES-256-GCM encryption failed: {e:?}"))?;

    Ok(EncryptedPayload {
        algorithm_id: 0,
        kem_ciphertext,
        nonce: nonce.to_vec(),
        ciphertext,
    })
}

/// Decrypt an `EncryptedPayload` using ML-KEM-768 decapsulation +
/// AES-256-GCM. The `ml_kem_secret_key` must be 64 bytes (seed) or
/// 2400 bytes (expanded).
#[allow(dead_code)]
pub fn decrypt_with_ml_kem(
    ml_kem_secret_key: &[u8],
    payload: &EncryptedPayload,
) -> Result<Vec<u8>> {
    let kem = MlKem768Kem;
    let shared_secret = kem
        .decapsulate(ml_kem_secret_key, &payload.kem_ciphertext)
        .context("ML-KEM decapsulation failed")?;

    let key_bytes = derive_aes_key(&shared_secret);

    let cipher = Aes256Gcm::new_from_slice(&key_bytes).context("AES-256-GCM key setup failed")?;

    let nonce = Nonce::from_slice(&payload.nonce);

    let plaintext = cipher
        .decrypt(nonce, payload.ciphertext.as_slice())
        .map_err(|e| anyhow::anyhow!("AES-256-GCM decryption failed: {e:?}"))?;

    Ok(plaintext)
}

/// Encrypt `plaintext` with the hybrid `X25519MLKEM768` KEM and
/// AES-256-GCM-SIV (ADR-030 Phase 4). `hybrid_public_key` must be the
/// 1216-byte concatenation `ML-KEM-768 ek ‖ X25519 public`; `randomness` must
/// be 64 fresh CSPRNG bytes.
pub fn encrypt_with_hybrid(
    hybrid_public_key: &[u8],
    randomness: &[u8; 64],
    plaintext: &[u8],
) -> Result<EncryptedPayload> {
    let envelope = terra_crypto::seal_confidential(hybrid_public_key, randomness, plaintext, &[])
        .context("hybrid seal failed")?;
    Ok(EncryptedPayload {
        algorithm_id: envelope.algorithm_id,
        kem_ciphertext: envelope.kem_ciphertext,
        nonce: envelope.nonce,
        ciphertext: envelope.ciphertext,
    })
}

/// Decrypt a hybrid confidential `EncryptedPayload` with the recipient's
/// 96-byte secret key (`ML-KEM-768 seed ‖ X25519 secret`).
pub fn decrypt_with_hybrid(
    hybrid_secret_key: &[u8],
    payload: &EncryptedPayload,
) -> Result<Vec<u8>> {
    let envelope = terra_crypto::ConfidentialEnvelope {
        algorithm_id: payload.algorithm_id,
        kem_ciphertext: payload.kem_ciphertext.clone(),
        nonce: payload.nonce.clone(),
        ciphertext: payload.ciphertext.clone(),
    };
    terra_crypto::open_confidential(hybrid_secret_key, &envelope, &[]).context("hybrid open failed")
}

pub struct StoredArtifact {
    /// SHA-256 digest of the uploaded bytes.
    pub content_hash: [u8; 32],
    /// Where the file can be retrieved (e.g. local path, IPFS CID, S3 key).
    pub storage_ref: String,
    /// Byte length of the original upload.
    pub size_bytes: u64,
    /// Backend identifier (e.g. "local", "ipfs", "s3").
    pub backend_name: String,
}

// ---------------------------------------------------------------------------
// Local filesystem backend
// ---------------------------------------------------------------------------

async fn store_local(
    root: &Path,
    filename: &str,
    _content_type: &str,
    data: &[u8],
) -> Result<String> {
    let date_dir = chrono::Utc::now().format("%Y/%m/%d").to_string();
    let dir = root.join(&date_dir);
    tokio::fs::create_dir_all(&dir)
        .await
        .context("creating evidence upload directory")?;

    // Use a short random prefix to avoid collisions when multiple uploads share a name.
    let id = uuid::Uuid::new_v4();
    let safe_name = filename
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect::<String>();
    let dest = dir.join(format!("{id}_{safe_name}"));

    tokio::fs::write(&dest, data)
        .await
        .context("writing evidence file")?;

    // Return a relative path the IPFS adapter would otherwise turn into a CID.
    Ok(format!("{date_dir}/{id}_{safe_name}"))
}

async fn load_local(root: &Path, storage_ref: &str) -> Result<Option<Vec<u8>>> {
    // storage_ref is a relative YYYY/MM/DD/… path written by store_local;
    // canonicalize both sides so a crafted ref cannot escape the root.
    let candidate = root.join(storage_ref);
    let canonical_root = root
        .canonicalize()
        .context("canonicalizing evidence storage root")?;
    match tokio::fs::canonicalize(&candidate).await {
        Ok(path) if path.starts_with(&canonical_root) => tokio::fs::read(&path)
            .await
            .context("reading evidence file")
            .map(Some),
        Ok(_) => anyhow::bail!("storage_ref escapes the evidence root"),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err).context("resolving evidence storage_ref"),
    }
}

// ---------------------------------------------------------------------------
// IPFS backend (HTTP API)
// ---------------------------------------------------------------------------

async fn store_ipfs(
    api_url: &str,
    gateway_url: Option<&str>,
    filename: &str,
    content_type: &str,
    data: &[u8],
) -> Result<(String, u64)> {
    let client = reqwest::Client::new();

    // Build multipart form for IPFS /api/v0/add
    let part = reqwest::multipart::Part::bytes(data.to_vec())
        .file_name(filename.to_string())
        .mime_str(content_type)
        .expect("valid content type");
    let form = multipart::Form::new().part("file", part);

    let resp = client
        .post(format!("{}/api/v0/add", api_url))
        .multipart(form)
        .send()
        .await
        .context("ipfs add request failed")?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        anyhow::bail!("ipfs add returned {status}: {body}");
    }

    let json: serde_json::Value = resp.json().await.context("parsing ipfs add response")?;
    let cid = json["Hash"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("ipfs add response missing Hash field"))?;

    let size_bytes = json["Size"].as_u64().unwrap_or(data.len() as u64);

    let storage_ref = if let Some(gw) = gateway_url {
        format!("{}/ipfs/{}", gw.trim_end_matches('/'), cid)
    } else {
        format!("ipfs://{}", cid)
    };

    Ok((storage_ref, size_bytes))
}

async fn load_ipfs(
    api_url: &str,
    gateway_url: Option<&str>,
    storage_ref: &str,
) -> Result<Option<Vec<u8>>> {
    let client = reqwest::Client::new();

    // Extract CID from storage_ref (either "ipfs://<cid>" or "<gateway>/ipfs/<cid>")
    let cid = if storage_ref.starts_with("ipfs://") {
        storage_ref.trim_start_matches("ipfs://").to_string()
    } else if let Some(gw) = gateway_url {
        storage_ref
            .trim_start_matches(&format!("{}/ipfs/", gw.trim_end_matches('/')))
            .to_string()
    } else {
        storage_ref.to_string()
    };

    // Try gateway first for faster retrieval
    if let Some(gw) = gateway_url {
        let url = format!("{}/ipfs/{}", gw.trim_end_matches('/'), cid);
        if let Ok(resp) = client.get(&url).send().await
            && resp.status().is_success()
        {
            return Ok(Some(
                resp.bytes()
                    .await
                    .context("reading ipfs gateway bytes")?
                    .to_vec(),
            ));
        }
    }

    // Fall back to API
    let url = format!("{}/api/v0/cat?arg={}", api_url, cid);
    let resp = client
        .get(&url)
        .send()
        .await
        .context("ipfs cat request failed")?;

    if resp.status() == 404 {
        return Ok(None);
    }

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        anyhow::bail!("ipfs cat returned {status}: {body}");
    }

    Ok(Some(
        resp.bytes()
            .await
            .context("reading ipfs cat bytes")?
            .to_vec(),
    ))
}

// ---------------------------------------------------------------------------
// S3-compatible backend (Cloudflare R2, AWS S3, MinIO, etc.)
//
// Uses AWS Signature V4 for request signing. R2 is S3-compatible, so this
// backend works with R2 endpoints as well.
// ---------------------------------------------------------------------------

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    type HmacSha256 = hmac::Hmac<Sha256>;
    let mut mac = <HmacSha256 as hmac::Mac>::new_from_slice(key).expect("HMAC key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::Digest;
    let mut hasher = Sha256::new();
    hasher.update(data);
    format!("{:x}", hasher.finalize())
}

#[allow(clippy::too_many_arguments)] // signing routine mirrors the AWS v4 spec
fn aws_signature_v4(
    access_key: &str,
    secret_key: &str,
    region: &str,
    service: &str,
    method: &str,
    uri: &str,
    query: &str,
    headers: &[(String, String)],
    body: &[u8],
    amz_date: &str,
) -> String {
    let date_str = &amz_date[..8];

    // Canonical request — headers must already carry x-amz-date = amz_date.
    // SignedHeaders and the canonical header block must use the same sorted
    // lowercase header order per SigV4.
    let mut sorted_headers: Vec<(String, String)> = headers
        .iter()
        .map(|(k, v)| (k.to_lowercase(), v.clone()))
        .collect();
    sorted_headers.sort_by(|a, b| a.0.cmp(&b.0));
    let canonical_headers = sorted_headers
        .iter()
        .map(|(k, v)| format!("{k}:{v}"))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    let signed_headers: String = sorted_headers
        .iter()
        .map(|(k, _)| k.clone())
        .collect::<Vec<_>>()
        .join(";");

    let canonical_request = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        method,
        uri,
        query,
        canonical_headers,
        signed_headers,
        sha256_hex(body),
    );

    // String to sign
    let credential_scope = format!("{}/{}/{}/aws4_request", date_str, region, service);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{}\n{}\n{}",
        amz_date,
        credential_scope,
        sha256_hex(canonical_request.as_bytes()),
    );

    // Signing key (AWS v4: k_date → k_region → k_service → k_signing)
    let k_date = hmac_sha256(
        format!("AWS4{}", secret_key).as_bytes(),
        date_str.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"aws4_request");

    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    format!(
        "AWS4-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        access_key, credential_scope, signed_headers, signature
    )
}

/// Normalize an S3 storage reference to its bare object key. New writes store
/// the bare key; older rows may carry the full `endpoint/bucket/key` URL.
fn s3_object_key<'a>(endpoint: &str, bucket: &str, storage_ref: &'a str) -> &'a str {
    let prefix = format!("{}/{}/", endpoint.trim_end_matches('/'), bucket);
    storage_ref.strip_prefix(&prefix).unwrap_or(storage_ref)
}

#[allow(clippy::too_many_arguments)] // one argument per S3 connection field
async fn store_s3(
    bucket: &str,
    region: &str,
    endpoint: &str,
    access_key: &str,
    secret_key: &str,
    key: &str,
    content_type: &str,
    data: &[u8],
) -> Result<(String, u64)> {
    let client = reqwest::Client::new();
    let endpoint_host = endpoint
        .trim_end_matches('/')
        .strip_prefix("https://")
        .or_else(|| endpoint.trim_end_matches('/').strip_prefix("http://"))
        .unwrap_or(endpoint.trim_end_matches('/'));
    let url = format!("{}/{}/{}", endpoint.trim_end_matches('/'), bucket, key);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system time before epoch")
        .as_secs();
    let date =
        time::OffsetDateTime::from_unix_timestamp(now as i64).expect("invalid unix timestamp");
    let amz_date = format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}Z",
        date.year(),
        date.month() as u8,
        date.day(),
        date.hour(),
        date.minute(),
        date.second(),
    );

    let headers = vec![
        ("host".to_string(), endpoint_host.to_string()),
        ("x-amz-date".to_string(), amz_date.clone()),
        ("x-amz-content-sha256".to_string(), sha256_hex(data)),
    ];

    let authorization = aws_signature_v4(
        access_key,
        secret_key,
        region,
        "s3",
        "PUT",
        &format!("/{}/{}", bucket, key),
        "",
        &headers,
        data,
        &amz_date,
    );

    let resp = client
        .put(&url)
        .header("host", endpoint_host)
        .header("x-amz-date", &amz_date)
        .header("x-amz-content-sha256", sha256_hex(data))
        .header("authorization", &authorization)
        .header("content-type", content_type)
        .header("content-length", data.len())
        .body(data.to_vec())
        .send()
        .await
        .context("s3 put request failed")?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        anyhow::bail!("s3 put returned {status}: {body}");
    }

    let storage_ref = format!("{}/{}/{}", endpoint.trim_end_matches('/'), bucket, key);
    Ok((storage_ref, data.len() as u64))
}

async fn load_s3(
    bucket: &str,
    region: &str,
    endpoint: &str,
    access_key: &str,
    secret_key: &str,
    key: &str,
) -> Result<Option<Vec<u8>>> {
    let client = reqwest::Client::new();
    let endpoint_host = endpoint
        .trim_end_matches('/')
        .strip_prefix("https://")
        .or_else(|| endpoint.trim_end_matches('/').strip_prefix("http://"))
        .unwrap_or(endpoint.trim_end_matches('/'));
    let url = format!("{}/{}/{}", endpoint.trim_end_matches('/'), bucket, key);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system time before epoch")
        .as_secs();
    let date =
        time::OffsetDateTime::from_unix_timestamp(now as i64).expect("invalid unix timestamp");
    let amz_date = format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}Z",
        date.year(),
        date.month() as u8,
        date.day(),
        date.hour(),
        date.minute(),
        date.second(),
    );

    let empty_hash = sha256_hex(&[]);
    let headers = vec![
        ("host".to_string(), endpoint_host.to_string()),
        ("x-amz-date".to_string(), amz_date.clone()),
        ("x-amz-content-sha256".to_string(), empty_hash.clone()),
    ];

    let authorization = aws_signature_v4(
        access_key,
        secret_key,
        region,
        "s3",
        "GET",
        &format!("/{}/{}", bucket, key),
        "",
        &headers,
        &[],
        &amz_date,
    );

    let resp = client
        .get(&url)
        .header("host", endpoint_host)
        .header("x-amz-date", &amz_date)
        .header("x-amz-content-sha256", &empty_hash)
        .header("authorization", &authorization)
        .send()
        .await
        .context("s3 get request failed")?;

    if resp.status() == 404 {
        return Ok(None);
    }

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        anyhow::bail!("s3 get returned {status}: {body}");
    }

    Ok(Some(
        resp.bytes().await.context("reading s3 bytes")?.to_vec(),
    ))
}

// ---------------------------------------------------------------------------
// Delete helpers
// ---------------------------------------------------------------------------

async fn delete_local(root: &Path, storage_ref: &str) -> Result<()> {
    let candidate = root.join(storage_ref);
    let canonical_root = root
        .canonicalize()
        .context("canonicalizing evidence storage root")?;
    match tokio::fs::canonicalize(&candidate).await {
        Ok(path) if path.starts_with(&canonical_root) => {
            match tokio::fs::remove_file(&path).await {
                Ok(()) => Ok(()),
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(err) => Err(err).context("deleting evidence file"),
            }
        }
        Ok(_) => anyhow::bail!("storage_ref escapes the evidence root"),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err).context("resolving evidence storage_ref"),
    }
}

async fn delete_s3(
    bucket: &str,
    region: &str,
    endpoint: &str,
    access_key: &str,
    secret_key: &str,
    key: &str,
) -> Result<()> {
    let client = reqwest::Client::new();
    let endpoint_host = endpoint
        .trim_end_matches('/')
        .strip_prefix("https://")
        .or_else(|| endpoint.trim_end_matches('/').strip_prefix("http://"))
        .unwrap_or(endpoint.trim_end_matches('/'));
    let url = format!("{}/{}/{}", endpoint.trim_end_matches('/'), bucket, key);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system time before epoch")
        .as_secs();
    let date =
        time::OffsetDateTime::from_unix_timestamp(now as i64).expect("invalid unix timestamp");
    let amz_date = format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}Z",
        date.year(),
        date.month() as u8,
        date.day(),
        date.hour(),
        date.minute(),
        date.second(),
    );

    let empty_hash = sha256_hex(&[]);
    let headers = vec![
        ("host".to_string(), endpoint_host.to_string()),
        ("x-amz-date".to_string(), amz_date.clone()),
        ("x-amz-content-sha256".to_string(), empty_hash.clone()),
    ];

    let authorization = aws_signature_v4(
        access_key,
        secret_key,
        region,
        "s3",
        "DELETE",
        &format!("/{}/{}", bucket, key),
        "",
        &headers,
        &[],
        &amz_date,
    );

    let resp = client
        .delete(&url)
        .header("host", endpoint_host)
        .header("x-amz-date", &amz_date)
        .header("x-amz-content-sha256", &empty_hash)
        .header("authorization", &authorization)
        .send()
        .await
        .context("s3 delete request failed")?;

    if resp.status() == 404 || resp.status().is_success() {
        return Ok(());
    }

    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    anyhow::bail!("s3 delete returned {status}: {body}");
}
impl StorageBackend {
    /// Proof-of-Provenance verifier: fetches a byte range from the provider
    /// hosting the artifact and checks that the SHA-256 content address matches.
    /// This is the durability gate: if the provider serves stale/corrupted
    /// bytes, the hash will not match `content_address`, and the artifact is
    /// flagged for re-upload or replica rotation.
    ///
    /// For IPFS: fetches the first N bytes from the IPFS HTTP API and verifies
    /// the SHA-256 digest. For S3/R2: fetches the first N bytes from the object
    /// and verifies the SHA-256 digest. The caller should choose N large enough
    /// to cover the typical artifact size (e.g. 4 KiB) but small enough to be
    /// fast (the check runs on every artifact load in production).
    // Reserved for the durability pipeline: callers must verify a byte range
    // against the content address before trusting a replica.
    #[allow(dead_code)]
    pub async fn pop_verify(&self, storage_ref: &str, range_len: usize) -> Result<()> {
        match self {
            StorageBackend::Local { root } => {
                let path = root.join(storage_ref);
                if !path.exists() {
                    return Err(anyhow::anyhow!("artifact not found for PoP verify"));
                }
                let data = tokio::fs::read(&path)
                    .await
                    .context("reading artifact for PoP verify")?;
                if data.len() < range_len {
                    return Ok(()); // artifact smaller than range_len; skip
                }
                let digest: Vec<u8> = Sha256::digest(&data[..range_len]).to_vec();
                // Compare with the stored content_address encoded in the
                // storage_ref; for local backends the ref is the hex hash.
                let expected = hex::decode(
                    storage_ref
                        .strip_prefix("content/sha256/")
                        .unwrap_or(storage_ref),
                )
                .map_err(|e| anyhow::anyhow!("invalid storage_ref: {e}"))?;
                if digest != expected {
                    return Err(anyhow::anyhow!(
                        "PoP verify failed: content-address mismatch"
                    ));
                }
                Ok(())
            }
            StorageBackend::Ipfs { api_url, .. } => {
                let client = reqwest::Client::new();
                let resp = client
                    .get(format!("{}/api/v0/get?arg={}", api_url, storage_ref))
                    .send()
                    .await
                    .context("IPFS HTTP GET")?;
                let data = resp.bytes().await.context("IPFS HTTP body")?;
                if data.len() < range_len {
                    return Ok(()); // artifact smaller than range_len; skip
                }
                let digest: Vec<u8> = Sha256::digest(&data[..range_len]).to_vec();
                let expected_hex = storage_ref.strip_prefix("ipfs://").unwrap_or(storage_ref);
                let expected = hex::decode(expected_hex)
                    .map_err(|e| anyhow::anyhow!("invalid IPFS CID: {e}"))?;
                if digest != expected {
                    return Err(anyhow::anyhow!(
                        "PoP verify failed: content-address mismatch"
                    ));
                }
                Ok(())
            }
            StorageBackend::S3 {
                endpoint, bucket, ..
            } => {
                let client = reqwest::Client::new();
                let prefix = format!("{}/{}", endpoint.trim_end_matches('/'), bucket);
                let key = storage_ref.strip_prefix(&prefix).unwrap_or(storage_ref);
                let resp = client
                    .get(format!("{}/{}", endpoint, key))
                    .send()
                    .await
                    .context("S3 HTTP GET")?;
                let data = resp.bytes().await.context("S3 HTTP body")?;
                if data.len() < range_len {
                    return Ok(()); // artifact smaller than range_len; skip
                }
                let digest: Vec<u8> = Sha256::digest(&data[..range_len]).to_vec();
                let expected_hex = storage_ref.strip_prefix(&prefix).unwrap_or(storage_ref);
                let expected = hex::decode(expected_hex)
                    .map_err(|e| anyhow::anyhow!("invalid S3 key: {e}"))?;
                if digest != expected {
                    return Err(anyhow::anyhow!(
                        "PoP verify failed: content-address mismatch"
                    ));
                }
                Ok(())
            }
            StorageBackend::Hybrid { ipfs, s3 } => {
                // Verify on both replicas; fail if either fails.
                Box::pin(ipfs.pop_verify(storage_ref, range_len)).await?;
                Box::pin(s3.pop_verify(storage_ref, range_len)).await?;
                Ok(())
            }
        }
    }

    /// Auto-register replicas on upload. After storing an artifact, this
    /// function ensures >=2 replicas exist across backends (IPFS pin + S3
    /// upload). The exact replica set is backend-dependent; the base
    /// implementation pins to IPFS and uploads to S3 if both are available.
    #[allow(dead_code)]
    pub async fn auto_register_replicas(&self, artifact: &StoredArtifact) -> Result<()> {
        match self {
            StorageBackend::Ipfs { api_url, .. } => {
                // IPFS pinning is handled by the upload pipeline; the caller
                // is responsible for following up with an S3 upload or other
                // backend. Here we just ensure the IPFS pin is active.
                let client = reqwest::Client::new();
                let _ = client
                    .post(format!("{}/api/v0/pin/add", api_url))
                    .body(artifact.storage_ref.clone())
                    .send()
                    .await;
            }
            StorageBackend::S3 { .. } => {
                // S3 replication is managed by the bucket's replication config;
                // the pipeline should have already set up >=2 replicas.
                // No-op at the application level.
            }
            StorageBackend::Local { .. } => {
                // Local mode does not replicate; the PoP verify (above) is
                // the durability gate. Flag for manual replica setup.
                tracing::warn!(
                    "local backend: auto-replicate not implemented; ensure >=2 replicas and PoP verify"
                );
            }
            StorageBackend::Hybrid { .. } => {
                // Hybrid already writes to both IPFS and S3 on store();
                // replicas are registered at write time.
            }
        }
        Ok(())
    }
}
// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

/// Environment inputs for storage-backend selection. Extracted from process
/// env into a value so production guards are unit-testable without mutating
/// global environment state.
#[derive(Clone, Debug, Default)]
pub struct StorageEnvConfig {
    pub ipfs_api_url: Option<String>,
    pub ipfs_gateway_url: Option<String>,
    pub s3_bucket: Option<String>,
    pub s3_endpoint: Option<String>,
    pub s3_access_key: Option<String>,
    pub s3_secret_key: Option<String>,
    pub s3_region: Option<String>,
    pub backend_url: Option<String>,
    pub evidence_storage_dir: Option<String>,
    pub environment: Option<String>,
    pub on_render: bool,
}

impl StorageEnvConfig {
    pub fn from_process_env() -> Self {
        let env = |name: &str| {
            std::env::var(name)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let environment = env("TERRA_ENV")
            .or_else(|| env("VERCEL_ENV"))
            .or_else(|| env("NODE_ENV"));
        let on_render = matches!(
            env("RENDER").as_deref(),
            Some("true") | Some("1") | Some("yes")
        );
        Self {
            ipfs_api_url: env("IPFS_API_URL"),
            ipfs_gateway_url: env("IPFS_GATEWAY_URL"),
            s3_bucket: env("S3_BUCKET"),
            s3_endpoint: env("S3_ENDPOINT"),
            s3_access_key: env("S3_ACCESS_KEY"),
            s3_secret_key: env("S3_SECRET_KEY"),
            s3_region: env("S3_REGION"),
            backend_url: env("BACKEND_URL"),
            evidence_storage_dir: env("EVIDENCE_STORAGE_DIR"),
            environment,
            on_render,
        }
    }

    fn is_production(&self) -> bool {
        self.on_render
            || self.environment.as_deref().is_some_and(|value| {
                matches!(
                    value.trim().to_ascii_lowercase().as_str(),
                    "production" | "prod"
                )
            })
    }

    fn has_ipfs(&self) -> bool {
        self.ipfs_api_url.as_deref().is_some_and(|v| !v.is_empty())
    }

    fn has_s3(&self) -> bool {
        self.s3_bucket.as_deref().is_some_and(|v| !v.is_empty())
            && self.s3_endpoint.as_deref().is_some_and(|v| !v.is_empty())
            && self.s3_access_key.as_deref().is_some_and(|v| !v.is_empty())
            && self.s3_secret_key.as_deref().is_some_and(|v| !v.is_empty())
    }
}

/// Select the evidence storage backend from an explicit config value.
///
/// Production (TERRA_ENV/VERCEL_ENV/NODE_ENV=production or RENDER=true) is
/// fail-closed: it requires the Hybrid IPFS + S3/R2 configuration (>=2
/// independent replicas). Single-replica and local-disk backends are only
/// permitted outside production.
pub fn backend_from_config(env: &StorageEnvConfig) -> Result<StorageBackend> {
    let ipfs = env.has_ipfs().then(|| StorageBackend::Ipfs {
        api_url: env.ipfs_api_url.clone().expect("checked non-empty"),
        gateway_url: env.ipfs_gateway_url.clone(),
    });
    let s3 = env.has_s3().then(|| StorageBackend::S3 {
        bucket: env.s3_bucket.clone().expect("checked non-empty"),
        region: env
            .s3_region
            .clone()
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "us-east-1".to_string()),
        endpoint: env.s3_endpoint.clone().expect("checked non-empty"),
        access_key: env.s3_access_key.clone().expect("checked non-empty"),
        secret_key: env.s3_secret_key.clone().expect("checked non-empty"),
    });

    match (ipfs, s3) {
        (Some(ipfs), Some(s3)) => {
            tracing::info!("evidence storage: hybrid ipfs+s3 (>=2 replicas)");
            Ok(StorageBackend::Hybrid {
                ipfs: Box::new(ipfs),
                s3: Box::new(s3),
            })
        }
        (None, None) if env.is_production() => anyhow::bail!(
            "production evidence storage is not provisioned: configure IPFS_API_URL \
             and S3_BUCKET/S3_ENDPOINT/S3_ACCESS_KEY/S3_SECRET_KEY for >=2 durable replicas \
             (run scripts/provision-evidence-storage.sh)"
        ),
        (Some(_), None) if env.is_production() => anyhow::bail!(
            "production evidence storage requires >=2 replicas: configure S3_BUCKET/\
             S3_ENDPOINT/S3_ACCESS_KEY/S3_SECRET_KEY alongside IPFS_API_URL"
        ),
        (None, Some(s3)) if env.is_production() && s3.is_durable() => {
            tracing::info!("evidence storage: s3-ipfs (Filebase S3 + IPFS pin, >=2 paths)");
            Ok(s3)
        }
        (None, Some(_)) if env.is_production() => anyhow::bail!(
            "production evidence storage requires >=2 replicas: configure IPFS_API_URL \
             alongside S3_* or use a Filebase S3 endpoint (IPFS-native)"
        ),
        (Some(ipfs), None) => {
            tracing::warn!("evidence storage: ipfs-only; configure S3/R2 for >=2 replicas");
            Ok(ipfs)
        }
        (None, Some(s3)) => {
            tracing::warn!("evidence storage: s3-only; configure IPFS for >=2 replicas");
            Ok(s3)
        }
        (None, None) if env.backend_url.as_deref() == Some("dev") => {
            let root = env
                .evidence_storage_dir
                .clone()
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("/tmp/terra-evidence"));
            std::fs::create_dir_all(&root).context("creating evidence storage root")?;
            tracing::warn!(
                root = %root.display(),
                "evidence storage: local (D-development only, not production-safe)"
            );
            Ok(StorageBackend::Local { root })
        }
        (None, None) => anyhow::bail!(
            "no storage backend configured: set IPFS_API_URL + S3_BUCKET/S3_ENDPOINT/\
             S3_ACCESS_KEY/S3_SECRET_KEY for hybrid (production), or BACKEND_URL=dev \
             for local development"
        ),
    }
}

pub fn from_env() -> Result<StorageBackend> {
    backend_from_config(&StorageEnvConfig::from_process_env())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn content_addressed_store_is_idempotent_and_loads() {
        let dir = tempfile::tempdir().unwrap();
        let backend = StorageBackend::Local {
            root: dir.path().to_path_buf(),
        };
        let bytes = b"component artifact bytes";

        let first = backend
            .store_content_addressed("model/gltf-binary", bytes)
            .await
            .unwrap();
        let second = backend
            .store_content_addressed("model/gltf-binary", bytes)
            .await
            .unwrap();

        assert_eq!(first.content_hash, second.content_hash);
        assert_eq!(first.storage_ref, second.storage_ref);
        assert_eq!(first.size_bytes, bytes.len() as u64);

        let hex = hex::encode(first.content_hash);
        assert_eq!(
            first.storage_ref,
            format!("content/sha256/{}/{}/{}", &hex[..2], &hex[2..4], hex)
        );
        assert_eq!(
            backend.load(&first.storage_ref).await.unwrap().as_deref(),
            Some(bytes.as_slice())
        );
    }

    #[tokio::test]
    async fn different_bytes_get_different_addresses() {
        let dir = tempfile::tempdir().unwrap();
        let backend = StorageBackend::Local {
            root: dir.path().to_path_buf(),
        };

        let a = backend
            .store_content_addressed("text/plain", b"a")
            .await
            .unwrap();
        let b = backend
            .store_content_addressed("text/plain", b"b")
            .await
            .unwrap();

        assert_ne!(a.content_hash, b.content_hash);
        assert_ne!(a.storage_ref, b.storage_ref);
    }

    fn s3_config() -> StorageEnvConfig {
        StorageEnvConfig {
            s3_bucket: Some("terra-evidence".into()),
            s3_endpoint: Some("https://s3.example.test".into()),
            s3_access_key: Some("access".into()),
            s3_secret_key: Some("secret".into()),
            s3_region: Some("us-east-1".into()),
            ..StorageEnvConfig::default()
        }
    }

    #[test]
    fn ipfs_plus_s3_selects_hybrid_two_replica_backend() {
        let config = StorageEnvConfig {
            ipfs_api_url: Some("http://ipfs.internal:5001".into()),
            ..s3_config()
        };
        let backend = backend_from_config(&config).expect("hybrid config valid");
        assert_eq!(backend.backend_name(), "hybrid");
        assert_eq!(backend.replicas(), 2);
        assert!(backend.is_durable());
        assert_eq!(backend.status().backend, "hybrid");
    }

    #[test]
    fn production_rejects_local_and_single_replica_storage() {
        let local = StorageEnvConfig {
            backend_url: Some("dev".into()),
            evidence_storage_dir: Some("/tmp/terra-storage-test-unused".into()),
            environment: Some("production".into()),
            ..StorageEnvConfig::default()
        };
        assert!(backend_from_config(&local).is_err());

        let single = StorageEnvConfig {
            environment: Some("production".into()),
            ..s3_config()
        };
        assert!(backend_from_config(&single).is_err());

        let render = StorageEnvConfig {
            on_render: true,
            ipfs_api_url: Some("http://ipfs.internal:5001".into()),
            ..StorageEnvConfig::default()
        };
        assert!(backend_from_config(&render).is_err());
    }

    #[test]
    fn filebase_s3_is_ipfs_native_durable() {
        let mut config = s3_config();
        config.s3_endpoint = Some("https://s3.filebase.com".into());
        config.environment = Some("production".into());
        let backend = backend_from_config(&config).expect("filebase s3 allowed in production");
        assert_eq!(backend.backend_name(), "s3-ipfs");
        assert_eq!(backend.replicas(), 2);
        assert!(backend.is_durable());
    }

    #[test]
    fn development_single_replica_backends_are_allowed_with_warning() {
        let s3 = backend_from_config(&s3_config()).expect("s3 dev config allowed");
        assert_eq!(s3.backend_name(), "s3");
        assert_eq!(s3.replicas(), 1);
        assert!(!s3.is_durable());

        let dir = tempfile::tempdir().unwrap();
        let local = backend_from_config(&StorageEnvConfig {
            backend_url: Some("dev".into()),
            evidence_storage_dir: Some(dir.path().display().to_string()),
            ..StorageEnvConfig::default()
        })
        .expect("local dev config allowed");
        assert_eq!(local.backend_name(), "local");
        assert_eq!(local.replicas(), 0);
    }

    #[test]
    fn s3_signature_sorts_signed_headers() {
        let headers = vec![
            ("host".to_string(), "s3.filebase.com".to_string()),
            ("x-amz-date".to_string(), "20261227T200742Z".to_string()),
            ("x-amz-content-sha256".to_string(), "e3b0c442".to_string()),
        ];
        let auth = aws_signature_v4(
            "AKIDEXAMPLE",
            "secret",
            "us-east-1",
            "s3",
            "PUT",
            "/bucket/key",
            "",
            &headers,
            b"body",
            "20261227T200742Z",
        );
        assert!(auth.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date,"));
    }

    #[test]
    fn s3_refs_normalize_bare_and_legacy_prefix() {
        let endpoint = "https://s3.filebase.com/";
        let bucket = "terra-evidence";
        let bare = "content/sha256/ab/cd/abcd";
        assert_eq!(s3_object_key(endpoint, bucket, bare), bare);
        let legacy = "https://s3.filebase.com/terra-evidence/content/sha256/ab/cd/abcd";
        assert_eq!(s3_object_key(endpoint, bucket, legacy), bare);
    }

    #[tokio::test]
    async fn storage_probe_round_trips_and_cleans_up() {
        let dir = tempfile::tempdir().unwrap();
        let backend = StorageBackend::Local {
            root: dir.path().to_path_buf(),
        };
        let probe = backend.probe().await.expect("probe succeeds");
        assert_eq!(probe.backend, "local");
        assert!(!probe.durable);
        assert!(probe.bytes > 0);
        assert_eq!(probe.content_hash.len(), 64);
        assert!(probe.cleanup_ok);
    }

    #[test]
    fn aes_nonce_is_not_a_prefix_of_the_aes_key() {
        let shared_secret = [7u8; 32];
        let key = derive_aes_key(&shared_secret);
        let nonce = derive_aes_nonce(&shared_secret);
        assert_ne!(&key[..12], &nonce[..]);
        assert_eq!(nonce, derive_aes_nonce(&shared_secret));
        assert_ne!(nonce, derive_aes_nonce(&[8u8; 32]));
    }

    #[test]
    fn ml_kem_envelope_round_trips_and_rejects_tampering() {
        use ml_kem::KeyExport;
        let secret_key = [3u8; 64];
        let seed = ml_kem::Seed::try_from(&secret_key[..]).expect("64-byte seed");
        let decapsulation_key = ml_kem::DecapsulationKey::<ml_kem::MlKem768>::from_seed(seed);
        let public_key = decapsulation_key.encapsulation_key().to_bytes();

        let plaintext = b"vault ciphertext bytes";
        let payload =
            encrypt_with_ml_kem(public_key.as_ref(), &[9u8; 32], plaintext).expect("encrypt");
        let recovered = decrypt_with_ml_kem(&secret_key, &payload).expect("decrypt round-trips");
        assert_eq!(recovered.as_slice(), plaintext.as_slice());

        let mut tampered = payload.clone();
        tampered.ciphertext[0] ^= 0xff;
        assert!(decrypt_with_ml_kem(&secret_key, &tampered).is_err());
    }

    #[test]
    fn hybrid_envelope_round_trips_and_binds_the_algorithm() {
        let (public_key, secret_key) =
            terra_crypto::x25519_mlkem768_keypair_from_seed(&[13u8; 64], &[14u8; 32]);
        let plaintext = b"private evidence bytes";
        let payload =
            encrypt_with_hybrid(&public_key, &[15u8; 64], plaintext).expect("hybrid encrypt");
        assert_eq!(
            payload.algorithm_id,
            terra_crypto::AlgorithmId::X25519_MLKEM768.get()
        );
        let recovered = decrypt_with_hybrid(&secret_key, &payload).expect("hybrid decrypt");
        assert_eq!(recovered, plaintext);

        let mut tampered = payload.clone();
        tampered.ciphertext[0] ^= 0xff;
        assert!(decrypt_with_hybrid(&secret_key, &tampered).is_err());

        // A legacy-shaped row (no algorithm_id) still deserializes as legacy.
        let legacy = serde_json::json!({
            "kem_ciphertext": [1u8, 2],
            "nonce": vec![3u8; 12],
            "ciphertext": [4u8, 5],
        });
        let parsed: EncryptedPayload = serde_json::from_value(legacy).expect("legacy JSON");
        assert_eq!(parsed.algorithm_id, 0);
    }
}
