use axum::extract::{OriginalUri, Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::auth::OptionalSignedRequest;
use crate::error::AppError;
use crate::privacy::{self, CallerAuth, ParcelPrivacyContext, PublicReadAction};
use crate::state::AppState;

// ---------------------------------------------------------------------------
// Spatial account mirror read API (RFC-013 Phase E).
//
// Serves the on-chain SpatialAsset / GeometryVersion / ThreeDModel /
// SpatialSnapshot mirrors (migration 0030) to the globe client (Phase D):
// version history with provenance, registered 3D models, and point-in-time
// snapshot reads (find newest snapshot at T, list versions below its copied
// cursor). The indexer owns the tables; this layer is read-only.
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct ListParams {
    pub parcel: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: i64,
}

#[derive(Debug, Deserialize)]
pub struct HistoryParams {
    /// Unix seconds: read the newest snapshot with `chain_created_at <= at`.
    pub at: i64,
}

fn default_limit() -> i64 {
    50
}

/// Mirror keys are base58 pubkeys / hex hashes; reject obvious junk early.
pub fn validate_pubkey(s: &str) -> Result<(), AppError> {
    let ok = !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric());
    if ok {
        Ok(())
    } else {
        Err(AppError::bad_request("invalid pubkey"))
    }
}

pub fn clamp_limit(limit: i64) -> i64 {
    limit.clamp(1, 200)
}

pub fn validate_unix_at(at: i64) -> Result<(), AppError> {
    // 2000-01-01 .. 2100-01-01, loose sanity bounds.
    if (946_684_800..=4_102_444_800).contains(&at) {
        Ok(())
    } else {
        Err(AppError::bad_request(
            "at must be a unix timestamp between 2000 and 2100",
        ))
    }
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AssetRow {
    pub pubkey: String,
    pub parcel_pubkey: String,
    pub authority: String,
    pub dimensionality: i16,
    pub elevation_min_mm: i32,
    pub elevation_max_mm: i32,
    pub geometry_version_count: i32,
    pub latest_geometry_hash: String,
    pub chain_created_at: Option<DateTime<Utc>>,
    pub chain_updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct VersionRow {
    pub pubkey: String,
    pub asset_pubkey: String,
    pub parcel_pubkey: String,
    pub version: i32,
    pub geometry_hash: String,
    pub source: i16,
    pub dimension: i16,
    pub storage_reference: String,
    pub submitted_by: String,
    pub chain_submitted_at: Option<DateTime<Utc>>,
    pub verified: bool,
    pub verified_by: Option<String>,
    pub chain_verified_at: Option<DateTime<Utc>>,
    pub evidence_manifest: Option<String>,
    pub elevation_min_mm: i32,
    pub elevation_max_mm: i32,
    pub elevation_source: i16,
    pub required: i16,
    pub attest_count: i16,
    pub attestors: Vec<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ModelRow {
    pub pubkey: String,
    pub asset_pubkey: String,
    pub parcel_pubkey: String,
    pub model_version: i32,
    pub geometry_version: i32,
    pub model_hash: String,
    pub storage_reference: String,
    pub model_format: i16,
    pub submitted_by: String,
    pub chain_submitted_at: Option<DateTime<Utc>>,
    pub verified: bool,
    pub verified_by: Option<String>,
    pub chain_verified_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SnapshotRow {
    pub pubkey: String,
    pub asset_pubkey: String,
    pub parcel_pubkey: String,
    pub snapshot_index: i32,
    pub geometry_version_count: i32,
    pub latest_geometry_hash: String,
    pub dimensionality: i16,
    pub elevation_min_mm: i32,
    pub elevation_max_mm: i32,
    pub label: String,
    pub created_by: String,
    pub chain_created_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct PointInTimeHistory {
    pub snapshot: SnapshotRow,
    pub versions: Vec<VersionRow>,
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/assets", get(list_assets))
        .route("/assets/{pubkey}", get(get_asset))
        .route("/assets/{pubkey}/versions", get(list_versions))
        .route("/assets/{pubkey}/models", get(list_models))
        .route("/assets/{pubkey}/snapshots", get(list_snapshots))
        .route("/assets/{pubkey}/history", get(point_in_time_history))
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

#[derive(Debug, sqlx::FromRow, Clone)]
struct AssetMeta {
    authority: String,
}

async fn fetch_asset_meta(
    pool: &sqlx::PgPool,
    pubkey: &str,
) -> Result<Option<AssetMeta>, AppError> {
    Ok(
        sqlx::query_as("SELECT authority FROM spatial_assets_onchain WHERE pubkey = $1")
            .bind(pubkey)
            .fetch_optional(pool)
            .await?,
    )
}

fn push_subject(keys: &mut Vec<String>, value: &str) {
    let trimmed = value.trim();
    if !trimmed.is_empty() {
        keys.push(trimmed.to_string());
    }
}

fn finalize_keys(mut keys: Vec<String>) -> Vec<String> {
    keys.sort();
    keys.dedup();
    keys
}

fn asset_privacy_keys(asset: &AssetRow, context: &ParcelPrivacyContext) -> Vec<String> {
    let mut keys = vec![asset.pubkey.clone()];
    keys.extend(context.subjects());
    push_subject(&mut keys, &asset.parcel_pubkey);
    push_subject(&mut keys, &asset.authority);
    finalize_keys(keys)
}

fn version_privacy_keys(
    row: &VersionRow,
    context: &ParcelPrivacyContext,
    authority: Option<&str>,
) -> Vec<String> {
    let mut keys = vec![row.pubkey.clone(), row.asset_pubkey.clone()];
    keys.extend(context.subjects());
    push_subject(&mut keys, &row.parcel_pubkey);
    push_subject(&mut keys, &row.submitted_by);
    if let Some(wallet) = &row.verified_by {
        push_subject(&mut keys, wallet);
    }
    for attestor in &row.attestors {
        push_subject(&mut keys, attestor);
    }
    if let Some(manifest) = &row.evidence_manifest {
        push_subject(&mut keys, manifest);
    }
    if let Some(authority) = authority {
        push_subject(&mut keys, authority);
    }
    finalize_keys(keys)
}

fn model_privacy_keys(
    row: &ModelRow,
    context: &ParcelPrivacyContext,
    authority: Option<&str>,
) -> Vec<String> {
    let mut keys = vec![row.pubkey.clone(), row.asset_pubkey.clone()];
    keys.extend(context.subjects());
    push_subject(&mut keys, &row.parcel_pubkey);
    push_subject(&mut keys, &row.submitted_by);
    if let Some(wallet) = &row.verified_by {
        push_subject(&mut keys, wallet);
    }
    if let Some(authority) = authority {
        push_subject(&mut keys, authority);
    }
    finalize_keys(keys)
}

fn snapshot_privacy_keys(
    row: &SnapshotRow,
    context: &ParcelPrivacyContext,
    authority: Option<&str>,
) -> Vec<String> {
    let mut keys = vec![
        row.pubkey.clone(),
        row.asset_pubkey.clone(),
        row.latest_geometry_hash.clone(),
    ];
    keys.extend(context.subjects());
    push_subject(&mut keys, &row.parcel_pubkey);
    push_subject(&mut keys, &row.created_by);
    push_subject(&mut keys, &row.label);
    if let Some(authority) = authority {
        push_subject(&mut keys, authority);
    }
    finalize_keys(keys)
}

fn caller_authorized(
    caller: &CallerAuth,
    context: &ParcelPrivacyContext,
    authority: Option<&str>,
    wallets: &[&str],
) -> bool {
    caller.owns(context.holder())
        || caller.owns(authority)
        || wallets.iter().any(|wallet| caller.owns(Some(*wallet)))
}

fn disclose_asset_wallets(mut asset: AssetRow, caller: &CallerAuth) -> AssetRow {
    if !caller.owns(Some(&asset.authority)) {
        asset.authority.clear();
    }
    asset
}

fn disclosure_authority(
    caller: &CallerAuth,
    context: &ParcelPrivacyContext,
    authority: Option<&str>,
) -> bool {
    caller.authority || caller.owns(context.holder()) || caller.owns(authority)
}

fn disclose_version_wallets(
    mut row: VersionRow,
    caller: &CallerAuth,
    context: &ParcelPrivacyContext,
    authority: Option<&str>,
) -> VersionRow {
    if !caller.owns(Some(&row.submitted_by)) {
        row.submitted_by.clear();
    }
    if row
        .verified_by
        .as_deref()
        .is_some_and(|wallet| !caller.owns(Some(wallet)))
    {
        row.verified_by = None;
    }
    if !disclosure_authority(caller, context, authority) {
        row.attestors.clear();
    }
    row
}

fn disclose_model_wallets(mut row: ModelRow, caller: &CallerAuth) -> ModelRow {
    if !caller.owns(Some(&row.submitted_by)) {
        row.submitted_by.clear();
    }
    if row
        .verified_by
        .as_deref()
        .is_some_and(|wallet| !caller.owns(Some(wallet)))
    {
        row.verified_by = None;
    }
    row
}

fn disclose_snapshot_wallets(mut row: SnapshotRow, caller: &CallerAuth) -> SnapshotRow {
    if !caller.owns(Some(&row.created_by)) {
        row.created_by.clear();
    }
    row
}

fn redact_asset_row(mut row: AssetRow) -> AssetRow {
    row.parcel_pubkey.clear();
    row.authority.clear();
    row.dimensionality = 0;
    row.elevation_min_mm = 0;
    row.elevation_max_mm = 0;
    row.geometry_version_count = 0;
    row.latest_geometry_hash = "redacted".into();
    row.chain_created_at = None;
    row.chain_updated_at = None;
    row
}

fn redact_version_row(mut row: VersionRow) -> VersionRow {
    row.parcel_pubkey.clear();
    row.geometry_hash = "redacted".into();
    row.source = 0;
    row.dimension = 0;
    row.storage_reference = "redacted".into();
    row.submitted_by.clear();
    row.chain_submitted_at = None;
    row.verified = false;
    row.verified_by = None;
    row.chain_verified_at = None;
    row.evidence_manifest = None;
    row.elevation_min_mm = 0;
    row.elevation_max_mm = 0;
    row.elevation_source = 0;
    row.required = 0;
    row.attest_count = 0;
    row.attestors.clear();
    row
}

fn redact_model_row(mut row: ModelRow) -> ModelRow {
    row.parcel_pubkey.clear();
    row.model_hash = "redacted".into();
    row.storage_reference = "redacted".into();
    row.model_format = 0;
    row.submitted_by.clear();
    row.chain_submitted_at = None;
    row.verified = false;
    row.verified_by = None;
    row.chain_verified_at = None;
    row
}

fn redact_snapshot_row(mut row: SnapshotRow) -> SnapshotRow {
    row.parcel_pubkey.clear();
    row.geometry_version_count = 0;
    row.latest_geometry_hash = "redacted".into();
    row.dimensionality = 0;
    row.elevation_min_mm = 0;
    row.elevation_max_mm = 0;
    row.label = "redacted".into();
    row.created_by.clear();
    row.chain_created_at = None;
    row
}

fn parcel_pubkey_variants(parcel: &str) -> Vec<String> {
    let mut variants: Vec<String> = privacy::subject_variants(parcel)
        .into_iter()
        .map(|value| value.to_ascii_lowercase())
        .collect();
    variants.sort();
    variants.dedup();
    variants
}

/// Mirrored spatial assets, optionally filtered by parcel PDA (base58 or hex).
async fn list_assets(
    State(state): State<AppState>,
    Query(params): Query<ListParams>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<AssetRow>>, AppError> {
    let limit = clamp_limit(params.limit);
    let rows: Vec<AssetRow> = if let Some(parcel) = params.parcel.as_deref() {
        validate_pubkey(parcel)?;
        let variants = parcel_pubkey_variants(parcel);
        sqlx::query_as(
            "SELECT pubkey, parcel_pubkey, authority, dimensionality,
                    elevation_min_mm, elevation_max_mm, geometry_version_count,
                    latest_geometry_hash, chain_created_at, chain_updated_at
             FROM spatial_assets_onchain
             WHERE LOWER(parcel_pubkey) = ANY($1)
             ORDER BY pubkey
             LIMIT $2",
        )
        .bind(&variants)
        .bind(limit)
        .fetch_all(&state.pool)
        .await?
    } else {
        sqlx::query_as(
            "SELECT pubkey, parcel_pubkey, authority, dimensionality,
                    elevation_min_mm, elevation_max_mm, geometry_version_count,
                    latest_geometry_hash, chain_created_at, chain_updated_at
             FROM spatial_assets_onchain
             ORDER BY pubkey
             LIMIT $1",
        )
        .bind(limit)
        .fetch_all(&state.pool)
        .await?
    };
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let pubkeys: Vec<String> = rows.iter().map(|row| row.parcel_pubkey.clone()).collect();
    let contexts = privacy::load_parcel_contexts_by_pubkeys(&state.pool, &pubkeys).await?;
    let contexts: Vec<ParcelPrivacyContext> = rows
        .iter()
        .map(|row| privacy::parcel_context_for_pubkey(&contexts, &row.parcel_pubkey))
        .collect();
    let mut all_keys = Vec::new();
    for (row, context) in rows.iter().zip(&contexts) {
        all_keys.extend(asset_privacy_keys(row, context));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(rows.len());
    for (row, context) in rows.into_iter().zip(contexts) {
        let keys = asset_privacy_keys(&row, &context);
        let authorized = caller_authorized(&caller, &context, Some(&row.authority), &[]);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(disclose_asset_wallets(row, &caller)),
            PublicReadAction::Redact => out.push(redact_asset_row(row)),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

/// One mirrored spatial asset by PDA pubkey.
async fn get_asset(
    State(state): State<AppState>,
    Path(pubkey): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<AssetRow>, AppError> {
    validate_pubkey(&pubkey)?;
    let row: AssetRow = sqlx::query_as(
        "SELECT pubkey, parcel_pubkey, authority, dimensionality,
                elevation_min_mm, elevation_max_mm, geometry_version_count,
                latest_geometry_hash, chain_created_at, chain_updated_at
         FROM spatial_assets_onchain WHERE pubkey = $1",
    )
    .bind(&pubkey)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("spatial asset not found"))?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let contexts = privacy::load_parcel_contexts_by_pubkeys(
        &state.pool,
        std::slice::from_ref(&row.parcel_pubkey),
    )
    .await?;
    let context = privacy::parcel_context_for_pubkey(&contexts, &row.parcel_pubkey);
    let keys = asset_privacy_keys(&row, &context);
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    let authorized = caller_authorized(&caller, &context, Some(&row.authority), &[]);
    match privacy::public_read_action_for(&state.pool, &refs, authorized).await? {
        PublicReadAction::Allow => Ok(Json(disclose_asset_wallets(row, &caller))),
        PublicReadAction::Redact => Ok(Json(redact_asset_row(row))),
        PublicReadAction::NotFound => Err(AppError::not_found("spatial asset not found")),
    }
}

/// Full geometry-version history for an asset (append order).
async fn list_versions(
    State(state): State<AppState>,
    Path(pubkey): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<VersionRow>>, AppError> {
    validate_pubkey(&pubkey)?;
    let rows: Vec<VersionRow> = sqlx::query_as(
        "SELECT pubkey, asset_pubkey, parcel_pubkey, version, geometry_hash,
                source, dimension, storage_reference, submitted_by,
                chain_submitted_at, verified, verified_by, chain_verified_at,
                evidence_manifest, elevation_min_mm, elevation_max_mm,
                elevation_source, required, attest_count, attestors
         FROM geometry_versions_onchain
         WHERE asset_pubkey = $1
         ORDER BY version ASC",
    )
    .bind(&pubkey)
    .fetch_all(&state.pool)
    .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let meta = fetch_asset_meta(&state.pool, &pubkey).await?;
    let authority = meta.as_ref().map(|row| row.authority.as_str());
    let pubkeys: Vec<String> = rows.iter().map(|row| row.parcel_pubkey.clone()).collect();
    let contexts = privacy::load_parcel_contexts_by_pubkeys(&state.pool, &pubkeys).await?;
    let contexts: Vec<ParcelPrivacyContext> = rows
        .iter()
        .map(|row| privacy::parcel_context_for_pubkey(&contexts, &row.parcel_pubkey))
        .collect();
    let mut all_keys = Vec::new();
    for (row, context) in rows.iter().zip(&contexts) {
        all_keys.extend(version_privacy_keys(row, context, authority));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(rows.len());
    for (row, context) in rows.into_iter().zip(contexts) {
        let keys = version_privacy_keys(&row, &context, authority);
        let mut wallets = vec![row.submitted_by.as_str()];
        if let Some(wallet) = row.verified_by.as_deref() {
            wallets.push(wallet);
        }
        wallets.extend(row.attestors.iter().map(String::as_str));
        let authorized = caller_authorized(&caller, &context, authority, &wallets);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => {
                out.push(disclose_version_wallets(row, &caller, &context, authority))
            }
            PublicReadAction::Redact => out.push(redact_version_row(row)),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

/// Registered 3D models for an asset (append order).
async fn list_models(
    State(state): State<AppState>,
    Path(pubkey): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<ModelRow>>, AppError> {
    validate_pubkey(&pubkey)?;
    let rows: Vec<ModelRow> = sqlx::query_as(
        "SELECT pubkey, asset_pubkey, parcel_pubkey, model_version,
                geometry_version, model_hash, storage_reference, model_format,
                submitted_by, chain_submitted_at, verified, verified_by,
                chain_verified_at
         FROM three_d_models_onchain
         WHERE asset_pubkey = $1
         ORDER BY model_version ASC",
    )
    .bind(&pubkey)
    .fetch_all(&state.pool)
    .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let meta = fetch_asset_meta(&state.pool, &pubkey).await?;
    let authority = meta.as_ref().map(|row| row.authority.as_str());
    let pubkeys: Vec<String> = rows.iter().map(|row| row.parcel_pubkey.clone()).collect();
    let contexts = privacy::load_parcel_contexts_by_pubkeys(&state.pool, &pubkeys).await?;
    let contexts: Vec<ParcelPrivacyContext> = rows
        .iter()
        .map(|row| privacy::parcel_context_for_pubkey(&contexts, &row.parcel_pubkey))
        .collect();
    let mut all_keys = Vec::new();
    for (row, context) in rows.iter().zip(&contexts) {
        all_keys.extend(model_privacy_keys(row, context, authority));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(rows.len());
    for (row, context) in rows.into_iter().zip(contexts) {
        let keys = model_privacy_keys(&row, &context, authority);
        let mut wallets = vec![row.submitted_by.as_str()];
        if let Some(wallet) = row.verified_by.as_deref() {
            wallets.push(wallet);
        }
        let authorized = caller_authorized(&caller, &context, authority, &wallets);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(disclose_model_wallets(row, &caller)),
            PublicReadAction::Redact => out.push(redact_model_row(row)),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

/// Point-in-time snapshots for an asset (append order).
async fn list_snapshots(
    State(state): State<AppState>,
    Path(pubkey): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<SnapshotRow>>, AppError> {
    validate_pubkey(&pubkey)?;
    let rows: Vec<SnapshotRow> = sqlx::query_as(
        "SELECT pubkey, asset_pubkey, parcel_pubkey, snapshot_index,
                geometry_version_count, latest_geometry_hash, dimensionality,
                elevation_min_mm, elevation_max_mm, label, created_by,
                chain_created_at
         FROM spatial_snapshots_onchain
         WHERE asset_pubkey = $1
         ORDER BY snapshot_index ASC",
    )
    .bind(&pubkey)
    .fetch_all(&state.pool)
    .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let meta = fetch_asset_meta(&state.pool, &pubkey).await?;
    let authority = meta.as_ref().map(|row| row.authority.as_str());
    let pubkeys: Vec<String> = rows.iter().map(|row| row.parcel_pubkey.clone()).collect();
    let contexts = privacy::load_parcel_contexts_by_pubkeys(&state.pool, &pubkeys).await?;
    let contexts: Vec<ParcelPrivacyContext> = rows
        .iter()
        .map(|row| privacy::parcel_context_for_pubkey(&contexts, &row.parcel_pubkey))
        .collect();
    let mut all_keys = Vec::new();
    for (row, context) in rows.iter().zip(&contexts) {
        all_keys.extend(snapshot_privacy_keys(row, context, authority));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(rows.len());
    for (row, context) in rows.into_iter().zip(contexts) {
        let keys = snapshot_privacy_keys(&row, &context, authority);
        let wallets = [row.created_by.as_str()];
        let authorized = caller_authorized(&caller, &context, authority, &wallets);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(disclose_snapshot_wallets(row, &caller)),
            PublicReadAction::Redact => out.push(redact_snapshot_row(row)),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

/// "What did this asset look like at time T?" — newest snapshot with
/// `chain_created_at <= T`, then every version below its copied cursor
/// (RFC-013 §8.5: snapshots copy the index; appends never rewrite history).
async fn point_in_time_history(
    State(state): State<AppState>,
    Path(pubkey): Path<String>,
    Query(params): Query<HistoryParams>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<PointInTimeHistory>, AppError> {
    validate_pubkey(&pubkey)?;
    validate_unix_at(params.at)?;

    let snapshot: SnapshotRow = sqlx::query_as(
        "SELECT pubkey, asset_pubkey, parcel_pubkey, snapshot_index,
                geometry_version_count, latest_geometry_hash, dimensionality,
                elevation_min_mm, elevation_max_mm, label, created_by,
                chain_created_at
         FROM spatial_snapshots_onchain
         WHERE asset_pubkey = $1
           AND chain_created_at IS NOT NULL
           AND chain_created_at <= to_timestamp($2)
         ORDER BY chain_created_at DESC, snapshot_index DESC
         LIMIT 1",
    )
    .bind(&pubkey)
    .bind(params.at)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("no snapshot at or before the requested time"))?;

    let versions: Vec<VersionRow> = sqlx::query_as(
        "SELECT pubkey, asset_pubkey, parcel_pubkey, version, geometry_hash,
                source, dimension, storage_reference, submitted_by,
                chain_submitted_at, verified, verified_by, chain_verified_at,
                evidence_manifest, elevation_min_mm, elevation_max_mm,
                elevation_source, required, attest_count, attestors
         FROM geometry_versions_onchain
         WHERE asset_pubkey = $1
           AND version < $2
         ORDER BY version ASC",
    )
    .bind(&pubkey)
    .bind(snapshot.geometry_version_count)
    .fetch_all(&state.pool)
    .await?;

    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let meta = fetch_asset_meta(&state.pool, &pubkey).await?;
    let authority = meta.as_ref().map(|row| row.authority.as_str());
    let mut pubkeys = vec![snapshot.parcel_pubkey.clone()];
    pubkeys.extend(versions.iter().map(|row| row.parcel_pubkey.clone()));
    let contexts = privacy::load_parcel_contexts_by_pubkeys(&state.pool, &pubkeys).await?;
    let snapshot_context = privacy::parcel_context_for_pubkey(&contexts, &snapshot.parcel_pubkey);
    let snapshot_keys = snapshot_privacy_keys(&snapshot, &snapshot_context, authority);
    let snapshot_wallets = [snapshot.created_by.as_str()];
    let snapshot_authorized =
        caller_authorized(&caller, &snapshot_context, authority, &snapshot_wallets);
    let snapshot_action = {
        let refs: Vec<&str> = snapshot_keys.iter().map(String::as_str).collect();
        privacy::public_read_action_for(&state.pool, &refs, snapshot_authorized).await?
    };
    let snapshot = match snapshot_action {
        PublicReadAction::Allow => disclose_snapshot_wallets(snapshot, &caller),
        PublicReadAction::Redact => redact_snapshot_row(snapshot),
        PublicReadAction::NotFound => {
            return Err(AppError::not_found(
                "no snapshot at or before the requested time",
            ));
        }
    };

    let version_contexts: Vec<ParcelPrivacyContext> = versions
        .iter()
        .map(|row| privacy::parcel_context_for_pubkey(&contexts, &row.parcel_pubkey))
        .collect();
    let mut all_keys = Vec::new();
    for (row, context) in versions.iter().zip(&version_contexts) {
        all_keys.extend(version_privacy_keys(row, context, authority));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut visible_versions = Vec::with_capacity(versions.len());
    for (row, context) in versions.into_iter().zip(version_contexts) {
        let keys = version_privacy_keys(&row, &context, authority);
        let mut wallets = vec![row.submitted_by.as_str()];
        if let Some(wallet) = row.verified_by.as_deref() {
            wallets.push(wallet);
        }
        wallets.extend(row.attestors.iter().map(String::as_str));
        let authorized = caller_authorized(&caller, &context, authority, &wallets);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => {
                visible_versions.push(disclose_version_wallets(row, &caller, &context, authority))
            }
            PublicReadAction::Redact => visible_versions.push(redact_version_row(row)),
            PublicReadAction::NotFound => {}
        }
    }

    Ok(Json(PointInTimeHistory {
        snapshot,
        versions: visible_versions,
    }))
}

// ---------------------------------------------------------------------------
// Tests (pure validation logic; DB-backed queries are covered by CI PostGIS)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::test_support;
    use ed25519_dalek::SigningKey;

    #[tokio::test]
    async fn spatial_account_reads_filter_and_redact_by_privacy_state() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let owner_key = SigningKey::from_bytes(&[0xd1u8; 32]);
        let owner_wallet = test_support::wallet(&owner_key);
        let authority_wallet = bs58::encode([0xd2u8; 32]).into_string();
        let submit_wallet = owner_wallet.clone();
        let verify_wallet = bs58::encode([0xd3u8; 32]).into_string();
        let attestor_wallet = bs58::encode([0xd4u8; 32]).into_string();

        let parcel_public = bs58::encode([0xe1u8; 32]).into_string();
        let parcel_restricted = bs58::encode([0xe2u8; 32]).into_string();
        let parcel_redacted = bs58::encode([0xe3u8; 32]).into_string();
        let parcel_ids = [
            test_support::seed_parcel(&pool, "privacy-asset-public", &owner_wallet, &parcel_public)
                .await,
            test_support::seed_parcel(
                &pool,
                "privacy-asset-restricted",
                &owner_wallet,
                &parcel_restricted,
            )
            .await,
            test_support::seed_parcel(
                &pool,
                "privacy-asset-redacted",
                &owner_wallet,
                &parcel_redacted,
            )
            .await,
        ];

        for (onchain, state_code) in [(&parcel_restricted, 1), (&parcel_redacted, 3)] {
            let subject = crate::privacy::normalize_subject(onchain);
            test_support::seed_privacy_state(&pool, &subject, state_code).await;
        }

        let asset_public = bs58::encode([0xf1u8; 32]).into_string();
        let asset_restricted = bs58::encode([0xf2u8; 32]).into_string();
        let asset_redacted = bs58::encode([0xf3u8; 32]).into_string();
        let assets = [
            (&asset_public, &parcel_public, "hash-public"),
            (&asset_restricted, &parcel_restricted, "hash-restricted"),
            (&asset_redacted, &parcel_redacted, "hash-redacted"),
        ];
        let mut asset_pubkeys = Vec::new();
        for (asset, parcel, hash) in assets {
            sqlx::query(
                "INSERT INTO spatial_assets_onchain \
                    (pubkey, parcel_pubkey, authority, dimensionality, elevation_min_mm, \
                     elevation_max_mm, geometry_version_count, latest_geometry_hash) \
                 VALUES ($1, $2, $3, 3, 100, 200, 1, $4)",
            )
            .bind(asset)
            .bind(parcel)
            .bind(&authority_wallet)
            .bind(hash)
            .execute(&pool)
            .await
            .expect("seed spatial asset");
            asset_pubkeys.push((asset.to_string(), parcel.to_string()));
        }

        let version_public = bs58::encode([0x1au8; 32]).into_string();
        let version_restricted = bs58::encode([0x1bu8; 32]).into_string();
        let version_redacted = bs58::encode([0x1cu8; 32]).into_string();
        for ((asset, parcel), version_pubkey) in
            asset_pubkeys
                .iter()
                .zip([&version_public, &version_restricted, &version_redacted])
        {
            sqlx::query(
                "INSERT INTO geometry_versions_onchain \
                    (pubkey, asset_pubkey, parcel_pubkey, version, geometry_hash, source, \
                     dimension, storage_reference, submitted_by, verified, verified_by, attestors) \
                 VALUES ($1, $2, $3, 1, $4, 1, 3, $5, $6, TRUE, $7, $8)",
            )
            .bind(version_pubkey)
            .bind(asset)
            .bind(parcel)
            .bind(format!("geo-{asset}"))
            .bind(format!("store-{asset}"))
            .bind(&submit_wallet)
            .bind(&verify_wallet)
            .bind(vec![attestor_wallet.clone()])
            .execute(&pool)
            .await
            .expect("seed geometry version");
        }

        let snapshot_redacted = bs58::encode([0x2au8; 32]).into_string();
        let snapshot_at = chrono::Utc::now().timestamp() + 60;
        sqlx::query(
            "INSERT INTO spatial_snapshots_onchain \
                (pubkey, asset_pubkey, parcel_pubkey, snapshot_index, geometry_version_count, \
                 latest_geometry_hash, dimensionality, elevation_min_mm, elevation_max_mm, \
                 label, created_by, chain_created_at) \
             VALUES ($1, $2, $3, 1, 2, 'snap-hash', 3, 100, 200, 'label-secret', $4, now())",
        )
        .bind(&snapshot_redacted)
        .bind(&asset_redacted)
        .bind(&parcel_redacted)
        .bind(&owner_wallet)
        .execute(&pool)
        .await
        .expect("seed snapshot");

        let assets_path = "/api/v1/spatial-accounts/assets";
        let Json(anon_assets) = list_assets(
            State(state.clone()),
            Query(ListParams {
                parcel: None,
                limit: 200,
            }),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(assets_path),
        )
        .await
        .expect("anonymous list spatial assets");
        let public_asset = anon_assets
            .iter()
            .find(|row| row.pubkey == asset_public)
            .expect("public asset visible");
        assert!(public_asset.authority.is_empty());
        assert_eq!(public_asset.latest_geometry_hash, "hash-public");
        let redacted_asset = anon_assets
            .iter()
            .find(|row| row.pubkey == asset_redacted)
            .expect("redacted asset placeholder visible");
        assert!(redacted_asset.authority.is_empty());
        assert!(redacted_asset.parcel_pubkey.is_empty());
        assert_eq!(redacted_asset.latest_geometry_hash, "redacted");
        assert!(!anon_assets.iter().any(|row| row.pubkey == asset_restricted));

        let restricted_path = format!("/api/v1/spatial-accounts/assets/{asset_restricted}");
        let error = get_asset(
            State(state.clone()),
            Path(asset_restricted.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&restricted_path),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));

        let (owner_auth, owner_headers) = test_support::signed_wallet(&owner_key, &restricted_path);
        let Json(owner_asset) = get_asset(
            State(state.clone()),
            Path(asset_restricted.clone()),
            owner_auth,
            owner_headers,
            test_support::uri(&restricted_path),
        )
        .await
        .expect("owner reads restricted asset");
        assert_eq!(owner_asset.pubkey, asset_restricted);
        assert_eq!(owner_asset.parcel_pubkey, parcel_restricted);
        assert_eq!(owner_asset.latest_geometry_hash, "hash-restricted");
        assert!(owner_asset.authority.is_empty());

        let public_versions_path =
            format!("/api/v1/spatial-accounts/assets/{asset_public}/versions");
        let Json(public_versions) = list_versions(
            State(state.clone()),
            Path(asset_public.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&public_versions_path),
        )
        .await
        .expect("anonymous public asset versions");
        assert_eq!(public_versions.len(), 1);
        assert_eq!(
            public_versions[0].geometry_hash,
            format!("geo-{asset_public}")
        );
        assert!(public_versions[0].submitted_by.is_empty());
        assert!(public_versions[0].verified_by.is_none());
        assert!(public_versions[0].attestors.is_empty());

        let redacted_versions_path =
            format!("/api/v1/spatial-accounts/assets/{asset_redacted}/versions");
        let Json(redacted_versions) = list_versions(
            State(state.clone()),
            Path(asset_redacted.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&redacted_versions_path),
        )
        .await
        .expect("anonymous redacted asset versions");
        assert_eq!(redacted_versions.len(), 1);
        assert_eq!(redacted_versions[0].geometry_hash, "redacted");
        assert_eq!(redacted_versions[0].storage_reference, "redacted");
        assert!(redacted_versions[0].submitted_by.is_empty());
        assert!(redacted_versions[0].verified_by.is_none());
        assert!(redacted_versions[0].attestors.is_empty());

        let history_path = format!("/api/v1/spatial-accounts/assets/{asset_redacted}/history");
        let Json(history) = point_in_time_history(
            State(state.clone()),
            Path(asset_redacted.clone()),
            Query(HistoryParams { at: snapshot_at }),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&history_path),
        )
        .await
        .expect("anonymous redacted asset history");
        assert_eq!(history.snapshot.label, "redacted");
        assert_eq!(history.snapshot.latest_geometry_hash, "redacted");
        assert!(history.snapshot.parcel_pubkey.is_empty());
        assert_eq!(history.versions.len(), 1);
        assert_eq!(history.versions[0].geometry_hash, "redacted");

        let asset_keys = vec![
            asset_public.clone(),
            asset_restricted.clone(),
            asset_redacted.clone(),
        ];
        sqlx::query("DELETE FROM spatial_snapshots_onchain WHERE asset_pubkey = ANY($1)")
            .bind(&asset_keys)
            .execute(&pool)
            .await
            .expect("cleanup spatial snapshots");
        sqlx::query("DELETE FROM three_d_models_onchain WHERE asset_pubkey = ANY($1)")
            .bind(&asset_keys)
            .execute(&pool)
            .await
            .expect("cleanup spatial models");
        sqlx::query("DELETE FROM geometry_versions_onchain WHERE asset_pubkey = ANY($1)")
            .bind(&asset_keys)
            .execute(&pool)
            .await
            .expect("cleanup geometry versions");
        sqlx::query("DELETE FROM spatial_assets_onchain WHERE pubkey = ANY($1)")
            .bind(&asset_keys)
            .execute(&pool)
            .await
            .expect("cleanup spatial assets");
        test_support::cleanup(
            &pool,
            &parcel_ids,
            &[parcel_public, parcel_restricted, parcel_redacted],
        )
        .await;
    }

    #[test]
    fn pubkey_validation() {
        assert!(validate_pubkey("GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage").is_ok());
        assert!(validate_pubkey("").is_err());
        assert!(validate_pubkey("bad key!").is_err());
        assert!(validate_pubkey(&"a".repeat(65)).is_err());
    }

    #[test]
    fn limit_clamped_1_to_200() {
        assert_eq!(clamp_limit(0), 1);
        assert_eq!(clamp_limit(50), 50);
        assert_eq!(clamp_limit(500), 200);
    }

    #[test]
    fn at_timestamp_sanity_bounds() {
        assert!(validate_unix_at(1_000_000_000).is_ok()); // 2001-09-09
        assert!(validate_unix_at(2_000_000_000).is_ok()); // 2033-05-18
        assert!(validate_unix_at(0).is_err());
        assert!(validate_unix_at(946_684_799).is_err());
        assert!(validate_unix_at(4_102_444_801).is_err());
    }
}
