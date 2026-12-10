//! SLH-DSA root-of-trust checkpoints (RFC-016 Phase 3, FIPS 205).
//!
//! Terra keeps the 29,792-byte SLH-DSA-SHA2-256s signature **off-chain** and
//! off the hot path. The root key signs an epoch checkpoint over the 32-byte
//! PQ keyset root; consumers only need the root, epoch and digest. Verification
//! is explicit and fail-closed: if no SLH-DSA authority key is configured the
//! API refuses to accept a checkpoint.
//!
//! Canonical signed bytes (no ambiguity, no JSON parser in the key path):
//!
//! ```text
//! "terra.pq.root.v1\0"
//! keyset_root       32 bytes
//! keyset_epoch      u64 little-endian
//! authorizes_len    u16 little-endian (byte length)
//! authorizes        UTF-8 bytes
//! payload           canonical compact JSON (serde_json BTreeMap order)
//! ```
//!
//! The SLH-DSA external-interface context string is `terra-pq-root-v1`.

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::error::AppError;
use terra_crypto::{
    AlgorithmClass, AlgorithmId, AlgorithmRegistry, PqKeysetEntry, SlhDsaSha2_256sVerifier,
    pq_keyset_root,
};

pub const ROOT_DOMAIN: &[u8] = b"terra.pq.root.v1\0";
pub const ROOT_CONTEXT: &[u8] = b"terra-pq-root-v1";
pub const MAX_CHECKPOINT_AGE_SECS: i64 = 7 * 24 * 3600;
pub const MAX_CLOCK_SKEW_SECS: i64 = 5 * 60;

/// A root-of-trust checkpoint submitted by the offline SLH-DSA signer.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RootCheckpointSubmission {
    /// 32-byte PQ keyset Merkle root, 64 lowercase hex chars.
    pub keyset_root: String,
    pub keyset_epoch: u64,
    /// What this checkpoint authorizes (e.g. `privacy_state_epoch`).
    pub authorizes: String,
    /// Opaque, public metadata bound into the signature.
    pub payload: serde_json::Value,
    /// Unix seconds; checked for freshness and stored for audit.
    pub issued_at: i64,
    /// Hex-encoded SLH-DSA-SHA2-256S signature (59,584 hex chars).
    pub signature: String,
}

/// Build the exact bytes that the root key signs.
pub fn checkpoint_message(
    keyset_root: &[u8; 32],
    keyset_epoch: u64,
    authorizes: &str,
    payload: &serde_json::Value,
) -> Result<Vec<u8>, AppError> {
    if authorizes.is_empty() || authorizes.len() > 64 {
        return Err(AppError::bad_request(
            "authorizes must be between 1 and 64 bytes",
        ));
    }
    let canonical = serde_json::to_vec(payload)
        .map_err(|err| AppError::bad_request(format!("payload is not canonical JSON: {err}")))?;
    let mut message =
        Vec::with_capacity(ROOT_DOMAIN.len() + 32 + 8 + 2 + authorizes.len() + canonical.len());
    message.extend_from_slice(ROOT_DOMAIN);
    message.extend_from_slice(keyset_root);
    message.extend_from_slice(&keyset_epoch.to_le_bytes());
    message.extend_from_slice(&(authorizes.len() as u16).to_le_bytes());
    message.extend_from_slice(authorizes.as_bytes());
    message.extend_from_slice(&canonical);
    Ok(message)
}

fn parse_root(root_hex: &str) -> Result<[u8; 32], AppError> {
    let bytes = hex::decode(root_hex.trim())
        .map_err(|_| AppError::bad_request("keyset_root must be hex"))?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request("keyset_root must be 32 bytes"));
    }
    let mut root = [0u8; 32];
    root.copy_from_slice(&bytes);
    Ok(root)
}

/// Verify a checkpoint with the configured SLH-DSA authority key and return
/// `(message, message_digest, public_key_hex)`.
pub fn verify_checkpoint(
    authority_pubkey: Option<&Vec<u8>>,
    submission: &RootCheckpointSubmission,
    now: DateTime<Utc>,
) -> Result<(Vec<u8>, String, String), AppError> {
    let pubkey = authority_pubkey.ok_or_else(|| {
        AppError::unauthorized("SLH-DSA root-of-trust authority is not configured")
    })?;
    let root = parse_root(&submission.keyset_root)?;
    if submission.authorizes.trim().is_empty() {
        return Err(AppError::bad_request("authorizes is required"));
    }

    let issued = DateTime::<Utc>::from_timestamp(submission.issued_at, 0)
        .ok_or_else(|| AppError::bad_request("issued_at is not a valid unix timestamp"))?;
    if issued < now - Duration::seconds(MAX_CHECKPOINT_AGE_SECS) {
        return Err(AppError::unauthorized("checkpoint is older than 7 days"));
    }
    if issued > now + Duration::seconds(MAX_CLOCK_SKEW_SECS) {
        return Err(AppError::unauthorized(
            "checkpoint issued_at is in the future",
        ));
    }

    let message = checkpoint_message(
        &root,
        submission.keyset_epoch,
        submission.authorizes.trim(),
        &submission.payload,
    )?;
    let signature = hex::decode(submission.signature.trim())
        .map_err(|_| AppError::bad_request("signature must be hex"))?;

    SlhDsaSha2_256sVerifier
        .verify_with_context(pubkey, &message, ROOT_CONTEXT, &signature)
        .map_err(|err| AppError::unauthorized(format!("invalid SLH-DSA checkpoint: {err}")))?;

    let digest = hex::encode(Sha256::digest(&message));
    Ok((message, digest, hex::encode(pubkey)))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CheckpointRow {
    pub id: i64,
    pub keyset_root: String,
    pub keyset_epoch: i64,
    pub authorizes: String,
    pub payload: serde_json::Value,
    pub message_digest: String,
    pub public_key: String,
    pub algorithm: String,
    pub issued_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CheckpointSummary {
    pub id: i64,
    pub keyset_root: String,
    pub keyset_epoch: i64,
    pub authorizes: String,
    pub message_digest: String,
    pub algorithm: String,
    pub issued_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub signature_bytes: i32,
}

/// Verify and persist a checkpoint. Re-submitting the same signed message is
/// idempotent (the unique digest returns the existing row).
pub async fn submit_checkpoint(
    pool: &PgPool,
    authority_pubkey: Option<&Vec<u8>>,
    submission: &RootCheckpointSubmission,
) -> Result<CheckpointSummary, AppError> {
    let now = Utc::now();
    let (_, digest, public_key) = verify_checkpoint(authority_pubkey, submission, now)?;
    let issued = DateTime::<Utc>::from_timestamp(submission.issued_at, 0)
        .ok_or_else(|| AppError::bad_request("issued_at is not a valid unix timestamp"))?;

    let row = sqlx::query_as::<_, CheckpointSummary>(
        "INSERT INTO pq_root_checkpoints \
             (keyset_root, keyset_epoch, authorizes, payload, message_digest, \
              signature, public_key, algorithm, issued_at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'SLH-DSA-SHA2-256s', $8) \
         ON CONFLICT (message_digest) DO UPDATE SET message_digest = EXCLUDED.message_digest \
         RETURNING id, keyset_root, keyset_epoch, authorizes, message_digest, \
                   algorithm, issued_at, created_at, \
                   (length(signature) / 2)::int AS signature_bytes",
    )
    .bind(submission.keyset_root.trim().to_ascii_lowercase())
    .bind(submission.keyset_epoch as i64)
    .bind(submission.authorizes.trim())
    .bind(&submission.payload)
    .bind(&digest)
    .bind(submission.signature.trim().to_ascii_lowercase())
    .bind(&public_key)
    .bind(issued)
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn list_checkpoints(
    pool: &PgPool,
    limit: i64,
) -> Result<Vec<CheckpointSummary>, AppError> {
    let rows = sqlx::query_as::<_, CheckpointSummary>(
        "SELECT id, keyset_root, keyset_epoch, authorizes, message_digest, \
                algorithm, issued_at, created_at, \
                (length(signature) / 2)::int AS signature_bytes \
         FROM pq_root_checkpoints \
         ORDER BY keyset_epoch DESC, created_at DESC LIMIT $1",
    )
    .bind(limit.clamp(1, 200))
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn latest_checkpoint(pool: &PgPool) -> Result<Option<CheckpointSummary>, AppError> {
    let row = sqlx::query_as::<_, CheckpointSummary>(
        "SELECT id, keyset_root, keyset_epoch, authorizes, message_digest, \
                algorithm, issued_at, created_at, \
                (length(signature) / 2)::int AS signature_bytes \
         FROM pq_root_checkpoints \
         ORDER BY keyset_epoch DESC, created_at DESC LIMIT 1",
    )
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

pub async fn get_checkpoint(pool: &PgPool, id: i64) -> Result<Option<CheckpointRow>, AppError> {
    let row = sqlx::query_as::<_, CheckpointRow>(
        "SELECT id, keyset_root, keyset_epoch, authorizes, payload, \
                message_digest, public_key, algorithm, issued_at, created_at \
         FROM pq_root_checkpoints WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

#[derive(Debug, Deserialize)]
pub struct KeysetEntryInput {
    pub algorithm_id: u8,
    pub public_key_hex: String,
}

#[derive(Debug, Serialize)]
pub struct KeysetRootResponse {
    pub keyset_root: String,
    pub leaf_count: usize,
    pub algorithms: Vec<String>,
}

/// Compute the 32-byte multi-scheme PQ keyset root. This is a cheap, local
/// SHA3-256 Merkle computation: no signature, no chain write.
pub fn compute_keyset_root(entries: &[KeysetEntryInput]) -> Result<KeysetRootResponse, AppError> {
    if entries.is_empty() {
        return Err(AppError::bad_request(
            "at least one keyset entry is required",
        ));
    }
    let mut keys: Vec<Vec<u8>> = Vec::with_capacity(entries.len());
    let mut algorithms = Vec::with_capacity(entries.len());
    for entry in entries {
        let id = AlgorithmId(entry.algorithm_id);
        let descriptor = AlgorithmRegistry::descriptor(id)
            .map_err(|_| AppError::bad_request(format!("unknown algorithm id {}", id.get())))?;
        if descriptor.class != AlgorithmClass::Signature
            || descriptor.status != terra_crypto::AlgorithmStatus::Active
        {
            return Err(AppError::bad_request(format!(
                "algorithm {} is not an active signature scheme",
                descriptor.name
            )));
        }
        let key = hex::decode(entry.public_key_hex.trim())
            .map_err(|_| AppError::bad_request("public_key_hex must be hex"))?;
        if let Some(expected) = descriptor.public_key_len
            && key.len() != expected
        {
            return Err(AppError::bad_request(format!(
                "{} public key must be {} bytes, got {}",
                descriptor.name,
                expected,
                key.len()
            )));
        }
        algorithms.push(descriptor.name.to_string());
        keys.push(key);
    }
    let pairs: Vec<PqKeysetEntry<'_>> = keys
        .iter()
        .zip(entries.iter())
        .map(|(key, entry)| PqKeysetEntry {
            algorithm: AlgorithmId(entry.algorithm_id),
            public_key: key,
        })
        .collect();
    let root = pq_keyset_root(&pairs)
        .map_err(|err| AppError::bad_request(format!("keyset root failed: {err}")))?;
    Ok(KeysetRootResponse {
        keyset_root: hex::encode(root),
        leaf_count: pairs.len(),
        algorithms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use slh_dsa::signature::Keypair;

    fn submission_for(
        root: [u8; 32],
        epoch: u64,
        authorizes: &str,
        payload: serde_json::Value,
        issued_at: i64,
        key: &slh_dsa::SigningKey<slh_dsa::Sha2_256s>,
    ) -> RootCheckpointSubmission {
        let message = checkpoint_message(&root, epoch, authorizes, &payload).unwrap();
        let signature = key
            .try_sign_with_context(&message, ROOT_CONTEXT, None)
            .unwrap();
        RootCheckpointSubmission {
            keyset_root: hex::encode(root),
            keyset_epoch: epoch,
            authorizes: authorizes.to_string(),
            payload,
            issued_at,
            signature: hex::encode(signature.to_bytes()),
        }
    }

    #[test]
    fn message_is_deterministic_and_domain_separated() {
        let payload = serde_json::json!({"decision": "RESTRICTED", "version": 3});
        let a = checkpoint_message(&[7u8; 32], 42, "privacy_state_epoch", &payload).unwrap();
        let b = checkpoint_message(&[7u8; 32], 42, "privacy_state_epoch", &payload).unwrap();
        assert_eq!(a, b);
        assert!(a.starts_with(ROOT_DOMAIN));
        let other = checkpoint_message(&[8u8; 32], 42, "privacy_state_epoch", &payload).unwrap();
        assert_ne!(a, other);
    }

    #[test]
    fn rejects_empty_authorizes_and_bad_root() {
        assert!(checkpoint_message(&[0u8; 32], 1, "", &serde_json::json!({})).is_err());
        assert!(parse_root("zz").is_err());
        assert!(parse_root(&"00".repeat(31)).is_err());
    }

    #[test]
    fn verifies_a_real_slh_dsa_signature_and_rejects_tampering() {
        let key = slh_dsa::SigningKey::<slh_dsa::Sha2_256s>::new(&mut rand::rng());
        let pubkey = key.verifying_key().to_bytes().to_vec();
        let now = Utc::now();
        let payload = serde_json::json!({"privacy": "RESTRICTED", "epoch": 1});
        let mut submission = submission_for(
            [9u8; 32],
            1,
            "privacy_state_epoch",
            payload,
            now.timestamp(),
            &key,
        );

        let (_, digest, _) =
            verify_checkpoint(Some(&pubkey), &submission, now).expect("valid checkpoint");
        assert_eq!(digest.len(), 64);

        submission.payload = serde_json::json!({"privacy": "PUBLIC", "epoch": 1});
        assert!(verify_checkpoint(Some(&pubkey), &submission, now).is_err());
    }

    #[test]
    fn fails_closed_without_configured_key_and_on_stale_checkpoint() {
        let now = Utc::now();
        let dummy = |issued_at| RootCheckpointSubmission {
            keyset_root: hex::encode([1u8; 32]),
            keyset_epoch: 1,
            authorizes: "keyset_rotation".to_string(),
            payload: serde_json::json!({}),
            issued_at,
            signature: hex::encode([0u8; 29792]),
        };
        // No configured authority key: reject before touching the signature.
        assert!(verify_checkpoint(None, &dummy(now.timestamp()), now).is_err());

        // Freshness is checked before signature verification, so a dummy
        // 29,792-byte signature is enough to exercise the stale path without
        // paying for a second SLH-DSA keygen.
        let pubkey = vec![0u8; 64];
        assert!(
            verify_checkpoint(
                Some(&pubkey),
                &dummy(now.timestamp() - MAX_CHECKPOINT_AGE_SECS - 1),
                now
            )
            .is_err()
        );
    }

    #[test]
    fn keyset_root_requires_active_signature_algorithms() {
        let ml_dsa = hex::encode([1u8; 1952]);
        let response = compute_keyset_root(&[KeysetEntryInput {
            algorithm_id: AlgorithmId::ML_DSA_65.get(),
            public_key_hex: ml_dsa,
        }])
        .unwrap();
        assert_eq!(response.keyset_root.len(), 64);
        assert_eq!(response.leaf_count, 1);

        assert!(
            compute_keyset_root(&[KeysetEntryInput {
                algorithm_id: AlgorithmId::ED25519.get(),
                public_key_hex: hex::encode([0u8; 32]),
            }])
            .is_err()
        );
    }
}
