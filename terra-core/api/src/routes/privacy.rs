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
use uuid::Uuid;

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
        .route("/notifications", get(list_notifications))
        .route("/notifications/{id}/ack", post(ack_notification))
        .route(
            "/providers/{provider_id}/notifications",
            get(list_provider_notifications),
        )
        .route(
            "/providers/{provider_id}/notifications/{id}/ack",
            post(ack_provider_notification),
        )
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
    /// Monotonic cache epoch bumped on privacy visibility changes.
    pub cache_epoch: i64,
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
    let cache_epoch = privacy::cache_epoch(&state.pool, &subject).await?;
    Ok(Json(SubjectStateResponse {
        effective: effective.into(),
        versions,
        protocol_backed,
        cache_epoch,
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

#[derive(Debug, Deserialize)]
pub struct NotificationParams {
    #[serde(default = "default_limit")]
    pub limit: i64,
    #[serde(default = "default_pending")]
    pub pending: bool,
}

fn default_pending() -> bool {
    true
}

async fn list_notifications(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Query(params): Query<NotificationParams>,
) -> Result<Json<Vec<privacy::PrivacyNotificationRow>>, AppError> {
    let path = "/api/v1/privacy/notifications";
    require_authority(&state, &auth, &headers, "GET", path)?;
    let rows = privacy::list_notifications(&state.pool, None, params.pending, params.limit).await?;
    Ok(Json(rows))
}

async fn ack_notification(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Result<Json<privacy::PrivacyNotificationRow>, AppError> {
    let path = format!("/api/v1/privacy/notifications/{id}/ack");
    require_authority(&state, &auth, &headers, "POST", &path)?;
    let row = privacy::acknowledge_notification(&state.pool, id, None, actor(&headers)).await?;
    Ok(Json(row))
}

async fn require_provider_or_authority(
    state: &AppState,
    auth: &SignedRequest,
    headers: &HeaderMap,
    provider_id: Uuid,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    if require_authority(state, auth, headers, method, path).is_ok() {
        return Ok(());
    }
    let wallet: Option<Option<String>> =
        sqlx::query_scalar("SELECT wallet_address FROM storage_providers WHERE id = $1")
            .bind(provider_id)
            .fetch_optional(&state.pool)
            .await?;
    match wallet.flatten() {
        Some(wallet) => auth.verify_wallet(&wallet, method, path),
        None => Err(AppError::unauthorized(
            "request must be signed by the API authority or the registered provider wallet",
        )),
    }
}

async fn list_provider_notifications(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Path(provider_id): Path<Uuid>,
    Query(params): Query<NotificationParams>,
) -> Result<Json<Vec<privacy::PrivacyNotificationRow>>, AppError> {
    let path = format!("/api/v1/privacy/providers/{provider_id}/notifications");
    require_provider_or_authority(&state, &auth, &headers, provider_id, "GET", &path).await?;
    let rows =
        privacy::list_notifications(&state.pool, Some(provider_id), params.pending, params.limit)
            .await?;
    Ok(Json(rows))
}

async fn ack_provider_notification(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Path((provider_id, id)): Path<(Uuid, i64)>,
) -> Result<Json<privacy::PrivacyNotificationRow>, AppError> {
    let path = format!("/api/v1/privacy/providers/{provider_id}/notifications/{id}/ack");
    require_provider_or_authority(&state, &auth, &headers, provider_id, "POST", &path).await?;
    let row =
        privacy::acknowledge_notification(&state.pool, id, Some(provider_id), actor(&headers))
            .await?;
    Ok(Json(row))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::privacy::{CreateLocalMeasure, PrivacyState};

    #[tokio::test]
    async fn local_measure_emits_notifications_cache_epochs_and_ack() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed privacy notification test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let subject = format!("privacy-notify-{}", Uuid::new_v4());
        let subject_hash = privacy::sha256_hex(subject.as_bytes());
        // Pin one isolated active provider so concurrent tests deleting their
        // own providers cannot cascade our notification rows away.
        let test_provider_id: Uuid = sqlx::query_scalar(
            "INSERT INTO storage_providers \
                (provider_id, name, provider_type, base_url, is_active) \
             VALUES ($1, 'privacy-notify-test', 'object_storage', \
                     'https://example.invalid', TRUE) \
             RETURNING id",
        )
        .bind(format!("privacy-notify-{}", Uuid::new_v4()))
        .fetch_one(&pool)
        .await
        .expect("seed privacy notification provider");

        let created = privacy::create_local_measure(
            &pool,
            &CreateLocalMeasure {
                subject: subject.clone(),
                ttl_seconds: 120,
                reason_code: "pilot_safety".into(),
                reason: Some("test measure".into()),
            },
            Some("test-authority"),
        )
        .await
        .expect("create local measure");
        assert_eq!(created.subject, subject);

        let epoch_after_create = privacy::cache_epoch(&pool, &subject)
            .await
            .expect("read cache epoch");
        assert!(epoch_after_create >= 1);

        let pending = privacy::list_notifications(&pool, None, true, 500)
            .await
            .expect("list pending notifications");
        let notification = pending
            .iter()
            .find(|row| row.subject == subject && row.provider_id == Some(test_provider_id))
            .expect("local measure notification");
        assert_eq!(notification.action, "restrict");
        assert_eq!(notification.event_kind, "local_measure_created");
        assert_eq!(notification.state, PrivacyState::Restricted.code());
        assert_eq!(notification.cache_epoch, epoch_after_create);

        let acked = privacy::acknowledge_notification(
            &pool,
            notification.id,
            None,
            Some("provider-wallet"),
        )
        .await
        .expect("acknowledge notification");
        assert!(acked.acknowledged_at.is_some());

        privacy::lift_local_measure(&pool, created.id, Some("test-authority"))
            .await
            .expect("lift local measure");
        let epoch_after_lift = privacy::cache_epoch(&pool, &subject)
            .await
            .expect("read cache epoch");
        assert!(epoch_after_lift > epoch_after_create);

        let notifications = privacy::list_notifications(&pool, None, false, 500)
            .await
            .expect("list notifications");
        assert!(notifications.iter().any(|row| {
            row.subject == subject
                && row.event_kind == "local_measure_lifted"
                && row.action == "restore"
        }));

        sqlx::query("DELETE FROM privacy_provider_notifications WHERE subject = $1")
            .bind(&subject)
            .execute(&pool)
            .await
            .expect("cleanup notifications");
        sqlx::query("DELETE FROM privacy_cache_epochs WHERE subject = $1")
            .bind(&subject)
            .execute(&pool)
            .await
            .expect("cleanup cache epochs");
        sqlx::query("DELETE FROM privacy_local_measures WHERE subject = $1")
            .bind(&subject)
            .execute(&pool)
            .await
            .expect("cleanup local measures");
        sqlx::query("DELETE FROM privacy_audit_log WHERE subject_hash = $1")
            .bind(&subject_hash)
            .execute(&pool)
            .await
            .expect("cleanup audit log");
        sqlx::query("DELETE FROM storage_providers WHERE id = $1")
            .bind(test_provider_id)
            .execute(&pool)
            .await
            .expect("cleanup privacy notification provider");
    }
}
