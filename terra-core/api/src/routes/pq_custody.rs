//! ADR-030 / Q-037: post-quantum decapsulation-key custody.
//!
//!   POST   /pq/custody/keys          register a new ML-KEM decapsulation key
//!   GET    /pq/custody/keys          list custody keys (active/rotating/revoked)
//!   GET    /pq/custody/keys/{id}     key details + audit summary
//!   POST   /pq/custody/keys/{id}/rotate  rotate: mark old key rotating, create new active
//!   POST   /pq/custody/keys/{id}/revoke  revoke a key (cannot decrypt new ciphertexts)
//!   POST   /pq/custody/decrypt       audit-log a successful decapsulation
//!
//! All mutations are authorized by the API authority (Ed25519) or a PQ
//! authority (ML-DSA-65 / SLH-DSA-SHA2-256s). Private decapsulation keys are
//! never stored here; this table tracks public keys, custody ownership, and an
//! immutable audit trail of every decapsulation.

use axum::extract::{OriginalUri, Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/keys", post(register_key).get(list_keys))
        .route("/keys/{id}", get(get_key))
        .route("/keys/{id}/rotate", post(rotate_key))
        .route("/keys/{id}/revoke", post(revoke_key))
        .route("/decrypt", post(audit_decrypt))
}

/// Q-037: register a new ML-KEM decapsulation key in custody.
///
/// The caller publishes the public encapsulation key; the private decapsulation
/// key is held by the custody service and never transmitted to this API.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RegisterKeyRequest {
    /// Human-readable key version (e.g. `pq-vault-001`).
    pub key_id: String,
    /// `1` = ML-KEM-512, `2` = ML-KEM-768, `8` = X25519MLKEM768.
    pub algorithm_id: i16,
    /// Hex-encoded public encapsulation key (1216 B for X25519MLKEM768).
    /// Secret/private key material is structurally impossible here: unknown
    /// fields are rejected and the length check only accepts public keys.
    pub public_key: String,
    /// Base58 custody operator wallet responsible for this key.
    pub owner_wallet: String,
}

#[derive(Debug, Serialize)]
pub struct RegisterKeyResponse {
    pub id: i64,
    pub key_id: String,
    pub algorithm_id: i16,
    pub public_key_digest: String,
    pub owner_wallet: String,
    pub status: String,
}

/// Q-037: list custody keys with optional status filter.
#[derive(Debug, Deserialize)]
pub struct ListKeysParams {
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct KeySummary {
    pub id: i64,
    pub key_id: String,
    pub algorithm_id: i16,
    pub public_key_digest: String,
    pub owner_wallet: String,
    pub status: String,
    pub created_at: String,
    pub rotated_at: Option<String>,
    pub revoked_at: Option<String>,
    pub decrypt_count: i64,
}

#[derive(Debug, Serialize)]
pub struct ListKeysResponse {
    pub keys: Vec<KeySummary>,
}

/// Q-037: rotate a decapsulation key.
///
/// Marks the current active key for the owner as `rotating` and creates a new
/// active key with the supplied public key. The old key can still decrypt
/// historical ciphertexts but must not be used for new encapsulations.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RotateKeyRequest {
    /// Base58 custody operator wallet (must match the current key owner).
    pub owner_wallet: String,
    /// Hex-encoded new public encapsulation key (public key only).
    pub new_public_key: String,
    /// `1` = ML-KEM-512, `2` = ML-KEM-768, `8` = X25519MLKEM768.
    #[serde(default = "default_algorithm_id")]
    pub algorithm_id: i16,
}

/// Public key length for each supported KEM algorithm id.
fn pq_public_key_len(algorithm_id: i16) -> Option<usize> {
    match algorithm_id {
        1 => Some(800),
        2 => Some(1184),
        8 => Some(1216), // X25519MLKEM768 public key = ML-KEM-768 ek || X25519 pub
        _ => None,
    }
}

fn default_algorithm_id() -> i16 {
    2
}

#[derive(Debug, Serialize)]
pub struct RotateKeyResponse {
    pub previous_key_id: String,
    pub previous_epoch: i64,
    pub new_key_id: String,
    pub new_epoch: i64,
    pub new_public_key_digest: String,
    pub status: String,
}

/// Q-037: revoke a decapsulation key.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RevokeKeyRequest {
    /// Base58 custody operator wallet.
    pub owner_wallet: String,
    /// Human-readable reason for revocation (audit trail).
    pub _reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct RevokeKeyResponse {
    pub key_id: String,
    pub status: String,
    pub revoked_at: String,
}

/// Q-037: audit-log a successful decapsulation.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AuditDecryptRequest {
    /// Custody key id used for the decapsulation.
    pub key_id: String,
    /// `1` = ML-KEM-512, `2` = ML-KEM-768, `8` = X25519MLKEM768.
    pub algorithm_id: i16,
    /// SHA-256 of the ciphertext that was decapsulated (never the plaintext).
    pub ciphertext_hash: String,
    /// Base58 wallet of the operator who performed the decapsulation.
    pub operator_wallet: String,
    /// Business purpose (e.g. `evidence_retrieval`, `audit_replay`).
    pub purpose: String,
    /// Optional operator notes.
    pub notes: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AuditDecryptResponse {
    pub key_id: String,
    pub decrypted_at: String,
    pub audit_id: i64,
}

async fn require_pq_or_api_authority(
    state: &AppState,
    auth: &SignedRequest,
    headers: &axum::http::HeaderMap,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    // Classical authority first.
    let r1 = auth.verify_authority_or_wallet(state.api_authority.0.as_ref(), None, method, path);
    if r1.is_ok() {
        return Ok(());
    }
    // PQ authority fallback (ML-DSA-65 or SLH-DSA-SHA2-256s).
    let r2 = crate::auth::verify_pq_from_headers(
        headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    );
    if r2 {
        return Ok(());
    }
    Err(AppError::unauthorized(
        "custody mutations require the API authority or a PQ authority signature",
    ))
}

/// POST /pq/custody/keys
async fn register_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: axum::http::HeaderMap,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<RegisterKeyRequest>,
) -> Result<Json<RegisterKeyResponse>, AppError> {
    require_pq_or_api_authority(&state, &auth, &headers, "POST", uri.path()).await?;
    let Some(expected_len) = pq_public_key_len(payload.algorithm_id) else {
        return Err(AppError::bad_request(
            "algorithm_id must be 1 (ML-KEM-512), 2 (ML-KEM-768) or 8 (X25519MLKEM768)",
        ));
    };
    let public_key = hex::decode(&payload.public_key)
        .map_err(|_| AppError::bad_request("public_key must be hex"))?;
    if public_key.len() != expected_len {
        return Err(AppError::bad_request(format!(
            "KEM public key must be {expected_len} bytes, got {}",
            public_key.len()
        )));
    }

    // Only one active key per owner at a time.
    let existing_active: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM pq_decapsulation_keys
         WHERE owner_wallet = $1 AND status = 'active'",
    )
    .bind(&payload.owner_wallet)
    .fetch_optional(&state.pool)
    .await?;
    if existing_active.is_some() {
        return Err(AppError::conflict(
            "an active custody key already exists for this owner; rotate first",
        ));
    }

    let digest = sha256_hex(&public_key);
    let row: (i64,) = sqlx::query_as(
        "INSERT INTO pq_decapsulation_keys
            (key_id, algorithm_id, public_key, owner_wallet, status)
         VALUES ($1, $2, $3, $4, 'active')
         RETURNING id",
    )
    .bind(&payload.key_id)
    .bind(payload.algorithm_id)
    .bind(&public_key)
    .bind(&payload.owner_wallet)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(RegisterKeyResponse {
        id: row.0,
        key_id: payload.key_id,
        algorithm_id: payload.algorithm_id,
        public_key_digest: digest,
        owner_wallet: payload.owner_wallet,
        status: "active".to_string(),
    }))
}

/// GET /pq/custody/keys
async fn list_keys(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: axum::http::HeaderMap,
    OriginalUri(uri): OriginalUri,
    Query(params): Query<ListKeysParams>,
) -> Result<Json<ListKeysResponse>, AppError> {
    require_pq_or_api_authority(&state, &auth, &headers, "GET", uri.path()).await?;
    let query = match &params.status {
        Some(status) => sqlx::query_as::<_, KeyRow>(
            "SELECT id, key_id, algorithm_id, public_key, owner_wallet, status,
                        created_at, rotated_at, revoked_at, decrypt_count
                 FROM pq_decapsulation_keys
                 WHERE status = $1
                 ORDER BY created_at DESC",
        )
        .bind(status),
        None => sqlx::query_as::<_, KeyRow>(
            "SELECT id, key_id, algorithm_id, public_key, owner_wallet, status,
                        created_at, rotated_at, revoked_at, decrypt_count
                 FROM pq_decapsulation_keys
                 ORDER BY created_at DESC",
        ),
    };
    let rows = query.fetch_all(&state.pool).await?;
    let keys = rows
        .into_iter()
        .map(|r| KeySummary {
            id: r.id,
            key_id: r.key_id,
            algorithm_id: r.algorithm_id,
            public_key_digest: sha256_hex(&r.public_key),
            owner_wallet: r.owner_wallet,
            status: r.status,
            created_at: r.created_at.to_rfc3339(),
            rotated_at: r.rotated_at.map(|t| t.to_rfc3339()),
            revoked_at: r.revoked_at.map(|t| t.to_rfc3339()),
            decrypt_count: r.decrypt_count,
        })
        .collect();
    Ok(Json(ListKeysResponse { keys }))
}

/// GET /pq/custody/keys/{id}
async fn get_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: axum::http::HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<i64>,
) -> Result<Json<KeySummary>, AppError> {
    require_pq_or_api_authority(&state, &auth, &headers, "GET", uri.path()).await?;
    let row: Option<KeyRow> = sqlx::query_as(
        "SELECT id, key_id, algorithm_id, public_key, owner_wallet, status,
                created_at, rotated_at, revoked_at, decrypt_count
         FROM pq_decapsulation_keys
         WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;
    let r = row.ok_or_else(|| AppError::not_found("custody key not found"))?;
    Ok(Json(KeySummary {
        id: r.id,
        key_id: r.key_id,
        algorithm_id: r.algorithm_id,
        public_key_digest: sha256_hex(&r.public_key),
        owner_wallet: r.owner_wallet,
        status: r.status,
        created_at: r.created_at.to_rfc3339(),
        rotated_at: r.rotated_at.map(|t| t.to_rfc3339()),
        revoked_at: r.revoked_at.map(|t| t.to_rfc3339()),
        decrypt_count: r.decrypt_count,
    }))
}

/// POST /pq/custody/keys/{id}/rotate
async fn rotate_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: axum::http::HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(key_id): Path<String>,
    Json(payload): Json<RotateKeyRequest>,
) -> Result<Json<RotateKeyResponse>, AppError> {
    require_pq_or_api_authority(&state, &auth, &headers, "POST", uri.path()).await?;
    let Some(expected_len) = pq_public_key_len(payload.algorithm_id) else {
        return Err(AppError::bad_request(
            "algorithm_id must be 1 (ML-KEM-512), 2 (ML-KEM-768) or 8 (X25519MLKEM768)",
        ));
    };
    let new_public_key = hex::decode(&payload.new_public_key)
        .map_err(|_| AppError::bad_request("new_public_key must be hex"))?;
    if new_public_key.len() != expected_len {
        return Err(AppError::bad_request(format!(
            "KEM public key must be {expected_len} bytes, got {}",
            new_public_key.len()
        )));
    }

    // Find the current active key for this key_id/owner.
    let current: Option<(i64, String, i64, Vec<u8>)> = sqlx::query_as(
        "SELECT id, key_id, decrypt_count, public_key
         FROM pq_decapsulation_keys
         WHERE key_id = $1 AND owner_wallet = $2 AND status = 'active'",
    )
    .bind(&key_id)
    .bind(&payload.owner_wallet)
    .fetch_optional(&state.pool)
    .await?;
    let Some((current_id, current_key_id, current_epoch, current_public_key)) = current else {
        return Err(AppError::not_found(
            "no active custody key for this key_id/owner",
        ));
    };

    // Reject re-registering the same bytes.
    if current_public_key == new_public_key {
        return Err(AppError::bad_request(
            "new key is identical to the current active key",
        ));
    }

    let new_epoch = current_epoch + 1;
    let new_digest = sha256_hex(&new_public_key);

    // Mark old key rotating.
    sqlx::query(
        "UPDATE pq_decapsulation_keys
         SET status = 'rotating', rotated_at = now()
         WHERE id = $1",
    )
    .bind(current_id)
    .execute(&state.pool)
    .await?;

    // Create new active key (versioned key_id + epoch suffix).
    let new_key_id = format!("{}-e{}", current_key_id, new_epoch);
    let _row: (i64,) = sqlx::query_as(
        "INSERT INTO pq_decapsulation_keys
            (key_id, algorithm_id, public_key, owner_wallet, status)
         VALUES ($1, $2, $3, $4, 'active')
          RETURNING id",
    )
    .bind(&new_key_id)
    .bind(payload.algorithm_id)
    .bind(&new_public_key)
    .bind(&payload.owner_wallet)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(RotateKeyResponse {
        previous_key_id: current_key_id,
        previous_epoch: current_epoch,
        new_key_id,
        new_epoch,
        new_public_key_digest: new_digest,
        status: "rotated".to_string(),
    }))
}

/// POST /pq/custody/keys/{id}/revoke
async fn revoke_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: axum::http::HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(key_id): Path<String>,
    Json(payload): Json<RevokeKeyRequest>,
) -> Result<Json<RevokeKeyResponse>, AppError> {
    require_pq_or_api_authority(&state, &auth, &headers, "POST", uri.path()).await?;
    let row: Option<(i64, String)> = sqlx::query_as(
        "SELECT id, status FROM pq_decapsulation_keys WHERE key_id = $1 AND owner_wallet = $2",
    )
    .bind(&key_id)
    .bind(&payload.owner_wallet)
    .fetch_optional(&state.pool)
    .await?;
    let Some((_id, status)) = row else {
        return Err(AppError::not_found("custody key not found"));
    };
    if status == "revoked" {
        return Err(AppError::bad_request("key is already revoked"));
    }

    sqlx::query(
        "UPDATE pq_decapsulation_keys
         SET status = 'revoked', revoked_at = now()
         WHERE key_id = $1 AND owner_wallet = $2",
    )
    .bind(&key_id)
    .bind(&payload.owner_wallet)
    .execute(&state.pool)
    .await?;

    let revoked_at = chrono::Utc::now().to_rfc3339();
    Ok(Json(RevokeKeyResponse {
        key_id,
        status: "revoked".to_string(),
        revoked_at,
    }))
}

/// POST /pq/custody/decrypt
async fn audit_decrypt(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: axum::http::HeaderMap,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<AuditDecryptRequest>,
) -> Result<Json<AuditDecryptResponse>, AppError> {
    require_pq_or_api_authority(&state, &auth, &headers, "POST", uri.path()).await?;
    if pq_public_key_len(payload.algorithm_id).is_none() {
        return Err(AppError::bad_request(
            "algorithm_id must be 1 (ML-KEM-512), 2 (ML-KEM-768) or 8 (X25519MLKEM768)",
        ));
    }
    let ciphertext_hash = hex::decode(&payload.ciphertext_hash)
        .map_err(|_| AppError::bad_request("ciphertext_hash must be hex"))?;
    if ciphertext_hash.len() != 32 {
        return Err(AppError::bad_request("ciphertext_hash must be 32 bytes"));
    }

    // Verify the key exists and is not revoked (revoked keys can still decrypt
    // historical ciphertexts, so we allow rotat­ing/revoked too — but not
    // unknown keys).
    let key_exists: Option<(String,)> =
        sqlx::query_as("SELECT key_id FROM pq_decapsulation_keys WHERE key_id = $1")
            .bind(&payload.key_id)
            .fetch_optional(&state.pool)
            .await?;
    if key_exists.is_none() {
        return Err(AppError::not_found("custody key not found"));
    }

    let _digest = sha256_hex(&ciphertext_hash);
    let row: (i64,) = sqlx::query_as(
        "INSERT INTO pq_decapsulation_audit
            (key_id, algorithm_id, ciphertext_hash, operator_wallet, purpose, notes)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id",
    )
    .bind(&payload.key_id)
    .bind(payload.algorithm_id)
    .bind(&ciphertext_hash)
    .bind(&payload.operator_wallet)
    .bind(&payload.purpose)
    .bind(&payload.notes)
    .fetch_one(&state.pool)
    .await?;

    // Bump decrypt counter on the key.
    sqlx::query(
        "UPDATE pq_decapsulation_keys
         SET last_decrypt_at = now(), decrypt_count = decrypt_count + 1
         WHERE key_id = $1",
    )
    .bind(&payload.key_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(AuditDecryptResponse {
        key_id: payload.key_id,
        decrypted_at: chrono::Utc::now().to_rfc3339(),
        audit_id: row.0,
    }))
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

#[derive(sqlx::FromRow)]
struct KeyRow {
    id: i64,
    key_id: String,
    algorithm_id: i16,
    public_key: Vec<u8>,
    owner_wallet: String,
    status: String,
    created_at: chrono::DateTime<chrono::Utc>,
    rotated_at: Option<chrono::DateTime<chrono::Utc>>,
    revoked_at: Option<chrono::DateTime<chrono::Utc>>,
    decrypt_count: i64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::Path;
    use axum::http::HeaderMap;
    use ed25519_dalek::{Signer, SigningKey};
    use sqlx::PgPool;

    fn test_state(pool: PgPool) -> AppState {
        crate::routes::test_support::state(pool)
    }

    fn make_auth_at(key: &SigningKey, method: &str, path: &str, timestamp: i64) -> SignedRequest {
        let digest = hex::encode([0x7au8; 32]);
        let payload = format!("{method}\n{path}\n{digest}\n{timestamp}");
        SignedRequest {
            signature: key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: digest,
        }
    }

    fn make_auth(key: &SigningKey, method: &str, path: &str) -> SignedRequest {
        make_auth_at(key, method, path, chrono::Utc::now().timestamp() + 1)
    }

    #[tokio::test]
    async fn pq_custody_register_list_get_rotate_revoke_decrypt() {
        let pool = match crate::routes::test_support::pool().await {
            Some(p) => p,
            None => return,
        };
        sqlx::migrate!().run(&pool).await.expect("run migrations");

        // Unique per test run so parallel CI executions don't collide on the
        // shared owner_wallet / cleanup pattern.
        let key_id_suffix = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
        let key_id = format!("ml-kem-512-test-{key_id_suffix}");
        let owner_wallet = format!("test-owner-{key_id_suffix}");

        // Clean up any leftover test data from prior runs (specific to this run's key_id).
        sqlx::query("DELETE FROM pq_decapsulation_audit WHERE key_id = $1")
            .bind(&key_id)
            .execute(&pool)
            .await
            .expect("clean audit prior runs");
        sqlx::query("DELETE FROM pq_decapsulation_keys WHERE key_id = $1")
            .bind(&key_id)
            .execute(&pool)
            .await
            .expect("clean keys prior runs");
        let key = SigningKey::from_bytes(&[91u8; 32]);
        let mut state = crate::routes::test_support::state(pool.clone());
        state.api_authority = crate::auth::ApiAuthority(Some(key.verifying_key()));

        let pk = hex::encode([0x42u8; 800]); // ML-KEM-512 public key
        let auth = make_auth(&key, "POST", "/api/v1/pq/custody/keys");
        let Json(reg) = register_key(
            State(state.clone()),
            auth,
            HeaderMap::new(),
            OriginalUri("/api/v1/pq/custody/keys".parse().unwrap()),
            Json(RegisterKeyRequest {
                key_id: key_id.clone(),
                algorithm_id: 1,
                public_key: pk.clone(),
                owner_wallet: owner_wallet.clone(),
            }),
        )
        .await
        .expect("register key");
        assert_eq!(reg.status, "active");
        assert_eq!(reg.algorithm_id, 1);
        assert_eq!(reg.public_key_digest, sha256_hex(&[0x42u8; 800]));

        // Cannot register a second active key for the same owner.
        let auth2 = make_auth(&key, "POST", "/api/v1/pq/custody/keys");
        let key_id_v2 = format!("ml-kem-512-test-{}", key_id_suffix + 1);
        let result = register_key(
            State(state.clone()),
            auth2,
            HeaderMap::new(),
            OriginalUri("/api/v1/pq/custody/keys".parse().unwrap()),
            Json(RegisterKeyRequest {
                key_id: key_id_v2.clone(),
                algorithm_id: 1,
                public_key: hex::encode([0x43u8; 800]),
                owner_wallet: reg.owner_wallet.clone(),
            }),
        )
        .await;
        assert!(
            result.is_err(),
            "second active key for same owner should be rejected"
        );

        // List keys.
        let auth3 = make_auth(&key, "GET", "/api/v1/pq/custody/keys");
        let Json(list) = list_keys(
            State(state.clone()),
            auth3,
            HeaderMap::new(),
            OriginalUri("/api/v1/pq/custody/keys".parse().unwrap()),
            Query(ListKeysParams { status: None }),
        )
        .await
        .expect("list keys");
        // Parallel test files may register their own unique keys in the same
        // throwaway database; assert this run's key is listed without making a
        // global row-count assumption.
        assert!(list.keys.iter().any(|k| k.key_id == key_id));

        // Get key.
        let get_path = format!("/api/v1/pq/custody/keys/{}", reg.id);
        let auth4 = make_auth(&key, "GET", &get_path);
        let Json(got) = get_key(
            State(state.clone()),
            auth4,
            HeaderMap::new(),
            OriginalUri(
                format!("/api/v1/pq/custody/keys/{}", reg.id)
                    .parse()
                    .unwrap(),
            ),
            Path(reg.id),
        )
        .await
        .expect("get key");
        assert_eq!(got.key_id, key_id);

        // Rotate to ML-KEM-768.
        let new_pk = hex::encode([0x44u8; 1184]);
        let auth5 = make_auth(
            &key,
            "POST",
            &format!("/api/v1/pq/custody/keys/{key_id}/rotate"),
        );
        let Json(rot) = rotate_key(
            State(state.clone()),
            auth5,
            HeaderMap::new(),
            OriginalUri(
                format!("/api/v1/pq/custody/keys/{}/rotate", reg.key_id)
                    .parse()
                    .unwrap(),
            ),
            Path(reg.key_id.clone()),
            Json(RotateKeyRequest {
                owner_wallet: reg.owner_wallet.clone(),
                new_public_key: new_pk.clone(),
                algorithm_id: 2,
            }),
        )
        .await
        .expect("rotate key");
        assert_eq!(rot.status, "rotated");
        assert_ne!(rot.new_public_key_digest, sha256_hex(&[0x42u8; 800]));

        // Revoke.
        let auth6 = make_auth(
            &key,
            "POST",
            &format!("/api/v1/pq/custody/keys/{key_id}/revoke"),
        );
        let Json(rev) = revoke_key(
            State(state.clone()),
            auth6,
            HeaderMap::new(),
            OriginalUri(
                format!("/api/v1/pq/custody/keys/{}/revoke", reg.key_id)
                    .parse()
                    .unwrap(),
            ),
            Path(reg.key_id.clone()),
            Json(RevokeKeyRequest {
                owner_wallet: reg.owner_wallet.clone(),
                _reason: Some("operator key compromise".to_string()),
            }),
        )
        .await
        .expect("revoke key");
        assert_eq!(rev.status, "revoked");

        // Audit a decryption.
        let ct_hash = hex::encode([0x55u8; 32]);
        let auth7 = make_auth(&key, "POST", "/api/v1/pq/custody/decrypt");
        let Json(audit) = audit_decrypt(
            State(state.clone()),
            auth7,
            HeaderMap::new(),
            OriginalUri("/api/v1/pq/custody/decrypt".parse().unwrap()),
            Json(AuditDecryptRequest {
                key_id: reg.key_id.clone(),
                algorithm_id: 1,
                ciphertext_hash: ct_hash.clone(),
                operator_wallet: reg.owner_wallet.clone(),
                purpose: "evidence_retrieval".to_string(),
                notes: None,
            }),
        )
        .await
        .expect("audit decrypt");
        assert_eq!(audit.key_id, reg.key_id);

        // Cleanup.
        sqlx::query("DELETE FROM pq_decapsulation_audit WHERE key_id = $1")
            .bind(&reg.key_id)
            .execute(&pool)
            .await
            .expect("clean audit");
        sqlx::query("DELETE FROM pq_decapsulation_keys WHERE key_id = $1")
            .bind(&reg.key_id)
            .execute(&pool)
            .await
            .expect("clean keys");
        sqlx::query("DELETE FROM pq_decapsulation_keys WHERE key_id LIKE $1")
            .bind(format!("{}-e%", reg.key_id))
            .execute(&pool)
            .await
            .expect("clean rotated keys");
    }

    #[tokio::test]
    async fn pq_custody_hybrid_public_key_only_boundary_rejects_secret_material() {
        let pool = match crate::routes::test_support::pool().await {
            Some(p) => p,
            None => return,
        };
        sqlx::migrate!().run(&pool).await.expect("run migrations");
        let suffix = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
        let key_id = format!("pq-hybrid-boundary-{suffix}");
        let owner_wallet = format!("pq-hybrid-owner-{suffix}");
        let key = SigningKey::from_bytes(&[92u8; 32]);
        let mut state = test_state(pool.clone());
        state.api_authority = crate::auth::ApiAuthority(Some(key.verifying_key()));
        let base_ts = chrono::Utc::now().timestamp();
        let mut ts_counter = 0i64;
        let mut next_auth = |method: &str, path: &str| {
            ts_counter += 1;
            make_auth_at(&key, method, path, base_ts + ts_counter)
        };

        // Boundary lock: a secret-bearing JSON body cannot deserialize into
        // custody requests (unknown fields rejected).
        let secret_hex = hex::encode([0x99u8; 96]); // 96-byte X25519MLKEM768 secret
        let with_secret = serde_json::json!({
            "key_id": key_id,
            "algorithm_id": 8,
            "public_key": secret_hex,
            "owner_wallet": owner_wallet,
            "secret_key": secret_hex,
        });
        assert!(
            serde_json::from_value::<RegisterKeyRequest>(with_secret).is_err(),
            "secret/unknown fields must not transit the custody API"
        );
        let rotate_with_secret = serde_json::json!({
            "owner_wallet": owner_wallet,
            "new_public_key": hex::encode([0x11u8; 1216]),
            "secret_key": secret_hex,
        });
        assert!(
            serde_json::from_value::<RotateKeyRequest>(rotate_with_secret).is_err(),
            "rotation accepts public keys only"
        );

        // A 96-byte secret supplied as the public key is rejected by length.
        let auth = next_auth("POST", "/api/v1/pq/custody/keys");
        let err = register_key(
            State(state.clone()),
            auth,
            HeaderMap::new(),
            OriginalUri("/api/v1/pq/custody/keys".parse().unwrap()),
            Json(RegisterKeyRequest {
                key_id: key_id.clone(),
                algorithm_id: 8,
                public_key: secret_hex.clone(),
                owner_wallet: owner_wallet.clone(),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));

        // A 1216-byte X25519MLKEM768 public key is accepted.
        let public_key = [0x66u8; 1216];
        let auth = next_auth("POST", "/api/v1/pq/custody/keys");
        let Json(reg) = register_key(
            State(state.clone()),
            auth,
            HeaderMap::new(),
            OriginalUri("/api/v1/pq/custody/keys".parse().unwrap()),
            Json(RegisterKeyRequest {
                key_id: key_id.clone(),
                algorithm_id: 8,
                public_key: hex::encode(public_key),
                owner_wallet: owner_wallet.clone(),
            }),
        )
        .await
        .expect("register hybrid public key");
        assert_eq!(reg.algorithm_id, 8);
        assert_eq!(reg.status, "active");
        assert_eq!(reg.public_key_digest, sha256_hex(&public_key));
        let response_json = serde_json::to_string(&reg).expect("serialize response");
        assert!(!response_json.contains(&secret_hex));
        assert!(!response_json.to_lowercase().contains("secret"));

        // Stored row is the public key only (no secret column exists).
        let stored: Vec<u8> =
            sqlx::query_scalar("SELECT public_key FROM pq_decapsulation_keys WHERE key_id = $1")
                .bind(&key_id)
                .fetch_one(&pool)
                .await
                .expect("read stored public key");
        assert_eq!(stored, public_key);
        assert_eq!(stored.len(), 1216);

        // Rotation to a new hybrid public key works and keeps only public keys.
        let new_public_key = [0x67u8; 1216];
        let rotate_path = format!("/api/v1/pq/custody/keys/{key_id}/rotate");
        let auth = next_auth("POST", &rotate_path);
        let Json(rot) = rotate_key(
            State(state.clone()),
            auth,
            HeaderMap::new(),
            OriginalUri(rotate_path.parse().unwrap()),
            Path(key_id.clone()),
            Json(RotateKeyRequest {
                owner_wallet: owner_wallet.clone(),
                new_public_key: hex::encode(new_public_key),
                algorithm_id: 8,
            }),
        )
        .await
        .expect("rotate hybrid public key");
        assert_eq!(rot.status, "rotated");
        assert_eq!(rot.new_public_key_digest, sha256_hex(&new_public_key));
        let rotated: Vec<u8> =
            sqlx::query_scalar("SELECT public_key FROM pq_decapsulation_keys WHERE key_id = $1")
                .bind(&rot.new_key_id)
                .fetch_one(&pool)
                .await
                .expect("read rotated public key");
        assert_eq!(rotated, new_public_key);

        // Cleanup.
        sqlx::query("DELETE FROM pq_decapsulation_audit WHERE key_id = $1")
            .bind(&key_id)
            .execute(&pool)
            .await
            .expect("clean audit");
        sqlx::query("DELETE FROM pq_decapsulation_audit WHERE key_id = $1")
            .bind(&rot.new_key_id)
            .execute(&pool)
            .await
            .expect("clean rotated audit");
        sqlx::query("DELETE FROM pq_decapsulation_keys WHERE key_id = $1")
            .bind(&key_id)
            .execute(&pool)
            .await
            .expect("clean keys");
        sqlx::query("DELETE FROM pq_decapsulation_keys WHERE key_id = $1")
            .bind(&rot.new_key_id)
            .execute(&pool)
            .await
            .expect("clean rotated keys");
    }

    #[tokio::test]
    async fn pq_custody_rejects_unauthorized() {
        let pool = match crate::routes::test_support::pool().await {
            Some(p) => p,
            None => return,
        };
        let state = test_state(pool.clone());
        // No authority configured -> fail closed.
        let auth = make_auth(
            &SigningKey::from_bytes(&[1u8; 32]),
            "POST",
            "/api/v1/pq/custody/keys",
        );
        let err = register_key(
            State(state),
            auth,
            HeaderMap::new(),
            OriginalUri("/api/v1/pq/custody/keys".parse().unwrap()),
            Json(RegisterKeyRequest {
                key_id: "x".to_string(),
                algorithm_id: 1,
                public_key: hex::encode([0u8; 800]),
                owner_wallet: "w".to_string(),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::Unauthorized(_)));
    }
}
