use axum::body::Body;
use axum::extract::{Multipart, OriginalUri, Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::{OptionalSignedRequest, SignedRequest};
use crate::error::AppError;
use crate::privacy::{self, PublicReadAction};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/upload", post(upload_evidence))
        .route("/storage", get(storage_status))
        .route("/storage/probe", post(storage_probe))
        .route("/", get(list_evidence_uploads))
        .route("/{id}", get(get_evidence_upload))
        .route("/{id}/verification", get(get_evidence_verification))
        .route("/{id}/file", get(get_evidence_file))
}

/// Minimum number of independent provider classes that must hold a live,
/// proof-of-possession-verified replica before evidence may be called
/// "verified". Matches the N-of-M replication audit rule (Sprint E/F).
pub const VERIFIED_MIN_PROVIDER_CLASSES: i64 = 2;
/// A proof-of-possession result is considered fresh for this many hours.
/// The scheduler re-challenges replicas hourly; 24 h matches the full-credit
/// reliability window and leaves room for transient provider outages.
pub const POP_PROOF_FRESHNESS_HOURS: i64 = 24;

// ---------------------------------------------------------------------------
// GET  /api/v1/evidence/storage        — active backend durability status
// POST /api/v1/evidence/storage/probe  — privileged write/read/delete probe
// ---------------------------------------------------------------------------

pub async fn storage_status(State(state): State<AppState>) -> Json<serde_json::Value> {
    let status = state.storage.status();
    Json(serde_json::json!({
        "backend": status.backend,
        "replicas": status.replicas,
        "durable": status.durable,
    }))
}

pub async fn storage_probe(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<serde_json::Value>, AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        None,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;
    let probe = state
        .storage
        .probe()
        .await
        .map_err(|e| AppError::internal(format!("storage probe failed: {e}")))?;
    Ok(Json(serde_json::json!({
        "ok": true,
        "backend": probe.backend,
        "durable": probe.durable,
        "bytes": probe.bytes,
        "content_hash": probe.content_hash,
        "elapsed_ms": probe.elapsed_ms,
        "cleanup_ok": probe.cleanup_ok,
    })))
}

// ---------------------------------------------------------------------------
// POST /api/v1/evidence/upload
//
// Accepts a multipart form upload.  Computes SHA-256 over the raw bytes,
// persists to the storage backend, records metadata in the database, and
// returns the content hash + storage reference that the client should use
// when calling the on-chain `add_evidence` instruction.
//
// Optional fields: `parcel_id` (links the upload to a parcel for the
// off-chain gallery) and the `x-wallet` header (Ed25519-signed like every
// authenticated request; when present the wallet is recorded as uploaded_by).
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct EvidenceUploadRow {
    pub id: Uuid,
    pub content_hash: String,
    pub storage_ref: String,
    pub storage_backend: String,
    pub filename: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub uploaded_by: Option<String>,
    pub parcel_id: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub quarantined: bool,
    pub quarantine_reason: Option<String>,
    /// True only when the upload is not quarantined and at least two
    /// independent provider classes hold a fresh, PoP-verified replica.
    pub verified: bool,
    pub verification_status: String,
    pub verified_replica_count: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UploadResponse {
    pub id: Uuid,
    pub content_hash: String,
    pub storage_ref: String,
    pub filename: String,
    pub content_type: String,
    pub size_bytes: u64,
    pub parcel_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct EvidenceListParams {
    pub parcel_id: Option<String>,
    pub content_hash: Option<String>,
}

/// One provider replica considered when deriving evidence verification status.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ReplicaProofView {
    pub replica_id: Uuid,
    pub provider_id: Uuid,
    pub provider_identifier: String,
    pub provider_type: String,
    pub provider_active: bool,
    pub replica_available: bool,
    pub last_proof_at: Option<chrono::DateTime<chrono::Utc>>,
    /// Available/active and proven within the freshness window.
    pub qualifies: bool,
}

#[derive(Debug, Serialize)]
pub struct EvidenceVerificationResponse {
    pub evidence_id: Uuid,
    pub content_hash: String,
    pub status: String,
    pub verified: bool,
    pub quarantined: bool,
    pub quarantine_reason: Option<String>,
    pub required_provider_classes: i64,
    pub verified_provider_class_count: i64,
    pub verified_replica_count: i64,
    pub verified_provider_classes: Vec<String>,
    pub proof_freshness_hours: i64,
    pub replicas: Vec<ReplicaProofView>,
}

/// Shared evidence read model. Verification is derived live from
/// `provider_replicas` + `storage_providers`; it is never self-declared or
/// stored, so revoking availability or letting a PoP proof go stale
/// immediately downgrades the status to `unverified`.
const EVIDENCE_SELECT: &str = r#"
SELECT eu.id, eu.content_hash, eu.storage_ref, eu.storage_backend,
       eu.filename, eu.content_type, eu.size_bytes, eu.uploaded_by,
       eu.parcel_id, eu.created_at, eu.quarantined, eu.quarantine_reason,
       (NOT eu.quarantined AND v.provider_class_count >= 2) AS verified,
       CASE
           WHEN eu.quarantined THEN 'quarantined'
           WHEN v.provider_class_count >= 2 THEN 'verified'
           ELSE 'unverified'
       END AS verification_status,
       v.replica_count AS verified_replica_count
FROM evidence_uploads eu
LEFT JOIN LATERAL (
    SELECT
        count(r.id) AS replica_count,
        count(DISTINCT p.provider_type) AS provider_class_count
    FROM provider_replicas r
    JOIN storage_providers p ON p.id = r.provider_id
    WHERE regexp_replace(lower(COALESCE(r.content_address, '')), '^sha256:', '')
              = lower(eu.content_hash)
      AND r.is_available = true
      AND p.is_active = true
      AND r.last_proof_at IS NOT NULL
      AND r.last_proof_at >= now() - interval '24 hours'
) v ON true
"#;

fn evidence_status(
    quarantined: bool,
    verified_provider_classes: &[String],
) -> (&'static str, bool) {
    if quarantined {
        ("quarantined", false)
    } else if verified_provider_classes.len() as i64 >= VERIFIED_MIN_PROVIDER_CLASSES {
        ("verified", true)
    } else {
        ("unverified", false)
    }
}

/// Apply the intake policy to one upload (see `crate::intake`).
///
/// Returns `(quarantined, reason)`. Unknown content types, oversize files,
/// MIME/magic mismatches, oversized images and archive bombs are stored but
/// flagged so they cannot be served until reviewed. This is a pure function so
/// the policy is unit-tested without multipart plumbing.
fn quarantine_decision(
    content_type: &str,
    bytes: &[u8],
    policy: &crate::intake::IntakePolicy,
) -> (bool, Option<String>) {
    crate::intake::quarantine_decision(content_type, bytes, policy)
}

/// Upload evidence file. Requires authenticated request (SignedRequest).
/// The caller's wallet address is recorded as `uploaded_by` for provenance.
///
/// Intake performs quarantine checks:
///   - SHA-256 digest of bytes is computed and stored as `content_hash`.
///   - Content type must be in the allow-list (image/*, application/pdf,
///     text/*, application/json). Unknown types are quarantined.
///   - Size must not exceed EVIDENCE_MAX_SIZE_BYTES (default 50 MB).
///   - Failing any check sets `quarantined=true` with a reason; the bytes
///     are still stored but flagged as untrusted.
pub async fn upload_evidence(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<UploadResponse>), AppError> {
    // Require an authenticated signer: a connected wallet (the browser upload
    // client), the API authority, or the PQ authority. A wallet header alone
    // is never attribution — uploaded_by is set only when the wallet
    // signature itself verifies.
    let wallet = headers
        .get("x-wallet")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let mut uploaded_by: Option<String> = None;
    let mut wallet_verified = false;
    if let Some(wallet_ref) = wallet.as_deref()
        && auth
            .verify_wallet(wallet_ref, "POST", "/api/v1/evidence/upload")
            .is_ok()
    {
        uploaded_by = Some(wallet_ref.to_string());
        wallet_verified = true;
    }
    if !wallet_verified {
        crate::auth::verify_authority_or_wallet_or_pq(
            &auth,
            &headers,
            state.api_authority.0.as_ref(),
            None,
            state.api_pq_authority.as_ref(),
            state.api_slh_dsa_authority.as_ref(),
            "POST",
            "/api/v1/evidence/upload",
        )?;
    }

    let mut filename = String::from("unknown");
    let mut content_type = String::from("application/octet-stream");
    let mut parcel_id: Option<String> = None;
    let mut data: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(format!("multipart error: {e}")))?
    {
        match field.name() {
            Some("file") => {
                filename = field.file_name().unwrap_or("unknown").to_string();
                content_type = field
                    .content_type()
                    .unwrap_or("application/octet-stream")
                    .to_string();
                data = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|e| AppError::bad_request(format!("read error: {e}")))?
                        .to_vec(),
                );
            }
            Some("parcel_id") => {
                let value = field
                    .text()
                    .await
                    .map_err(|e| AppError::bad_request(format!("read error: {e}")))?;
                let value = value.trim().to_string();
                parcel_id = if value.is_empty() { None } else { Some(value) };
            }
            _ => {}
        }
    }

    let bytes = data.ok_or_else(|| AppError::bad_request("missing 'file' field"))?;

    if bytes.is_empty() {
        return Err(AppError::bad_request("empty file"));
    }

    let policy = crate::intake::IntakePolicy::from_env();

    // --- Quarantine checks -------------------------------------------------
    // Allow-list, size cap, magic-byte MIME match, image pixel/dimension caps
    // and archive expansion limits: failing any check quarantines the upload
    // rather than rejecting it, so the bytes are preserved as evidence while
    // being blocked from serving until reviewed.
    let (quarantined, quarantine_reason) = quarantine_decision(&content_type, &bytes, &policy);

    // Store the artifact regardless (quarantined bytes are still stored but
    // flagged; they cannot be served via GET /evidence/{id}/file until
    // unquarantined).
    let artifact = state
        .storage
        .store(&filename, &content_type, &bytes)
        .await
        .map_err(|e| AppError::bad_request(format!("storage error: {e}")))?;

    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO evidence_uploads
            (id, content_hash, storage_ref, storage_backend, filename, content_type, size_bytes, uploaded_by, parcel_id, quarantined, quarantine_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    )
    .bind(id)
    .bind(hex::encode(artifact.content_hash))
    .bind(&artifact.storage_ref)
    .bind(&artifact.backend_name)
    .bind(&filename)
    .bind(&content_type)
    .bind(artifact.size_bytes as i64)
    .bind(&uploaded_by)
    .bind(&parcel_id)
    .bind(quarantined)
    .bind(&quarantine_reason)
    .execute(&state.pool)
    .await?;

    let row =
        sqlx::query_as::<_, EvidenceUploadRow>(&format!("{EVIDENCE_SELECT} WHERE eu.id = $1"))
            .bind(id)
            .fetch_one(&state.pool)
            .await?;

    Ok((
        StatusCode::CREATED,
        Json(UploadResponse {
            id: row.id,
            content_hash: row.content_hash,
            storage_ref: row.storage_ref,
            filename: row.filename,
            content_type: row.content_type,
            size_bytes: artifact.size_bytes,
            parcel_id: row.parcel_id,
        }),
    ))
}

/// List uploaded evidence records, optionally filtered by parcel or hash.
fn redact_evidence_row(row: &mut EvidenceUploadRow) {
    row.content_hash = "redacted".into();
    row.storage_ref = "redacted".into();
    row.storage_backend = "redacted".into();
    row.filename = "redacted".into();
    row.content_type = "application/octet-stream".into();
    row.size_bytes = 0;
    row.uploaded_by = None;
    row.parcel_id = None;
    row.quarantined = false;
    row.quarantine_reason = None;
    row.verified = false;
    row.verification_status = "redacted".into();
    row.verified_replica_count = 0;
}

fn evidence_privacy_keys(row: &EvidenceUploadRow) -> Vec<String> {
    let mut keys = vec![row.id.to_string(), row.content_hash.clone()];
    if let Some(parcel) = &row.parcel_id {
        keys.push(parcel.clone());
    }
    keys
}

async fn evidence_privacy_action(
    state: &AppState,
    row: &EvidenceUploadRow,
    auth: &OptionalSignedRequest,
    headers: &HeaderMap,
    method: &str,
    path: &str,
) -> Result<PublicReadAction, AppError> {
    let caller = privacy::caller_auth(state, auth.0.as_ref(), headers, method, path);
    let authorized = caller.owns(row.uploaded_by.as_deref());
    let keys = evidence_privacy_keys(row);
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    privacy::public_read_action_for(&state.pool, &refs, authorized).await
}

pub async fn list_evidence_uploads(
    State(state): State<AppState>,
    Query(params): Query<EvidenceListParams>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<Vec<EvidenceUploadRow>>, AppError> {
    let rows = match (params.parcel_id, params.content_hash) {
        (Some(parcel), Some(hash)) => {
            sqlx::query_as::<_, EvidenceUploadRow>(&format!(
                "{EVIDENCE_SELECT} WHERE eu.parcel_id = $1 AND eu.content_hash = $2 \
                 ORDER BY eu.created_at DESC LIMIT 200"
            ))
            .bind(parcel)
            .bind(hash)
            .fetch_all(&state.pool)
            .await?
        }
        (Some(parcel), None) => {
            sqlx::query_as::<_, EvidenceUploadRow>(&format!(
                "{EVIDENCE_SELECT} WHERE eu.parcel_id = $1 \
                 ORDER BY eu.created_at DESC LIMIT 200"
            ))
            .bind(parcel)
            .fetch_all(&state.pool)
            .await?
        }
        (None, Some(hash)) => {
            sqlx::query_as::<_, EvidenceUploadRow>(&format!(
                "{EVIDENCE_SELECT} WHERE eu.content_hash = $1 \
                 ORDER BY eu.created_at DESC LIMIT 200"
            ))
            .bind(hash)
            .fetch_all(&state.pool)
            .await?
        }
        (None, None) => {
            sqlx::query_as::<_, EvidenceUploadRow>(&format!(
                "{EVIDENCE_SELECT} ORDER BY eu.created_at DESC LIMIT 100"
            ))
            .fetch_all(&state.pool)
            .await?
        }
    };
    let caller = privacy::caller_auth(
        &state,
        auth.0.as_ref(),
        &headers,
        "GET",
        "/api/v1/evidence/",
    );
    let mut keys = Vec::new();
    for row in &rows {
        keys.extend(evidence_privacy_keys(row));
    }
    let map = privacy::effective_many(&state.pool, &keys).await?;
    let mut out = Vec::with_capacity(rows.len());
    for mut row in rows {
        let state = evidence_privacy_keys(&row)
            .iter()
            .filter_map(|key| map.get(&privacy::normalize_subject(key)))
            .map(|entry| entry.state)
            .max_by_key(|state| state.severity())
            .unwrap_or(privacy::PrivacyState::Public);
        let authorized = caller.owns(row.uploaded_by.as_deref());
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(row),
            PublicReadAction::Redact => {
                redact_evidence_row(&mut row);
                out.push(row);
            }
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

/// Get a single evidence upload by id.
pub async fn get_evidence_upload(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<EvidenceUploadRow>, AppError> {
    let mut row =
        sqlx::query_as::<_, EvidenceUploadRow>(&format!("{EVIDENCE_SELECT} WHERE eu.id = $1"))
            .bind(id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| AppError::not_found("evidence upload not found"))?;
    let path = format!("/api/v1/evidence/{id}");
    match evidence_privacy_action(&state, &row, &auth, &headers, "GET", &path).await? {
        PublicReadAction::Allow => Ok(Json(row)),
        PublicReadAction::Redact => {
            redact_evidence_row(&mut row);
            Ok(Json(row))
        }
        PublicReadAction::NotFound => Err(AppError::not_found("evidence upload not found")),
    }
}

/// Get the derived verification status for one evidence upload, listing every
/// replica that references the same content address. `verified` is true only
/// when the upload is not quarantined and at least two independent provider
/// classes hold an available replica with a fresh proof of possession.
pub async fn get_evidence_verification(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<EvidenceVerificationResponse>, AppError> {
    let row =
        sqlx::query_as::<_, EvidenceUploadRow>(&format!("{EVIDENCE_SELECT} WHERE eu.id = $1"))
            .bind(id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| AppError::not_found("evidence upload not found"))?;
    let path = format!("/api/v1/evidence/{id}/verification");
    match evidence_privacy_action(&state, &row, &auth, &headers, "GET", &path).await? {
        PublicReadAction::Allow => {}
        PublicReadAction::Redact => {
            return Err(AppError::Forbidden(
                "evidence verification has been redacted by a privacy decision".into(),
            ));
        }
        PublicReadAction::NotFound => {
            return Err(AppError::not_found("evidence upload not found"));
        }
    }

    let replicas = sqlx::query_as::<_, ReplicaProofView>(
        r#"
        SELECT r.id AS replica_id,
               p.id AS provider_id,
               p.provider_id AS provider_identifier,
               p.provider_type,
               p.is_active AS provider_active,
               r.is_available AS replica_available,
               r.last_proof_at,
               (r.is_available = true
                AND p.is_active = true
                AND r.last_proof_at IS NOT NULL
                AND r.last_proof_at >= now() - make_interval(hours => $2)
               ) AS qualifies
        FROM provider_replicas r
        JOIN storage_providers p ON p.id = r.provider_id
        WHERE regexp_replace(lower(COALESCE(r.content_address, '')), '^sha256:', '')
                  = lower($1)
        ORDER BY p.provider_type, p.provider_id, r.component_id
        "#,
    )
    .bind(&row.content_hash)
    .bind(POP_PROOF_FRESHNESS_HOURS as i32)
    .fetch_all(&state.pool)
    .await?;

    let mut classes: Vec<String> = replicas
        .iter()
        .filter(|replica| replica.qualifies)
        .map(|replica| replica.provider_type.clone())
        .collect();
    classes.sort();
    classes.dedup();

    let (status, verified) = evidence_status(row.quarantined, &classes);

    Ok(Json(EvidenceVerificationResponse {
        evidence_id: row.id,
        content_hash: row.content_hash,
        status: status.to_string(),
        verified,
        quarantined: row.quarantined,
        quarantine_reason: row.quarantine_reason,
        required_provider_classes: VERIFIED_MIN_PROVIDER_CLASSES,
        verified_provider_class_count: classes.len() as i64,
        verified_replica_count: replicas.iter().filter(|r| r.qualifies).count() as i64,
        verified_provider_classes: classes,
        proof_freshness_hours: POP_PROOF_FRESHNESS_HOURS,
        replicas,
    }))
}

// ---------------------------------------------------------------------------
// GET /api/v1/evidence/{id}/file — stream the stored bytes.
//
// Single-range support (206) so <video> elements can seek; everything else
// gets the full body (200). Evidence files are capped at EVIDENCE_MAX_SIZE
// (50 MB default), so the body is buffered rather than streamed from disk.
// ---------------------------------------------------------------------------

fn parse_single_range(value: &str, len: usize) -> Option<(usize, usize)> {
    let spec = value.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None; // multi-range not supported — caller falls back to 200
    }
    let (start_s, end_s) = spec.split_once('-')?;
    let start: usize = start_s.trim().parse().ok()?;
    let end: usize = if end_s.trim().is_empty() {
        len.saturating_sub(1)
    } else {
        end_s.trim().parse().ok()?
    };
    if start >= len || end < start {
        return None;
    }
    Some((start, end.min(len - 1)))
}

pub async fn get_evidence_file(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let row =
        sqlx::query_as::<_, EvidenceUploadRow>(&format!("{EVIDENCE_SELECT} WHERE eu.id = $1"))
            .bind(id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| AppError::not_found("evidence upload not found"))?;
    let path = format!("/api/v1/evidence/{id}/file");
    match evidence_privacy_action(&state, &row, &auth, &headers, "GET", &path).await? {
        PublicReadAction::Allow => {}
        PublicReadAction::Redact => {
            return Err(AppError::Forbidden(
                "evidence file is protected by a redaction decision".into(),
            ));
        }
        PublicReadAction::NotFound => {
            return Err(AppError::not_found("evidence upload not found"));
        }
    }

    if row.quarantined {
        return Err(AppError::Forbidden(
            row.quarantine_reason
                .clone()
                .unwrap_or_else(|| "evidence is quarantined".to_string()),
        ));
    }

    let bytes = state
        .storage
        .load(&row.storage_ref)
        .await
        .map_err(|e| AppError::internal(format!("storage read error: {e}")))?
        .ok_or_else(|| AppError::not_found("evidence bytes no longer stored"))?;

    let len = bytes.len();
    let content_type = row.content_type.clone();

    let range = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| parse_single_range(value, len));

    let (status, body, content_range) = match range {
        Some((start, end)) => (
            StatusCode::PARTIAL_CONTENT,
            bytes[start..=end].to_vec(),
            Some(format!("bytes {start}-{end}/{len}")),
        ),
        None => (StatusCode::OK, bytes, None),
    };

    // Let hyper derive Content-Length from the body actually being sent (the
    // slice for range responses); Content-Range reports the full length.
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = status;
    let headers_mut = response.headers_mut();
    headers_mut.insert(header::CONTENT_TYPE, content_type.parse().unwrap());
    headers_mut.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("private, no-store"),
    );
    headers_mut.insert(header::ACCEPT_RANGES, "bytes".parse().unwrap());
    if let Some(content_range) = content_range {
        headers_mut.insert(header::CONTENT_RANGE, content_range.parse().unwrap());
    }
    Ok(response)
}

#[cfg(test)]
#[allow(clippy::items_after_test_module)]
mod tests {
    use super::*;
    fn anon() -> (OptionalSignedRequest, HeaderMap) {
        (OptionalSignedRequest(None), HeaderMap::new())
    }
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use sha2::Digest;
    use tower::ServiceExt;

    // -----------------------------------------------------------------------
    // EvidenceUploadRow serialization
    // -----------------------------------------------------------------------
    // UploadResponse serialization
    // -----------------------------------------------------------------------

    #[test]
    fn upload_response_serializes() {
        let resp = UploadResponse {
            id: Uuid::nil(),
            content_hash: "aabb".into(),
            storage_ref: "2026/09/09/test.txt".into(),
            filename: "test.txt".into(),
            content_type: "text/plain".into(),
            size_bytes: 42,
            parcel_id: None,
        };
        let json = serde_json::to_string(&resp).unwrap();
        assert!(json.contains("content_hash"));
        assert!(json.contains("storage_ref"));
        assert!(json.contains("filename"));
        assert!(json.contains("size_bytes"));
        assert!(json.contains("parcel_id"));
    }

    #[test]
    fn upload_response_roundtrips() {
        let resp = UploadResponse {
            id: Uuid::new_v4(),
            content_hash: hex::encode([0xAB; 32]),
            storage_ref: "2026/09/09/abc_photo.jpg".into(),
            filename: "photo.jpg".into(),
            content_type: "image/jpeg".into(),
            size_bytes: 1024 * 512,
            parcel_id: Some("PARCEL-1".into()),
        };
        let json = serde_json::to_string(&resp).unwrap();
        let decoded: UploadResponse = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded.id, resp.id);
        assert_eq!(decoded.content_hash, resp.content_hash);
        assert_eq!(decoded.storage_ref, resp.storage_ref);
        assert_eq!(decoded.size_bytes, resp.size_bytes);
        assert_eq!(decoded.parcel_id.as_deref(), Some("PARCEL-1"));
    }

    // -----------------------------------------------------------------------
    // Storage adapter — local filesystem
    // -----------------------------------------------------------------------

    #[tokio::test]
    async fn storage_local_writes_file_and_returns_hash() {
        let tmp = tempfile::tempdir().unwrap();
        let backend = crate::storage::StorageBackend::Local {
            root: tmp.path().to_path_buf(),
        };

        let data = b"hello terra evidence";
        let artifact = backend.store("test.txt", "text/plain", data).await.unwrap();

        // Content hash must be SHA-256 of the data.
        let expected_hash: [u8; 32] = sha2::Sha256::digest(data).into();
        assert_eq!(artifact.content_hash, expected_hash);
        // content_type is recorded by the upload route (DB column), not StoredArtifact.
        assert_eq!(artifact.size_bytes, data.len() as u64);
        assert_eq!(artifact.backend_name, "local");

        // Storage ref must be a relative path under a date directory.
        assert!(artifact.storage_ref.contains("test.txt"));
        let full_path = tmp.path().join(&artifact.storage_ref);
        assert!(full_path.exists(), "file should exist on disk");

        // File contents must match.
        let written = tokio::fs::read(&full_path).await.unwrap();
        assert_eq!(written, data);
    }

    #[tokio::test]
    async fn storage_local_deduplicates_by_uuid_prefix() {
        let tmp = tempfile::tempdir().unwrap();
        let backend = crate::storage::StorageBackend::Local {
            root: tmp.path().to_path_buf(),
        };

        let a1 = backend
            .store("photo.jpg", "image/jpeg", b"data1")
            .await
            .unwrap();
        let a2 = backend
            .store("photo.jpg", "image/jpeg", b"data2")
            .await
            .unwrap();

        // Same filename → different UUID prefix → different storage_ref.
        assert_ne!(a1.storage_ref, a2.storage_ref);
        // But same content hash for same data.
        let a3 = backend
            .store("photo.jpg", "image/jpeg", b"data1")
            .await
            .unwrap();
        assert_eq!(a1.content_hash, a3.content_hash);
    }

    #[tokio::test]
    async fn storage_local_sanitizes_path_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        let backend = crate::storage::StorageBackend::Local {
            root: tmp.path().to_path_buf(),
        };

        let artifact = backend
            .store("../../../etc/passwd", "text/plain", b"nope")
            .await
            .unwrap();

        // Slash characters must be stripped — no raw path traversal.
        assert!(!artifact.storage_ref.contains("/../../../"));
        // The file must live under the root temp dir, not elsewhere.
        let full_path = tmp.path().join(&artifact.storage_ref);
        assert!(full_path.starts_with(tmp.path()));
    }

    #[tokio::test]
    async fn storage_local_empty_data() {
        let tmp = tempfile::tempdir().unwrap();
        let backend = crate::storage::StorageBackend::Local {
            root: tmp.path().to_path_buf(),
        };

        let artifact = backend.store("empty.txt", "text/plain", b"").await.unwrap();
        assert_eq!(artifact.size_bytes, 0);
        assert_eq!(
            artifact.content_hash,
            <[u8; 32]>::from(sha2::Sha256::digest(b""))
        );
    }

    #[tokio::test]
    async fn storage_local_date_directory_structure() {
        let tmp = tempfile::tempdir().unwrap();
        let backend = crate::storage::StorageBackend::Local {
            root: tmp.path().to_path_buf(),
        };

        let artifact = backend
            .store("doc.pdf", "application/pdf", b"pdf-content")
            .await
            .unwrap();

        // Storage ref should start with YYYY/MM/DD/
        let today = chrono::Utc::now().format("%Y/%m/%d").to_string();
        assert!(artifact.storage_ref.starts_with(&today));
    }

    // -----------------------------------------------------------------------
    // Multipart integration — handler via axum test
    // -----------------------------------------------------------------------

    use crate::auth::ApiAuthority;
    use crate::storage::StorageBackend;
    use std::sync::Arc;
    fn evidence_app() -> axum::Router {
        let pool = sqlx::PgPool::connect_lazy("postgres://x:x@localhost/x").unwrap();
        let state = AppState {
            pool,
            geo: None,
            api_authority: ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test-evidence"),
            }),
            zk: None,
        };
        axum::Router::new()
            .route("/upload", post(upload_evidence))
            .with_state(state)
    }

    /// Build a minimal multipart/form-data body with one file field.
    fn build_multipart(filename: &str, content_type: &str, data: &[u8]) -> Vec<u8> {
        let boundary = "----TerraTestBoundary";
        let mut body = Vec::new();

        // Opening boundary
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        // Content-Disposition header
        body.extend_from_slice(
            format!("Content-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n")
                .as_bytes(),
        );
        body.extend_from_slice(format!("Content-Type: {content_type}\r\n\r\n").as_bytes());
        // File content
        body.extend_from_slice(data);
        // Closing boundary
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

        body
    }

    #[tokio::test]
    async fn upload_requires_authentication() {
        let body = build_multipart("test.txt", "text/plain", b"hello world");

        // Without SignedRequest headers, the handler must reject with 401.
        let resp = evidence_app()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/upload")
                    .header(
                        "content-type",
                        "multipart/form-data; boundary=----TerraTestBoundary",
                    )
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn upload_rejects_empty_multipart() {
        // Even with auth, empty multipart should fail.
        let boundary = "----TerraTestBoundary";
        let body = format!(
            "--{boundary}\r\n\
             Content-Disposition: form-data; name=\"other\"\r\n\r\n\
             value\r\n\
             --{boundary}--\r\n"
        );

        // Note: this test will actually get 401 (no auth) before reaching
        // the multipart validation. That's correct behavior.
        let resp = evidence_app()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/upload")
                    .header(
                        "content-type",
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        // Auth is checked first — 401 without SignedRequest headers.
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    // -----------------------------------------------------------------------
    // EvidenceUploadRow serialization
    // -----------------------------------------------------------------------

    #[test]
    fn quarantine_policy_flags_bad_type_and_oversize() {
        let max = 1024;
        let policy = crate::intake::IntakePolicy {
            max_size_bytes: max,
            ..Default::default()
        };
        assert!(quarantine_decision("image/png", b"not-a-png", &policy).0);
        let png = {
            let mut bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
            bytes.extend_from_slice(&[0, 0, 0, 13]);
            bytes.extend_from_slice(b"IHDR");
            bytes.extend_from_slice(&1u32.to_be_bytes());
            bytes.extend_from_slice(&1u32.to_be_bytes());
            bytes.extend_from_slice(&[8, 2, 0, 0, 0, 0, 0, 0, 0]);
            bytes
        };
        assert_eq!(
            quarantine_decision("image/png", &png, &policy),
            (false, None)
        );
        assert_eq!(
            quarantine_decision("application/pdf", b"%PDF-1.7", &policy),
            (false, None)
        );

        let (bad_type, reason) = quarantine_decision("application/x-msdownload", b"hello", &policy);
        assert!(bad_type);
        assert!(reason.unwrap().contains("disallowed content type"));

        let (too_large, reason) = quarantine_decision("text/plain", &vec![b'a'; max + 1], &policy);
        assert!(too_large);
        assert!(reason.unwrap().contains("file too large"));
    }

    #[test]
    fn evidence_row_serializes() {
        let row = EvidenceUploadRow {
            id: Uuid::nil(),
            content_hash: hex::encode([0xAA; 32]),
            storage_ref: "2026/09/09/test".into(),
            storage_backend: "local".into(),
            filename: "doc.pdf".into(),
            content_type: "application/pdf".into(),
            size_bytes: 1024,
            uploaded_by: None,
            parcel_id: Some("PARCEL-2".into()),
            created_at: chrono::Utc::now(),
            quarantined: false,
            quarantine_reason: None,
            verified: true,
            verification_status: "verified".into(),
            verified_replica_count: 2,
        };
        let json = serde_json::to_string(&row).unwrap();
        assert!(json.contains("content_hash"));
        assert!(json.contains("storage_ref"));
        assert!(json.contains("filename"));
        assert!(json.contains("size_bytes"));
        assert!(json.contains("uploaded_by"));
        assert!(json.contains("parcel_id"));
        assert!(json.contains("verification_status"));
        assert!(json.contains("\"verified\":true"));
    }

    #[test]
    fn evidence_redaction_replaces_protected_fields() {
        let mut row = EvidenceUploadRow {
            id: Uuid::nil(),
            content_hash: hex::encode([0xAA; 32]),
            storage_ref: "private/ref".into(),
            storage_backend: "local".into(),
            filename: "sensitive.pdf".into(),
            content_type: "application/pdf".into(),
            size_bytes: 2048,
            uploaded_by: Some("owner-wallet".into()),
            parcel_id: Some("PARCEL-1".into()),
            created_at: chrono::Utc::now(),
            quarantined: false,
            quarantine_reason: None,
            verified: true,
            verification_status: "verified".into(),
            verified_replica_count: 2,
        };
        redact_evidence_row(&mut row);
        assert_eq!(row.filename, "redacted");
        assert_eq!(row.content_hash, "redacted");
        assert_eq!(row.uploaded_by, None);
        assert_eq!(row.parcel_id, None);
        assert_eq!(row.verification_status, "redacted");
        assert!(!row.verified);
    }

    #[test]
    fn evidence_status_requires_two_independent_provider_classes() {
        assert_eq!(evidence_status(false, &[]), ("unverified", false));
        assert_eq!(
            evidence_status(false, &["object_storage".to_string()]),
            ("unverified", false)
        );
        assert_eq!(
            evidence_status(false, &["ipfs".to_string(), "object_storage".to_string()]),
            ("verified", true)
        );
        assert_eq!(
            evidence_status(true, &["ipfs".to_string(), "object_storage".to_string()]),
            ("quarantined", false)
        );
    }

    // -----------------------------------------------------------------------
    // File serving — range parsing + storage load
    // -----------------------------------------------------------------------

    #[test]
    fn range_parsing_supports_common_forms() {
        // Full open-ended range.
        assert_eq!(parse_single_range("bytes=0-99", 200), Some((0, 99)));
        // Open-ended suffix of the body.
        assert_eq!(parse_single_range("bytes=100-", 200), Some((100, 199)));
        // End clamped to the last byte.
        assert_eq!(parse_single_range("bytes=150-999", 200), Some((150, 199)));
        // Multi-range unsupported → None (caller answers 200).
        assert_eq!(parse_single_range("bytes=0-1,5-9", 200), None);
        // Start beyond EOF → unsatisfiable → None.
        assert_eq!(parse_single_range("bytes=500-", 200), None);
        // Malformed / non-bytes values.
        assert_eq!(parse_single_range("items=0-1", 200), None);
        assert_eq!(parse_single_range("bytes=abc-", 200), None);
        assert_eq!(parse_single_range("", 200), None);
    }

    #[tokio::test]
    async fn storage_local_load_roundtrips() {
        let tmp = tempfile::tempdir().unwrap();
        let backend = crate::storage::StorageBackend::Local {
            root: tmp.path().to_path_buf(),
        };

        let data = b"roundtrip me";
        let artifact = backend.store("a.txt", "text/plain", data).await.unwrap();
        let loaded = backend.load(&artifact.storage_ref).await.unwrap().unwrap();
        assert_eq!(loaded, data);
    }

    #[tokio::test]
    async fn storage_local_load_rejects_traversal_and_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let backend = crate::storage::StorageBackend::Local {
            root: tmp.path().to_path_buf(),
        };

        // Crafted traversal ref must not escape the root.
        assert!(backend.load("../../etc/passwd").await.is_err());
        // A benign missing ref is simply None.
        assert!(
            backend
                .load("2099/01/01/ghost.bin")
                .await
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn purge_deletes_only_expired_evidence() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed evidence purge test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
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
        let expired_id = Uuid::new_v4();
        let live_id = Uuid::new_v4();
        for (id, expires) in [
            (expired_id, "now() - interval '1 hour'"),
            (live_id, "now() + interval '1 hour'"),
        ] {
            let sql = format!(
                "INSERT INTO evidence_uploads
                    (id, content_hash, storage_ref, storage_backend, filename,
                     content_type, size_bytes, quarantined, quarantine_reason, expires_at)
                 VALUES ($1, $2, '2099/01/01/x', 'local', 'x', 'text/plain', 1,
                         true, 'test', {expires})"
            );
            sqlx::query(&sql)
                .bind(id)
                .bind(format!("{:064x}", Uuid::new_v4().as_u128()))
                .execute(&pool)
                .await
                .expect("insert evidence row");
        }

        let purged = purge_expired_evidence(&state).await.expect("purge");
        assert!(purged >= 1);
        let remaining: Vec<(Uuid,)> =
            sqlx::query_as("SELECT id FROM evidence_uploads WHERE id = ANY($1)")
                .bind(&[expired_id, live_id][..])
                .fetch_all(&pool)
                .await
                .expect("read remaining rows");
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].0, live_id, "only the live row survives");

        sqlx::query("DELETE FROM evidence_uploads WHERE id = $1")
            .bind(live_id)
            .execute(&pool)
            .await
            .expect("clean up");
    }

    #[tokio::test]
    async fn evidence_verification_requires_two_fresh_independent_provider_classes() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed evidence verification test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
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

        let evidence_id = Uuid::new_v4();
        let content_hash = format!("{:064x}", Uuid::new_v4().as_u128());
        let address = format!("sha256:{content_hash}");
        sqlx::query(
            "INSERT INTO evidence_uploads
                (id, content_hash, storage_ref, storage_backend, filename,
                 content_type, size_bytes, quarantined, quarantine_reason)
             VALUES ($1, $2, '2099/01/01/x', 'local', 'x', 'text/plain', 4, false, NULL)",
        )
        .bind(evidence_id)
        .bind(&content_hash)
        .execute(&pool)
        .await
        .expect("insert evidence row");

        // Provider IDs unique per run to coexist with other test data.
        let provider_ids = [
            Uuid::new_v4(),
            Uuid::new_v4(),
            Uuid::new_v4(),
            Uuid::new_v4(),
        ];
        let provider_specs = [
            ("object_storage", true),
            ("object_storage", true),
            ("ipfs", true),
            ("ipfs", false),
        ];
        let replica_ids: Vec<Uuid> = (0..provider_specs.len()).map(|_| Uuid::new_v4()).collect();
        for (i, ((provider_type, active), provider_id)) in
            provider_specs.iter().zip(provider_ids.iter()).enumerate()
        {
            sqlx::query(
                "INSERT INTO storage_providers
                    (id, provider_id, name, provider_type, base_url, is_active)
                 VALUES ($1, $2, $3, $4, 'https://provider.example.com', $5)",
            )
            .bind(provider_id)
            .bind(format!("evidence-verify-{i}-{}", Uuid::new_v4()))
            .bind(format!("Evidence verify provider {i}"))
            .bind(provider_type)
            .bind(active)
            .execute(&pool)
            .await
            .expect("insert provider");

            sqlx::query(
                "INSERT INTO provider_replicas
                    (id, provider_id, component_id, component_version, storage_reference,
                     version, content_address, is_available, last_proof_at)
                 VALUES ($1, $2, $3, 'v1', 'ref', '1', $4, true, NULL)",
            )
            .bind(replica_ids[i])
            .bind(provider_id)
            .bind(format!("evidence-verify-{}", Uuid::new_v4()))
            .bind(&address)
            .execute(&pool)
            .await
            .expect("insert replica");
        }

        // 0 replicas proven yet -> unverified even though 4 providers exist.
        let report =
            get_evidence_verification(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .expect("verification report");
        assert!(!report.verified);
        assert_eq!(report.status, "unverified");
        assert_eq!(report.verified_replica_count, 0);
        assert_eq!(report.verified_provider_class_count, 0);

        // One provider class (two object_storage providers), both fresh ->
        // still unverified: raw replica count is not independence.
        for id in &replica_ids[..2] {
            sqlx::query("UPDATE provider_replicas SET last_proof_at = now() WHERE id = $1")
                .bind(id)
                .execute(&pool)
                .await
                .expect("mark fresh proof");
        }
        let report =
            get_evidence_verification(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .expect("verification report");
        assert!(!report.verified);
        assert_eq!(report.status, "unverified");
        assert_eq!(report.verified_replica_count, 2);
        assert_eq!(report.verified_provider_class_count, 1);
        assert_eq!(report.verified_provider_classes, vec!["object_storage"]);

        // A second provider class (ipfs) with a fresh proof -> verified.
        sqlx::query("UPDATE provider_replicas SET last_proof_at = now() WHERE id = $1")
            .bind(replica_ids[2])
            .execute(&pool)
            .await
            .expect("mark fresh ipfs proof");
        let report =
            get_evidence_verification(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .expect("verification report");
        assert!(report.verified);
        assert_eq!(report.status, "verified");
        assert_eq!(report.verified_replica_count, 3);
        assert_eq!(report.verified_provider_class_count, 2);
        assert_eq!(
            report.verified_provider_classes,
            vec!["ipfs", "object_storage"]
        );

        // The list/get read model exposes the same derived status.
        let rows = list_evidence_uploads(
            State(state.clone()),
            Query(EvidenceListParams {
                parcel_id: None,
                content_hash: Some(content_hash.clone()),
            }),
            anon().0,
            anon().1,
        )
        .await
        .expect("list evidence")
        .0;
        let listed = rows
            .iter()
            .find(|row| row.id == evidence_id)
            .expect("uploaded row present");
        assert!(listed.verified);
        assert_eq!(listed.verification_status, "verified");
        assert_eq!(listed.verified_replica_count, 3);

        let row = get_evidence_upload(State(state.clone()), Path(evidence_id), anon().0, anon().1)
            .await
            .expect("get evidence")
            .0;
        assert!(row.verified);

        // Protocol privacy decision: REDACTED returns a placeholder, TOMBSTONED
        // hides the record from anonymous reads.
        sqlx::query(
            "INSERT INTO privacy_states (subject, version, state, chain_verified) \
             VALUES ($1, 1, 3, TRUE)",
        )
        .bind(evidence_id.to_string())
        .execute(&pool)
        .await
        .expect("seed privacy state");
        let redacted =
            get_evidence_upload(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .expect("redacted evidence")
                .0;
        assert_eq!(redacted.filename, "redacted");
        assert_eq!(redacted.verification_status, "redacted");
        assert!(
            get_evidence_verification(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .is_err()
        );
        sqlx::query("UPDATE privacy_states SET state = 7 WHERE subject = $1")
            .bind(evidence_id.to_string())
            .execute(&pool)
            .await
            .expect("tombstone privacy state");
        assert!(
            get_evidence_upload(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .is_err()
        );
        sqlx::query("DELETE FROM privacy_states WHERE subject = $1")
            .bind(evidence_id.to_string())
            .execute(&pool)
            .await
            .expect("cleanup privacy state");

        // Inactive provider (ipfs provider 3 is inactive) never qualifies even
        // with a fresh proof, but the active classes keep it verified.
        // Now make the object_storage proof stale -> only ipfs class remains.
        sqlx::query(
            "UPDATE provider_replicas
             SET last_proof_at = now() - interval '48 hours'
             WHERE id = ANY($1)",
        )
        .bind(&replica_ids[..2])
        .execute(&pool)
        .await
        .expect("age object_storage proofs");
        let report =
            get_evidence_verification(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .expect("verification report");
        assert!(!report.verified);
        assert_eq!(report.status, "unverified");
        assert_eq!(report.verified_provider_class_count, 1);
        assert_eq!(report.verified_provider_classes, vec!["ipfs"]);

        // Restore the stale proof, then deactivate the ipfs provider -> unverified.
        sqlx::query("UPDATE provider_replicas SET last_proof_at = now() WHERE id = $1")
            .bind(replica_ids[0])
            .execute(&pool)
            .await
            .expect("refresh object_storage proof");
        sqlx::query("UPDATE storage_providers SET is_active = false WHERE id = $1")
            .bind(provider_ids[2])
            .execute(&pool)
            .await
            .expect("deactivate ipfs provider");
        let report =
            get_evidence_verification(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .expect("verification report");
        assert!(!report.verified);
        assert_eq!(report.status, "unverified");

        // Reactivate ipfs and mark evidence quarantined -> quarantined overrides
        // replica verification.
        sqlx::query("UPDATE storage_providers SET is_active = true WHERE id = $1")
            .bind(provider_ids[2])
            .execute(&pool)
            .await
            .expect("reactivate ipfs provider");
        sqlx::query("UPDATE evidence_uploads SET quarantined = true WHERE id = $1")
            .bind(evidence_id)
            .execute(&pool)
            .await
            .expect("quarantine evidence");
        let report =
            get_evidence_verification(State(state.clone()), Path(evidence_id), anon().0, anon().1)
                .await
                .expect("verification report");
        assert!(!report.verified);
        assert_eq!(report.status, "quarantined");

        sqlx::query("DELETE FROM evidence_uploads WHERE id = $1")
            .bind(evidence_id)
            .execute(&pool)
            .await
            .expect("clean up evidence");
        sqlx::query("DELETE FROM storage_providers WHERE id = ANY($1)")
            .bind(&provider_ids[..])
            .execute(&pool)
            .await
            .expect("clean up providers");
    }

    #[tokio::test]
    async fn upload_route_accepts_wallet_signature_and_does_not_misattribute_authority() {
        use base64::Engine as _;
        use ed25519_dalek::{Signer, SigningKey};

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed wallet upload test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let authority = SigningKey::from_bytes(&[0x78u8; 32]);
        let wallet = SigningKey::from_bytes(&[0x79u8; 32]);
        let wallet_b58 = bs58::encode(wallet.verifying_key().as_bytes()).into_string();
        let fake_wallet = bs58::encode(
            SigningKey::from_bytes(&[0x7au8; 32])
                .verifying_key()
                .as_bytes(),
        )
        .into_string();
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: crate::auth::ApiAuthority(Some(authority.verifying_key())),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(crate::storage::StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };
        let app = axum::Router::new()
            .nest("/api/v1/evidence", crate::routes::evidence::router())
            .with_state(state);

        let sign_request = |key: &SigningKey, x_wallet: Option<&str>| {
            let body = build_multipart("note.txt", "text/plain", b"wallet signed upload");
            let body_hash = hex::encode(sha2::Sha256::digest(&body));
            let timestamp = chrono::Utc::now().timestamp();
            let payload = format!("POST\n/api/v1/evidence/upload\n{body_hash}\n{timestamp}");
            let signature = base64::engine::general_purpose::STANDARD
                .encode(key.sign(payload.as_bytes()).to_bytes());
            let mut builder = Request::builder()
                .method("POST")
                .uri("/api/v1/evidence/upload")
                .header(
                    "content-type",
                    "multipart/form-data; boundary=----TerraTestBoundary",
                )
                .header("authorization", format!("Signature {signature}"))
                .header("x-timestamp", timestamp.to_string())
                .header("x-body-hash", body_hash);
            if let Some(wallet) = x_wallet {
                builder = builder.header("x-wallet", wallet);
            }
            builder.body(Body::from(body)).unwrap()
        };

        // 1. Wallet-signed upload works and records the signer.
        let request = sign_request(&wallet, Some(&wallet_b58));
        let resp = app.clone().oneshot(request).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let response_bytes = axum::body::to_bytes(resp.into_body(), 1_000_000)
            .await
            .expect("read upload response");
        let response: UploadResponse =
            serde_json::from_slice(&response_bytes).expect("parse upload response");
        let uploaded_by: Option<String> =
            sqlx::query_scalar("SELECT uploaded_by FROM evidence_uploads WHERE id = $1")
                .bind(response.id)
                .fetch_one(&pool)
                .await
                .expect("read uploaded_by");
        assert_eq!(uploaded_by.as_deref(), Some(wallet_b58.as_str()));

        // 2. Authority-signed upload with a spoofed x-wallet still succeeds but
        //    is not attributed to the unrelated wallet.
        let request = sign_request(&authority, Some(&fake_wallet));
        let resp = app.oneshot(request).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let response_bytes = axum::body::to_bytes(resp.into_body(), 1_000_000)
            .await
            .expect("read upload response");
        let authority_response: UploadResponse =
            serde_json::from_slice(&response_bytes).expect("parse upload response");
        let authority_uploaded_by: Option<String> =
            sqlx::query_scalar("SELECT uploaded_by FROM evidence_uploads WHERE id = $1")
                .bind(authority_response.id)
                .fetch_one(&pool)
                .await
                .expect("read uploaded_by");
        assert_eq!(authority_uploaded_by, None);

        sqlx::query("DELETE FROM evidence_uploads WHERE id = ANY($1)")
            .bind(vec![response.id, authority_response.id])
            .execute(&pool)
            .await
            .expect("clean up evidence rows");
    }

    #[tokio::test]
    async fn upload_route_quarantines_mislabeled_file_and_blocks_download() {
        use base64::Engine as _;
        use ed25519_dalek::{Signer, SigningKey};

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed intake route test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let key = SigningKey::from_bytes(&[0x77u8; 32]);
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: crate::auth::ApiAuthority(Some(key.verifying_key())),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(crate::storage::StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };
        let app = axum::Router::new()
            .nest("/api/v1/evidence", crate::routes::evidence::router())
            .with_state(state.clone());

        let body = build_multipart("fake.png", "image/png", b"<html>not a png</html>");
        let body_hash = hex::encode(sha2::Sha256::digest(&body));
        let timestamp = chrono::Utc::now().timestamp();
        let payload = format!("POST\n/api/v1/evidence/upload\n{body_hash}\n{timestamp}");
        let signature = base64::engine::general_purpose::STANDARD
            .encode(key.sign(payload.as_bytes()).to_bytes());
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/evidence/upload")
                    .header(
                        "content-type",
                        "multipart/form-data; boundary=----TerraTestBoundary",
                    )
                    .header("authorization", format!("Signature {signature}"))
                    .header("x-timestamp", timestamp.to_string())
                    .header("x-body-hash", body_hash)
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let response_bytes = axum::body::to_bytes(resp.into_body(), 1_000_000)
            .await
            .expect("read upload response");
        let response: UploadResponse =
            serde_json::from_slice(&response_bytes).expect("parse upload response");

        let row: (bool, Option<String>) = sqlx::query_as(
            "SELECT quarantined, quarantine_reason FROM evidence_uploads WHERE id = $1",
        )
        .bind(response.id)
        .fetch_one(&pool)
        .await
        .expect("read quarantined row");
        assert!(row.0, "mislabeled upload must be quarantined");
        assert!(
            row.1
                .as_deref()
                .is_some_and(|reason| reason.contains("content type mismatch")),
            "unexpected reason: {:?}",
            row.1
        );

        let resp = app
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/evidence/{}/file", response.id))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);

        sqlx::query("DELETE FROM evidence_uploads WHERE id = $1")
            .bind(response.id)
            .execute(&pool)
            .await
            .expect("clean up evidence row");
    }
}

// ---------------------------------------------------------------------------
// PURGE: Delete expired, quarantined evidence rows.
// Called periodically (e.g. via cron) to clean up rows whose TTL has expired.
// Only rows that are both expired AND quarantined are purged; non-quarantined
// expired rows are retained. Files are deleted from the storage backend that
// originally stored them (recorded in `storage_backend`); if the backend has
// since been switched, the DB row is still removed but the file deletion is
// skipped (the file is orphaned either way).
pub async fn purge_expired_evidence(state: &AppState) -> Result<i64, AppError> {
    // Find expired, quarantined rows with their storage backend.
    let expired: Vec<(Uuid, String, String)> = sqlx::query_as(
        "SELECT id, storage_ref, storage_backend FROM evidence_uploads \
         WHERE expires_at IS NOT NULL \
           AND expires_at < now() \
           AND quarantined = true",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("expired evidence query failed: {e}")))?;

    for (id, storage_ref, backend) in &expired {
        // Only delete from the backend that originally stored the file.
        let current_backend = state.storage.backend_name();
        if backend != current_backend {
            tracing::warn!(
                "skipping storage delete for expired evidence {id}: file was on {backend}, current backend is {current_backend}"
            );
            continue;
        }
        // Attempt deletion (best-effort; ignore errors).
        let _ = crate::storage::StorageBackend::delete(&state.storage, storage_ref).await;
    }

    let result = sqlx::query(
        "DELETE FROM evidence_uploads \
         WHERE expires_at IS NOT NULL \
           AND expires_at < now() \
           AND quarantined = true",
    )
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("expired evidence delete failed: {e}")))?;

    Ok(result.rows_affected() as i64)
}
