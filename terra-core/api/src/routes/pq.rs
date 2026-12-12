//! SLH-DSA root-of-trust API (RFC-016 Phase 3).
//!
//!   POST /pq/root/checkpoints         verify + store an SLH-DSA checkpoint
//!   GET  /pq/root/checkpoints         list checkpoints (newest epoch first)
//!   GET  /pq/root/checkpoints/latest  latest checkpoint summary
//!   GET  /pq/root/checkpoints/{id}    full checkpoint (includes signature)
//!   GET  /pq/root/status              configured root key + latest summary
//!   POST /pq/root/keyset              compute the 32-byte PQ keyset root
//!
//! Checkpoints are authorized by the checkpoint body signature itself. No
//! Ed25519/PQ request header is accepted as a substitute for the SLH-DSA root
//! signature: the root key is the trust anchor.

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

use crate::error::AppError;
use crate::pq_root::{
    CheckpointRow, CheckpointSummary, KeysetEntryInput, KeysetRootResponse,
    RootCheckpointSubmission,
};
use crate::state::AppState;
use terra_crypto::{AlgorithmId, AlgorithmRegistry};

/// Global rate limit on checkpoint submission (expensive SLH-DSA verify).
static PQ_SUBMIT_TIMES: Lazy<Mutex<Vec<i64>>> = Lazy::new(|| Mutex::new(Vec::new()));

/// Maximum checkpoint submissions per 60-second window.
const PQ_SUBMIT_RATE_LIMIT_MAX: usize = 5;

fn rate_limit_allows(times: &mut Vec<i64>, now: i64) -> bool {
    times.retain(|&t| now - t < 60);
    if times.len() >= PQ_SUBMIT_RATE_LIMIT_MAX {
        return false;
    }
    times.push(now);
    true
}

fn check_pq_submit_rate_limit() -> bool {
    let now = chrono::Utc::now().timestamp();
    let mut times = PQ_SUBMIT_TIMES.lock().unwrap_or_else(|e| e.into_inner());
    rate_limit_allows(&mut times, now)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/root/checkpoints", post(submit).get(list))
        .route("/root/checkpoints/latest", get(latest))
        .route("/root/checkpoints/{id}", get(get_one))
        .route("/root/status", get(status))
        .route("/root/keyset", post(keyset_root))
}

#[derive(Debug, Serialize)]
pub struct SubmitResponse {
    pub accepted: bool,
    pub checkpoint: CheckpointSummary,
    /// The signed bytes digest; safe to publish and cheap to compare.
    pub message_digest: String,
}

async fn submit(
    State(state): State<AppState>,
    Json(submission): Json<RootCheckpointSubmission>,
) -> Result<(axum::http::StatusCode, Json<SubmitResponse>), AppError> {
    if !check_pq_submit_rate_limit() {
        return Err(AppError::too_many_requests(
            "checkpoint submission rate limit exceeded",
        ));
    }
    let checkpoint = crate::pq_root::submit_checkpoint(
        &state.pool,
        state.api_slh_dsa_authority.as_ref(),
        &submission,
    )
    .await?;
    let digest = checkpoint.message_digest.clone();
    Ok((
        axum::http::StatusCode::CREATED,
        Json(SubmitResponse {
            accepted: true,
            checkpoint,
            message_digest: digest,
        }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct ListParams {
    #[serde(default = "default_limit")]
    pub limit: i64,
}

fn default_limit() -> i64 {
    50
}

async fn list(
    State(state): State<AppState>,
    Query(params): Query<ListParams>,
) -> Result<Json<Vec<CheckpointSummary>>, AppError> {
    Ok(Json(
        crate::pq_root::list_checkpoints(&state.pool, params.limit).await?,
    ))
}

async fn latest(
    State(state): State<AppState>,
) -> Result<Json<Option<CheckpointSummary>>, AppError> {
    Ok(Json(crate::pq_root::latest_checkpoint(&state.pool).await?))
}

async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<CheckpointRow>, AppError> {
    crate::pq_root::get_checkpoint(&state.pool, id)
        .await?
        .map(Json)
        .ok_or_else(|| AppError::not_found("root-of-trust checkpoint not found"))
}

#[derive(Debug, Serialize)]
pub struct PqStatus {
    pub configured: bool,
    pub algorithm: &'static str,
    pub algorithm_id: u8,
    pub nist_level: Option<u8>,
    pub public_key_bytes: Option<usize>,
    pub signature_bytes: Option<usize>,
    pub checkpoint_count: i64,
    pub latest: Option<CheckpointSummary>,
    pub note: &'static str,
}

async fn status(State(state): State<AppState>) -> Result<Json<PqStatus>, AppError> {
    let descriptor = AlgorithmRegistry::descriptor(AlgorithmId::SLH_DSA_SHA2_256S)
        .map_err(|_| AppError::internal("SLH-DSA-SHA2-256S missing from algorithm registry"))?;
    let checkpoint_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pq_root_checkpoints")
        .fetch_one(&state.pool)
        .await?;
    let latest = crate::pq_root::latest_checkpoint(&state.pool).await?;
    Ok(Json(PqStatus {
        configured: state.api_slh_dsa_authority.is_some(),
        algorithm: descriptor.name,
        algorithm_id: descriptor.id.get(),
        nist_level: descriptor.nist_level,
        public_key_bytes: descriptor.public_key_len,
        signature_bytes: descriptor.signature_len,
        checkpoint_count,
        latest,
        note: "SLH-DSA-SHA2-256s is verified off-chain; only the 32-byte keyset root and message digest need to be published.",
    }))
}

async fn keyset_root(
    Json(entries): Json<Vec<KeysetEntryInput>>,
) -> Result<Json<KeysetRootResponse>, AppError> {
    Ok(Json(crate::pq_root::compute_keyset_root(&entries)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pq_submit_rate_limit_allows_max_then_blocks_until_window_expires() {
        let mut times = Vec::new();
        for _ in 0..PQ_SUBMIT_RATE_LIMIT_MAX {
            assert!(rate_limit_allows(&mut times, 1_000));
        }
        assert!(!rate_limit_allows(&mut times, 1_000));
        assert!(!rate_limit_allows(&mut times, 1_059));
        assert!(rate_limit_allows(&mut times, 1_060));
    }
}
