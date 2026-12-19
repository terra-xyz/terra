//! Chapter 12 — World Representation Manifest API (REQ-027).
//!
//! Endpoints:
//!   POST   /manifests                          create a manifest version
//!   GET    /manifests/{id}                     get a manifest with its objects
//!   GET    /manifests                          list manifests (filter by region)
//!   PUT    /manifests/{id}/objects             update/replace objects in a manifest
//!   POST   /manifests/verify                   verify a signed manifest envelope
//!   POST   /manifests/signed                   store a verified signed envelope
//!   GET    /manifests/signed                   list stored envelopes by region/cell
//!   GET    /manifests/signed/{address}         fetch a signed envelope by SHA-256
//!   POST   /manifests/signed/pq                store a verified PQ v2 envelope
//!   GET    /manifests/signed/pq                list stored PQ v2 envelopes
//!   GET    /manifests/signed/pq/{address}      fetch + re-verify a PQ v2 envelope
//!
//! The manifest stores references and relationships, not geometry.

use axum::extract::{OriginalUri, Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use terra_crypto::envelope::{ManifestEnvelope, ManifestEnvelopeWire};
use terra_crypto::suites::{
    MlDsa44Verifier, MlDsa65Verifier, MlDsa87Verifier, SlhDsaSha2_256sVerifier,
};
use terra_crypto::{AlgorithmId, CryptoPolicy, SignatureScheme};
use terra_geo::{ContentAddress, ManifestPayload, QuadCell, SignedManifest};
use uuid::Uuid;

use crate::auth::{OptionalSignedRequest, SignedRequest, verify_pq_from_headers};
use crate::error::AppError;
use crate::privacy::{self, PublicReadAction};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", post(create_manifest).get(list_manifests))
        .route("/verify", post(verify_manifest))
        .route(
            "/signed",
            post(store_signed_manifest).get(list_signed_manifests),
        )
        .route("/signed/{address}", get(get_signed_manifest))
        .route(
            "/signed/pq",
            post(store_signed_manifest_pq).get(list_signed_manifests_pq),
        )
        .route("/signed/pq/{address}", get(get_signed_manifest_pq))
        .route("/{id}", get(get_manifest))
        .route("/{id}/objects", put(update_manifest_objects))
}

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct CreateManifestRequest {
    pub region_id: String,
    pub region_name: String,
    pub parent_manifest_id: Option<Uuid>,
    pub neighbor_manifest_ids: Option<Vec<Uuid>>,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ManifestObjectInput {
    pub object_id: String,
    pub component_version_id: String,
    pub assembly_version_id: Option<String>,
    pub spatial_extent: serde_json::Value,
    pub storage_reference: String,
    pub available_lods: Option<Vec<i32>>,
    pub validation_state: Option<String>,
    pub access_requirements: Option<serde_json::Value>,
    pub update_history: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateManifestObjectsRequest {
    pub objects: Vec<ManifestObjectInput>,
}

#[derive(Debug, Deserialize)]
pub struct ListManifestsParams {
    pub region_id: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    50
}

// ---------------------------------------------------------------------------
// Row types (sqlx::FromRow + Serialize)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ManifestRow {
    pub id: Uuid,
    pub region_id: String,
    pub region_name: String,
    pub version: i32,
    pub parent_manifest_id: Option<Uuid>,
    pub neighbor_manifest_ids: Vec<Uuid>,
    pub description: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ManifestObjectRow {
    pub id: Uuid,
    pub manifest_id: Uuid,
    pub object_id: String,
    pub component_version_id: String,
    pub assembly_version_id: Option<String>,
    pub spatial_extent: serde_json::Value,
    pub storage_reference: String,
    pub available_lods: Vec<i32>,
    pub validation_state: String,
    pub access_requirements: serde_json::Value,
    pub update_history: serde_json::Value,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

// ---------------------------------------------------------------------------
// POST /manifests
// ---------------------------------------------------------------------------

fn redact_manifest_row(row: &mut ManifestRow) {
    row.region_name = "redacted".into();
    row.description = Some("redacted".into());
    row.neighbor_manifest_ids.clear();
}

async fn manifest_privacy_action(
    state: &AppState,
    subjects: &[&str],
    auth: &OptionalSignedRequest,
    headers: &HeaderMap,
    method: &str,
    path: &str,
) -> Result<PublicReadAction, AppError> {
    let caller = privacy::caller_auth(state, auth.0.as_ref(), headers, method, path);
    privacy::public_read_action_for(&state.pool, subjects, caller.authority).await
}

async fn signed_manifest_privacy_action(
    state: &AppState,
    address: &str,
    auth: &OptionalSignedRequest,
    headers: &HeaderMap,
    method: &str,
    path: &str,
) -> Result<PublicReadAction, AppError> {
    let caller = privacy::caller_auth(state, auth.0.as_ref(), headers, method, path);
    privacy::public_read_action_for(&state.pool, &[address], caller.authority).await
}

pub async fn create_manifest(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Json(req): Json<CreateManifestRequest>,
) -> Result<(axum::http::StatusCode, Json<ManifestRow>), AppError> {
    let method = "POST";
    let path = uri.path();
    let ed25519_ok = auth
        .verify_authority_or_wallet(state.api_authority.0.as_ref(), None, method, path)
        .is_ok();
    let pq_ok = verify_pq_from_headers(
        &headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    );
    if !ed25519_ok && !pq_ok {
        return Err(AppError::unauthorized(
            "signature does not match the API authority, an authorised wallet, or the PQ authority",
        ));
    }
    // Determine next version for the region.
    let next_version: i32 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(version), 0) + 1 FROM world_manifests WHERE region_id = $1",
    )
    .bind(&req.region_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("version query failed: {e}")))?;

    let neighbor_ids = req.neighbor_manifest_ids.unwrap_or_default();

    let row = sqlx::query_as::<_, ManifestRow>(
        r#"
        INSERT INTO world_manifests (
            region_id, region_name, version, parent_manifest_id,
            neighbor_manifest_ids, description
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, region_id, region_name, version, parent_manifest_id,
                  neighbor_manifest_ids, description, created_at, updated_at
        "#,
    )
    .bind(&req.region_id)
    .bind(&req.region_name)
    .bind(next_version)
    .bind(req.parent_manifest_id)
    .bind(&neighbor_ids)
    .bind(&req.description)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert failed: {e}")))?;

    Ok((axum::http::StatusCode::CREATED, Json(row)))
}

// ---------------------------------------------------------------------------
// POST /manifests/verify — content-addressed, signed manifest verification
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct VerifyManifestResponse {
    pub valid: bool,
    pub content_address: String,
    pub region_id: String,
    pub version: u32,
    pub object_count: usize,
}

/// Verify a `terra.manifest/v1` envelope: payload invariants, Ed25519
/// signature, publisher key, and content address. This is the control-plane
/// counterpart to data-plane digest checks; it does not persist anything.
pub async fn verify_manifest(
    Json(manifest): Json<SignedManifest>,
) -> Result<Json<VerifyManifestResponse>, AppError> {
    let address = manifest
        .verify()
        .map_err(|e| AppError::bad_request(format!("invalid signed manifest: {e}")))?;
    Ok(Json(VerifyManifestResponse {
        valid: true,
        content_address: address.to_string(),
        region_id: manifest.payload.region_id.clone(),
        version: manifest.payload.version,
        object_count: manifest.payload.objects.len(),
    }))
}

// ---------------------------------------------------------------------------
// POST /manifests/signed — store a verified envelope (content-addressed)
// GET  /manifests/signed/{address} — retrieve and re-verify by SHA-256
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct StoreSignedManifestResponse {
    pub content_address: String,
    pub publisher: String,
    pub created: bool,
    pub region_id: String,
    pub version: u32,
}

/// Persist a pre-signed `terra.manifest/v1` envelope. The API does not hold a
/// publisher key: callers sign externally, and this endpoint only verifies and
/// stores the artifact under its canonical payload digest. Re-publishing the
/// same payload with the same publisher is idempotent.
pub async fn store_signed_manifest(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Json(manifest): Json<SignedManifest>,
) -> Result<(axum::http::StatusCode, Json<StoreSignedManifestResponse>), AppError> {
    let method = "POST";
    let path = uri.path();
    let ed25519_ok = auth
        .verify_authority_or_wallet(state.api_authority.0.as_ref(), None, method, path)
        .is_ok();
    let pq_ok = verify_pq_from_headers(
        &headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    );
    if !ed25519_ok && !pq_ok {
        return Err(AppError::unauthorized(
            "signature does not match the API authority, an authorised wallet, or the PQ authority",
        ));
    }
    let address = manifest
        .verify()
        .map_err(|e| AppError::bad_request(format!("invalid signed manifest: {e}")))?;
    let envelope = serde_json::to_value(&manifest)
        .map_err(|e| AppError::internal(format!("serialize envelope failed: {e}")))?;

    let result = sqlx::query(
        "INSERT INTO signed_manifests (content_address, publisher, region_id, \
         region_name, version, region_cell, signature, envelope) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) \
         ON CONFLICT (content_address, publisher) DO NOTHING",
    )
    .bind(address.to_string())
    .bind(&manifest.publisher)
    .bind(&manifest.payload.region_id)
    .bind(&manifest.payload.region_name)
    .bind(i64::from(manifest.payload.version))
    .bind(manifest.payload.region_cell.to_string())
    .bind(&manifest.signature)
    .bind(envelope)
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert signed manifest failed: {e}")))?;

    let created = result.rows_affected() == 1;
    Ok((
        if created {
            axum::http::StatusCode::CREATED
        } else {
            axum::http::StatusCode::OK
        },
        Json(StoreSignedManifestResponse {
            content_address: address.to_string(),
            publisher: manifest.publisher.clone(),
            created,
            region_id: manifest.payload.region_id.clone(),
            version: manifest.payload.version,
        }),
    ))
}

/// List stored envelopes, optionally filtered by region ID and exact quadtree
/// cell. Only metadata is returned; fetch an envelope by its content address.
#[derive(Debug, Deserialize)]
pub struct ListSignedManifestsParams {
    pub region_id: Option<String>,
    pub cell: Option<String>,
    #[serde(default = "default_signed_limit")]
    pub limit: i64,
}

fn default_signed_limit() -> i64 {
    20
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SignedManifestSummary {
    pub content_address: String,
    pub publisher: String,
    pub region_id: String,
    pub region_name: String,
    pub version: i64,
    pub region_cell: String,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

/// `GET /manifests/signed?region_id=&cell=&limit=` — discovery over persisted
/// signed envelopes. `cell` is an exact `q/level/x/y` match; invalid cells are
/// rejected before querying.
pub async fn list_signed_manifests(
    State(state): State<AppState>,
    Query(params): Query<ListSignedManifestsParams>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<Vec<SignedManifestSummary>>, AppError> {
    let cell = match params.cell {
        Some(raw) => Some(
            raw.parse::<QuadCell>()
                .map_err(|e| AppError::bad_request(format!("invalid cell: {e}")))?
                .to_string(),
        ),
        None => None,
    };
    let limit = params.limit.clamp(1, 100);

    let rows = sqlx::query_as::<_, SignedManifestSummary>(
        "SELECT content_address, publisher, region_id, region_name, version, \
         region_cell, created_at FROM signed_manifests \
         WHERE ($1::text IS NULL OR region_id = $1) \
         AND ($2::text IS NULL OR region_cell = $2) \
         ORDER BY created_at DESC, content_address ASC LIMIT $3",
    )
    .bind(params.region_id)
    .bind(cell)
    .bind(limit)
    .fetch_all(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query signed manifests failed: {e}")))?;
    let caller = privacy::caller_auth(
        &state,
        auth.0.as_ref(),
        &headers,
        "GET",
        "/api/v1/manifests/signed",
    );
    let keys: Vec<String> = rows.iter().map(|row| row.content_address.clone()).collect();
    let map = privacy::effective_many(&state.pool, &keys).await?;
    let rows = rows
        .into_iter()
        .filter(|row| {
            let state = map
                .get(&privacy::normalize_subject(&row.content_address))
                .map(|entry| entry.state)
                .unwrap_or(privacy::PrivacyState::Public);
            privacy::public_read_action(state, caller.authority) == PublicReadAction::Allow
        })
        .collect();
    Ok(Json(rows))
}

/// Retrieve a stored envelope by content address and re-verify it before
/// returning. A stored artifact that no longer verifies is an internal error,
/// not a client error.
pub async fn get_signed_manifest(
    State(state): State<AppState>,
    Path(address): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<SignedManifest>, AppError> {
    let requested: ContentAddress = address
        .parse()
        .map_err(|e| AppError::bad_request(format!("invalid content address: {e}")))?;
    let path = format!("/api/v1/manifests/signed/{address}");
    match signed_manifest_privacy_action(
        &state,
        &requested.to_string(),
        &auth,
        &headers,
        "GET",
        &path,
    )
    .await?
    {
        PublicReadAction::Allow => {}
        PublicReadAction::Redact => {
            return Err(AppError::Forbidden(
                "signed manifest has been redacted by a privacy decision".into(),
            ));
        }
        PublicReadAction::NotFound => {
            return Err(AppError::not_found(format!(
                "signed manifest {address} not found"
            )));
        }
    }

    let envelope = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT envelope FROM signed_manifests WHERE content_address = $1 \
         ORDER BY publisher LIMIT 1",
    )
    .bind(requested.to_string())
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query signed manifest failed: {e}")))?
    .ok_or_else(|| AppError::not_found(format!("signed manifest {address} not found")))?;

    let manifest: SignedManifest = serde_json::from_value(envelope)
        .map_err(|e| AppError::internal(format!("stored envelope is malformed: {e}")))?;
    let actual = manifest
        .verify()
        .map_err(|e| AppError::internal(format!("stored envelope failed verification: {e}")))?;
    if actual != requested {
        return Err(AppError::internal(
            "stored envelope content address does not match its key",
        ));
    }
    Ok(Json(manifest))
}

// ---------------------------------------------------------------------------
// POST /manifests/signed/pq — PQ v2 envelopes (ADR-030 Phase 1, Sprint 068)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct StoreSignedManifestPqRequest {
    pub payload: ManifestPayload,
    pub envelope: ManifestEnvelopeWire,
}

#[derive(Debug, Serialize)]
pub struct StoreSignedManifestPqResponse {
    pub content_address: String,
    pub keyset_root: String,
    pub algorithm_id: u8,
    pub keyset_epoch: u64,
    pub created: bool,
    pub region_id: String,
    pub version: u32,
}

#[derive(Debug, Serialize)]
pub struct SignedManifestPqResponse {
    pub payload: ManifestPayload,
    pub envelope: ManifestEnvelopeWire,
}

/// Verify a PQ v2 envelope against the canonical payload bytes: algorithm
/// policy floor, SHA-256 content address, SHA3-384 payload digest,
/// publisher-key ↔ keyset-root binding, and the PQ signature itself.
/// The Phase 2 on-chain root/epoch pin is applied separately at store
/// time (see `pq_pin_matches`); reads always re-verify cryptographically.
fn verify_pq_manifest(
    payload: &ManifestPayload,
    wire: &ManifestEnvelopeWire,
) -> Result<ManifestEnvelope, AppError> {
    let canonical = payload
        .to_bytes()
        .map_err(|e| AppError::bad_request(format!("invalid manifest payload: {e}")))?;
    let envelope = ManifestEnvelope::from_wire(wire.clone())
        .map_err(|e| AppError::bad_request(format!("invalid pq envelope: {e}")))?;
    let verifier: &dyn SignatureScheme = if envelope.algorithm == AlgorithmId::ML_DSA_44 {
        &MlDsa44Verifier
    } else if envelope.algorithm == AlgorithmId::ML_DSA_65 {
        &MlDsa65Verifier
    } else if envelope.algorithm == AlgorithmId::ML_DSA_87 {
        &MlDsa87Verifier
    } else if envelope.algorithm == AlgorithmId::SLH_DSA_SHA2_256S {
        &SlhDsaSha2_256sVerifier
    } else {
        return Err(AppError::bad_request(format!(
            "unsupported pq algorithm id {}",
            envelope.algorithm.get()
        )));
    };
    envelope
        .verify(&canonical, verifier, &CryptoPolicy::NATIVE_PQ_FIRST)
        .map_err(|e| AppError::bad_request(format!("pq manifest verification failed: {e}")))?;
    Ok(envelope)
}

/// Phase 2 pin predicate (ADR-030): an envelope is chain-pinned when the
/// API identities mirror carries exactly its keyset root and epoch. The
/// mirror reflects the on-chain `Identity.pq_keyset_root/epoch`
/// commitment (written by `record_pq_rotation`); the publisher-leaf
/// binding is already enforced by `verify_pq_manifest`. An empty
/// (unbound) mirror root never matches.
fn pq_pin_matches(
    mirror_root: &str,
    mirror_epoch: i64,
    envelope_root_hex: &str,
    envelope_epoch: u64,
) -> bool {
    !mirror_root.is_empty()
        && mirror_root.eq_ignore_ascii_case(envelope_root_hex)
        && mirror_epoch >= 0
        && mirror_epoch as u64 == envelope_epoch
}

/// Persist a verified `terra.manifest.pq` envelope (migration 0062).
/// The full payload travels alongside the envelope inside the same JSONB
/// document (the column's schema check still sees the v2 envelope fields).
/// `verified_at` is set at first store only when the Phase 2 pin matches
/// (`pq_pin_matches` against the identities mirror) and the caller
/// authenticated as the API authority; otherwise NULL (stored but
/// unpinned). Reads re-verify cryptographically before returning either way.
pub async fn store_signed_manifest_pq(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Json(req): Json<StoreSignedManifestPqRequest>,
) -> Result<(axum::http::StatusCode, Json<StoreSignedManifestPqResponse>), AppError> {
    let method = "POST";
    let path = uri.path();
    let ed25519_ok = auth
        .verify_authority_or_wallet(state.api_authority.0.as_ref(), None, method, path)
        .is_ok();
    let pq_ok = verify_pq_from_headers(
        &headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    );
    if !ed25519_ok && !pq_ok {
        return Err(AppError::unauthorized(
            "signature does not match the API authority, an authorised wallet, or the PQ authority",
        ));
    }
    let envelope = verify_pq_manifest(&req.payload, &req.envelope)?;
    let envelope_root_hex = hex::encode(envelope.keyset_root);

    // Phase 2 pin: only an API-authority-authenticated store can pin, and
    // only against an identities-mirror row committing this root+epoch.
    let pinned = if ed25519_ok {
        let mirror: Option<(String, i64)> = sqlx::query_as(
            "SELECT pq_keyset_root, pq_keyset_epoch FROM identities \
             WHERE LOWER(pq_keyset_root) = LOWER($1)",
        )
        .bind(&envelope_root_hex)
        .fetch_optional(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("lookup identity pq mirror failed: {e}")))?;
        mirror
            .map(|(root, epoch)| {
                pq_pin_matches(&root, epoch, &envelope_root_hex, envelope.keyset_epoch)
            })
            .unwrap_or(false)
    } else {
        false
    };
    let verified_at = pinned.then_some(chrono::Utc::now());

    let mut stored = serde_json::to_value(&req.envelope)
        .map_err(|e| AppError::internal(format!("serialize pq envelope failed: {e}")))?;
    stored["payload"] = serde_json::to_value(&req.payload)
        .map_err(|e| AppError::internal(format!("serialize pq payload failed: {e}")))?;

    let content_address = format!("sha256:{}", hex::encode(envelope.content_address));
    let result = sqlx::query(
        "INSERT INTO signed_manifests_pq (content_address, keyset_root, algorithm_id, \
         keyset_epoch, region_id, region_name, version, region_cell, payload_digest, \
         publisher_public_key, signature, envelope, verified_at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) \
         ON CONFLICT (content_address, keyset_root) DO NOTHING",
    )
    .bind(&content_address)
    .bind(&envelope_root_hex)
    .bind(i16::from(envelope.algorithm.get()))
    .bind(envelope.keyset_epoch as i64)
    .bind(&req.payload.region_id)
    .bind(&req.payload.region_name)
    .bind(i64::from(req.payload.version))
    .bind(req.payload.region_cell.to_string())
    .bind(hex::encode(envelope.payload_digest))
    .bind(hex::encode(&envelope.publisher_public_key))
    .bind(hex::encode(&envelope.signature))
    .bind(stored)
    .bind(verified_at)
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert signed pq manifest failed: {e}")))?;

    let created = result.rows_affected() == 1;
    Ok((
        if created {
            axum::http::StatusCode::CREATED
        } else {
            axum::http::StatusCode::OK
        },
        Json(StoreSignedManifestPqResponse {
            content_address,
            keyset_root: envelope_root_hex,
            algorithm_id: envelope.algorithm.get(),
            keyset_epoch: envelope.keyset_epoch,
            created,
            region_id: req.payload.region_id.clone(),
            version: req.payload.version,
        }),
    ))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SignedManifestPqSummary {
    pub content_address: String,
    pub keyset_root: String,
    pub algorithm_id: i16,
    pub keyset_epoch: i64,
    pub region_id: String,
    pub region_name: String,
    pub version: i64,
    pub region_cell: String,
    pub verified: bool,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

/// `GET /manifests/signed/pq?region_id=&cell=&limit=` — discovery over
/// persisted PQ v2 envelopes (metadata only).
pub async fn list_signed_manifests_pq(
    State(state): State<AppState>,
    Query(params): Query<ListSignedManifestsParams>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<Vec<SignedManifestPqSummary>>, AppError> {
    let cell = match params.cell {
        Some(raw) => Some(
            raw.parse::<QuadCell>()
                .map_err(|e| AppError::bad_request(format!("invalid cell: {e}")))?
                .to_string(),
        ),
        None => None,
    };
    let limit = params.limit.clamp(1, 100);

    let rows = sqlx::query_as::<_, SignedManifestPqSummary>(
        "SELECT content_address, keyset_root, algorithm_id, keyset_epoch, region_id, \
         region_name, version, region_cell, (verified_at IS NOT NULL) AS verified, \
         created_at FROM signed_manifests_pq \
         WHERE ($1::text IS NULL OR region_id = $1) \
         AND ($2::text IS NULL OR region_cell = $2) \
         ORDER BY created_at DESC, content_address ASC LIMIT $3",
    )
    .bind(params.region_id)
    .bind(cell)
    .bind(limit)
    .fetch_all(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query signed pq manifests failed: {e}")))?;
    let caller = privacy::caller_auth(
        &state,
        auth.0.as_ref(),
        &headers,
        "GET",
        "/api/v1/manifests/signed/pq",
    );
    let keys: Vec<String> = rows.iter().map(|row| row.content_address.clone()).collect();
    let map = privacy::effective_many(&state.pool, &keys).await?;
    let rows = rows
        .into_iter()
        .filter(|row| {
            let state = map
                .get(&privacy::normalize_subject(&row.content_address))
                .map(|entry| entry.state)
                .unwrap_or(privacy::PrivacyState::Public);
            privacy::public_read_action(state, caller.authority) == PublicReadAction::Allow
        })
        .collect();
    Ok(Json(rows))
}

/// Retrieve a stored PQ v2 envelope by content address (latest keyset epoch
/// wins) and re-verify it against its payload before returning.
pub async fn get_signed_manifest_pq(
    State(state): State<AppState>,
    Path(address): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<SignedManifestPqResponse>, AppError> {
    let requested: ContentAddress = address
        .parse()
        .map_err(|e| AppError::bad_request(format!("invalid content address: {e}")))?;
    let path = format!("/api/v1/manifests/signed/pq/{address}");
    match signed_manifest_privacy_action(
        &state,
        &requested.to_string(),
        &auth,
        &headers,
        "GET",
        &path,
    )
    .await?
    {
        PublicReadAction::Allow => {}
        PublicReadAction::Redact => {
            return Err(AppError::Forbidden(
                "signed PQ manifest has been redacted by a privacy decision".into(),
            ));
        }
        PublicReadAction::NotFound => {
            return Err(AppError::not_found(format!(
                "signed pq manifest {address} not found"
            )));
        }
    }

    let stored = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT envelope FROM signed_manifests_pq WHERE content_address = $1 \
         ORDER BY keyset_epoch DESC, created_at DESC LIMIT 1",
    )
    .bind(requested.to_string())
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query signed pq manifest failed: {e}")))?
    .ok_or_else(|| AppError::not_found(format!("signed pq manifest {address} not found")))?;

    let payload: ManifestPayload = serde_json::from_value(
        stored
            .get("payload")
            .cloned()
            .ok_or_else(|| AppError::internal("stored pq envelope is missing its payload"))?,
    )
    .map_err(|e| AppError::internal(format!("stored pq payload is malformed: {e}")))?;
    let wire: ManifestEnvelopeWire = serde_json::from_value(stored)
        .map_err(|e| AppError::internal(format!("stored pq envelope is malformed: {e}")))?;
    let envelope = verify_pq_manifest(&payload, &wire)
        .map_err(|_| AppError::internal("stored pq envelope failed verification".to_string()))?;
    if format!("sha256:{}", hex::encode(envelope.content_address)) != requested.to_string() {
        return Err(AppError::internal(
            "stored pq envelope content address does not match its key",
        ));
    }
    Ok(Json(SignedManifestPqResponse {
        payload,
        envelope: wire,
    }))
}

// ---------------------------------------------------------------------------
// GET /manifests/{id}
// ---------------------------------------------------------------------------

const MANIFEST_SELECT: &str = "SELECT id, region_id, region_name, version, \
    parent_manifest_id, neighbor_manifest_ids, description, \
    created_at, updated_at FROM world_manifests WHERE id = $1";

const OBJECTS_SELECT: &str = "SELECT id, manifest_id, object_id, \
    component_version_id, assembly_version_id, spatial_extent, \
    storage_reference, available_lods, validation_state, \
    access_requirements, update_history, created_at \
    FROM manifest_objects WHERE manifest_id = $1 ORDER BY object_id";

pub async fn get_manifest(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<ManifestWithObjects>, AppError> {
    let mut manifest = sqlx::query_as::<_, ManifestRow>(MANIFEST_SELECT)
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?
        .ok_or_else(|| AppError::not_found(format!("manifest {id} not found")))?;
    let path = format!("/api/v1/manifests/{id}");
    let subjects = [
        Some(id.to_string()),
        manifest.parent_manifest_id.map(|v| v.to_string()),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>();
    let refs: Vec<&str> = subjects.iter().map(String::as_str).collect();
    let action = manifest_privacy_action(&state, &refs, &auth, &headers, "GET", &path).await?;
    if action == PublicReadAction::NotFound {
        return Err(AppError::not_found(format!("manifest {id} not found")));
    }
    if action == PublicReadAction::Redact {
        redact_manifest_row(&mut manifest);
        return Ok(Json(ManifestWithObjects {
            manifest,
            objects: vec![],
        }));
    }

    let objects = sqlx::query_as::<_, ManifestObjectRow>(OBJECTS_SELECT)
        .bind(id)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?;

    Ok(Json(ManifestWithObjects { manifest, objects }))
}

#[derive(Debug, Serialize)]
pub struct ManifestWithObjects {
    pub manifest: ManifestRow,
    pub objects: Vec<ManifestObjectRow>,
}

// ---------------------------------------------------------------------------
// GET /manifests?region_id=...
// ---------------------------------------------------------------------------

const LIST_MANIFESTS: &str = "SELECT id, region_id, region_name, version, \
    parent_manifest_id, neighbor_manifest_ids, description, \
    created_at, updated_at FROM world_manifests";

pub async fn list_manifests(
    State(state): State<AppState>,
    Query(params): Query<ListManifestsParams>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Json<Vec<ManifestRow>>, AppError> {
    let limit = params.limit.min(500);
    let rows: Vec<ManifestRow> = match &params.region_id {
        Some(rid) => sqlx::query_as::<_, ManifestRow>(
            format!("{LIST_MANIFESTS} WHERE region_id = $1 ORDER BY version DESC LIMIT $2")
                .as_str(),
        )
        .bind(rid)
        .bind(limit as i64)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?,
        None => sqlx::query_as::<_, ManifestRow>(
            format!("{LIST_MANIFESTS} ORDER BY region_id, version DESC LIMIT $1").as_str(),
        )
        .bind(limit as i64)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?,
    };
    let caller = privacy::caller_auth(
        &state,
        auth.0.as_ref(),
        &headers,
        "GET",
        "/api/v1/manifests",
    );
    let mut keys = Vec::new();
    for row in &rows {
        keys.push(row.id.to_string());
        if let Some(parent) = row.parent_manifest_id {
            keys.push(parent.to_string());
        }
        keys.extend(row.neighbor_manifest_ids.iter().map(Uuid::to_string));
    }
    let map = privacy::effective_many(&state.pool, &keys).await?;
    let mut out = Vec::with_capacity(rows.len());
    for mut row in rows {
        let mut row_keys = vec![row.id.to_string()];
        if let Some(parent) = row.parent_manifest_id {
            row_keys.push(parent.to_string());
        }
        row_keys.extend(row.neighbor_manifest_ids.iter().map(Uuid::to_string));
        let state = row_keys
            .iter()
            .filter_map(|key| map.get(&privacy::normalize_subject(key)))
            .map(|entry| entry.state)
            .max_by_key(|state| state.severity())
            .unwrap_or(privacy::PrivacyState::Public);
        match privacy::public_read_action(state, caller.authority) {
            PublicReadAction::Allow => out.push(row),
            PublicReadAction::Redact => {
                redact_manifest_row(&mut row);
                out.push(row);
            }
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

// ---------------------------------------------------------------------------
// PUT /manifests/{id}/objects
// ---------------------------------------------------------------------------

pub async fn update_manifest_objects(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateManifestObjectsRequest>,
) -> Result<Json<Vec<ManifestObjectRow>>, AppError> {
    let method = "PUT";
    let path = uri.path();
    let ed25519_ok = auth
        .verify_authority_or_wallet(state.api_authority.0.as_ref(), None, method, path)
        .is_ok();
    let pq_ok = verify_pq_from_headers(
        &headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    );
    if !ed25519_ok && !pq_ok {
        return Err(AppError::unauthorized(
            "signature does not match the API authority, an authorised wallet, or the PQ authority",
        ));
    }
    // Verify manifest exists.
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM world_manifests WHERE id = $1)")
            .bind(id)
            .fetch_one(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("exists check failed: {e}")))?;
    if !exists {
        return Err(AppError::not_found(format!("manifest {id} not found")));
    }

    // Replace all objects for this manifest (idempotent upsert per object).
    let mut updated = Vec::with_capacity(req.objects.len());
    for obj in &req.objects {
        let lods = obj.available_lods.clone().unwrap_or_default();
        let validation = obj
            .validation_state
            .clone()
            .unwrap_or_else(|| "pending".into());
        let access = obj
            .access_requirements
            .clone()
            .unwrap_or(serde_json::json!({}));
        let history = obj.update_history.clone().unwrap_or(serde_json::json!([]));

        let row = sqlx::query_as::<_, ManifestObjectRow>(
            r#"
            INSERT INTO manifest_objects (
                manifest_id, object_id, component_version_id,
                assembly_version_id, spatial_extent, storage_reference,
                available_lods, validation_state, access_requirements,
                update_history
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            ON CONFLICT (manifest_id, object_id) DO UPDATE SET
                component_version_id = EXCLUDED.component_version_id,
                assembly_version_id = EXCLUDED.assembly_version_id,
                spatial_extent = EXCLUDED.spatial_extent,
                storage_reference = EXCLUDED.storage_reference,
                available_lods = EXCLUDED.available_lods,
                validation_state = EXCLUDED.validation_state,
                access_requirements = EXCLUDED.access_requirements,
                update_history = EXCLUDED.update_history
            RETURNING id, manifest_id, object_id, component_version_id,
                      assembly_version_id, spatial_extent, storage_reference,
                      available_lods, validation_state, access_requirements,
                      update_history, created_at
            "#,
        )
        .bind(id)
        .bind(&obj.object_id)
        .bind(&obj.component_version_id)
        .bind(&obj.assembly_version_id)
        .bind(serde_json::to_value(&obj.spatial_extent).unwrap_or(serde_json::Value::Null))
        .bind(&obj.storage_reference)
        .bind(&lods)
        .bind(validation)
        .bind(&access)
        .bind(&history)
        .fetch_one(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("upsert failed: {e}")))?;
        updated.push(row);
    }

    Ok(Json(updated))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacted_manifest_hides_region_and_description() {
        let now = chrono::Utc::now();
        let mut row = ManifestRow {
            id: Uuid::nil(),
            region_id: "cm-centre".into(),
            region_name: "Yaounde".into(),
            version: 2,
            parent_manifest_id: None,
            neighbor_manifest_ids: vec![Uuid::nil()],
            description: Some("private details".into()),
            created_at: now,
            updated_at: now,
        };
        redact_manifest_row(&mut row);
        assert_eq!(row.region_name, "redacted");
        assert_eq!(row.description.as_deref(), Some("redacted"));
        assert!(row.neighbor_manifest_ids.is_empty());
        assert_eq!(row.version, 2);
    }
    fn anon() -> (OptionalSignedRequest, HeaderMap) {
        (OptionalSignedRequest(None), HeaderMap::new())
    }
    use crate::auth::ApiAuthority;
    use crate::storage::StorageBackend;
    use ed25519_dalek::SigningKey;
    use std::sync::Arc;
    use terra_geo::{
        ContentAddress, GeoBounds, ManifestObject, ManifestPayload, QuadCell, ValidationState,
    };

    fn test_state() -> AppState {
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[7u8; 32]);
        let authority = signing_key.verifying_key();
        AppState {
            pool: sqlx::PgPool::connect_lazy("postgres://x:x@localhost/x").unwrap(),
            geo: None,
            api_authority: ApiAuthority(Some(authority)),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test-signed-manifests"),
            }),
            zk: None,
        }
    }

    fn test_signed_request(method: &str, path: &str) -> SignedRequest {
        use ed25519_dalek::Signer;
        use std::sync::atomic::{AtomicI64, Ordering};
        static TS: AtomicI64 = AtomicI64::new(1_700_000_000);
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[7u8; 32]);
        let body_hash_hex = "00".repeat(32);
        let timestamp = TS.fetch_add(1, Ordering::Relaxed);
        let payload = format!("{method}\n{path}\n{body_hash_hex}\n{timestamp}");
        let signature = signing_key.sign(payload.as_bytes());
        SignedRequest {
            signature,
            timestamp,
            body_hash_hex,
        }
    }

    fn signed_manifest(region_id: &str) -> SignedManifest {
        let cell = QuadCell::from_point(11.5, 3.85, 8).unwrap();
        let object = ManifestObject {
            object_id: "parcel-1".to_string(),
            component_version_id: "parcel-1-v1".to_string(),
            assembly_version_id: None,
            content: ContentAddress::of(b"component-bytes"),
            storage_reference: "ipfs://bafy-parcel-1".to_string(),
            bounds: GeoBounds::new(11.49, 3.84, 11.51, 3.86).unwrap(),
            available_lods: vec![0, 1, 2],
            validation_state: ValidationState::TechnicallyValid,
        };
        let payload = ManifestPayload::new(
            region_id,
            "Centre, Cameroon",
            cell,
            1,
            vec![object],
            1_700_000_000,
        );
        SignedManifest::sign(payload, &SigningKey::from_bytes(&[7u8; 32])).unwrap()
    }

    #[tokio::test]
    async fn verify_endpoint_accepts_signed_manifest() {
        let manifest = signed_manifest("cm-centre");
        let expected = manifest.content_address().unwrap().to_string();
        let Json(resp) = verify_manifest(Json(manifest)).await.unwrap();
        assert!(resp.valid);
        assert_eq!(resp.region_id, "cm-centre");
        assert_eq!(resp.version, 1);
        assert_eq!(resp.object_count, 1);
        assert_eq!(resp.content_address, expected);
    }

    #[tokio::test]
    async fn verify_endpoint_rejects_tampered_manifest() {
        let mut manifest = signed_manifest("cm-centre");
        manifest.payload.version = 2;
        let err = verify_manifest(Json(manifest)).await.unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn store_endpoint_rejects_tampered_manifest_before_persisting() {
        let mut manifest = signed_manifest("cm-centre");
        manifest.payload.version = 2;
        let err = store_signed_manifest(
            State(test_state()),
            test_signed_request("POST", "/api/v1/manifests/signed"),
            HeaderMap::new(),
            OriginalUri(axum::http::Uri::from_static("/api/v1/manifests/signed")),
            Json(manifest),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn get_endpoint_rejects_malformed_content_address() {
        let err = get_signed_manifest(
            State(test_state()),
            Path("sha256:nothex".to_string()),
            anon().0,
            anon().1,
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));

        let err = get_signed_manifest(
            State(test_state()),
            Path("not-an-address".to_string()),
            anon().0,
            anon().1,
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn list_endpoint_rejects_malformed_cell_before_querying() {
        let err = list_signed_manifests(
            State(test_state()),
            Query(ListSignedManifestsParams {
                region_id: None,
                cell: Some("q/8/not-a-number/1".to_string()),
                limit: 20,
            }),
            anon().0,
            anon().1,
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    /// End-to-end persistence/retrieval. CI sets `DATABASE_URL` and applies
    /// migrations; local runs without a database skip the test.
    #[tokio::test]
    async fn signed_manifest_store_and_retrieve_roundtrip() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed signed manifest test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[7u8; 32]);
        let authority = signing_key.verifying_key();
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(authority)),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test-signed-manifests"),
            }),
            zk: None,
        };

        let manifest = signed_manifest("cm-centre-roundtrip");
        let address = manifest.content_address().unwrap().to_string();

        let (status, Json(stored)) = store_signed_manifest(
            State(state.clone()),
            test_signed_request("POST", "/api/v1/manifests/signed"),
            HeaderMap::new(),
            OriginalUri(axum::http::Uri::from_static("/api/v1/manifests/signed")),
            Json(manifest.clone()),
        )
        .await
        .unwrap();
        assert_eq!(status, axum::http::StatusCode::CREATED);
        assert_eq!(stored.content_address, address);
        assert!(stored.created);

        let (status, Json(repeated)) = store_signed_manifest(
            State(state.clone()),
            test_signed_request("POST", "/api/v1/manifests/signed"),
            HeaderMap::new(),
            OriginalUri(axum::http::Uri::from_static("/api/v1/manifests/signed")),
            Json(manifest.clone()),
        )
        .await
        .unwrap();
        assert_eq!(status, axum::http::StatusCode::OK);
        assert!(!repeated.created);

        let Json(fetched) = get_signed_manifest(
            State(state.clone()),
            Path(address.clone()),
            anon().0,
            anon().1,
        )
        .await
        .unwrap();
        assert_eq!(fetched, manifest);

        let Json(listed) = list_signed_manifests(
            State(state.clone()),
            Query(ListSignedManifestsParams {
                region_id: Some("cm-centre-roundtrip".to_string()),
                cell: Some(manifest.payload.region_cell.to_string()),
                limit: 10,
            }),
            anon().0,
            anon().1,
        )
        .await
        .unwrap();
        assert!(listed.iter().any(|row| row.content_address == address));

        sqlx::query("DELETE FROM signed_manifests WHERE content_address = $1")
            .bind(&address)
            .execute(&pool)
            .await
            .expect("clean up test manifest");
    }

    fn pq_envelope_for(payload: &ManifestPayload, seed: u8, epoch: u64) -> ManifestEnvelopeWire {
        use terra_crypto::suites::ml_dsa_65_sign_from_seed;
        use terra_crypto::{AlgorithmId, PqKeysetEntry, pq_keyset_root};

        let canonical = payload.to_bytes().expect("canonical payload bytes");
        let (public_key, _) = ml_dsa_65_sign_from_seed(&[seed; 32], b"probe").expect("probe sign");
        let entry = PqKeysetEntry {
            algorithm: AlgorithmId::ML_DSA_65,
            public_key: &public_key,
        };
        let keyset_root = pq_keyset_root(std::slice::from_ref(&entry)).expect("keyset root");
        let mut envelope = ManifestEnvelope::from_parts(
            AlgorithmId::ML_DSA_65,
            epoch,
            keyset_root,
            &canonical,
            public_key,
            Vec::new(),
        );
        let (_, signature) =
            ml_dsa_65_sign_from_seed(&[seed; 32], &envelope.signing_input()).expect("sign");
        envelope.signature = signature;
        envelope.to_wire()
    }

    #[test]
    fn pq_verify_accepts_valid_envelope() {
        let payload = signed_manifest("cm-centre").payload;
        let wire = pq_envelope_for(&payload, 21, 3);
        let envelope = verify_pq_manifest(&payload, &wire).expect("valid pq envelope");
        assert_eq!(envelope.keyset_epoch, 3);
    }

    #[test]
    fn pq_verify_rejects_tampered_payload() {
        let payload = signed_manifest("cm-centre").payload;
        let wire = pq_envelope_for(&payload, 21, 3);
        let mut tampered = payload.clone();
        tampered.version += 1;
        let err = verify_pq_manifest(&tampered, &wire).unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[test]
    fn pq_verify_rejects_epoch_tamper_after_signing() {
        let payload = signed_manifest("cm-centre").payload;
        let mut wire = pq_envelope_for(&payload, 21, 3);
        wire.keyset_epoch += 1;
        let err = verify_pq_manifest(&payload, &wire).unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[test]
    fn pq_verify_rejects_keyset_root_from_other_key() {
        use terra_crypto::suites::ml_dsa_65_sign_from_seed;
        use terra_crypto::{AlgorithmId, PqKeysetEntry, pq_keyset_root};

        let payload = signed_manifest("cm-centre").payload;
        let mut wire = pq_envelope_for(&payload, 21, 3);
        let (other_public_key, _) =
            ml_dsa_65_sign_from_seed(&[22u8; 32], b"probe").expect("other probe sign");
        let other_entry = PqKeysetEntry {
            algorithm: AlgorithmId::ML_DSA_65,
            public_key: &other_public_key,
        };
        wire.keyset_root =
            hex::encode(pq_keyset_root(std::slice::from_ref(&other_entry)).expect("other root"));
        let err = verify_pq_manifest(&payload, &wire).unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[test]
    fn pq_verify_rejects_below_floor_ml_dsa_44() {
        use terra_crypto::suites::ml_dsa_44_sign_from_seed;
        use terra_crypto::{AlgorithmId, PqKeysetEntry, pq_keyset_root};

        let payload = signed_manifest("cm-centre").payload;
        let canonical = payload.to_bytes().expect("canonical payload bytes");
        let (public_key, _) = ml_dsa_44_sign_from_seed(&[23u8; 32], b"probe").expect("probe 44");
        let entry = PqKeysetEntry {
            algorithm: AlgorithmId::ML_DSA_44,
            public_key: &public_key,
        };
        let keyset_root = pq_keyset_root(std::slice::from_ref(&entry)).expect("keyset root");
        let mut envelope = ManifestEnvelope::from_parts(
            AlgorithmId::ML_DSA_44,
            1,
            keyset_root,
            &canonical,
            public_key,
            Vec::new(),
        );
        let (_, signature) =
            ml_dsa_44_sign_from_seed(&[23u8; 32], &envelope.signing_input()).expect("sign 44");
        envelope.signature = signature;
        let err = verify_pq_manifest(&payload, &envelope.to_wire()).unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[test]
    fn pq_pin_matches_root_and_epoch_only() {
        let root = "ab".repeat(32);
        assert!(pq_pin_matches(&root, 2, &root, 2));
        assert!(pq_pin_matches(&root.to_uppercase(), 2, &root, 2));
        assert!(!pq_pin_matches(&root, 1, &root, 2), "epoch mismatch");
        assert!(
            !pq_pin_matches(&root, 2, &"cd".repeat(32), 2),
            "root mismatch"
        );
        assert!(
            !pq_pin_matches("", 0, &root, 0),
            "unbound mirror never pins"
        );
        assert!(
            !pq_pin_matches(&root, -1, &root, 2),
            "negative epoch never pins"
        );
    }

    #[tokio::test]
    async fn pq_signed_manifest_store_and_retrieve_roundtrip() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed pq signed manifest test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[7u8; 32]);
        let authority = signing_key.verifying_key();
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(authority)),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test-signed-manifests"),
            }),
            zk: None,
        };

        let payload = signed_manifest("cm-centre-pq-roundtrip").payload;
        let wire = pq_envelope_for(&payload, 24, 1);
        let address = wire.content_address.clone();

        let (status, Json(stored)) = store_signed_manifest_pq(
            State(state.clone()),
            test_signed_request("POST", "/api/v1/manifests/signed/pq"),
            HeaderMap::new(),
            OriginalUri(axum::http::Uri::from_static("/api/v1/manifests/signed/pq")),
            Json(StoreSignedManifestPqRequest {
                payload: payload.clone(),
                envelope: wire.clone(),
            }),
        )
        .await
        .unwrap();
        assert_eq!(status, axum::http::StatusCode::CREATED);
        assert_eq!(stored.content_address, address);
        assert!(stored.created);

        let (status, Json(repeated)) = store_signed_manifest_pq(
            State(state.clone()),
            test_signed_request("POST", "/api/v1/manifests/signed/pq"),
            HeaderMap::new(),
            OriginalUri(axum::http::Uri::from_static("/api/v1/manifests/signed/pq")),
            Json(StoreSignedManifestPqRequest {
                payload: payload.clone(),
                envelope: wire.clone(),
            }),
        )
        .await
        .unwrap();
        assert_eq!(status, axum::http::StatusCode::OK);
        assert!(!repeated.created);

        let Json(fetched) = get_signed_manifest_pq(
            State(state.clone()),
            Path(address.clone()),
            anon().0,
            anon().1,
        )
        .await
        .unwrap();
        assert_eq!(fetched.payload, payload);
        assert_eq!(fetched.envelope, wire);

        let Json(listed) = list_signed_manifests_pq(
            State(state.clone()),
            Query(ListSignedManifestsParams {
                region_id: Some("cm-centre-pq-roundtrip".to_string()),
                cell: Some(payload.region_cell.to_string()),
                limit: 10,
            }),
            anon().0,
            anon().1,
        )
        .await
        .unwrap();
        let row = listed
            .iter()
            .find(|row| row.content_address == address)
            .expect("pq row listed");
        assert!(
            !row.verified,
            "verified_at stays NULL without a Phase 2 identity mirror pin"
        );

        sqlx::query("DELETE FROM signed_manifests_pq WHERE content_address = $1")
            .bind(&address)
            .execute(&pool)
            .await
            .expect("clean up test pq manifest");
    }

    #[tokio::test]
    async fn pq_signed_manifest_pins_verified_at_with_identity_mirror() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed pq pin test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let signing_key = ed25519_dalek::SigningKey::from_bytes(&[7u8; 32]);
        let authority = signing_key.verifying_key();
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(authority)),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test-signed-manifests"),
            }),
            zk: None,
        };

        let payload = signed_manifest("cm-centre").payload;
        let wire = pq_envelope_for(&payload, 26, 2);
        let address = wire.content_address.clone();
        let identity_hash = hex::encode([26u8; 32]);
        let owner_b58 = bs58::encode(authority.to_bytes()).into_string();

        // Seed the Phase 2 mirror committing this envelope's root+epoch.
        sqlx::query(
            "INSERT INTO identities (identity_hash, primary_admin, recovery, pq_keyset_root, pq_keyset_epoch) \
             VALUES ($1, $2, '', $3, $4) \
             ON CONFLICT (identity_hash) DO UPDATE SET \
                 pq_keyset_root = EXCLUDED.pq_keyset_root, \
                 pq_keyset_epoch = EXCLUDED.pq_keyset_epoch",
        )
        .bind(&identity_hash)
        .bind(&owner_b58)
        .bind(&wire.keyset_root)
        .bind(wire.keyset_epoch as i64)
        .execute(&pool)
        .await
        .expect("seed identity pq mirror");

        let (status, Json(stored)) = store_signed_manifest_pq(
            State(state.clone()),
            test_signed_request("POST", "/api/v1/manifests/signed/pq"),
            HeaderMap::new(),
            OriginalUri(axum::http::Uri::from_static("/api/v1/manifests/signed/pq")),
            Json(StoreSignedManifestPqRequest {
                payload: payload.clone(),
                envelope: wire.clone(),
            }),
        )
        .await
        .unwrap();
        assert_eq!(status, axum::http::StatusCode::CREATED);
        assert!(stored.created);

        let Json(listed) = list_signed_manifests_pq(
            State(state.clone()),
            Query(ListSignedManifestsParams {
                region_id: Some("cm-centre".to_string()),
                cell: Some(payload.region_cell.to_string()),
                limit: 10,
            }),
            anon().0,
            anon().1,
        )
        .await
        .unwrap();
        let row = listed
            .iter()
            .find(|row| row.content_address == address)
            .expect("pq row listed");
        assert!(
            row.verified,
            "verified_at pinned by matching identity mirror"
        );

        sqlx::query("DELETE FROM signed_manifests_pq WHERE content_address = $1")
            .bind(&address)
            .execute(&pool)
            .await
            .expect("clean up test pq manifest");
        sqlx::query("DELETE FROM identities WHERE identity_hash = $1")
            .bind(&identity_hash)
            .execute(&pool)
            .await
            .expect("clean up test identity mirror");
    }
}
