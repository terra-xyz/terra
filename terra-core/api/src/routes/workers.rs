//! Stage 5: Distributed providers — worker registration + job assignment.
//!
//! Endpoints:
//!   POST   /workers                          register a worker with capabilities
//!   GET    /workers                          list workers (filter by status/capability)
//!   GET    /workers/{id}                     get a worker
//!   PUT    /workers/{id}                     update worker capabilities/status (wallet-signed)
//!   POST   /workers/{id}/heartbeat           refresh worker heartbeat (wallet-signed)
//!   POST   /workers/reap-stale               mark stale workers inactive (authority-signed)
//!   GET    /workers/{id}/assignments         list jobs assigned to a worker
//!   POST   /assignments/{job_id}/complete    mark an assignment complete (worker-wallet-signed)

use axum::extract::{OriginalUri, Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    // Absolute paths (merged at the API root) so `/workers` and the
    // top-level `/assignments/{job_id}/complete` match exactly, without the
    // trailing-slash ambiguity of a nested "/" route.
    Router::new()
        .route("/workers", post(register_worker).get(list_workers))
        .route("/workers/{id}", get(get_worker).put(update_worker))
        .route("/workers/{id}/heartbeat", post(heartbeat_worker))
        .route("/workers/reap-stale", post(reap_stale_workers))
        .route("/workers/{id}/assignments", get(list_worker_assignments))
        .route("/assignments/{job_id}/complete", post(complete_assignment))
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct WorkerRow {
    pub id: Uuid,
    pub worker_id: String,
    pub wallet_address: String,
    pub capabilities: serde_json::Value,
    pub status: String,
    pub last_heartbeat_at: chrono::DateTime<chrono::Utc>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Deserialize)]
pub struct RegisterWorkerRequest {
    pub worker_id: String,
    pub wallet_address: String,
    pub capabilities: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateWorkerRequest {
    pub capabilities: Option<serde_json::Value>,
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ListWorkersParams {
    pub status: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    50
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AssignmentRow {
    pub id: Uuid,
    pub job_id: String,
    pub worker_id: String,
    pub assigned_at: chrono::DateTime<chrono::Utc>,
    pub completed_at: Option<chrono::DateTime<chrono::Utc>>,
    pub result_uri: Option<String>,
    pub resource_receipt: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct CompleteAssignmentRequest {
    pub result_uri: Option<String>,
    pub resource_receipt: Option<serde_json::Value>,
}

// Validate a resource usage receipt: must be a JSON object with numeric,
// non-negative values for cpu_seconds, gpu_seconds, storage_mb, bandwidth_mb.
fn validate_resource_receipt(receipt: &serde_json::Value) -> Result<(), AppError> {
    let obj = receipt
        .as_object()
        .ok_or_else(|| AppError::bad_request("resource_receipt must be a JSON object"))?;
    let allowed_keys = [
        "cpu_seconds",
        "gpu_seconds",
        "storage_mb",
        "bandwidth_mb",
        "energy_wh",
    ];
    for (key, value) in obj {
        if !allowed_keys.contains(&key.as_str()) {
            return Err(AppError::bad_request(format!(
                "resource_receipt contains unknown key: {key}"
            )));
        }
        let num = value.as_f64().ok_or_else(|| {
            AppError::bad_request(format!("resource_receipt.{key} must be a number"))
        })?;
        if num < 0.0 {
            return Err(AppError::bad_request(format!(
                "resource_receipt.{key} must be non-negative"
            )));
        }
    }
    Ok(())
}

/// Authorize a worker mutation: either the registered worker wallet signs the
/// request, or the API authority (Ed25519 or PQ) signs it as an operator.
fn authorize_worker_or_authority(
    state: &AppState,
    auth: &SignedRequest,
    headers: &HeaderMap,
    method: &str,
    path: &str,
    worker_wallet: &str,
) -> Result<(), AppError> {
    crate::auth::verify_authority_or_any_wallet_or_pq(
        auth,
        headers,
        state.api_authority.0.as_ref(),
        &[worker_wallet],
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    )
    .map_err(|_| {
        AppError::unauthorized(
            "signature does not match the registered worker wallet, the API authority, or the PQ authority",
        )
    })
}

// ---------------------------------------------------------------------------
// POST /workers
// ---------------------------------------------------------------------------

pub async fn register_worker(
    State(state): State<AppState>,
    OriginalUri(uri): OriginalUri,
    auth: SignedRequest,
    Json(req): Json<RegisterWorkerRequest>,
) -> Result<(axum::http::StatusCode, Json<WorkerRow>), AppError> {
    // Registration must be signed by the wallet being registered: the wallet
    // signature is the only proof that the caller controls that address.
    auth.verify_wallet(&req.wallet_address, "POST", uri.path())
        .map_err(|_| {
            AppError::unauthorized("worker registration must be signed by the worker wallet")
        })?;

    let capabilities = req.capabilities.unwrap_or(serde_json::json!({}));
    let row = sqlx::query_as::<_, WorkerRow>(
        r#"
        INSERT INTO worker_registrations (worker_id, wallet_address, capabilities)
        VALUES ($1, $2, $3)
        ON CONFLICT (worker_id) DO UPDATE SET
            capabilities = EXCLUDED.capabilities,
            status = 'active',
            last_heartbeat_at = now(),
            updated_at = now()
        WHERE worker_registrations.wallet_address = EXCLUDED.wallet_address
        RETURNING id, worker_id, wallet_address, capabilities, status,
                  last_heartbeat_at, created_at, updated_at
        "#,
    )
    .bind(&req.worker_id)
    .bind(&req.wallet_address)
    .bind(&capabilities)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("register worker failed: {e}")))?
    .ok_or_else(|| {
        AppError::conflict(format!(
            "worker_id '{}' is already registered to a different wallet",
            req.worker_id
        ))
    })?;

    Ok((axum::http::StatusCode::CREATED, Json(row)))
}

// ---------------------------------------------------------------------------
// GET /workers
// ---------------------------------------------------------------------------

const WORKERS_SELECT: &str = "SELECT id, worker_id, wallet_address, capabilities, \
    status, last_heartbeat_at, created_at, updated_at FROM worker_registrations";

pub async fn list_workers(
    State(state): State<AppState>,
    Query(params): Query<ListWorkersParams>,
) -> Result<Json<Vec<WorkerRow>>, AppError> {
    let limit = params.limit.min(500);
    let rows: Vec<WorkerRow> = match &params.status {
        Some(s) => sqlx::query_as::<_, WorkerRow>(
            format!("{WORKERS_SELECT} WHERE status = $1 ORDER BY last_heartbeat_at DESC LIMIT $2")
                .as_str(),
        )
        .bind(s)
        .bind(limit as i64)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?,
        None => sqlx::query_as::<_, WorkerRow>(
            format!("{WORKERS_SELECT} ORDER BY last_heartbeat_at DESC LIMIT $1").as_str(),
        )
        .bind(limit as i64)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?,
    };

    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// GET /workers/{id}
// ---------------------------------------------------------------------------

const WORKER_SELECT: &str = "SELECT id, worker_id, wallet_address, capabilities, \
    status, last_heartbeat_at, created_at, updated_at FROM worker_registrations \
    WHERE id = $1";

pub async fn get_worker(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<WorkerRow>, AppError> {
    let row = sqlx::query_as::<_, WorkerRow>(WORKER_SELECT)
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?
        .ok_or_else(|| AppError::not_found(format!("worker {id} not found")))?;

    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// PUT /workers/{id}
// ---------------------------------------------------------------------------

pub async fn update_worker(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateWorkerRequest>,
) -> Result<Json<WorkerRow>, AppError> {
    let wallet: Option<String> =
        sqlx::query_scalar("SELECT wallet_address FROM worker_registrations WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("worker lookup failed: {e}")))?;
    let wallet = wallet.ok_or_else(|| AppError::not_found(format!("worker {id} not found")))?;
    authorize_worker_or_authority(&state, &auth, &headers, "PUT", uri.path(), &wallet)?;

    let capabilities = req.capabilities.unwrap_or(serde_json::json!({}));
    let status = req.status.unwrap_or_else(|| "active".to_string());
    if !matches!(status.as_str(), "active" | "inactive" | "drained") {
        return Err(AppError::bad_request(
            "status must be active, inactive, or drained",
        ));
    }

    let row = sqlx::query_as::<_, WorkerRow>(
        r#"
        UPDATE worker_registrations
        SET capabilities = $2, status = $3, updated_at = now()
        WHERE id = $1
        RETURNING id, worker_id, wallet_address, capabilities, status,
                  last_heartbeat_at, created_at, updated_at
        "#,
    )
    .bind(id)
    .bind(&capabilities)
    .bind(&status)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("update worker failed: {e}")))?
    .ok_or_else(|| AppError::not_found(format!("worker {id} not found")))?;

    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// POST /workers/{id}/heartbeat
// ---------------------------------------------------------------------------

pub async fn heartbeat_worker(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
) -> Result<Json<WorkerRow>, AppError> {
    let wallet: Option<String> =
        sqlx::query_scalar("SELECT wallet_address FROM worker_registrations WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("worker lookup failed: {e}")))?;
    let wallet = wallet.ok_or_else(|| AppError::not_found(format!("worker {id} not found")))?;
    authorize_worker_or_authority(&state, &auth, &headers, "POST", uri.path(), &wallet)?;

    let row = sqlx::query_as::<_, WorkerRow>(
        r#"
        UPDATE worker_registrations
        SET last_heartbeat_at = now(), updated_at = now()
        WHERE id = $1
        RETURNING id, worker_id, wallet_address, capabilities, status,
                  last_heartbeat_at, created_at, updated_at
        "#,
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("heartbeat failed: {e}")))?
    .ok_or_else(|| AppError::not_found(format!("worker {id} not found")))?;

    Ok(Json(row))
}

/// Mark workers as inactive if they have not heartbeated within the staleness
/// window (default 30 minutes). Called from the lease path so that stale
/// workers do not keep being considered for new jobs.
pub async fn reap_stale_workers(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Query(params): Query<StaleWorkerParams>,
) -> Result<Json<serde_json::Value>, AppError> {
    let method = "POST";
    let path = uri.path();
    crate::auth::verify_authority_or_any_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        &[],
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    )
    .map_err(|_| {
        AppError::unauthorized("signature does not match the API authority or the PQ authority")
    })?;
    let stale_minutes: i64 = params.minutes.unwrap_or(30);
    let result = sqlx::query(
        r#"
        UPDATE worker_registrations
        SET status = 'inactive', updated_at = now()
        WHERE status = 'active'
          AND last_heartbeat_at < now() - make_interval(secs => $1::double precision)
        "#,
    )
    .bind(stale_minutes as f64)
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("reap stale workers failed: {e}")))?;

    Ok(Json(serde_json::json!({
        "marked_inactive": result.rows_affected()
    })))
}

#[derive(Debug, Deserialize)]
pub struct StaleWorkerParams {
    pub minutes: Option<i64>,
}

// ---------------------------------------------------------------------------
// GET /workers/{id}/assignments
// ---------------------------------------------------------------------------

const ASSIGNMENTS_SELECT: &str = "SELECT id, job_id, worker_id, assigned_at, \
    completed_at, result_uri, resource_receipt FROM job_assignments";

pub async fn list_worker_assignments(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<AssignmentRow>>, AppError> {
    // `job_assignments.worker_id` records the worker wallet claimed by the
    // lease path; resolve the registration UUID to both its wallet and slug so
    // either identifier matches existing assignments.
    let registration: Option<(String, String)> =
        sqlx::query_as("SELECT wallet_address, worker_id FROM worker_registrations WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("worker lookup failed: {e}")))?;
    let (wallet, slug) =
        registration.ok_or_else(|| AppError::not_found(format!("worker {id} not found")))?;

    let rows = sqlx::query_as::<_, AssignmentRow>(&format!(
        "{ASSIGNMENTS_SELECT} WHERE worker_id = $1 OR worker_id = $2 \
         ORDER BY assigned_at DESC"
    ))
    .bind(&wallet)
    .bind(&slug)
    .fetch_all(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query failed: {e}")))?;

    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// POST /assignments/{job_id}/complete
// ---------------------------------------------------------------------------

pub async fn complete_assignment(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(job_id): Path<String>,
    Json(req): Json<CompleteAssignmentRequest>,
) -> Result<Json<AssignmentRow>, AppError> {
    let assignment_worker: Option<String> =
        sqlx::query_scalar("SELECT worker_id FROM job_assignments WHERE job_id = $1 LIMIT 1")
            .bind(&job_id)
            .fetch_optional(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("assignment lookup failed: {e}")))?;
    let assignment_worker = assignment_worker
        .ok_or_else(|| AppError::not_found(format!("assignment for job {job_id} not found")))?;

    // Resolve a registered account when the assignment carries a worker slug;
    // lease-created assignments already carry the wallet address directly.
    let registered_wallet: Option<String> = sqlx::query_scalar(
        "SELECT wallet_address FROM worker_registrations \
         WHERE wallet_address = $1 OR worker_id = $1 LIMIT 1",
    )
    .bind(&assignment_worker)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("worker lookup failed: {e}")))?;
    let authorized_wallet = registered_wallet.as_deref().unwrap_or(&assignment_worker);

    authorize_worker_or_authority(
        &state,
        &auth,
        &headers,
        "POST",
        uri.path(),
        authorized_wallet,
    )?;

    // Validate the resource receipt if one was provided, before writing.
    if let Some(ref receipt) = req.resource_receipt {
        validate_resource_receipt(receipt)?;
    }

    let row = sqlx::query_as::<_, AssignmentRow>(
        r#"
        UPDATE job_assignments
        SET completed_at = now(), result_uri = $3, resource_receipt = $4
        WHERE job_id = $1 AND worker_id = $2
        RETURNING id, job_id, worker_id, assigned_at, completed_at,
                  result_uri, resource_receipt
        "#,
    )
    .bind(&job_id)
    .bind(&assignment_worker)
    .bind(&req.result_uri)
    .bind(&req.resource_receipt)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("complete assignment failed: {e}")))?
    .ok_or_else(|| AppError::not_found(format!("assignment for job {job_id} not found")))?;

    Ok(Json(row))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Json;
    use axum::http::Uri;
    use ed25519_dalek::{Signer, SigningKey};
    use sha2::{Digest, Sha256};
    use std::sync::Arc;

    async fn test_state() -> Option<(AppState, tempfile::TempDir)> {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed worker test: DATABASE_URL is not set");
            return None;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool,
            geo: None,
            api_authority: crate::auth::ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(crate::storage::StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };
        Some((state, dir))
    }

    fn test_wallet() -> (SigningKey, String) {
        let mut seed = [0u8; 32];
        seed[..16].copy_from_slice(Uuid::new_v4().as_bytes());
        seed[16..].copy_from_slice(Uuid::new_v4().as_bytes());
        let key = SigningKey::from_bytes(&seed);
        let wallet = bs58::encode(key.verifying_key().to_bytes()).into_string();
        (key, wallet)
    }

    fn original_uri(path: &str) -> OriginalUri {
        OriginalUri(Uri::try_from(path).expect("valid path URI"))
    }

    fn signed_request(key: &SigningKey, method: &str, path: &str, body: &str) -> SignedRequest {
        let body_hash_hex = hex::encode(Sha256::digest(body.as_bytes()));
        let timestamp = chrono::Utc::now().timestamp();
        let payload = format!("{method}\n{path}\n{body_hash_hex}\n{timestamp}");
        let signature = key.sign(payload.as_bytes());
        SignedRequest {
            signature,
            timestamp,
            body_hash_hex,
        }
    }

    #[tokio::test]
    async fn reregister_with_same_wallet_preserves_identity_and_updates_capabilities() {
        let Some((state, _dir)) = test_state().await else {
            return;
        };
        let worker_id = format!("worker-rereg-same-{}", Uuid::new_v4());
        let (key, wallet) = test_wallet();
        let path = "/api/v1/workers";

        let first = register_worker(
            State(state.clone()),
            original_uri(path),
            signed_request(&key, "POST", path, &format!("{worker_id}:first")),
            Json(RegisterWorkerRequest {
                worker_id: worker_id.clone(),
                wallet_address: wallet.clone(),
                capabilities: Some(serde_json::json!({ "gpu": false })),
            }),
        )
        .await
        .expect("initial registration")
        .1
        .0;

        let second = register_worker(
            State(state.clone()),
            original_uri(path),
            signed_request(&key, "POST", path, &format!("{worker_id}:second")),
            Json(RegisterWorkerRequest {
                worker_id: worker_id.clone(),
                wallet_address: wallet.clone(),
                capabilities: Some(serde_json::json!({ "gpu": true })),
            }),
        )
        .await
        .expect("same-wallet re-registration")
        .1
        .0;

        assert_eq!(first.id, second.id, "same worker row must be updated");
        assert_eq!(second.wallet_address, wallet);
        assert_eq!(second.capabilities, serde_json::json!({ "gpu": true }));
        assert_eq!(second.status, "active");

        sqlx::query("DELETE FROM worker_registrations WHERE worker_id = $1")
            .bind(&worker_id)
            .execute(&state.pool)
            .await
            .expect("clean up worker");
    }

    #[tokio::test]
    async fn reregister_with_different_wallet_is_rejected_and_original_wallet_preserved() {
        let Some((state, _dir)) = test_state().await else {
            return;
        };
        let worker_id = format!("worker-rereg-conflict-{}", Uuid::new_v4());
        let (original_key, original_wallet) = test_wallet();
        let (attacker_key, attacker_wallet) = test_wallet();
        let path = "/api/v1/workers";

        let original = register_worker(
            State(state.clone()),
            original_uri(path),
            signed_request(&original_key, "POST", path, &format!("{worker_id}:orig")),
            Json(RegisterWorkerRequest {
                worker_id: worker_id.clone(),
                wallet_address: original_wallet.clone(),
                capabilities: Some(serde_json::json!({ "gpu": false })),
            }),
        )
        .await
        .expect("initial registration")
        .1
        .0;

        let err = register_worker(
            State(state.clone()),
            original_uri(path),
            signed_request(&attacker_key, "POST", path, &format!("{worker_id}:attack")),
            Json(RegisterWorkerRequest {
                worker_id: worker_id.clone(),
                wallet_address: attacker_wallet.clone(),
                capabilities: Some(serde_json::json!({ "gpu": true, "pwned": true })),
            }),
        )
        .await
        .expect_err("conflicting-wallet re-registration must be rejected");

        assert!(
            matches!(err, AppError::Conflict(_)),
            "expected 409 conflict, got {err:?}"
        );

        let stored: WorkerRow = sqlx::query_as(
            "SELECT id, worker_id, wallet_address, capabilities, status, \
             last_heartbeat_at, created_at, updated_at \
             FROM worker_registrations WHERE worker_id = $1",
        )
        .bind(&worker_id)
        .fetch_one(&state.pool)
        .await
        .expect("read original worker");
        assert_eq!(stored.id, original.id);
        assert_eq!(stored.wallet_address, original_wallet);
        assert_eq!(stored.capabilities, serde_json::json!({ "gpu": false }));
        assert_eq!(stored.status, "active");

        sqlx::query("DELETE FROM worker_registrations WHERE worker_id = $1")
            .bind(&worker_id)
            .execute(&state.pool)
            .await
            .expect("clean up worker");
    }

    #[tokio::test]
    async fn register_worker_requires_signature_from_claimed_wallet() {
        let Some((state, _dir)) = test_state().await else {
            return;
        };
        let worker_id = format!("worker-reg-auth-{}", Uuid::new_v4());
        let (_claimed_key, claimed_wallet) = test_wallet();
        let (other_key, _other_wallet) = test_wallet();
        let path = "/api/v1/workers";

        let err = register_worker(
            State(state.clone()),
            original_uri(path),
            signed_request(&other_key, "POST", path, &worker_id),
            Json(RegisterWorkerRequest {
                worker_id: worker_id.clone(),
                wallet_address: claimed_wallet,
                capabilities: None,
            }),
        )
        .await
        .expect_err("signature from a different wallet must be rejected");
        assert!(
            matches!(err, AppError::Unauthorized(_)),
            "expected 401, got {err:?}"
        );

        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM worker_registrations WHERE worker_id = $1)",
        )
        .bind(&worker_id)
        .fetch_one(&state.pool)
        .await
        .expect("check worker row");
        assert!(!exists, "rejected registration must not write a row");
    }

    #[tokio::test]
    async fn heartbeat_and_update_require_registered_worker_wallet() {
        let Some((state, _dir)) = test_state().await else {
            return;
        };
        let worker_id = format!("worker-mut-auth-{}", Uuid::new_v4());
        let (key, wallet) = test_wallet();
        let (attacker_key, _) = test_wallet();
        let register_path = "/api/v1/workers";

        let worker = register_worker(
            State(state.clone()),
            original_uri(register_path),
            signed_request(&key, "POST", register_path, &worker_id),
            Json(RegisterWorkerRequest {
                worker_id: worker_id.clone(),
                wallet_address: wallet.clone(),
                capabilities: Some(serde_json::json!({ "gpu": false })),
            }),
        )
        .await
        .expect("register worker")
        .1
        .0;

        let heartbeat_path = format!("/api/v1/workers/{}/heartbeat", worker.id);
        let err = heartbeat_worker(
            State(state.clone()),
            signed_request(&attacker_key, "POST", &heartbeat_path, ""),
            HeaderMap::new(),
            original_uri(&heartbeat_path),
            Path(worker.id),
        )
        .await
        .expect_err("wrong-wallet heartbeat must be rejected");
        assert!(matches!(err, AppError::Unauthorized(_)), "got {err:?}");

        let beat = heartbeat_worker(
            State(state.clone()),
            signed_request(&key, "POST", &heartbeat_path, ""),
            HeaderMap::new(),
            original_uri(&heartbeat_path),
            Path(worker.id),
        )
        .await
        .expect("owner-wallet heartbeat");
        assert_eq!(beat.0.id, worker.id);

        let update_path = format!("/api/v1/workers/{}", worker.id);
        let err = update_worker(
            State(state.clone()),
            signed_request(&attacker_key, "PUT", &update_path, "attack"),
            HeaderMap::new(),
            original_uri(&update_path),
            Path(worker.id),
            Json(UpdateWorkerRequest {
                capabilities: Some(serde_json::json!({ "gpu": true })),
                status: Some("drained".into()),
            }),
        )
        .await
        .expect_err("wrong-wallet update must be rejected");
        assert!(matches!(err, AppError::Unauthorized(_)), "got {err:?}");

        let updated = update_worker(
            State(state.clone()),
            signed_request(&key, "PUT", &update_path, "owner-update"),
            HeaderMap::new(),
            original_uri(&update_path),
            Path(worker.id),
            Json(UpdateWorkerRequest {
                capabilities: Some(serde_json::json!({ "gpu": true })),
                status: Some("drained".into()),
            }),
        )
        .await
        .expect("owner-wallet update");
        assert_eq!(updated.0.status, "drained");
        assert_eq!(updated.0.capabilities, serde_json::json!({ "gpu": true }));

        sqlx::query("DELETE FROM worker_registrations WHERE worker_id = $1")
            .bind(&worker_id)
            .execute(&state.pool)
            .await
            .expect("clean up worker");
    }

    #[tokio::test]
    async fn worker_assignments_resolve_wallet_and_complete_only_with_worker_signature() {
        let Some((state, _dir)) = test_state().await else {
            return;
        };
        let worker_id_slug = format!("worker-assign-{}", Uuid::new_v4());
        let job_id = format!("job-assign-{}", Uuid::new_v4());
        let extra_job_id = format!("job-assign-extra-{}", Uuid::new_v4());
        let (key, wallet) = test_wallet();
        let (attacker_key, _) = test_wallet();
        let register_path = "/api/v1/workers";

        let worker = register_worker(
            State(state.clone()),
            original_uri(register_path),
            signed_request(&key, "POST", register_path, &worker_id_slug),
            Json(RegisterWorkerRequest {
                worker_id: worker_id_slug.clone(),
                wallet_address: wallet.clone(),
                capabilities: None,
            }),
        )
        .await
        .expect("register worker")
        .1
        .0;

        for (job, owner) in [(&job_id, &wallet), (&extra_job_id, &worker_id_slug)] {
            sqlx::query("INSERT INTO job_assignments (job_id, worker_id) VALUES ($1, $2)")
                .bind(job)
                .bind(owner)
                .execute(&state.pool)
                .await
                .expect("insert assignment");
        }

        let listed = list_worker_assignments(State(state.clone()), Path(worker.id))
            .await
            .expect("list assignments")
            .0;
        let listed_jobs: Vec<&str> = listed.iter().map(|row| row.job_id.as_str()).collect();
        assert!(listed_jobs.contains(&job_id.as_str()));
        assert!(listed_jobs.contains(&extra_job_id.as_str()));

        let complete_path = format!("/api/v1/assignments/{job_id}/complete");
        let err = complete_assignment(
            State(state.clone()),
            signed_request(&attacker_key, "POST", &complete_path, "attack"),
            HeaderMap::new(),
            original_uri(&complete_path),
            Path(job_id.clone()),
            Json(CompleteAssignmentRequest {
                result_uri: Some("sha256:abc".into()),
                resource_receipt: Some(serde_json::json!({ "cpu_seconds": 12 })),
            }),
        )
        .await
        .expect_err("wrong-wallet completion must be rejected");
        assert!(matches!(err, AppError::Unauthorized(_)), "got {err:?}");

        let completed = complete_assignment(
            State(state.clone()),
            signed_request(&key, "POST", &complete_path, "complete"),
            HeaderMap::new(),
            original_uri(&complete_path),
            Path(job_id.clone()),
            Json(CompleteAssignmentRequest {
                result_uri: Some("sha256:abc".into()),
                resource_receipt: Some(serde_json::json!({ "cpu_seconds": 12 })),
            }),
        )
        .await
        .expect("assigned-wallet completion")
        .0;
        assert!(completed.completed_at.is_some());
        assert_eq!(completed.result_uri.as_deref(), Some("sha256:abc"));

        sqlx::query("DELETE FROM job_assignments WHERE job_id = ANY($1)")
            .bind(&[job_id, extra_job_id][..])
            .execute(&state.pool)
            .await
            .expect("clean up assignments");
        sqlx::query("DELETE FROM worker_registrations WHERE worker_id = $1")
            .bind(&worker_id_slug)
            .execute(&state.pool)
            .await
            .expect("clean up worker");
    }

    #[tokio::test]
    async fn worker_routes_mount_at_documented_paths_with_canonical_signatures() {
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use base64::Engine as _;
        use tower::ServiceExt;

        let Some((state, _dir)) = test_state().await else {
            return;
        };
        let (key, wallet) = test_wallet();
        let worker_id = format!("worker-route-{}", Uuid::new_v4());
        let job_id = format!("job-route-{}", Uuid::new_v4());

        let router_request = |method: &str, path: &str, body: String| {
            let body_hash = hex::encode(Sha256::digest(body.as_bytes()));
            let timestamp = chrono::Utc::now().timestamp();
            let payload = format!("{method}\n{path}\n{body_hash}\n{timestamp}");
            let signature = base64::engine::general_purpose::STANDARD
                .encode(key.sign(payload.as_bytes()).to_bytes());
            Request::builder()
                .method(method)
                .uri(path)
                .header("content-type", "application/json")
                .header("authorization", format!("Signature {signature}"))
                .header("x-timestamp", timestamp.to_string())
                .header("x-body-hash", body_hash)
                .body(Body::from(body))
                .expect("build signed request")
        };

        let app = axum::Router::new()
            .nest("/api/v1", crate::routes::router())
            .with_state(state.clone());

        let register_body = serde_json::json!({
            "worker_id": worker_id,
            "wallet_address": wallet,
            "capabilities": { "gpu": true }
        })
        .to_string();
        let resp = app
            .clone()
            .oneshot(router_request("POST", "/api/v1/workers", register_body))
            .await
            .expect("register through router");
        assert_eq!(
            resp.status(),
            StatusCode::CREATED,
            "POST /api/v1/workers must mount at the documented path"
        );

        sqlx::query("INSERT INTO job_assignments (job_id, worker_id) VALUES ($1, $2)")
            .bind(&job_id)
            .bind(&wallet)
            .execute(&state.pool)
            .await
            .expect("insert assignment");

        let complete_body = serde_json::json!({
            "result_uri": "sha256:route",
            "resource_receipt": { "cpu_seconds": 5 }
        })
        .to_string();
        let complete_path = format!("/api/v1/assignments/{job_id}/complete");
        let resp = app
            .oneshot(router_request("POST", &complete_path, complete_body))
            .await
            .expect("complete through router");
        assert_eq!(
            resp.status(),
            StatusCode::OK,
            "POST /api/v1/assignments/{{job_id}}/complete must be top-level"
        );

        sqlx::query("DELETE FROM job_assignments WHERE job_id = $1")
            .bind(&job_id)
            .execute(&state.pool)
            .await
            .expect("clean up assignment");
        sqlx::query("DELETE FROM worker_registrations WHERE worker_id = $1")
            .bind(&worker_id)
            .execute(&state.pool)
            .await
            .expect("clean up worker");
    }
}
