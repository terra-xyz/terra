use axum::body::Bytes;
use axum::extract::{OriginalUri, Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::auth::{OptionalSignedRequest, SignedRequest};
use crate::error::AppError;
use crate::privacy::{self, CallerAuth, PublicReadAction};
use crate::state::AppState;

// ---------------------------------------------------------------------------
// Asset ownership (buildings, houses, structures)
//
// Asset ownership is intentionally independent of land/parcel ownership:
//   * `assets.parcel_id` is optional spatial context, never an ownership
//     relation;
//   * `asset_owners` supports many owners per asset with share_bps and role;
//   * public reads disclose owners so clicking a structure on the map shows to
//     whom it belongs, except where a protocol privacy state restricts it.
//
// Every mutation is authenticated with the API SignedRequest protocol: an
// Ed25519 wallet signature over
//   METHOD\nPATH?QUERY\nbody_hash_hex\ntimestamp
// where body_hash_hex is bound to the actual request bytes. The authority key
// may act on any asset; otherwise the signer must currently own the asset.
// ---------------------------------------------------------------------------

const ASSET_SELECT: &str = r#"
    SELECT
        a.id,
        a.name,
        a.asset_type,
        a.description,
        a.osm_id,
        a.parcel_id,
        ST_AsGeoJSON(a.geometry)::text AS geometry,
        a.metadata::text AS metadata,
        a.status,
        a.created_by,
        a.created_at,
        a.updated_at
    FROM assets a
"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetOwner {
    pub owner: String,
    pub share_bps: i32,
    pub role: String,
}

#[derive(Debug, Serialize)]
pub struct Asset {
    pub id: Uuid,
    pub name: String,
    pub asset_type: String,
    pub description: String,
    pub osm_id: Option<i64>,
    pub parcel_id: Option<Uuid>,
    pub geometry: Option<serde_json::Value>,
    pub metadata: serde_json::Value,
    pub status: String,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub owners: Vec<AssetOwner>,
}

#[derive(Debug, Clone, sqlx::FromRow)]
struct AssetRow {
    id: Uuid,
    name: String,
    asset_type: String,
    description: String,
    osm_id: Option<i64>,
    parcel_id: Option<Uuid>,
    geometry: Option<String>,
    metadata: Option<String>,
    status: String,
    created_by: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, sqlx::FromRow)]
struct OwnerRow {
    asset_id: Uuid,
    owner: String,
    share_bps: i32,
    role: String,
}

impl AssetRow {
    fn into_asset(self, owners: Vec<AssetOwner>) -> Asset {
        let geometry = self
            .geometry
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());
        let metadata = self
            .metadata
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .unwrap_or_else(|| serde_json::json!({}));
        Asset {
            id: self.id,
            name: self.name,
            asset_type: self.asset_type,
            description: self.description,
            osm_id: self.osm_id,
            parcel_id: self.parcel_id,
            geometry,
            metadata,
            status: self.status,
            created_by: self.created_by,
            created_at: self.created_at,
            updated_at: self.updated_at,
            owners,
        }
    }
}

pub fn valid_asset_type(value: &str) -> bool {
    matches!(
        value,
        "building" | "house" | "structure" | "infrastructure" | "other"
    )
}

pub fn valid_asset_status(value: &str) -> bool {
    matches!(value, "active" | "planned" | "demolished" | "archived")
}

pub fn valid_owner_role(value: &str) -> bool {
    matches!(value, "owner" | "co-owner" | "manager" | "beneficiary")
}

pub fn decode_wallet(raw: &str) -> Result<[u8; 32], AppError> {
    let bytes = bs58::decode(raw.trim())
        .into_vec()
        .map_err(|_| AppError::bad_request("owner must be a base58 Solana address"))?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request(
            "owner must decode to a 32-byte Solana address",
        ));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

/// Validate a requested ownership set for an asset.
pub fn validate_owner_set(owners: &[AssetOwner]) -> Result<(), AppError> {
    if owners.is_empty() {
        return Err(AppError::bad_request(
            "an asset must have at least one owner",
        ));
    }
    if owners.len() > 32 {
        return Err(AppError::bad_request("too many owners (max 32)"));
    }
    let mut seen = std::collections::HashSet::new();
    let mut total: i64 = 0;
    for owner in owners {
        decode_wallet(&owner.owner)?;
        if !valid_owner_role(&owner.role) {
            return Err(AppError::bad_request(format!(
                "invalid owner role: {}",
                owner.role
            )));
        }
        if !(0..=10_000).contains(&owner.share_bps) {
            return Err(AppError::bad_request(
                "share_bps must be between 0 and 10000",
            ));
        }
        let key = owner.owner.trim().to_string();
        if !seen.insert(key) {
            return Err(AppError::bad_request("duplicate owner in request"));
        }
        total += i64::from(owner.share_bps);
    }
    if total > 10_000 {
        return Err(AppError::bad_request(
            "owner shares exceed 10000 basis points",
        ));
    }
    Ok(())
}

fn normalize_geometry(value: &serde_json::Value) -> Result<serde_json::Value, AppError> {
    let geom = match value.get("type").and_then(|t| t.as_str()) {
        Some("Feature") => value
            .get("geometry")
            .ok_or_else(|| AppError::bad_request("GeoJSON Feature has no geometry"))?
            .clone(),
        _ => value.clone(),
    };
    match geom.get("type").and_then(|t| t.as_str()) {
        Some("Polygon") | Some("MultiPolygon") => Ok(geom),
        _ => Err(AppError::bad_request(
            "geometry must be a GeoJSON Polygon or MultiPolygon",
        )),
    }
}

fn is_geometry_error(err: &sqlx::Error) -> bool {
    matches!(
        err,
        sqlx::Error::Database(db_err)
            if matches!(
                db_err.code().as_deref(),
                Some("XX000") | Some("22023") | Some("22P02")
            )
    )
}

fn is_unique_violation(err: &sqlx::Error) -> bool {
    matches!(
        err,
        sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505")
    )
}

/// Verify a mutating request's signature and bind it to the actual body bytes.
/// Returns the verified caller identity.
fn verify_mutating_signer(
    state: &AppState,
    signed: &SignedRequest,
    headers: &HeaderMap,
    method: &str,
    path: &str,
    body: &[u8],
) -> Result<CallerAuth, AppError> {
    let digest = hex::encode(Sha256::digest(body));
    if !signed.body_hash_hex.eq_ignore_ascii_case(&digest) {
        return Err(AppError::unauthorized(
            "x-body-hash does not match the request body",
        ));
    }
    if let Some(key) = state.api_authority.0.as_ref()
        && signed.verify(key, method, path).is_ok()
    {
        return Ok(CallerAuth {
            authority: true,
            wallet: None,
        });
    }
    let wallet = headers
        .get("x-wallet")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|w| !w.is_empty())
        .ok_or_else(|| AppError::unauthorized("x-wallet header is required"))?;
    decode_wallet(wallet).map_err(|_| AppError::unauthorized("invalid x-wallet header"))?;
    signed.verify_wallet(wallet, method, path)?;
    Ok(CallerAuth {
        authority: false,
        wallet: Some(wallet.to_string()),
    })
}

fn caller_owns_any(caller: &CallerAuth, owners: &[AssetOwner]) -> bool {
    caller.owns_any(owners.iter().map(|o| Some(o.owner.as_str())))
}

async fn load_owner_map(
    pool: &sqlx::PgPool,
    asset_ids: &[Uuid],
) -> Result<std::collections::HashMap<Uuid, Vec<AssetOwner>>, AppError> {
    if asset_ids.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let rows: Vec<OwnerRow> = sqlx::query_as(
        "SELECT asset_id, owner, share_bps, role
         FROM asset_owners
         WHERE asset_id = ANY($1)
         ORDER BY added_at ASC, owner ASC",
    )
    .bind(asset_ids)
    .fetch_all(pool)
    .await?;
    let mut map: std::collections::HashMap<Uuid, Vec<AssetOwner>> =
        std::collections::HashMap::new();
    for row in rows {
        map.entry(row.asset_id).or_default().push(AssetOwner {
            owner: row.owner,
            share_bps: row.share_bps,
            role: row.role,
        });
    }
    Ok(map)
}

/// Apply privacy states to a batch of assets. Owners are disclosed by default
/// (the public map-owner feature), except where the protocol marks the asset
/// or a specific owner wallet restricted/redacted.
async fn apply_read_policy(
    state: &AppState,
    caller: &CallerAuth,
    rows: Vec<AssetRow>,
) -> Result<Vec<Asset>, AppError> {
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let mut owners_map = load_owner_map(&state.pool, &ids).await?;

    let mut keys: Vec<String> = Vec::new();
    for row in &rows {
        keys.push(row.id.to_string());
        if let Some(parcel_id) = row.parcel_id {
            keys.push(parcel_id.to_string());
        }
        if let Some(owners) = owners_map.get(&row.id) {
            for owner in owners {
                keys.push(owner.owner.clone());
            }
        }
    }
    let privacy_map = privacy::effective_many(&state.pool, &keys).await?;
    let state_of = |key: &str| {
        privacy_map
            .get(&privacy::normalize_subject(key))
            .map(|entry| entry.state)
            .unwrap_or(privacy::PrivacyState::Public)
    };

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let owners = owners_map.remove(&row.id).unwrap_or_default();
        let authorized = caller.authority || caller_owns_any(caller, &owners);
        // Asset-level subjects: the asset id and optional parcel context.
        let asset_state = [
            Some(row.id.to_string()),
            row.parcel_id.map(|id| id.to_string()),
        ]
        .into_iter()
        .flatten()
        .map(|key| state_of(&key))
        .max_by_key(|s| s.severity())
        .unwrap_or(privacy::PrivacyState::Public);
        match privacy::public_read_action(asset_state, authorized) {
            PublicReadAction::NotFound => continue,
            PublicReadAction::Redact => {
                out.push(Asset {
                    id: row.id,
                    name: "redacted".into(),
                    asset_type: "other".into(),
                    description: String::new(),
                    osm_id: None,
                    parcel_id: None,
                    geometry: None,
                    metadata: serde_json::json!({}),
                    status: "redacted".into(),
                    created_by: String::new(),
                    created_at: row.created_at,
                    updated_at: row.updated_at,
                    owners: Vec::new(),
                });
                continue;
            }
            PublicReadAction::Allow => {}
        }

        // Owner wallets marked private/restricted are not published to
        // anonymous callers; redacted wallets are labelled. Archived owners
        // remain visible in the count only.
        let mut disclosed_owners = Vec::with_capacity(owners.len());
        let mut protected_count = 0usize;
        for owner in owners {
            if authorized || caller.owns(Some(&owner.owner)) {
                disclosed_owners.push(owner);
                continue;
            }
            match privacy::public_read_action(state_of(&owner.owner), false) {
                PublicReadAction::Allow => disclosed_owners.push(owner),
                PublicReadAction::Redact => {
                    protected_count += 1;
                    disclosed_owners.push(AssetOwner {
                        owner: "[redacted]".into(),
                        share_bps: owner.share_bps,
                        role: owner.role,
                    });
                }
                PublicReadAction::NotFound => {
                    protected_count += 1;
                }
            }
        }
        let mut asset = row.into_asset(disclosed_owners);
        if protected_count > 0
            && let Some(obj) = asset.metadata.as_object_mut()
        {
            obj.insert(
                "owners_protected_count".into(),
                serde_json::json!(protected_count),
            );
        }
        // Fully private owner lists only add the count hint; if every owner
        // was hidden, expose an explicit marker so the UI can say so.
        if asset.owners.is_empty() && protected_count > 0 {
            asset.metadata["owners_disclosure"] = serde_json::json!("restricted");
        }
        out.push(asset);
    }
    Ok(out)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_assets).post(create_asset))
        .route("/by-osm/{osm_id}", get(get_asset_by_osm))
        .route("/{id}", get(get_asset))
        .route("/{id}", patch(update_asset))
        .route("/{id}", delete(delete_asset))
        .route("/{id}/owners", post(upsert_owner))
        .route("/{id}/owners/{owner}", delete(remove_owner))
}

#[derive(Debug, Deserialize)]
pub struct ListParams {
    pub minx: Option<f64>,
    pub miny: Option<f64>,
    pub maxx: Option<f64>,
    pub maxy: Option<f64>,
    pub parcel_id: Option<Uuid>,
    pub osm_id: Option<i64>,
    pub owner: Option<String>,
    pub asset_type: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: i64,
    #[serde(default)]
    pub offset: i64,
}

fn default_limit() -> i64 {
    200
}

async fn list_assets(
    State(state): State<AppState>,
    Query(params): Query<ListParams>,
    signed: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<Asset>>, AppError> {
    let limit = params.limit.clamp(1, 500);
    let offset = params.offset.max(0);
    if let (Some(minx), Some(miny), Some(maxx), Some(maxy)) =
        (params.minx, params.miny, params.maxx, params.maxy)
        && (!(-180.0..=180.0).contains(&minx)
            || !(-180.0..=180.0).contains(&maxx)
            || !(-90.0..=90.0).contains(&miny)
            || !(-90.0..=90.0).contains(&maxy)
            || minx > maxx
            || miny > maxy)
    {
        return Err(AppError::bad_request("invalid bbox"));
    }
    if let Some(asset_type) = params.asset_type.as_deref()
        && !valid_asset_type(asset_type)
    {
        return Err(AppError::bad_request("invalid asset_type"));
    }
    if let Some(owner) = params.owner.as_deref() {
        decode_wallet(owner)?;
    }

    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = privacy::caller_auth(&state, signed.0.as_ref(), &headers, "GET", path);

    let rows: Vec<AssetRow> = sqlx::query_as(&format!(
        "{ASSET_SELECT}
         WHERE ($1::float8 IS NULL OR ST_Intersects(a.geometry, ST_MakeEnvelope($1, $2, $3, $4, 4326)))
           AND ($5::uuid IS NULL OR a.parcel_id = $5)
           AND ($6::bigint IS NULL OR a.osm_id = $6)
           AND ($7::text IS NULL OR EXISTS (
                SELECT 1 FROM asset_owners o WHERE o.asset_id = a.id AND o.owner = $7))
           AND ($8::text IS NULL OR a.asset_type = $8)
         ORDER BY a.created_at DESC
         LIMIT $9 OFFSET $10"
    ))
    .bind(params.minx)
    .bind(params.miny)
    .bind(params.maxx)
    .bind(params.maxy)
    .bind(params.parcel_id)
    .bind(params.osm_id)
    .bind(params.owner.as_deref())
    .bind(params.asset_type.as_deref())
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    let assets = apply_read_policy(&state, &caller, rows).await?;
    Ok(Json(assets))
}

async fn get_asset(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    signed: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Asset>, AppError> {
    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = privacy::caller_auth(&state, signed.0.as_ref(), &headers, "GET", path);
    let row: AssetRow = sqlx::query_as(&format!("{ASSET_SELECT} WHERE a.id = $1"))
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("asset not found"))?;
    let mut assets = apply_read_policy(&state, &caller, vec![row]).await?;
    assets
        .pop()
        .map(Json)
        .ok_or_else(|| AppError::not_found("asset not found"))
}

async fn get_asset_by_osm(
    State(state): State<AppState>,
    Path(osm_id): Path<i64>,
    signed: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Asset>, AppError> {
    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = privacy::caller_auth(&state, signed.0.as_ref(), &headers, "GET", path);
    let row: AssetRow = sqlx::query_as(&format!("{ASSET_SELECT} WHERE a.osm_id = $1"))
        .bind(osm_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("no registered asset for this OSM id"))?;
    let mut assets = apply_read_policy(&state, &caller, vec![row]).await?;
    assets
        .pop()
        .map(Json)
        .ok_or_else(|| AppError::not_found("no registered asset for this OSM id"))
}

#[derive(Debug, Deserialize)]
pub struct CreateAssetRequest {
    pub name: String,
    #[serde(default = "default_asset_type")]
    pub asset_type: String,
    #[serde(default)]
    pub description: String,
    pub osm_id: Option<i64>,
    pub parcel_id: Option<Uuid>,
    pub geometry: Option<serde_json::Value>,
    #[serde(default)]
    pub metadata: serde_json::Value,
    /// Optional initial owner set. Defaults to the signing wallet as sole owner.
    pub owners: Option<Vec<AssetOwner>>,
}

fn default_asset_type() -> String {
    "building".into()
}

async fn create_asset(
    State(state): State<AppState>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    signed: SignedRequest,
    body: Bytes,
) -> Result<(StatusCode, Json<Asset>), AppError> {
    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = verify_mutating_signer(&state, &signed, &headers, "POST", path, &body)?;
    let req: CreateAssetRequest = serde_json::from_slice(&body)
        .map_err(|e| AppError::bad_request(format!("invalid JSON body: {e}")))?;

    let name = req.name.trim().to_string();
    if name.is_empty() || name.len() > 200 {
        return Err(AppError::bad_request(
            "name is required and must be at most 200 characters",
        ));
    }
    if !valid_asset_type(&req.asset_type) {
        return Err(AppError::bad_request("invalid asset_type"));
    }
    if req.description.len() > 4000 {
        return Err(AppError::bad_request("description is too long"));
    }
    if !req.metadata.is_null() && !req.metadata.is_object() {
        return Err(AppError::bad_request("metadata must be a JSON object"));
    }
    let metadata = if req.metadata.is_null() {
        serde_json::json!({})
    } else {
        req.metadata.clone()
    };
    let geometry = match req.geometry.as_ref() {
        Some(value) if !value.is_null() => Some(normalize_geometry(value)?),
        _ => None,
    };

    let signer_wallet = caller.wallet.clone().ok_or_else(|| {
        AppError::unauthorized("asset creation requires a wallet or authority signature")
    })?;

    let owners = match req.owners {
        Some(list) => list,
        None => vec![AssetOwner {
            owner: signer_wallet.clone(),
            share_bps: 10_000,
            role: "owner".into(),
        }],
    };
    validate_owner_set(&owners)?;
    if !caller.authority && !owners.iter().any(|o| o.owner == signer_wallet) {
        return Err(AppError::forbidden(
            "signing wallet must be an owner unless signed by the API authority",
        ));
    }

    let created_by = if caller.authority {
        "authority".to_string()
    } else {
        signer_wallet.clone()
    };
    let geometry_json = geometry.as_ref().map(|g| g.to_string());
    let metadata_json = metadata.to_string();

    let mut tx = state.pool.begin().await?;
    let row: AssetRow = sqlx::query_as(
        "INSERT INTO assets
            (name, asset_type, description, osm_id, parcel_id, geometry, metadata, created_by)
         VALUES ($1, $2, $3, $4, $5,
                 CASE WHEN $6::text IS NULL THEN NULL
                      ELSE ST_SetSRID(ST_GeomFromGeoJSON($6), 4326) END,
                 $7::jsonb, $8)
         RETURNING id, name, asset_type, description, osm_id, parcel_id,
                   ST_AsGeoJSON(geometry)::text AS geometry,
                   metadata::text AS metadata,
                   status, created_by, created_at, updated_at",
    )
    .bind(&name)
    .bind(&req.asset_type)
    .bind(req.description.trim())
    .bind(req.osm_id)
    .bind(req.parcel_id)
    .bind(geometry_json.as_deref())
    .bind(&metadata_json)
    .bind(&created_by)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| {
        if is_unique_violation(&e) {
            AppError::conflict("an asset is already registered for this OSM id")
        } else if is_geometry_error(&e) {
            AppError::bad_request("geometry must be valid GeoJSON in EPSG:4326")
        } else {
            AppError::from(e)
        }
    })?;

    for owner in &owners {
        sqlx::query(
            "INSERT INTO asset_owners (asset_id, owner, share_bps, role, added_by)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(row.id)
        .bind(owner.owner.trim())
        .bind(owner.share_bps)
        .bind(&owner.role)
        .bind(&created_by)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    let owners: Vec<AssetOwner> = owners
        .into_iter()
        .map(|mut o| {
            o.owner = o.owner.trim().to_string();
            o
        })
        .collect();
    Ok((StatusCode::CREATED, Json(row.into_asset(owners))))
}

#[derive(Debug, Deserialize)]
pub struct UpsertOwnerRequest {
    pub owner: String,
    #[serde(default = "default_share_bps")]
    pub share_bps: i32,
    #[serde(default = "default_owner_role")]
    pub role: String,
}

fn default_share_bps() -> i32 {
    0
}

fn default_owner_role() -> String {
    "co-owner".into()
}

async fn asset_owners_for_update(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    asset_id: Uuid,
) -> Result<Vec<AssetOwner>, AppError> {
    let rows: Vec<OwnerRow> = sqlx::query_as(
        "SELECT asset_id, owner, share_bps, role
         FROM asset_owners WHERE asset_id = $1
         ORDER BY added_at ASC, owner ASC
         FOR UPDATE",
    )
    .bind(asset_id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| AssetOwner {
            owner: row.owner,
            share_bps: row.share_bps,
            role: row.role,
        })
        .collect())
}

async fn require_asset_actor(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    asset_id: Uuid,
    caller: &CallerAuth,
) -> Result<Vec<AssetOwner>, AppError> {
    let exists: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM assets WHERE id = $1 FOR UPDATE")
        .bind(asset_id)
        .fetch_optional(&mut **tx)
        .await?;
    if exists.is_none() {
        return Err(AppError::not_found("asset not found"));
    }
    let owners = asset_owners_for_update(tx, asset_id).await?;
    if !caller.authority && !caller_owns_any(caller, &owners) {
        return Err(AppError::forbidden(
            "only an asset owner or the API authority may modify this asset",
        ));
    }
    Ok(owners)
}

async fn upsert_owner(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    signed: SignedRequest,
    body: Bytes,
) -> Result<Json<Asset>, AppError> {
    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = verify_mutating_signer(&state, &signed, &headers, "POST", path, &body)?;
    let req: UpsertOwnerRequest = serde_json::from_slice(&body)
        .map_err(|e| AppError::bad_request(format!("invalid JSON body: {e}")))?;
    decode_wallet(&req.owner)?;
    if !valid_owner_role(&req.role) {
        return Err(AppError::bad_request("invalid owner role"));
    }
    if !(0..=10_000).contains(&req.share_bps) {
        return Err(AppError::bad_request(
            "share_bps must be between 0 and 10000",
        ));
    }
    let actor = caller
        .wallet
        .clone()
        .unwrap_or_else(|| "authority".to_string());

    let mut tx = state.pool.begin().await?;
    let mut owners = require_asset_actor(&mut tx, id, &caller).await?;
    let target = req.owner.trim().to_string();
    owners.retain(|o| o.owner != target);
    owners.push(AssetOwner {
        owner: target.clone(),
        share_bps: req.share_bps,
        role: req.role.clone(),
    });
    validate_owner_set(&owners)?;

    sqlx::query(
        "INSERT INTO asset_owners (asset_id, owner, share_bps, role, added_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (asset_id, owner) DO UPDATE
           SET share_bps = EXCLUDED.share_bps,
               role = EXCLUDED.role,
               updated_at = now()",
    )
    .bind(id)
    .bind(&target)
    .bind(req.share_bps)
    .bind(&req.role)
    .bind(&actor)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE assets SET updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let row: AssetRow = sqlx::query_as(&format!("{ASSET_SELECT} WHERE a.id = $1"))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    let owners = load_owner_map(&state.pool, &[id])
        .await?
        .remove(&id)
        .unwrap_or_default();
    Ok(Json(row.into_asset(owners)))
}

async fn remove_owner(
    State(state): State<AppState>,
    Path((id, owner)): Path<(Uuid, String)>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    signed: SignedRequest,
) -> Result<Json<Asset>, AppError> {
    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = verify_mutating_signer(&state, &signed, &headers, "DELETE", path, b"")?;
    decode_wallet(&owner)?;
    let mut tx = state.pool.begin().await?;
    let owners = require_asset_actor(&mut tx, id, &caller).await?;
    if !owners.iter().any(|o| o.owner == owner) {
        return Err(AppError::not_found("owner not found on asset"));
    }
    if owners.len() <= 1 {
        return Err(AppError::bad_request(
            "an asset must retain at least one owner",
        ));
    }
    sqlx::query("DELETE FROM asset_owners WHERE asset_id = $1 AND owner = $2")
        .bind(id)
        .bind(&owner)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE assets SET updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let row: AssetRow = sqlx::query_as(&format!("{ASSET_SELECT} WHERE a.id = $1"))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    let owners = load_owner_map(&state.pool, &[id])
        .await?
        .remove(&id)
        .unwrap_or_default();
    Ok(Json(row.into_asset(owners)))
}

#[derive(Debug, Deserialize)]
pub struct UpdateAssetRequest {
    pub name: Option<String>,
    pub asset_type: Option<String>,
    pub description: Option<String>,
    pub osm_id: Option<Option<i64>>,
    pub parcel_id: Option<Option<Uuid>>,
    pub geometry: Option<serde_json::Value>,
    pub metadata: Option<serde_json::Value>,
    pub status: Option<String>,
}

async fn update_asset(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    signed: SignedRequest,
    body: Bytes,
) -> Result<Json<Asset>, AppError> {
    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = verify_mutating_signer(&state, &signed, &headers, "PATCH", path, &body)?;
    let req: UpdateAssetRequest = serde_json::from_slice(&body)
        .map_err(|e| AppError::bad_request(format!("invalid JSON body: {e}")))?;
    if let Some(name) = req.name.as_deref()
        && (name.trim().is_empty() || name.len() > 200)
    {
        return Err(AppError::bad_request("invalid name"));
    }
    if let Some(asset_type) = req.asset_type.as_deref()
        && !valid_asset_type(asset_type)
    {
        return Err(AppError::bad_request("invalid asset_type"));
    }
    if let Some(status) = req.status.as_deref()
        && !valid_asset_status(status)
    {
        return Err(AppError::bad_request("invalid status"));
    }
    if let Some(metadata) = req.metadata.as_ref()
        && !metadata.is_object()
    {
        return Err(AppError::bad_request("metadata must be a JSON object"));
    }
    let geometry = match req.geometry.as_ref() {
        Some(value) if !value.is_null() => Some(normalize_geometry(value)?.to_string()),
        Some(_) => Some(String::new()),
        None => None,
    };
    let metadata_json = req.metadata.as_ref().map(|m| m.to_string());

    let mut tx = state.pool.begin().await?;
    require_asset_actor(&mut tx, id, &caller).await?;
    let row: AssetRow = sqlx::query_as(
        "UPDATE assets SET
            name = COALESCE($2, name),
            asset_type = COALESCE($3, asset_type),
            description = COALESCE($4, description),
            osm_id = CASE WHEN $5 THEN $6 ELSE osm_id END,
            parcel_id = CASE WHEN $7 THEN $8 ELSE parcel_id END,
            geometry = CASE
                WHEN $9::text IS NULL THEN geometry
                WHEN $9::text = '' THEN NULL
                ELSE ST_SetSRID(ST_GeomFromGeoJSON($9), 4326)
            END,
            metadata = COALESCE($10::jsonb, metadata),
            status = COALESCE($11, status),
            updated_at = now()
         WHERE id = $1
         RETURNING id, name, asset_type, description, osm_id, parcel_id,
                   ST_AsGeoJSON(geometry)::text AS geometry,
                   metadata::text AS metadata,
                   status, created_by, created_at, updated_at",
    )
    .bind(id)
    .bind(req.name.as_deref().map(str::trim))
    .bind(req.asset_type.as_deref())
    .bind(req.description.as_deref().map(str::trim))
    .bind(req.osm_id.is_some())
    .bind(req.osm_id.flatten())
    .bind(req.parcel_id.is_some())
    .bind(req.parcel_id.flatten())
    .bind(geometry.as_deref())
    .bind(metadata_json.as_deref())
    .bind(req.status.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| {
        if is_unique_violation(&e) {
            AppError::conflict("an asset is already registered for this OSM id")
        } else if is_geometry_error(&e) {
            AppError::bad_request("geometry must be valid GeoJSON in EPSG:4326")
        } else {
            AppError::from(e)
        }
    })?;
    tx.commit().await?;
    let owners = load_owner_map(&state.pool, &[id])
        .await?
        .remove(&id)
        .unwrap_or_default();
    Ok(Json(row.into_asset(owners)))
}

async fn delete_asset(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    signed: SignedRequest,
) -> Result<StatusCode, AppError> {
    let path = uri
        .path_and_query()
        .map(|q| q.as_str())
        .unwrap_or_else(|| uri.path());
    let caller = verify_mutating_signer(&state, &signed, &headers, "DELETE", path, b"")?;
    let mut tx = state.pool.begin().await?;
    require_asset_actor(&mut tx, id, &caller).await?;
    sqlx::query("DELETE FROM assets WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Reserved helper kept for future batched queries; intentionally unused.
#[allow(dead_code)]
fn _asset_path(method: &str, path: &str) -> String {
    format!("{method}\n{path}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wallet(seed: u8) -> String {
        bs58::encode([seed; 32]).into_string()
    }

    #[test]
    fn asset_types_and_statuses_are_validated() {
        assert!(valid_asset_type("building"));
        assert!(valid_asset_type("house"));
        assert!(!valid_asset_type("parcel"));
        assert!(valid_asset_status("active"));
        assert!(!valid_asset_status("deleted"));
        assert!(valid_owner_role("co-owner"));
        assert!(!valid_owner_role("janitor"));
    }

    #[test]
    fn owner_set_validation_enforces_shares_uniqueness_and_wallets() {
        let a = wallet(1);
        let b = wallet(2);
        assert!(validate_owner_set(&[]).is_err());
        assert!(decode_wallet("not-base58-0OIl").is_err());

        let ok = vec![
            AssetOwner {
                owner: a.clone(),
                share_bps: 6000,
                role: "owner".into(),
            },
            AssetOwner {
                owner: b.clone(),
                share_bps: 4000,
                role: "co-owner".into(),
            },
        ];
        assert!(validate_owner_set(&ok).is_ok());

        let over = vec![
            AssetOwner {
                owner: a.clone(),
                share_bps: 7000,
                role: "owner".into(),
            },
            AssetOwner {
                owner: b.clone(),
                share_bps: 4000,
                role: "co-owner".into(),
            },
        ];
        assert!(validate_owner_set(&over).is_err());

        let duplicate = vec![
            AssetOwner {
                owner: a.clone(),
                share_bps: 5000,
                role: "owner".into(),
            },
            AssetOwner {
                owner: a.clone(),
                share_bps: 5000,
                role: "co-owner".into(),
            },
        ];
        assert!(validate_owner_set(&duplicate).is_err());

        let bad_role = vec![AssetOwner {
            owner: a.clone(),
            share_bps: 10000,
            role: "trustee".into(),
        }];
        assert!(validate_owner_set(&bad_role).is_err());

        let zero_share_manager = vec![AssetOwner {
            owner: a,
            share_bps: 0,
            role: "manager".into(),
        }];
        assert!(validate_owner_set(&zero_share_manager).is_ok());
    }

    #[test]
    fn geometry_accepts_polygons_and_features_only() {
        let poly = serde_json::json!({
            "type": "Polygon",
            "coordinates": [[[0.0,0.0],[1.0,0.0],[1.0,1.0],[0.0,1.0],[0.0,0.0]]]
        });
        assert!(normalize_geometry(&poly).is_ok());
        let feature = serde_json::json!({"type":"Feature","geometry":poly,"properties":{}});
        assert!(normalize_geometry(&feature).is_ok());
        let point = serde_json::json!({"type":"Point","coordinates":[0.0,0.0]});
        assert!(normalize_geometry(&point).is_err());
    }

    fn mutation_request(
        key: &ed25519_dalek::SigningKey,
        method: &str,
        path: &str,
        body: &[u8],
    ) -> (SignedRequest, HeaderMap) {
        use ed25519_dalek::Signer as _;
        let digest = hex::encode(Sha256::digest(body));
        let timestamp = chrono::Utc::now().timestamp();
        let payload = format!("{method}\n{path}\n{digest}\n{timestamp}");
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-wallet",
            axum::http::HeaderValue::from_str(
                &bs58::encode(key.verifying_key().as_bytes()).into_string(),
            )
            .expect("wallet header"),
        );
        (
            SignedRequest {
                signature: key.sign(payload.as_bytes()),
                timestamp,
                body_hash_hex: digest,
            },
            headers,
        )
    }

    #[tokio::test]
    async fn asset_ownership_is_independent_of_parcel_and_supports_multiple_owners() {
        use crate::routes::test_support;
        use axum::extract::State;
        use ed25519_dalek::SigningKey;

        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let owner_a_key = SigningKey::from_bytes(&[0x41u8; 32]);
        let owner_b_key = SigningKey::from_bytes(&[0x42u8; 32]);
        let parcel_holder_key = SigningKey::from_bytes(&[0x43u8; 32]);
        let owner_a = test_support::wallet(&owner_a_key);
        let owner_b = test_support::wallet(&owner_b_key);
        let parcel_holder = test_support::wallet(&parcel_holder_key);
        let onchain = bs58::encode(Uuid::new_v4().as_bytes()).into_string();
        let parcel_id =
            test_support::seed_parcel(&pool, "asset-independence-parcel", &parcel_holder, &onchain)
                .await;
        let osm_id = 990_000 + (Uuid::new_v4().as_u128() % 10_000) as i64;

        let body = serde_json::json!({
            "name": "Multi-owner hall",
            "asset_type": "building",
            "description": "owned by A and B, not the parcel holder",
            "osm_id": osm_id,
            "parcel_id": parcel_id,
            "geometry": {
                "type": "Polygon",
                "coordinates": [[[11.5,3.8],[11.501,3.8],[11.501,3.801],[11.5,3.801],[11.5,3.8]]]
            },
            "owners": [
                {"owner": owner_a, "share_bps": 6000, "role": "owner"},
                {"owner": owner_b, "share_bps": 4000, "role": "co-owner"}
            ]
        });
        let body_bytes = serde_json::to_vec(&body).unwrap();
        let path = "/api/v1/assets";
        let (signed, headers) = mutation_request(&owner_a_key, "POST", path, &body_bytes);
        let (status, Json(created)) = create_asset(
            State(state.clone()),
            test_support::uri(path),
            headers,
            signed,
            Bytes::from(body_bytes),
        )
        .await
        .expect("create asset");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(created.owners.len(), 2);
        assert_eq!(created.parcel_id, Some(parcel_id));

        // The parcel holder is NOT an asset owner.
        let holder: String =
            sqlx::query_scalar("SELECT holder FROM parcel_ownership WHERE parcel_id = $1")
                .bind(parcel_id)
                .fetch_one(&pool)
                .await
                .expect("parcel holder");
        assert_eq!(holder, parcel_holder);

        // Public read by OSM id (map click) discloses both owners.
        let anon_path = format!("/api/v1/assets/by-osm/{osm_id}");
        let Json(public_asset) = get_asset_by_osm(
            State(state.clone()),
            Path(osm_id),
            OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&anon_path),
        )
        .await
        .expect("public asset by osm");
        assert_eq!(public_asset.owners.len(), 2);
        assert!(
            public_asset
                .owners
                .iter()
                .any(|o| o.owner == owner_a && o.share_bps == 6000)
        );
        assert!(
            public_asset
                .owners
                .iter()
                .any(|o| o.owner == owner_b && o.share_bps == 4000)
        );

        // The parcel holder cannot modify the asset.
        let patch_path = format!("/api/v1/assets/{}", created.id);
        let patch_body = serde_json::json!({"description": "hijacked"});
        let patch_bytes = serde_json::to_vec(&patch_body).unwrap();
        let (signed, headers) =
            mutation_request(&parcel_holder_key, "PATCH", &patch_path, &patch_bytes);
        let err = update_asset(
            State(state.clone()),
            Path(created.id),
            test_support::uri(&patch_path),
            headers,
            signed,
            Bytes::from(patch_bytes),
        )
        .await
        .expect_err("parcel holder must not edit asset");
        assert!(matches!(err, AppError::Forbidden(_)));

        // A co-owner can update (distinct timestamp to avoid replay cache collision).
        let patch_body2 = serde_json::json!({"description": "updated by co-owner"});
        let patch_bytes2 = serde_json::to_vec(&patch_body2).unwrap();
        let mut signed_b = mutation_request(&owner_b_key, "PATCH", &patch_path, &patch_bytes2);
        signed_b.0.timestamp += 1;
        // Re-sign with the adjusted timestamp.
        use ed25519_dalek::Signer as _;
        let payload = format!(
            "PATCH\n{patch_path}\n{}\n{}",
            signed_b.0.body_hash_hex, signed_b.0.timestamp
        );
        signed_b.0.signature = owner_b_key.sign(payload.as_bytes());
        let Json(updated) = update_asset(
            State(state.clone()),
            Path(created.id),
            test_support::uri(&patch_path),
            signed_b.1,
            signed_b.0,
            Bytes::from(patch_bytes2),
        )
        .await
        .expect("co-owner update");
        assert_eq!(updated.description, "updated by co-owner");

        // Invalid owner sets are rejected.
        let bad_create = serde_json::json!({
            "name": "Bad shares",
            "owners": [
                {"owner": owner_a, "share_bps": 7000, "role": "owner"},
                {"owner": owner_b, "share_bps": 4000, "role": "co-owner"}
            ]
        });
        let bad_bytes = serde_json::to_vec(&bad_create).unwrap();
        let (mut signed_bad, headers_bad) =
            mutation_request(&owner_a_key, "POST", path, &bad_bytes);
        signed_bad.timestamp += 2;
        let payload_bad = format!(
            "POST\n{path}\n{}\n{}",
            signed_bad.body_hash_hex, signed_bad.timestamp
        );
        signed_bad.signature = owner_a_key.sign(payload_bad.as_bytes());
        let err = create_asset(
            State(state.clone()),
            test_support::uri(path),
            headers_bad,
            signed_bad,
            Bytes::from(bad_bytes),
        )
        .await
        .expect_err("shares over 10000 rejected");
        assert!(matches!(err, AppError::BadRequest(_)));

        // Privacy: redacting the asset hides it from anonymous read but the
        // owner still sees it.
        test_support::seed_privacy_state(&pool, &created.id.to_string(), 3).await;
        let owner_path = format!("/api/v1/assets/{}", created.id);
        let Json(redacted) = get_asset(
            State(state.clone()),
            Path(created.id),
            OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&owner_path),
        )
        .await
        .expect("anonymous redacted asset");
        assert_eq!(redacted.name, "redacted");
        assert!(redacted.owners.is_empty());
        let (owner_auth, owner_headers) = test_support::signed_wallet(&owner_a_key, &owner_path);
        let Json(owner_view) = get_asset(
            State(state.clone()),
            Path(created.id),
            owner_auth,
            owner_headers,
            test_support::uri(&owner_path),
        )
        .await
        .expect("owner sees asset");
        assert_eq!(owner_view.name, "Multi-owner hall");
        assert_eq!(owner_view.owners.len(), 2);

        // Cleaning privacy state for the asset, then restrict owner B's wallet:
        // anonymous map view labels B as redacted and reports a protected count.
        sqlx::query("DELETE FROM privacy_states WHERE subject = ANY($1)")
            .bind(crate::privacy::subject_variants(&created.id.to_string()))
            .execute(&pool)
            .await
            .expect("cleanup asset privacy");
        test_support::seed_privacy_state(&pool, &owner_b, 3).await;
        let Json(owner_redacted) = get_asset_by_osm(
            State(state.clone()),
            Path(osm_id),
            OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&anon_path),
        )
        .await
        .expect("asset by osm with protected owner");
        assert!(owner_redacted.owners.iter().any(|o| o.owner == owner_a));
        assert!(
            owner_redacted
                .owners
                .iter()
                .any(|o| o.owner == "[redacted]")
        );
        assert_eq!(
            owner_redacted.metadata["owners_protected_count"],
            serde_json::json!(1)
        );

        sqlx::query("DELETE FROM assets WHERE id = $1")
            .bind(created.id)
            .execute(&pool)
            .await
            .expect("cleanup asset");
        test_support::cleanup(&pool, &[parcel_id], &[owner_b]).await;
    }
}
