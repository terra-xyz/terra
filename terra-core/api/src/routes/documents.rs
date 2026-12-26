//! Secure ID-document intake API (RFC-006 §1.B.6, folded from RFC-017).
//!
//! Endpoints:
//!   POST /documents/upload       authenticated, quota-limited encrypted upload
//!   GET  /documents/{id}         metadata view (no bytes/storage ref/key/OCR values)
//!   POST /documents/{id}/process run the isolated sandbox boundary
//!   POST /documents/{id}/confirm distinct-validator confirmation → Tier 0 disclosure
//!   POST /documents/{id}/reject  purge exact bytes + destroy wrapped key
//!
//! There is deliberately **no raw-bytes route**. The API seals uploads with a
//! fresh per-document key, wraps that key under the intake escrow key, stores
//! only ciphertext in private storage and keeps ciphertext/key out of every
//! response. Only the sandbox boundary (a replaceable `DocumentProcessor`)
//! may unwrap/decrypt; the default processor fails closed with 503 until a
//! real isolated sandbox is deployed. OCR output is produced only from a
//! CDR-safe rendition and is exposed on confirmation solely as keyed Tier 0
//! attribute commitments, never as raw extracted values.

use std::collections::BTreeMap;

use axum::extract::{Multipart, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;
use zeroize::Zeroize;

use crate::auth::{SignedRequest, verify_pq_from_headers};
use crate::document_intake::{
    DocumentIntakeConfig, DocumentProcessor, SandboxRequest, default_processor,
    normalize_reason_code, validate_document_upload,
};
use crate::error::AppError;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/upload", post(upload_document))
        .route("/queue", get(list_document_queue))
        .route("/{id}", get(get_document))
        .route("/{id}/process", post(process_document))
        .route("/{id}/confirm", post(confirm_document))
        .route("/{id}/reject", post(reject_document))
}

// ---------------------------------------------------------------------------
// Caller resolution
// ---------------------------------------------------------------------------

/// Authenticated caller identity used for ownership and separation-of-duties
/// checks. Raw wallet/authority strings are only used inside the quarantine
/// boundary; public views and audit lines expose keyed commitments instead.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Caller {
    Wallet(String),
    Authority(&'static str),
}

impl Caller {
    pub(crate) fn id(&self) -> &str {
        match self {
            Caller::Wallet(wallet) => wallet.as_str(),
            Caller::Authority(id) => id,
        }
    }
}

fn resolve_caller(
    state: &AppState,
    auth: &SignedRequest,
    headers: &HeaderMap,
    method: &str,
    path: &str,
) -> Result<Caller, AppError> {
    if let Some(wallet) = headers
        .get("x-wallet")
        .and_then(|value| value.to_str().ok())
        && auth.verify_wallet(wallet, method, path).is_ok()
    {
        return Ok(Caller::Wallet(wallet.to_string()));
    }
    if let Some(key) = &state.api_authority.0
        && auth.verify(key, method, path).is_ok()
    {
        return Ok(Caller::Authority("api-authority:ed25519"));
    }
    if verify_pq_from_headers(
        headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    ) {
        return Ok(Caller::Authority("api-authority:pq"));
    }
    Err(AppError::unauthorized(
        "document intake requires a wallet signature or the API authority",
    ))
}

// ---------------------------------------------------------------------------
// Read models (never raw bytes, storage refs, wrapped keys, or OCR values)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct DocumentRequestView {
    pub id: Uuid,
    pub status: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub page_count: i32,
    pub keyed_commitment: String,
    pub uploaded_by_commitment: String,
    pub forensic_session: String,
    pub scan_passed: Option<bool>,
    pub scan_engine: Option<String>,
    pub cdr_applied: bool,
    pub safe_rendition_commitment: Option<String>,
    pub forensic_mark: Option<String>,
    pub ocr_commitment: Option<String>,
    /// Attribute names extracted from the safe rendition (no values).
    pub ocr_attributes: Vec<String>,
    pub confirmed_by_commitment: Option<String>,
    pub confirmed_at: Option<DateTime<Utc>>,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl DocumentRequestView {
    fn from_row(config: &DocumentIntakeConfig, row: &DocumentRequestRow) -> Self {
        Self {
            id: row.id,
            status: row.status.clone(),
            content_type: row.content_type.clone(),
            size_bytes: row.size_bytes,
            page_count: row.page_count,
            keyed_commitment: row.keyed_commitment.clone(),
            uploaded_by_commitment: config.actor_commitment(&row.uploaded_by),
            forensic_session: row.forensic_session.clone(),
            scan_passed: row.scan_passed,
            scan_engine: row.scan_engine.clone(),
            cdr_applied: row.cdr_applied,
            safe_rendition_commitment: row.safe_rendition_commitment.clone(),
            forensic_mark: row.forensic_mark.clone(),
            ocr_commitment: row.ocr_commitment.clone(),
            ocr_attributes: ocr_attribute_names(row.ocr_extraction.as_ref()),
            confirmed_by_commitment: row
                .confirmed_by
                .as_deref()
                .map(|actor| config.actor_commitment(actor)),
            confirmed_at: row.confirmed_at,
            expires_at: row.expires_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

/// Queue view for processed requests awaiting distinct-validator review.
/// Contains only keyed commitments and metadata — never raw bytes, storage
/// refs, wrapped keys, raw actor strings or OCR values.
#[derive(Debug, Serialize)]
pub struct DocumentQueueItemView {
    pub id: Uuid,
    pub status: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub page_count: i32,
    pub scan_passed: Option<bool>,
    pub scan_engine: Option<String>,
    pub cdr_applied: bool,
    pub ocr_attributes: Vec<String>,
    pub keyed_commitment: String,
    pub uploaded_by_commitment: String,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl DocumentQueueItemView {
    fn from_row(config: &DocumentIntakeConfig, row: &DocumentRequestRow) -> Self {
        Self {
            id: row.id,
            status: row.status.clone(),
            content_type: row.content_type.clone(),
            size_bytes: row.size_bytes,
            page_count: row.page_count,
            scan_passed: row.scan_passed,
            scan_engine: row.scan_engine.clone(),
            cdr_applied: row.cdr_applied,
            ocr_attributes: ocr_attribute_names(row.ocr_extraction.as_ref()),
            keyed_commitment: row.keyed_commitment.clone(),
            uploaded_by_commitment: config.actor_commitment(&row.uploaded_by),
            expires_at: row.expires_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

/// Tier 0 disclosure returned after validator confirmation: keyed attribute
/// commitments only. Raw extracted OCR values are never included.
#[derive(Debug, Serialize)]
pub struct TierZeroDisclosure {
    pub request_id: Uuid,
    pub disclosure_tier: u8,
    pub status: String,
    pub keyed_commitment: String,
    pub ocr_commitment: Option<String>,
    pub attribute_commitments: BTreeMap<String, String>,
    pub confirmed_by_commitment: String,
    pub confirmed_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct PurgeReceipt {
    pub id: Uuid,
    pub status: String,
    /// Exact stored ciphertext bytes were deleted from the storage backend.
    pub storage_purged: bool,
    /// The wrapped key row was deleted, so any unreachable/immutable copy is
    /// cryptographically useless.
    pub key_destroyed: bool,
}

const REQUEST_SELECT: &str = "SELECT id, uploaded_by, content_type, size_bytes, \
    page_count, keyed_commitment, storage_ref, storage_backend, escrowed_key, \
    forensic_session, status, scan_passed, scan_engine, cdr_applied, \
    safe_rendition_commitment, forensic_mark, ocr_extraction, ocr_commitment, \
    confirmed_by, confirmed_at, expires_at, created_at, updated_at \
    FROM document_intake_requests";

#[derive(sqlx::FromRow)]
struct DocumentRequestRow {
    id: Uuid,
    uploaded_by: String,
    content_type: String,
    size_bytes: i64,
    page_count: i32,
    keyed_commitment: String,
    storage_ref: String,
    storage_backend: String,
    escrowed_key: Vec<u8>,
    forensic_session: String,
    status: String,
    scan_passed: Option<bool>,
    scan_engine: Option<String>,
    cdr_applied: bool,
    safe_rendition_commitment: Option<String>,
    forensic_mark: Option<String>,
    ocr_extraction: Option<Value>,
    ocr_commitment: Option<String>,
    confirmed_by: Option<String>,
    confirmed_at: Option<DateTime<Utc>>,
    expires_at: DateTime<Utc>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

async fn fetch_request_row(pool: &sqlx::PgPool, id: Uuid) -> Result<DocumentRequestRow, AppError> {
    sqlx::query_as::<_, DocumentRequestRow>(&format!("{REQUEST_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("document request not found"))
}

async fn record_audit<'e, E>(
    executor: E,
    request_id: Uuid,
    event: &'static str,
    outcome: &'static str,
    reason_code: Option<&str>,
    actor_commitment: &str,
) -> Result<(), AppError>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query(
        "INSERT INTO document_intake_audit
            (request_id, event, outcome, reason_code, actor_commitment)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(request_id)
    .bind(event)
    .bind(outcome)
    .bind(reason_code)
    .bind(actor_commitment)
    .execute(executor)
    .await?;
    Ok(())
}

/// Keyed, domain-separated commitments for extracted attributes. The value is
/// never disclosed; equal attribute/value pairs produce equal commitments and
/// different values produce unrelated commitments.
pub(crate) fn tier_zero_attribute_commitments(
    config: &DocumentIntakeConfig,
    extraction: &Value,
) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    if let Value::Object(map) = extraction {
        let mut entries: Vec<(&String, &Value)> = map.iter().collect();
        entries.sort_by(|a, b| a.0.cmp(b.0));
        for (key, value) in entries {
            let value_text = match value {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            let mut input = Vec::with_capacity(key.len() + 1 + value_text.len());
            input.extend_from_slice(key.as_bytes());
            input.push(0);
            input.extend_from_slice(value_text.as_bytes());
            let commitment = config.commitment("document-attribute", &input);
            input.zeroize();
            out.insert(key.clone(), commitment);
        }
    }
    out
}

pub(crate) fn ocr_attribute_names(extraction: Option<&Value>) -> Vec<String> {
    match extraction {
        Some(Value::Object(map)) => {
            let mut names: Vec<String> = map.keys().cloned().collect();
            names.sort();
            names
        }
        _ => Vec::new(),
    }
}

fn expected_forensic_mark(forensic_session: &str) -> String {
    format!("terra-forensic:{forensic_session}")
}

// ---------------------------------------------------------------------------
// Service functions (config/processor injectable for tests)
// ---------------------------------------------------------------------------

/// Validate, quota-check, seal, store and persist a new quarantined document
/// request. The caller has already authenticated as `caller`; raw bytes are
/// never persisted in the database and are encrypted before leaving the API.
pub(crate) async fn create_document_request(
    state: &AppState,
    config: &DocumentIntakeConfig,
    caller: &Caller,
    content_type: &str,
    bytes: &[u8],
) -> Result<DocumentRequestView, AppError> {
    let validated = validate_document_upload(content_type, bytes, &config.policy)
        .map_err(|e| AppError::bad_request(format!("{}: {}", e.code, e.message)))?;

    let actor_id = caller.id().to_string();
    let actor_commitment = config.actor_commitment(&actor_id);

    // Quota checks use retained audit lines plus currently pending requests so
    // limits survive purge/TTL and cannot be bypassed by rejecting requests.
    let uploads_in_window: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM document_intake_audit \
         WHERE actor_commitment = $1 AND event = 'uploaded' \
           AND created_at >= now() - ($2::double precision * interval '1 second')",
    )
    .bind(&actor_commitment)
    .bind(config.policy.quota_window_seconds as f64)
    .fetch_one(&state.pool)
    .await?;
    if uploads_in_window >= config.policy.max_uploads_per_window {
        return Err(AppError::too_many_requests(
            "document upload quota exceeded for this window",
        ));
    }

    let uploads_today: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM document_intake_audit \
         WHERE actor_commitment = $1 AND event = 'uploaded' \
           AND created_at >= now() - ($2::double precision * interval '1 second')",
    )
    .bind(&actor_commitment)
    .bind(config.policy.daily_window_seconds as f64)
    .fetch_one(&state.pool)
    .await?;
    if uploads_today >= config.policy.max_uploads_per_day {
        return Err(AppError::too_many_requests(
            "document upload daily quota exceeded",
        ));
    }

    let pending: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM document_intake_requests \
         WHERE uploaded_by = $1 \
           AND status IN ('quarantined', 'processed') \
           AND expires_at > now()",
    )
    .bind(&actor_id)
    .fetch_one(&state.pool)
    .await?;
    if pending >= config.policy.max_pending_requests {
        return Err(AppError::too_many_requests(
            "too many pending document requests; confirm, reject or wait for expiry",
        ));
    }

    let id = Uuid::new_v4();
    let forensic_session = format!("doc-{}", Uuid::new_v4().simple());
    let keyed_commitment = config.commitment("document", bytes);
    let sealed = config.seal_document(&id.to_string(), bytes).map_err(|e| {
        tracing::error!(error = %e, "document sealing failed");
        AppError::internal("document sealing failed")
    })?;

    let artifact = state
        .storage
        .store(
            &format!("document-intake-{id}.enc"),
            "application/octet-stream",
            &sealed.ciphertext,
        )
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "document quarantine storage failed");
            AppError::internal("document quarantine storage failed")
        })?;

    let created_at = Utc::now();
    let expires_at = created_at + chrono::Duration::seconds(config.policy.ttl_seconds.max(1));

    let mut tx = state.pool.begin().await?;
    let insert = sqlx::query(
        "INSERT INTO document_intake_requests
            (id, uploaded_by, content_type, size_bytes, page_count,
             keyed_commitment, storage_ref, storage_backend, escrowed_key,
             forensic_session, status, expires_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'quarantined', $11, $12, $12)",
    )
    .bind(id)
    .bind(&actor_id)
    .bind(&validated.content_type)
    .bind(bytes.len() as i64)
    .bind(validated.page_count)
    .bind(&keyed_commitment)
    .bind(&artifact.storage_ref)
    .bind(&artifact.backend_name)
    .bind(&sealed.wrapped_key)
    .bind(&forensic_session)
    .bind(expires_at)
    .bind(created_at)
    .execute(&mut *tx)
    .await;

    if let Err(err) = insert {
        let _ = state.storage.delete(&artifact.storage_ref).await;
        return Err(err.into());
    }
    if let Err(err) = record_audit(
        &mut *tx,
        id,
        "uploaded",
        "quarantined",
        None,
        &actor_commitment,
    )
    .await
    {
        let _ = state.storage.delete(&artifact.storage_ref).await;
        return Err(err);
    }
    if let Err(err) = tx.commit().await {
        let _ = state.storage.delete(&artifact.storage_ref).await;
        return Err(err.into());
    }

    let row = fetch_request_row(&state.pool, id).await?;
    Ok(DocumentRequestView::from_row(config, &row))
}

pub(crate) async fn get_document_with(
    state: &AppState,
    config: &DocumentIntakeConfig,
    _caller: &Caller,
    id: Uuid,
) -> Result<DocumentRequestView, AppError> {
    let row = fetch_request_row(&state.pool, id).await?;
    Ok(DocumentRequestView::from_row(config, &row))
}

/// Processed, unexpired requests awaiting a distinct validator's confirmation.
pub(crate) async fn list_document_queue_with(
    state: &AppState,
    config: &DocumentIntakeConfig,
) -> Result<Vec<DocumentQueueItemView>, AppError> {
    let rows = sqlx::query_as::<_, DocumentRequestRow>(&format!(
        "{REQUEST_SELECT} WHERE status = 'processed' AND expires_at > now() \
         ORDER BY created_at ASC LIMIT 100"
    ))
    .fetch_all(&state.pool)
    .await?;
    Ok(rows
        .iter()
        .map(|row| DocumentQueueItemView::from_row(config, row))
        .collect())
}

async fn purge_stored_bytes(state: &AppState, row: &DocumentRequestRow) -> bool {
    if row.storage_backend != state.storage.backend_name() {
        tracing::warn!(
            request_id = %row.id,
            "skipping document ciphertext purge: stored backend differs from active backend; destroying wrapped key instead"
        );
        return false;
    }
    match state.storage.delete(&row.storage_ref).await {
        Ok(()) => true,
        Err(error) => {
            tracing::warn!(
                request_id = %row.id,
                error = %error,
                "document ciphertext purge failed; destroying wrapped key for cryptographic erasure"
            );
            false
        }
    }
}

/// Delete the row (destroying the wrapped key) and retaining only a
/// non-identifying audit line. Returns whether exact stored bytes were purged.
async fn purge_row_with_audit(
    state: &AppState,
    row: &DocumentRequestRow,
    event: &'static str,
    outcome_if_purged: &'static str,
    reason_code: &str,
    actor_commitment: &str,
) -> Result<bool, AppError> {
    let storage_purged = purge_stored_bytes(state, row).await;
    let outcome = if storage_purged {
        outcome_if_purged
    } else {
        "key_destroyed"
    };
    let mut tx = state.pool.begin().await?;
    let deleted = sqlx::query("DELETE FROM document_intake_requests WHERE id = $1")
        .bind(row.id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if deleted == 0 {
        tx.rollback().await?;
        return Err(AppError::not_found("document request not found"));
    }
    record_audit(
        &mut *tx,
        row.id,
        event,
        outcome,
        Some(reason_code),
        actor_commitment,
    )
    .await?;
    tx.commit().await?;
    Ok(storage_purged)
}

pub(crate) async fn process_document_with(
    state: &AppState,
    config: &DocumentIntakeConfig,
    processor: &dyn DocumentProcessor,
    caller: &Caller,
    id: Uuid,
) -> Result<DocumentRequestView, AppError> {
    let row = fetch_request_row(&state.pool, id).await?;
    if row.status == "confirmed" {
        return Err(AppError::conflict("document request is already confirmed"));
    }
    if caller.id() != row.uploaded_by {
        return Err(AppError::forbidden(
            "only the uploader may request document processing",
        ));
    }
    if row.status == "processed" {
        return Ok(DocumentRequestView::from_row(config, &row));
    }

    let actor_commitment = config.actor_commitment(caller.id());
    let ciphertext = match state.storage.load(&row.storage_ref).await {
        Ok(Some(bytes)) => bytes,
        Ok(None) => {
            let _ = purge_row_with_audit(
                state,
                &row,
                "rejected",
                "purged",
                "quarantined_bytes_missing",
                &actor_commitment,
            )
            .await;
            return Err(AppError::internal(
                "quarantined document bytes are unavailable",
            ));
        }
        Err(error) => {
            tracing::error!(request_id = %row.id, error = %error, "loading quarantined document failed");
            return Err(AppError::internal("failed to load quarantined document"));
        }
    };

    let request = SandboxRequest {
        request_id: row.id.to_string(),
        content_type: row.content_type.clone(),
        page_count: row.page_count,
        forensic_session: row.forensic_session.clone(),
        ciphertext,
        escrowed_key: row.escrowed_key.clone(),
    };

    let outcome = match processor.process(request).await {
        Ok(outcome) => outcome,
        Err(crate::document_intake::DocumentProcessorError::Unavailable(_)) => {
            record_audit(
                &state.pool,
                row.id,
                "processed",
                "unavailable",
                Some("processor_unavailable"),
                &actor_commitment,
            )
            .await?;
            return Err(AppError::Unavailable(
                "document processing sandbox is unavailable".into(),
            ));
        }
        Err(crate::document_intake::DocumentProcessorError::Failed(_)) => {
            record_audit(
                &state.pool,
                row.id,
                "processed",
                "failed",
                Some("processor_failed"),
                &actor_commitment,
            )
            .await?;
            return Err(AppError::internal("document processor failed"));
        }
    };

    if !outcome.scan_passed {
        let reason = normalize_reason_code(outcome.threat_code.as_deref(), "malware_detected");
        purge_row_with_audit(
            state,
            &row,
            "rejected",
            "purged",
            &reason,
            &actor_commitment,
        )
        .await?;
        return Err(AppError::bad_request(format!(
            "document rejected by sandbox scan: {reason}"
        )));
    }

    let expected_mark = expected_forensic_mark(&row.forensic_session);
    if outcome.forensic_mark.as_deref() != Some(expected_mark.as_str()) {
        purge_row_with_audit(
            state,
            &row,
            "rejected",
            "purged",
            "forensic_mark_mismatch",
            &actor_commitment,
        )
        .await?;
        return Err(AppError::bad_request(
            "document rejected: derived rendition forensic mark mismatch",
        ));
    }

    if !outcome.cdr_applied
        || outcome
            .safe_rendition
            .as_ref()
            .is_none_or(|bytes| bytes.is_empty())
    {
        purge_row_with_audit(
            state,
            &row,
            "rejected",
            "purged",
            "cdr_missing",
            &actor_commitment,
        )
        .await?;
        return Err(AppError::bad_request(
            "document rejected: content-disarm safe rendition missing",
        ));
    }

    let Some(ocr) = outcome
        .ocr_extraction
        .as_ref()
        .filter(|value| value.as_object().is_some_and(|map| !map.is_empty()))
    else {
        purge_row_with_audit(
            state,
            &row,
            "rejected",
            "purged",
            "ocr_mismatch",
            &actor_commitment,
        )
        .await?;
        return Err(AppError::bad_request(
            "document rejected: OCR extraction from safe rendition is missing",
        ));
    };

    let safe_rendition = outcome
        .safe_rendition
        .as_ref()
        .expect("safe rendition checked above");
    let safe_rendition_commitment = config.commitment("safe-rendition", safe_rendition);
    let ocr_bytes = serde_json::to_vec(ocr)
        .map_err(|e| AppError::internal(format!("serialize OCR extraction: {e}")))?;
    let ocr_commitment = config.commitment("ocr-extraction", &ocr_bytes);
    let forensic_mark = expected_mark;

    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query(
        "UPDATE document_intake_requests
         SET status = 'processed', scan_passed = TRUE, scan_engine = $2,
             cdr_applied = TRUE, safe_rendition_commitment = $3,
             forensic_mark = $4, ocr_extraction = $5, ocr_commitment = $6,
             updated_at = now()
         WHERE id = $1 AND status = 'quarantined'",
    )
    .bind(row.id)
    .bind(&outcome.scan_engine)
    .bind(&safe_rendition_commitment)
    .bind(&forensic_mark)
    .bind(ocr.clone())
    .bind(&ocr_commitment)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(AppError::conflict(
            "document request state changed during processing",
        ));
    }
    record_audit(&mut *tx, row.id, "processed", "ok", None, &actor_commitment).await?;
    tx.commit().await?;

    let updated_row = fetch_request_row(&state.pool, row.id).await?;
    Ok(DocumentRequestView::from_row(config, &updated_row))
}

pub(crate) async fn confirm_document_with(
    state: &AppState,
    config: &DocumentIntakeConfig,
    caller: &Caller,
    id: Uuid,
) -> Result<TierZeroDisclosure, AppError> {
    let row = fetch_request_row(&state.pool, id).await?;
    if row.status == "confirmed" {
        return Err(AppError::conflict("document request is already confirmed"));
    }
    if row.status != "processed" {
        return Err(AppError::conflict(
            "document must be processed before validator confirmation",
        ));
    }
    if caller.id() == row.uploaded_by {
        return Err(AppError::forbidden(
            "validator confirmation requires a caller distinct from the uploader",
        ));
    }
    let extraction = row
        .ocr_extraction
        .as_ref()
        .ok_or_else(|| AppError::conflict("no OCR extraction is available to confirm"))?;
    let attribute_commitments = tier_zero_attribute_commitments(config, extraction);
    if attribute_commitments.is_empty() {
        return Err(AppError::conflict(
            "no extracted attributes are available to confirm",
        ));
    }

    let confirmed_at = Utc::now();
    let actor_commitment = config.actor_commitment(caller.id());
    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query(
        "UPDATE document_intake_requests
         SET status = 'confirmed', confirmed_by = $2, confirmed_at = $3,
             updated_at = now()
         WHERE id = $1 AND status = 'processed'",
    )
    .bind(row.id)
    .bind(caller.id())
    .bind(confirmed_at)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(AppError::conflict(
            "document request state changed during confirmation",
        ));
    }
    record_audit(&mut *tx, row.id, "confirmed", "ok", None, &actor_commitment).await?;
    tx.commit().await?;

    Ok(TierZeroDisclosure {
        request_id: row.id,
        disclosure_tier: 0,
        status: "confirmed".to_string(),
        keyed_commitment: row.keyed_commitment,
        ocr_commitment: row.ocr_commitment,
        attribute_commitments,
        confirmed_by_commitment: actor_commitment,
        confirmed_at,
    })
}

pub(crate) async fn reject_document_with(
    state: &AppState,
    config: &DocumentIntakeConfig,
    caller: &Caller,
    id: Uuid,
) -> Result<PurgeReceipt, AppError> {
    let row = fetch_request_row(&state.pool, id).await?;
    if row.status == "confirmed" {
        return Err(AppError::conflict(
            "confirmed document request cannot be rejected",
        ));
    }
    let storage_purged = purge_row_with_audit(
        state,
        &row,
        "rejected",
        "purged",
        "rejected_by_caller",
        &config.actor_commitment(caller.id()),
    )
    .await?;
    Ok(PurgeReceipt {
        id,
        status: "rejected".to_string(),
        storage_purged,
        key_destroyed: true,
    })
}

/// Purge every expired intake request: delete exact stored ciphertext, delete
/// the row (destroying the wrapped key) and retain only a non-identifying
/// audit line. Returns the number of requests purged.
pub(crate) async fn purge_expired_documents_with(
    state: &AppState,
    config: &DocumentIntakeConfig,
) -> Result<i64, AppError> {
    let expired: Vec<DocumentRequestRow> = sqlx::query_as::<_, DocumentRequestRow>(&format!(
        "{REQUEST_SELECT} WHERE expires_at < now() ORDER BY expires_at"
    ))
    .fetch_all(&state.pool)
    .await?;
    let system_actor = config.actor_commitment("system:document-expiry");
    let mut purged = 0i64;
    for row in &expired {
        match purge_row_with_audit(
            state,
            row,
            "expired",
            "purged",
            "ttl_expired",
            &system_actor,
        )
        .await
        {
            Ok(_) => purged += 1,
            Err(AppError::NotFound(_)) => {}
            Err(err) => return Err(err),
        }
    }
    Ok(purged)
}

/// Maintenance-loop wrapper using environment configuration.
pub async fn purge_expired_documents(state: &AppState) -> Result<i64, AppError> {
    let config = DocumentIntakeConfig::from_env();
    purge_expired_documents_with(state, &config).await
}

// ---------------------------------------------------------------------------
// HTTP handlers
// ---------------------------------------------------------------------------

pub async fn upload_document(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<DocumentRequestView>), AppError> {
    let caller = resolve_caller(&state, &auth, &headers, "POST", "/api/v1/documents/upload")?;
    let config = DocumentIntakeConfig::from_env();

    let mut content_type = String::from("application/octet-stream");
    let mut data: Option<Vec<u8>> = None;
    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(format!("multipart error: {e}")))?
    {
        if field.name() != Some("file") {
            continue;
        }
        if let Some(mut existing) = data.take() {
            existing.zeroize();
            return Err(AppError::bad_request(
                "multiple 'file' fields are not allowed",
            ));
        }
        content_type = field
            .content_type()
            .unwrap_or("application/octet-stream")
            .to_string();
        let mut buf = Vec::new();
        while let Some(chunk) = field
            .chunk()
            .await
            .map_err(|e| AppError::bad_request(format!("read error: {e}")))?
        {
            if buf.len().saturating_add(chunk.len()) > config.policy.max_size_bytes {
                buf.zeroize();
                return Err(AppError::bad_request(format!(
                    "document_too_large: document exceeds {} bytes",
                    config.policy.max_size_bytes
                )));
            }
            buf.extend_from_slice(&chunk);
        }
        data = Some(buf);
    }

    let mut bytes = data.ok_or_else(|| AppError::bad_request("missing 'file' field"))?;
    let result = create_document_request(&state, &config, &caller, &content_type, &bytes).await;
    bytes.zeroize();
    Ok((StatusCode::CREATED, Json(result?)))
}

pub async fn get_document(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: SignedRequest,
    headers: HeaderMap,
) -> Result<Json<DocumentRequestView>, AppError> {
    let path = format!("/api/v1/documents/{id}");
    let caller = resolve_caller(&state, &auth, &headers, "GET", &path)?;
    let config = DocumentIntakeConfig::from_env();
    Ok(Json(get_document_with(&state, &config, &caller, id).await?))
}

pub async fn list_document_queue(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
) -> Result<Json<Vec<DocumentQueueItemView>>, AppError> {
    resolve_caller(&state, &auth, &headers, "GET", "/api/v1/documents/queue")?;
    let config = DocumentIntakeConfig::from_env();
    Ok(Json(list_document_queue_with(&state, &config).await?))
}

pub async fn process_document(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: SignedRequest,
    headers: HeaderMap,
) -> Result<Json<DocumentRequestView>, AppError> {
    let path = format!("/api/v1/documents/{id}/process");
    let caller = resolve_caller(&state, &auth, &headers, "POST", &path)?;
    let config = DocumentIntakeConfig::from_env();
    let processor = default_processor();
    Ok(Json(
        process_document_with(&state, &config, processor.as_ref(), &caller, id).await?,
    ))
}

pub async fn confirm_document(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: SignedRequest,
    headers: HeaderMap,
) -> Result<Json<TierZeroDisclosure>, AppError> {
    let path = format!("/api/v1/documents/{id}/confirm");
    let caller = resolve_caller(&state, &auth, &headers, "POST", &path)?;
    let config = DocumentIntakeConfig::from_env();
    Ok(Json(
        confirm_document_with(&state, &config, &caller, id).await?,
    ))
}

pub async fn reject_document(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: SignedRequest,
    headers: HeaderMap,
) -> Result<Json<PurgeReceipt>, AppError> {
    let path = format!("/api/v1/documents/{id}/reject");
    let caller = resolve_caller(&state, &auth, &headers, "POST", &path)?;
    let config = DocumentIntakeConfig::from_env();
    Ok(Json(
        reject_document_with(&state, &config, &caller, id).await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document_intake::testing::{MockMode, MockSandboxProcessor};
    use crate::document_intake::{
        BoxFuture, DocumentIntakePolicy, DocumentProcessorError, SandboxOutcome,
    };
    use crate::routes::test_support;
    use sqlx::PgPool;

    fn test_config(policy: DocumentIntakePolicy) -> DocumentIntakeConfig {
        DocumentIntakeConfig::with_policy([0x5Au8; 32], policy)
    }

    fn sample_pdf() -> Vec<u8> {
        let mut doc = b"%PDF-1.4\n".to_vec();
        doc.extend_from_slice(b"1 0 obj <</Type /Page>> endobj\n");
        doc.extend_from_slice(b"full_name=Ada;birth_date=1990-01-01\n%%EOF\n");
        doc
    }

    async fn cleanup_document_test(
        pool: &PgPool,
        config: &DocumentIntakeConfig,
        actors: &[String],
        request_ids: &[Uuid],
    ) {
        let actor_commitments: Vec<String> = actors
            .iter()
            .map(|actor| config.actor_commitment(actor))
            .collect();
        if !request_ids.is_empty() {
            sqlx::query("DELETE FROM document_intake_audit WHERE request_id = ANY($1)")
                .bind(request_ids)
                .execute(pool)
                .await
                .expect("cleanup document audit");
            sqlx::query("DELETE FROM document_intake_requests WHERE id = ANY($1)")
                .bind(request_ids)
                .execute(pool)
                .await
                .expect("cleanup document requests");
        }
        if !actors.is_empty() {
            sqlx::query("DELETE FROM document_intake_requests WHERE uploaded_by = ANY($1)")
                .bind(actors)
                .execute(pool)
                .await
                .expect("cleanup document requests by actor");
            sqlx::query("DELETE FROM document_intake_audit WHERE actor_commitment = ANY($1)")
                .bind(&actor_commitments)
                .execute(pool)
                .await
                .expect("cleanup document audit by actor");
        }
    }

    fn mock_for(config: &DocumentIntakeConfig, mode: MockMode) -> MockSandboxProcessor {
        MockSandboxProcessor::new(config.escrow_key_for_test(), mode)
    }

    #[test]
    fn tier_zero_commitments_are_keyed_sorted_and_hide_values() {
        let config = test_config(DocumentIntakePolicy::default());
        let extraction = serde_json::json!({
            "full_name": "Ada",
            "birth_date": "1990-01-01",
        });
        let commitments = tier_zero_attribute_commitments(&config, &extraction);
        let keys: Vec<&str> = commitments.keys().map(String::as_str).collect();
        assert_eq!(keys, vec!["birth_date", "full_name"]);
        assert_eq!(
            commitments["full_name"],
            tier_zero_attribute_commitments(&config, &extraction)["full_name"]
        );
        assert_ne!(commitments["full_name"], "Ada");
        assert_ne!(commitments["birth_date"], "1990-01-01");
        assert_eq!(commitments["full_name"].len(), 64);
        let other = tier_zero_attribute_commitments(
            &config,
            &serde_json::json!({ "full_name": "Grace", "birth_date": "1990-01-01" }),
        );
        assert_ne!(commitments["full_name"], other["full_name"]);
        assert_eq!(commitments["birth_date"], other["birth_date"]);

        let serialized = serde_json::to_string(&commitments).unwrap();
        assert!(!serialized.contains("Ada"));
        assert!(!serialized.contains("1990-01-01"));

        assert_eq!(
            ocr_attribute_names(Some(&extraction)),
            vec!["birth_date".to_string(), "full_name".to_string()]
        );
        assert!(ocr_attribute_names(None).is_empty());
    }

    #[tokio::test]
    async fn upload_process_confirm_discloses_only_tier_zero_commitments() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let config = test_config(DocumentIntakePolicy::default());
        let uploader = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let validator = Caller::Wallet(format!("doc-validator-{}", Uuid::new_v4()));
        let pdf = sample_pdf();

        let view = create_document_request(&state, &config, &uploader, "application/pdf", &pdf)
            .await
            .expect("upload");
        assert_eq!(view.status, "quarantined");
        assert_eq!(view.page_count, 1);
        assert_eq!(view.size_bytes, pdf.len() as i64);
        assert!(view.ocr_attributes.is_empty());
        let serialized = serde_json::to_string(&view).unwrap();
        for forbidden in [
            "storage_ref",
            "escrowed_key",
            "Ada",
            "1990-01-01",
            uploader.id(),
        ] {
            assert!(
                !serialized.contains(forbidden),
                "view leaked {forbidden}: {serialized}"
            );
        }

        let (storage_ref, _storage_backend): (String, String) = sqlx::query_as(
            "SELECT storage_ref, storage_backend FROM document_intake_requests WHERE id = $1",
        )
        .bind(view.id)
        .fetch_one(&pool)
        .await
        .expect("row exists");
        let stored = state
            .storage
            .load(&storage_ref)
            .await
            .expect("load ciphertext")
            .expect("ciphertext stored");
        assert_ne!(stored, pdf);
        assert!(!stored.windows(5).any(|window| window == b"%PDF-"));

        let clean = mock_for(&config, MockMode::Clean);
        let forbidden_process = process_document_with(&state, &config, &clean, &validator, view.id)
            .await
            .unwrap_err();
        assert!(matches!(forbidden_process, AppError::Forbidden(_)));

        let processed = process_document_with(&state, &config, &clean, &uploader, view.id)
            .await
            .expect("process");
        assert_eq!(processed.status, "processed");
        assert_eq!(processed.scan_passed, Some(true));
        assert!(processed.cdr_applied);
        assert!(processed.ocr_commitment.is_some());
        assert!(processed.safe_rendition_commitment.is_some());
        assert_eq!(
            processed.ocr_attributes,
            vec!["birth_date".to_string(), "full_name".to_string()]
        );
        let processed_json = serde_json::to_string(&processed).unwrap();
        assert!(!processed_json.contains("Ada"));
        assert!(!processed_json.contains("1990-01-01"));

        let same_caller = confirm_document_with(&state, &config, &uploader, view.id)
            .await
            .unwrap_err();
        assert!(matches!(same_caller, AppError::Forbidden(_)));

        let disclosure = confirm_document_with(&state, &config, &validator, view.id)
            .await
            .expect("validator confirms");
        assert_eq!(disclosure.disclosure_tier, 0);
        assert_eq!(disclosure.status, "confirmed");
        assert_eq!(
            disclosure
                .attribute_commitments
                .keys()
                .cloned()
                .collect::<Vec<_>>(),
            vec!["birth_date".to_string(), "full_name".to_string()]
        );
        assert_ne!(disclosure.attribute_commitments["full_name"], "Ada");
        assert_ne!(disclosure.confirmed_by_commitment, validator.id());
        assert_eq!(
            disclosure.confirmed_by_commitment,
            config.actor_commitment(validator.id())
        );
        let disclosure_json = serde_json::to_string(&disclosure).unwrap();
        assert!(!disclosure_json.contains("Ada"));
        assert!(!disclosure_json.contains("1990-01-01"));
        assert!(!disclosure_json.contains(validator.id()));

        let confirmed_view = get_document_with(&state, &config, &validator, view.id)
            .await
            .unwrap();
        assert_eq!(confirmed_view.status, "confirmed");
        assert!(confirmed_view.confirmed_by_commitment.is_some());

        let audit_rows: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
            "SELECT event, outcome, reason_code, actor_commitment \
             FROM document_intake_audit WHERE request_id = $1 ORDER BY id",
        )
        .bind(view.id)
        .fetch_all(&pool)
        .await
        .unwrap();
        let events: Vec<&str> = audit_rows.iter().map(|row| row.0.as_str()).collect();
        assert_eq!(events, vec!["uploaded", "processed", "confirmed"]);
        assert_eq!(audit_rows[0].1, "quarantined");
        assert_eq!(audit_rows[1].1, "ok");
        assert_eq!(audit_rows[2].1, "ok");
        assert_eq!(audit_rows[0].3, config.actor_commitment(uploader.id()));
        assert_eq!(audit_rows[2].3, config.actor_commitment(validator.id()));
        for row in &audit_rows {
            assert_ne!(row.3, uploader.id());
            assert_ne!(row.3, validator.id());
        }

        cleanup_document_test(
            &pool,
            &config,
            &[uploader.id().to_string(), validator.id().to_string()],
            &[view.id],
        )
        .await;
    }

    #[tokio::test]
    async fn queue_lists_only_processed_requests_without_raw_values() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let config = test_config(DocumentIntakePolicy::default());
        let uploader = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let validator = Caller::Wallet(format!("doc-validator-{}", Uuid::new_v4()));

        let view =
            create_document_request(&state, &config, &uploader, "application/pdf", &sample_pdf())
                .await
                .expect("upload");
        let before = list_document_queue_with(&state, &config)
            .await
            .expect("queue");
        assert!(
            !before.iter().any(|item| item.id == view.id),
            "quarantined upload must not appear in the confirmation queue"
        );

        let clean = mock_for(&config, MockMode::Clean);
        process_document_with(&state, &config, &clean, &uploader, view.id)
            .await
            .expect("process");

        let queue = list_document_queue_with(&state, &config)
            .await
            .expect("queue");
        let item = queue
            .iter()
            .find(|item| item.id == view.id)
            .expect("processed upload should be queued");
        assert_eq!(item.status, "processed");
        assert_eq!(item.scan_passed, Some(true));
        assert!(item.cdr_applied);
        assert_eq!(
            item.ocr_attributes,
            vec!["birth_date".to_string(), "full_name".to_string()]
        );
        assert_eq!(
            item.uploaded_by_commitment,
            config.actor_commitment(uploader.id())
        );
        let serialized = serde_json::to_string(&queue).unwrap();
        for forbidden in [
            "storage_ref",
            "escrowed_key",
            "Ada",
            "1990-01-01",
            uploader.id(),
            validator.id(),
        ] {
            assert!(!serialized.contains(forbidden), "queue leaked {forbidden}");
        }

        cleanup_document_test(
            &pool,
            &config,
            &[uploader.id().to_string(), validator.id().to_string()],
            &[view.id],
        )
        .await;
    }

    #[tokio::test]
    async fn reject_purges_ciphertext_row_and_audits_without_raw_actor() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let config = test_config(DocumentIntakePolicy::default());
        let uploader = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let validator = Caller::Wallet(format!("doc-validator-{}", Uuid::new_v4()));

        let view =
            create_document_request(&state, &config, &uploader, "application/pdf", &sample_pdf())
                .await
                .expect("upload");
        let storage_ref: String =
            sqlx::query_scalar("SELECT storage_ref FROM document_intake_requests WHERE id = $1")
                .bind(view.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert!(state.storage.load(&storage_ref).await.unwrap().is_some());

        let receipt = reject_document_with(&state, &config, &validator, view.id)
            .await
            .expect("reject");
        assert_eq!(receipt.status, "rejected");
        assert!(receipt.storage_purged);
        assert!(receipt.key_destroyed);
        assert!(
            state.storage.load(&storage_ref).await.unwrap().is_none(),
            "ciphertext must be purged"
        );
        let remaining: i64 =
            sqlx::query_scalar("SELECT count(*) FROM document_intake_requests WHERE id = $1")
                .bind(view.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(remaining, 0);

        let audit: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
            "SELECT event, outcome, reason_code, actor_commitment \
             FROM document_intake_audit WHERE request_id = $1 ORDER BY id",
        )
        .bind(view.id)
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(audit.len(), 2);
        assert_eq!(audit[1].0, "rejected");
        assert_eq!(audit[1].1, "purged");
        assert_eq!(audit[1].2.as_deref(), Some("rejected_by_caller"));
        assert!(!audit[1].3.contains(validator.id()));
        assert_eq!(audit[1].3, config.actor_commitment(validator.id()));

        cleanup_document_test(
            &pool,
            &config,
            &[uploader.id().to_string(), validator.id().to_string()],
            &[view.id],
        )
        .await;
    }

    struct MissingOcrProcessor;

    impl DocumentProcessor for MissingOcrProcessor {
        fn process(
            &self,
            request: SandboxRequest,
        ) -> BoxFuture<'_, Result<SandboxOutcome, DocumentProcessorError>> {
            Box::pin(async move {
                Ok(SandboxOutcome {
                    scan_passed: true,
                    scan_engine: "test".into(),
                    threat_code: None,
                    cdr_applied: true,
                    safe_rendition: Some(b"terra-safe-rendition\n".to_vec()),
                    forensic_mark: Some(format!("terra-forensic:{}", request.forensic_session)),
                    ocr_extraction: None,
                })
            })
        }
    }

    #[tokio::test]
    async fn process_rejections_purge_for_malware_cdr_mark_and_ocr_failures() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let config = test_config(DocumentIntakePolicy::default());
        let mut actors: Vec<String> = Vec::new();
        let mut request_ids: Vec<Uuid> = Vec::new();

        for (mode, expected_reason) in [
            (MockMode::Malware, "mock_malware"),
            (MockMode::NoCdr, "cdr_missing"),
            (MockMode::BadMark, "forensic_mark_mismatch"),
        ] {
            let uploader = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
            let view = create_document_request(
                &state,
                &config,
                &uploader,
                "application/pdf",
                &sample_pdf(),
            )
            .await
            .expect("upload");
            let storage_ref: String = sqlx::query_scalar(
                "SELECT storage_ref FROM document_intake_requests WHERE id = $1",
            )
            .bind(view.id)
            .fetch_one(&pool)
            .await
            .unwrap();
            let processor = mock_for(&config, mode);
            let err = process_document_with(&state, &config, &processor, &uploader, view.id)
                .await
                .unwrap_err();
            assert!(
                matches!(err, AppError::BadRequest(_)),
                "mode {mode:?} should fail as bad request, got {err:?}"
            );
            assert!(
                state.storage.load(&storage_ref).await.unwrap().is_none(),
                "mode {mode:?} must purge stored bytes"
            );
            let row_count: i64 =
                sqlx::query_scalar("SELECT count(*) FROM document_intake_requests WHERE id = $1")
                    .bind(view.id)
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert_eq!(row_count, 0, "mode {mode:?} must destroy wrapped key");
            let reason: Option<String> = sqlx::query_scalar(
                "SELECT reason_code FROM document_intake_audit \
                 WHERE request_id = $1 AND event = 'rejected' ORDER BY id DESC LIMIT 1",
            )
            .bind(view.id)
            .fetch_optional(&pool)
            .await
            .unwrap()
            .flatten();
            assert_eq!(
                reason.as_deref(),
                Some(expected_reason),
                "mode {mode:?} audit reason"
            );
            actors.push(uploader.id().to_string());
            request_ids.push(view.id);
        }

        let uploader = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let view =
            create_document_request(&state, &config, &uploader, "application/pdf", &sample_pdf())
                .await
                .expect("upload for missing OCR");
        let err = process_document_with(&state, &config, &MissingOcrProcessor, &uploader, view.id)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
        let row_count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM document_intake_requests WHERE id = $1")
                .bind(view.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(row_count, 0);
        let reason: Option<String> = sqlx::query_scalar(
            "SELECT reason_code FROM document_intake_audit \
             WHERE request_id = $1 AND event = 'rejected' ORDER BY id DESC LIMIT 1",
        )
        .bind(view.id)
        .fetch_optional(&pool)
        .await
        .unwrap()
        .flatten();
        assert_eq!(reason.as_deref(), Some("ocr_mismatch"));
        actors.push(uploader.id().to_string());
        request_ids.push(view.id);

        cleanup_document_test(&pool, &config, &actors, &request_ids).await;
    }

    #[tokio::test]
    async fn unavailable_and_failed_processors_keep_quarantine_and_fail_closed() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let config = test_config(DocumentIntakePolicy::default());
        let uploader = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let view =
            create_document_request(&state, &config, &uploader, "application/pdf", &sample_pdf())
                .await
                .expect("upload");

        let unavailable = mock_for(&config, MockMode::Unavailable);
        let err = process_document_with(&state, &config, &unavailable, &uploader, view.id)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::Unavailable(_)));
        let still = get_document_with(&state, &config, &uploader, view.id)
            .await
            .unwrap();
        assert_eq!(still.status, "quarantined");

        let failed = mock_for(&config, MockMode::Failed);
        let err = process_document_with(&state, &config, &failed, &uploader, view.id)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::Internal(_)));
        let still = get_document_with(&state, &config, &uploader, view.id)
            .await
            .unwrap();
        assert_eq!(still.status, "quarantined");

        let outcomes: Vec<String> = sqlx::query_scalar(
            "SELECT outcome FROM document_intake_audit \
             WHERE request_id = $1 AND event = 'processed' ORDER BY id",
        )
        .bind(view.id)
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(outcomes, vec!["unavailable", "failed"]);

        cleanup_document_test(&pool, &config, &[uploader.id().to_string()], &[view.id]).await;
    }

    #[tokio::test]
    async fn expiry_purge_destroys_ciphertext_and_key_retains_audit() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let config = test_config(DocumentIntakePolicy::default());
        let uploader = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let view =
            create_document_request(&state, &config, &uploader, "application/pdf", &sample_pdf())
                .await
                .expect("upload");
        let storage_ref: String =
            sqlx::query_scalar("SELECT storage_ref FROM document_intake_requests WHERE id = $1")
                .bind(view.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        sqlx::query(
            "UPDATE document_intake_requests \
             SET expires_at = now() - interval '1 minute' WHERE id = $1",
        )
        .bind(view.id)
        .execute(&pool)
        .await
        .unwrap();

        let purged = purge_expired_documents_with(&state, &config)
            .await
            .expect("purge expired");
        assert!(purged >= 1);
        assert!(state.storage.load(&storage_ref).await.unwrap().is_none());
        let row_count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM document_intake_requests WHERE id = $1")
                .bind(view.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(row_count, 0);

        let audit: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
            "SELECT event, outcome, reason_code, actor_commitment \
             FROM document_intake_audit WHERE request_id = $1 ORDER BY id",
        )
        .bind(view.id)
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(audit.len(), 2);
        assert_eq!(audit[1].0, "expired");
        assert_eq!(audit[1].1, "purged");
        assert_eq!(audit[1].2.as_deref(), Some("ttl_expired"));
        assert_eq!(
            audit[1].3,
            config.actor_commitment("system:document-expiry")
        );

        cleanup_document_test(&pool, &config, &[uploader.id().to_string()], &[view.id]).await;
    }

    #[tokio::test]
    async fn upload_quota_blocks_window_and_pending_excess() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let uploader_a = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let policy = DocumentIntakePolicy {
            max_uploads_per_window: 1,
            max_uploads_per_day: 100,
            max_pending_requests: 10,
            ..Default::default()
        };
        let config_a = test_config(policy);

        create_document_request(
            &state,
            &config_a,
            &uploader_a,
            "application/pdf",
            &sample_pdf(),
        )
        .await
        .expect("first upload within quota");
        let err = create_document_request(
            &state,
            &config_a,
            &uploader_a,
            "application/pdf",
            &sample_pdf(),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::TooManyRequests(_)));

        cleanup_document_test(&pool, &config_a, &[uploader_a.id().to_string()], &[]).await;

        let uploader_b = Caller::Wallet(format!("doc-uploader-{}", Uuid::new_v4()));
        let policy_b = DocumentIntakePolicy {
            max_uploads_per_window: 100,
            max_uploads_per_day: 100,
            max_pending_requests: 1,
            ..Default::default()
        };
        let config_b = test_config(policy_b);
        create_document_request(
            &state,
            &config_b,
            &uploader_b,
            "application/pdf",
            &sample_pdf(),
        )
        .await
        .expect("first pending request");
        let err = create_document_request(
            &state,
            &config_b,
            &uploader_b,
            "application/pdf",
            &sample_pdf(),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::TooManyRequests(_)));

        cleanup_document_test(&pool, &config_b, &[uploader_b.id().to_string()], &[]).await;
    }
}
