//! RFC-016 Phase 3 — privacy enforcement API.
//!
//! Public read model (no protected content):
//!   GET  /privacy/states
//!   GET  /privacy/states/{subject}
//!   GET  /privacy/status
//!
//! Authenticated, audited controls:
//!   GET  /privacy/audit
//!   POST /privacy/local-measures
//!   DELETE /privacy/local-measures/{id}
//!
//! The API never creates a protocol privacy decision. It only mirrors the
//! on-chain `PrivacyState` and may add a time-boxed, recorded local safety
//! measure (max 7 days) per RFC-016 §10 Phase 3.

use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::privacy::{self, PrivacyState};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/states", get(list_states))
        .route("/states/{subject}", get(get_state))
        .route("/status", get(status))
        .route("/audit", get(list_audit))
        .route("/local-measures", post(create_local_measure))
        .route("/local-measures/{id}", delete(lift_local_measure))
}

#[derive(Debug, Deserialize)]
pub struct ListStatesParams {
    #[serde(default = "default_limit")]
    pub limit: i64,
    #[serde(default)]
    pub non_public: bool,
}

fn default_limit() -> i64 {
    100
}

#[derive(Debug, Serialize)]
pub struct StateView {
    pub subject: String,
    pub state: &'static str,
    pub state_code: i16,
    pub version: i64,
    pub remedy: Option<i16>,
    pub restriction_request: Option<String>,
    pub expires_at: Option<chrono::DateTime<chrono::Utc>>,
    pub protocol_updated_at: Option<chrono::DateTime<chrono::Utc>>,
    pub chain_verified: bool,
    pub source_pubkey: Option<String>,
    pub observed_at: chrono::DateTime<chrono::Utc>,
}

impl StateView {
    fn from_row(row: privacy::PrivacyStateRow) -> Self {
        let state = PrivacyState::from_code(row.state)
            .map(PrivacyState::as_str)
            .unwrap_or("UNKNOWN");
        Self {
            subject: row.subject,
            state,
            state_code: row.state,
            version: row.version,
            remedy: row.remedy,
            restriction_request: row.restriction_request,
            expires_at: row.expires_at,
            protocol_updated_at: row.protocol_updated_at,
            chain_verified: row.chain_verified,
            source_pubkey: row.source_pubkey,
            observed_at: row.observed_at,
        }
    }
}

async fn list_states(
    State(state): State<AppState>,
    Query(params): Query<ListStatesParams>,
) -> Result<Json<Vec<StateView>>, AppError> {
    let rows = privacy::list_states(&state.pool, params.limit, params.non_public).await?;
    Ok(Json(rows.into_iter().map(StateView::from_row).collect()))
}

#[derive(Debug, Serialize)]
pub struct SubjectStateResponse {
    pub effective: privacy::PrivacyVerdict,
    pub versions: Vec<StateView>,
    /// True only when the state came from a finalized on-chain decision.
    pub protocol_backed: bool,
}

async fn get_state(
    State(state): State<AppState>,
    Path(subject): Path<String>,
) -> Result<Json<SubjectStateResponse>, AppError> {
    let effective = privacy::effective(&state.pool, &subject).await?;
    let versions = privacy::versions(&state.pool, &subject, 50)
        .await?
        .into_iter()
        .map(StateView::from_row)
        .collect::<Vec<_>>();
    let protocol_backed = effective.protocol_backed;
    Ok(Json(SubjectStateResponse {
        effective: effective.into(),
        versions,
        protocol_backed,
    }))
}

#[derive(Debug, Serialize)]
pub struct PrivacyStatus {
    pub mirrored_subjects: i64,
    pub restricted_subjects: i64,
    pub active_local_measures: i64,
    pub audit_events: i64,
    pub slh_dsa_root_checkpoints: i64,
    pub max_local_measure_secs: i64,
}

async fn status(State(state): State<AppState>) -> Result<Json<PrivacyStatus>, AppError> {
    let mirrored_subjects: i64 =
        sqlx::query_scalar("SELECT COUNT(DISTINCT subject) FROM privacy_states")
            .fetch_one(&state.pool)
            .await?;
    let restricted_subjects: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT subject) FROM privacy_states \
         WHERE version = (SELECT MAX(p2.version) FROM privacy_states p2 WHERE p2.subject = privacy_states.subject) \
           AND state NOT IN (0, 8)",
    )
    .fetch_one(&state.pool)
    .await?;
    let active_local_measures: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM privacy_local_measures \
         WHERE lifted_at IS NULL AND expires_at > now()",
    )
    .fetch_one(&state.pool)
    .await?;
    let audit_events: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM privacy_audit_log")
        .fetch_one(&state.pool)
        .await?;
    let slh_dsa_root_checkpoints: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM pq_root_checkpoints")
            .fetch_one(&state.pool)
            .await?;
    Ok(Json(PrivacyStatus {
        mirrored_subjects,
        restricted_subjects,
        active_local_measures,
        audit_events,
        slh_dsa_root_checkpoints,
        max_local_measure_secs: privacy::MAX_LOCAL_MEASURE_SECS,
    }))
}

fn require_authority(
    state: &AppState,
    auth: &SignedRequest,
    headers: &HeaderMap,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        auth,
        headers,
        state.api_authority.0.as_ref(),
        None,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    )
}

fn actor(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("x-wallet")
        .and_then(|value| value.to_str().ok())
}

async fn list_audit(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Query(params): Query<AuditParams>,
) -> Result<Json<Vec<privacy::PrivacyAuditRow>>, AppError> {
    let path = "/api/v1/privacy/audit";
    require_authority(&state, &auth, &headers, "GET", path)?;
    let rows = privacy::list_audit(&state.pool, params.subject.as_deref(), params.limit).await?;
    Ok(Json(rows))
}

#[derive(Debug, Deserialize)]
pub struct AuditParams {
    pub subject: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: i64,
}

async fn create_local_measure(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<privacy::CreateLocalMeasure>,
) -> Result<(axum::http::StatusCode, Json<privacy::LocalMeasureRow>), AppError> {
    let path = "/api/v1/privacy/local-measures";
    require_authority(&state, &auth, &headers, "POST", path)?;
    let row = privacy::create_local_measure(&state.pool, &input, actor(&headers)).await?;
    Ok((axum::http::StatusCode::CREATED, Json(row)))
}

async fn lift_local_measure(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Result<axum::http::StatusCode, AppError> {
    let path = format!("/api/v1/privacy/local-measures/{id}");
    require_authority(&state, &auth, &headers, "DELETE", &path)?;
    privacy::lift_local_measure(&state.pool, id, actor(&headers)).await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}
