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

use terra_crypto::SignatureScheme as _;
use terra_crypto::suites::MlDsa87Verifier;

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
    /// Hex-encoded ML-DSA-87 signature over the same message (Option B).
    /// Required when `API_ROOT_ML_DSA_AUTHORITY_PUBKEY` is configured.
    #[serde(default)]
    pub ml_dsa_signature: Option<String>,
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

/// Result of verifying a root-of-trust checkpoint.
pub struct VerifiedRootCheckpoint {
    /// Canonical bytes that were signed (kept for callers that need to
    /// re-verify or publish the pre-image).
    #[allow(dead_code)]
    pub message: Vec<u8>,
    pub digest: String,
    /// SLH-DSA-SHA2-256s public key (hex).
    pub slh_dsa_public_key: String,
    /// ML-DSA-87 public key (hex) when the dual-signature path is active.
    pub ml_dsa_public_key: Option<String>,
    /// True only when both Option B signatures verified.
    pub dual_signed: bool,
}

/// Verify a checkpoint with the configured root authorities.
///
/// ADR-030 §8: the root of trust requires **both** ML-DSA-87 and
/// SLH-DSA-SHA2-256s. When an ML-DSA-87 authority is configured, a checkpoint
/// without a valid ML-DSA-87 signature is rejected; when it is not configured,
/// the legacy single-SLH-DSA path is accepted and flagged `dual_signed=false`
/// (founder ceremony still pending — see docs/book-of-intents/PHASE3_FOUNDER_CEREMONY_SCHEDULE.md).
pub fn verify_checkpoint(
    authority_pubkey: Option<&Vec<u8>>,
    ml_dsa_authority_pubkey: Option<&Vec<u8>>,
    submission: &RootCheckpointSubmission,
    now: DateTime<Utc>,
) -> Result<VerifiedRootCheckpoint, AppError> {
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

    // Option B: the same checkpoint message must also verify under ML-DSA-87.
    let (ml_dsa_public_key, dual_signed) = match ml_dsa_authority_pubkey {
        Some(ml_pubkey) => {
            let ml_signature_hex = submission.ml_dsa_signature.as_deref().ok_or_else(|| {
                AppError::unauthorized(
                    "dual root signatures are required: ML-DSA-87 signature missing",
                )
            })?;
            let ml_signature = hex::decode(ml_signature_hex.trim())
                .map_err(|_| AppError::bad_request("ml_dsa_signature must be hex"))?;
            MlDsa87Verifier
                .verify(ml_pubkey, &message, &ml_signature)
                .map_err(|err| {
                    AppError::unauthorized(format!("invalid ML-DSA-87 checkpoint: {err}"))
                })?;
            (Some(hex::encode(ml_pubkey)), true)
        }
        None => {
            if submission.ml_dsa_signature.is_some() {
                return Err(AppError::bad_request(
                    "ML-DSA-87 root authority is not configured; refusing an unverifiable signature",
                ));
            }
            (None, false)
        }
    };

    let digest = hex::encode(Sha256::digest(&message));
    Ok(VerifiedRootCheckpoint {
        message,
        digest,
        slh_dsa_public_key: hex::encode(pubkey),
        ml_dsa_public_key,
        dual_signed,
    })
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
    /// ML-DSA-87 public key when the checkpoint was dual-signed.
    pub ml_dsa_public_key: Option<String>,
    pub algorithm: String,
    /// True when both SLH-DSA and ML-DSA-87 signatures verified.
    pub dual_signed: bool,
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
    /// True when both SLH-DSA and ML-DSA-87 signatures verified (ADR-030 §8).
    pub dual_signed: bool,
    pub issued_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub signature_bytes: i32,
    pub ml_dsa_signature_bytes: Option<i32>,
}

/// Verify and persist a checkpoint. Re-submitting the same signed message is
/// idempotent (the unique digest returns the existing row).
pub async fn submit_checkpoint(
    pool: &PgPool,
    authority_pubkey: Option<&Vec<u8>>,
    ml_dsa_authority_pubkey: Option<&Vec<u8>>,
    submission: &RootCheckpointSubmission,
) -> Result<CheckpointSummary, AppError> {
    let now = Utc::now();
    let verified = verify_checkpoint(authority_pubkey, ml_dsa_authority_pubkey, submission, now)?;
    let digest = verified.digest;
    let issued = DateTime::<Utc>::from_timestamp(submission.issued_at, 0)
        .ok_or_else(|| AppError::bad_request("issued_at is not a valid unix timestamp"))?;

    let row = sqlx::query_as::<_, CheckpointSummary>(
        "INSERT INTO pq_root_checkpoints \
             (keyset_root, keyset_epoch, authorizes, payload, message_digest, \
              signature, public_key, ml_dsa_signature, ml_dsa_public_key, \
              dual_signed, algorithm, issued_at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, \
                 'SLH-DSA-SHA2-256s + ML-DSA-87 Option B', $11) \
         ON CONFLICT (message_digest) DO UPDATE SET message_digest = EXCLUDED.message_digest \
         RETURNING id, keyset_root, keyset_epoch, authorizes, message_digest, \
                   algorithm, dual_signed, issued_at, created_at, \
                   (length(signature) / 2)::int AS signature_bytes, \
                   CASE WHEN ml_dsa_signature IS NULL THEN NULL \
                        ELSE (length(ml_dsa_signature) / 2)::int END AS ml_dsa_signature_bytes",
    )
    .bind(submission.keyset_root.trim().to_ascii_lowercase())
    .bind(submission.keyset_epoch as i64)
    .bind(submission.authorizes.trim())
    .bind(&submission.payload)
    .bind(&digest)
    .bind(submission.signature.trim().to_ascii_lowercase())
    .bind(&verified.slh_dsa_public_key)
    .bind(
        submission
            .ml_dsa_signature
            .as_ref()
            .map(|sig| sig.trim().to_ascii_lowercase()),
    )
    .bind(&verified.ml_dsa_public_key)
    .bind(verified.dual_signed)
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
                algorithm, dual_signed, issued_at, created_at, \
                (length(signature) / 2)::int AS signature_bytes, \
                CASE WHEN ml_dsa_signature IS NULL THEN NULL \
                     ELSE (length(ml_dsa_signature) / 2)::int END AS ml_dsa_signature_bytes \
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
                algorithm, dual_signed, issued_at, created_at, \
                (length(signature) / 2)::int AS signature_bytes, \
                CASE WHEN ml_dsa_signature IS NULL THEN NULL \
                     ELSE (length(ml_dsa_signature) / 2)::int END AS ml_dsa_signature_bytes \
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
                message_digest, public_key, ml_dsa_public_key, algorithm, \
                dual_signed, issued_at, created_at \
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
            ml_dsa_signature: None,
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

        let ok =
            verify_checkpoint(Some(&pubkey), None, &submission, now).expect("valid checkpoint");
        assert_eq!(ok.digest.len(), 64);
        assert!(!ok.dual_signed, "legacy single-signature stays readable");

        // Option B: the same message must also verify under ML-DSA-87.
        let message = checkpoint_message(
            &[9u8; 32],
            1,
            "privacy_state_epoch",
            &serde_json::json!({"privacy": "RESTRICTED", "epoch": 1}),
        )
        .unwrap();
        let (ml_pubkey, ml_signature) =
            terra_crypto::suites::ml_dsa_87_sign_from_seed(&[77u8; 32], &message)
                .expect("ML-DSA-87 sign");
        submission.ml_dsa_signature = Some(hex::encode(&ml_signature));

        let dual = verify_checkpoint(Some(&pubkey), Some(&ml_pubkey), &submission, now)
            .expect("dual-signed checkpoint");
        assert!(dual.dual_signed);
        assert_eq!(dual.digest, ok.digest);
        assert_eq!(
            dual.ml_dsa_public_key.as_deref(),
            Some(hex::encode(&ml_pubkey).as_str())
        );

        // A dual authority requires an ML-DSA-87 signature.
        let mut missing = submission.clone();
        missing.ml_dsa_signature = None;
        assert!(verify_checkpoint(Some(&pubkey), Some(&ml_pubkey), &missing, now).is_err());

        // An ML-DSA-87 signature is rejected when no authority is configured,
        // so it can never be mistaken for a verified second signature.
        assert!(verify_checkpoint(Some(&pubkey), None, &submission, now).is_err());

        // Tampering with the payload breaks both signatures.
        submission.payload = serde_json::json!({"privacy": "PUBLIC", "epoch": 1});
        assert!(verify_checkpoint(Some(&pubkey), Some(&ml_pubkey), &submission, now).is_err());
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
            ml_dsa_signature: None,
        };
        // No configured authority key: reject before touching the signature.
        assert!(verify_checkpoint(None, None, &dummy(now.timestamp()), now).is_err());

        // Freshness is checked before signature verification, so a dummy
        // 29,792-byte signature is enough to exercise the stale path without
        // paying for a second SLH-DSA keygen.
        let pubkey = vec![0u8; 64];
        assert!(
            verify_checkpoint(
                Some(&pubkey),
                None,
                &dummy(now.timestamp() - MAX_CHECKPOINT_AGE_SECS - 1),
                now
            )
            .is_err()
        );
    }

    #[tokio::test]
    async fn stores_dual_signed_checkpoint_and_reports_it() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed dual-signature checkpoint test: DATABASE_URL is not set");
            return;
        };
        let pool = PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let key = slh_dsa::SigningKey::<slh_dsa::Sha2_256s>::new(&mut rand::rng());
        let slh_pubkey = key.verifying_key().to_bytes().to_vec();
        let mut root = [0u8; 32];
        rand::fill(&mut root);
        let payload = serde_json::json!({"privacy": "RESTRICTED", "epoch": 2});
        let mut submission = submission_for(
            root,
            2,
            "privacy_state_epoch",
            payload.clone(),
            Utc::now().timestamp(),
            &key,
        );
        let message = checkpoint_message(&root, 2, "privacy_state_epoch", &payload).unwrap();
        let (ml_pubkey, ml_signature) =
            terra_crypto::suites::ml_dsa_87_sign_from_seed(&[78u8; 32], &message)
                .expect("ML-DSA-87 sign");
        submission.ml_dsa_signature = Some(hex::encode(&ml_signature));

        let summary = submit_checkpoint(&pool, Some(&slh_pubkey), Some(&ml_pubkey), &submission)
            .await
            .expect("store dual-signed checkpoint");
        assert!(summary.dual_signed);
        assert_eq!(
            summary.ml_dsa_signature_bytes,
            Some(ml_signature.len() as i32),
            "the ML-DSA-87 signature is stored alongside the SLH-DSA one"
        );

        let stored = get_checkpoint(&pool, summary.id)
            .await
            .expect("read checkpoint")
            .expect("checkpoint exists");
        assert!(stored.dual_signed);
        assert_eq!(
            stored.ml_dsa_public_key.as_deref(),
            Some(hex::encode(&ml_pubkey).as_str())
        );

        sqlx::query("DELETE FROM pq_root_checkpoints WHERE id = $1")
            .bind(summary.id)
            .execute(&pool)
            .await
            .expect("clean up checkpoint");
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
