use axum::extract::{OriginalUri, Path, Query, State};
use axum::http::HeaderMap;
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use terra_geo::{GeoBounds, QuadCell, covering_cells as geo_covering_cells};
use uuid::Uuid;

use crate::auth::OptionalSignedRequest;
use crate::error::AppError;
use crate::privacy::{self, CallerAuth, ParcelPrivacyContext, PublicReadAction};
use crate::state::AppState;

// ---------------------------------------------------------------------------
// PostGIS spatial architecture endpoints.
//
// Canonical facts come from the 0017 views:
//   parcel_spatial_stats (area, centroid, bbox per parcel)
//   zone_parcel_counts   (count + total area per pilot zone)
// Radius search uses the maintained `parcels.centroid` column; zone
// membership uses ST_Intersects against `pilot_zones.geometry`.
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct NearParams {
    pub lon: f64,
    pub lat: f64,
    #[serde(default = "default_radius")]
    pub radius_m: f64,
    #[serde(default = "default_limit")]
    pub limit: i64,
}

fn default_radius() -> f64 {
    1000.0
}

fn default_limit() -> i64 {
    20
}

fn validate_lon_lat(lon: f64, lat: f64) -> Result<(), AppError> {
    if !(-180.0..=180.0).contains(&lon) || !(-90.0..=90.0).contains(&lat) {
        return Err(AppError::bad_request("coordinate out of EPSG:4326 range"));
    }
    Ok(())
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ParcelSpatialStats {
    pub id: Uuid,
    pub name: String,
    pub holder: String,
    pub status: String,
    pub onchain_id: Option<String>,
    pub area_m2: Option<f64>,
    pub geometry: Option<String>,
    pub centroid: Option<String>,
    pub minx: Option<f64>,
    pub miny: Option<f64>,
    pub maxx: Option<f64>,
    pub maxy: Option<f64>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct NearParcel {
    pub id: Uuid,
    pub name: String,
    pub holder: String,
    pub status: String,
    pub area_m2: Option<f64>,
    pub distance_m: Option<f64>,
    pub centroid: Option<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ZoneParcelCount {
    pub zone_id: Uuid,
    pub zone_name: String,
    pub parcel_count: Option<i64>,
    pub total_area_m2: Option<f64>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/cell", get(cell_at))
        .route("/cover", get(cover_cells))
        .route("/parcels/near", get(parcels_near))
        .route("/parcels/{id}/stats", get(parcel_stats))
        .route("/zones/stats", get(zone_stats))
        .route("/zones/{zone_id}/parcels", get(parcels_within_zone))
}

// ---------------------------------------------------------------------------
// Quadtree discovery cells (Chapter 12 §12.4, ADR-020).
//
// These are control-plane partition lookups, not PostGIS proximity queries.
// They do not touch the database and are safe when the API runs without a
// populated geo mirror.
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct CellParams {
    pub lon: f64,
    pub lat: f64,
    #[serde(default = "default_cell_level")]
    pub level: u8,
}

fn default_cell_level() -> u8 {
    12
}

#[derive(Debug, Serialize)]
pub struct CellBoundsResponse {
    pub min_lon: f64,
    pub min_lat: f64,
    pub max_lon: f64,
    pub max_lat: f64,
}

#[derive(Debug, Serialize)]
pub struct CellResponse {
    pub id: String,
    pub level: u8,
    pub x: u32,
    pub y: u32,
    pub bounds: CellBoundsResponse,
}

impl From<QuadCell> for CellResponse {
    fn from(cell: QuadCell) -> Self {
        let bounds = cell.bounds();
        Self {
            id: cell.to_string(),
            level: cell.level(),
            x: cell.x(),
            y: cell.y(),
            bounds: CellBoundsResponse {
                min_lon: bounds.min_lon,
                min_lat: bounds.min_lat,
                max_lon: bounds.max_lon,
                max_lat: bounds.max_lat,
            },
        }
    }
}

/// `GET /spatial/cell?lon=&lat=&level=` — the quadtree cell containing a point.
pub async fn cell_at(Query(params): Query<CellParams>) -> Result<Json<CellResponse>, AppError> {
    validate_lon_lat(params.lon, params.lat)?;
    let cell = QuadCell::from_point(params.lon, params.lat, params.level)
        .map_err(|e| AppError::bad_request(format!("invalid cell request: {e}")))?;
    Ok(Json(cell.into()))
}

#[derive(Debug, Deserialize)]
pub struct CoverParams {
    pub min_lon: f64,
    pub min_lat: f64,
    pub max_lon: f64,
    pub max_lat: f64,
    #[serde(default = "default_cover_level")]
    pub level: u8,
}

fn default_cover_level() -> u8 {
    10
}

#[derive(Debug, Serialize)]
pub struct CoverResponse {
    pub level: u8,
    pub count: usize,
    pub cells: Vec<CellResponse>,
}

/// `GET /spatial/cover?min_lon=&min_lat=&max_lon=&max_lat=&level=` — the
/// quadtree cells intersecting a bounds rectangle, in south-to-north,
/// west-to-east order.
pub async fn cover_cells(
    Query(params): Query<CoverParams>,
) -> Result<Json<CoverResponse>, AppError> {
    let bounds = GeoBounds::new(
        params.min_lon,
        params.min_lat,
        params.max_lon,
        params.max_lat,
    )
    .map_err(|e| AppError::bad_request(format!("invalid bounds: {e}")))?;
    let cells = geo_covering_cells(&bounds, params.level)
        .map_err(|e| AppError::bad_request(format!("invalid cover request: {e}")))?;
    let count = cells.len();
    Ok(Json(CoverResponse {
        level: params.level,
        count,
        cells: cells.into_iter().map(CellResponse::from).collect(),
    }))
}

fn max_privacy_state(
    keys: &[String],
    map: &std::collections::HashMap<String, privacy::EffectivePrivacy>,
) -> privacy::PrivacyState {
    keys.iter()
        .filter_map(|key| map.get(&privacy::normalize_subject(key)))
        .map(|entry| entry.state)
        .max_by_key(|state| state.severity())
        .unwrap_or(privacy::PrivacyState::Public)
}

fn redact_spatial_row(row: &mut ParcelSpatialStats) {
    row.name = "redacted".into();
    row.holder.clear();
    row.status = "redacted".into();
    row.onchain_id = None;
    row.area_m2 = None;
    row.geometry = None;
    row.centroid = None;
    row.minx = None;
    row.miny = None;
    row.maxx = None;
    row.maxy = None;
}

fn redact_near_row(row: &mut NearParcel) {
    row.name = "redacted".into();
    row.holder.clear();
    row.status = "redacted".into();
    row.area_m2 = None;
    row.distance_m = None;
    row.centroid = None;
}

fn disclose_spatial_holder(row: &mut ParcelSpatialStats, caller: &CallerAuth) {
    if !caller.owns(Some(&row.holder)) {
        row.holder.clear();
    }
}

fn disclose_near_holder(row: &mut NearParcel, caller: &CallerAuth) {
    if !caller.owns(Some(&row.holder)) {
        row.holder.clear();
    }
}

/// Parcels whose centroid falls within `radius_m` of (lon, lat),
/// ordered by distance. Uses the maintained centroid + GIST index.
async fn parcels_near(
    State(state): State<AppState>,
    Query(params): Query<NearParams>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<NearParcel>>, AppError> {
    validate_lon_lat(params.lon, params.lat)?;
    if !(params.radius_m > 0.0 && params.radius_m <= 100_000.0) {
        return Err(AppError::bad_request("radius_m must be in (0, 100000]"));
    }
    let limit = params.limit.clamp(1, 100);

    let rows: Vec<NearParcel> = sqlx::query_as(
        "SELECT
            p.id, p.name, o.holder, p.status,
            ST_Area(p.geometry::geography)::float8 AS area_m2,
            ST_Distance(p.centroid::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography)::float8 AS distance_m,
            ST_AsGeoJSON(p.centroid)::text AS centroid
         FROM parcels p
         JOIN parcel_ownership o ON o.parcel_id = p.id
         WHERE p.centroid IS NOT NULL
           AND ST_DWithin(p.centroid::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
         ORDER BY distance_m ASC
         LIMIT $4",
    )
    .bind(params.lon)
    .bind(params.lat)
    .bind(params.radius_m)
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;

    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &ids).await?;
    let mut all_keys = Vec::new();
    let contexts: Vec<ParcelPrivacyContext> = rows
        .iter()
        .map(|row| {
            let ctx = contexts
                .get(&row.id)
                .cloned()
                .unwrap_or_else(|| ParcelPrivacyContext {
                    parcel_id: Some(row.id),
                    onchain_id: None,
                    holder: Some(row.holder.clone()),
                });
            all_keys.extend(ctx.subjects());
            ctx
        })
        .collect();
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;

    let mut out = Vec::with_capacity(rows.len());
    for (mut row, ctx) in rows.into_iter().zip(contexts) {
        let keys = ctx.subjects();
        let authorized = caller.owns(ctx.holder());
        let state = max_privacy_state(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => {
                disclose_near_holder(&mut row, &caller);
                out.push(row);
            }
            PublicReadAction::Redact => {
                redact_near_row(&mut row);
                out.push(row);
            }
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

/// Canonical spatial facts for one parcel (area, centroid, bbox).
async fn parcel_stats(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<ParcelSpatialStats>, AppError> {
    let mut row: ParcelSpatialStats = sqlx::query_as(
        "SELECT id, name, holder, status, onchain_id, area_m2, geometry,
                centroid, minx, miny, maxx, maxy
         FROM parcel_spatial_stats WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("parcel not found"))?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let keys = [
        Some(row.id.to_string()),
        row.onchain_id.clone(),
        (!row.holder.is_empty()).then(|| row.holder.clone()),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>();
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    let authorized = caller.owns(Some(&row.holder));
    match privacy::public_read_action_for(&state.pool, &refs, authorized).await? {
        PublicReadAction::Allow => {
            disclose_spatial_holder(&mut row, &caller);
            Ok(Json(row))
        }
        PublicReadAction::Redact => {
            redact_spatial_row(&mut row);
            Ok(Json(row))
        }
        PublicReadAction::NotFound => Err(AppError::not_found("parcel not found")),
    }
}

#[derive(Debug, sqlx::FromRow)]
struct ZoneParcelRow {
    zone_id: Uuid,
    zone_name: String,
    parcel_id: Option<Uuid>,
    area_m2: Option<f64>,
    holder: Option<String>,
}

/// Parcel count + total area per pilot zone, recomputed from the parcels the
/// caller may actually see so restricted counts/areas do not leak through the
/// aggregate view.
async fn zone_stats(
    State(state): State<AppState>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<ZoneParcelCount>>, AppError> {
    let rows: Vec<ZoneParcelRow> = sqlx::query_as(
        "SELECT z.id AS zone_id, z.name AS zone_name,
                p.id AS parcel_id,
                ST_Area(p.geometry::geography)::float8 AS area_m2,
                o.holder
         FROM pilot_zones z
         LEFT JOIN parcels p ON ST_Intersects(p.geometry, z.geometry)
         LEFT JOIN parcel_ownership o ON o.parcel_id = p.id
         ORDER BY z.id, p.id",
    )
    .fetch_all(&state.pool)
    .await?;

    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let parcel_ids: Vec<Uuid> = rows.iter().filter_map(|row| row.parcel_id).collect();
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &parcel_ids).await?;
    let mut all_keys = Vec::new();
    for row in &rows {
        if let Some(parcel_id) = row.parcel_id {
            let ctx = contexts
                .get(&parcel_id)
                .cloned()
                .unwrap_or_else(|| ParcelPrivacyContext {
                    parcel_id: Some(parcel_id),
                    onchain_id: None,
                    holder: row.holder.clone(),
                });
            all_keys.extend(ctx.subjects());
        }
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;

    let mut out: Vec<ZoneParcelCount> = Vec::new();
    let mut current_zone: Option<Uuid> = None;
    for row in rows {
        if current_zone != Some(row.zone_id) {
            current_zone = Some(row.zone_id);
            out.push(ZoneParcelCount {
                zone_id: row.zone_id,
                zone_name: row.zone_name.clone(),
                parcel_count: Some(0),
                total_area_m2: Some(0.0),
            });
        }
        let Some(parcel_id) = row.parcel_id else {
            continue;
        };
        let ctx = contexts
            .get(&parcel_id)
            .cloned()
            .unwrap_or_else(|| ParcelPrivacyContext {
                parcel_id: Some(parcel_id),
                onchain_id: None,
                holder: row.holder.clone(),
            });
        let keys = ctx.subjects();
        let authorized = caller.owns(ctx.holder());
        let state = max_privacy_state(&keys, &privacy_map);
        let entry = out.last_mut().expect("zone entry initialized");
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => {
                entry.parcel_count = Some(entry.parcel_count.unwrap_or(0) + 1);
                entry.total_area_m2 =
                    Some(entry.total_area_m2.unwrap_or(0.0) + row.area_m2.unwrap_or(0.0));
            }
            PublicReadAction::Redact => {
                // A redacted parcel remains countable as a placeholder, but
                // its protected area must not leak into the aggregate.
                entry.parcel_count = Some(entry.parcel_count.unwrap_or(0) + 1);
            }
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

/// Parcels intersecting a pilot zone, ordered by area descending.
async fn parcels_within_zone(
    State(state): State<AppState>,
    Path(zone_id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<ParcelSpatialStats>>, AppError> {
    let rows: Vec<ParcelSpatialStats> = sqlx::query_as(
        "SELECT s.id, s.name, s.holder, s.status, s.onchain_id, s.area_m2,
                s.geometry, s.centroid, s.minx, s.miny, s.maxx, s.maxy
         FROM parcel_spatial_stats s
         JOIN parcels p ON p.id = s.id
         JOIN pilot_zones z ON z.id = $1 AND ST_Intersects(p.geometry, z.geometry)
         ORDER BY s.area_m2 DESC NULLS LAST",
    )
    .bind(zone_id)
    .fetch_all(&state.pool)
    .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let mut all_keys = Vec::new();
    for row in &rows {
        all_keys.push(row.id.to_string());
        if let Some(onchain_id) = &row.onchain_id {
            all_keys.push(onchain_id.clone());
        }
        if !row.holder.is_empty() {
            all_keys.push(row.holder.clone());
        }
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(rows.len());
    for mut row in rows {
        let keys = [
            Some(row.id.to_string()),
            row.onchain_id.clone(),
            (!row.holder.is_empty()).then(|| row.holder.clone()),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
        let authorized = caller.owns(Some(&row.holder));
        let state = max_privacy_state(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => {
                disclose_spatial_holder(&mut row, &caller);
                out.push(row);
            }
            PublicReadAction::Redact => {
                redact_spatial_row(&mut row);
                out.push(row);
            }
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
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
    async fn spatial_reads_enforce_privacy_and_recompute_zone_aggregates() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let owner_key = SigningKey::from_bytes(&[0x91u8; 32]);
        let owner_wallet = test_support::wallet(&owner_key);
        let onchain_public = bs58::encode([0xc1u8; 32]).into_string();
        let onchain_restricted = bs58::encode([0xc2u8; 32]).into_string();
        let onchain_redacted = bs58::encode([0xc3u8; 32]).into_string();
        let onchain_tombstoned = bs58::encode([0xc4u8; 32]).into_string();
        // Use a run-unique location so parallel DB-backed route tests that
        // share the default test parcel coordinates cannot leak into this
        // test's near/zone aggregates.
        let seed = Uuid::new_v4().as_u128();
        let lon = -170.0 + (seed % 300_000) as f64 / 1000.0;
        let lat = -70.0 + ((seed >> 64) % 140_000) as f64 / 1000.0;

        let public_parcel = test_support::seed_parcel_at(
            &pool,
            "privacy-spatial-public",
            &owner_wallet,
            &onchain_public,
            lon,
            lat,
        )
        .await;
        let restricted_parcel = test_support::seed_parcel_at(
            &pool,
            "privacy-spatial-restricted",
            &owner_wallet,
            &onchain_restricted,
            lon,
            lat,
        )
        .await;
        let redacted_parcel = test_support::seed_parcel_at(
            &pool,
            "privacy-spatial-redacted",
            &owner_wallet,
            &onchain_redacted,
            lon,
            lat,
        )
        .await;
        let tombstoned_parcel = test_support::seed_parcel_at(
            &pool,
            "privacy-spatial-tombstoned",
            &owner_wallet,
            &onchain_tombstoned,
            lon,
            lat,
        )
        .await;
        let parcels = [
            public_parcel,
            restricted_parcel,
            redacted_parcel,
            tombstoned_parcel,
        ];

        for (onchain, state_code) in [
            (&onchain_restricted, 1),
            (&onchain_redacted, 3),
            (&onchain_tombstoned, 7),
        ] {
            let subject = crate::privacy::normalize_subject(onchain);
            test_support::seed_privacy_state(&pool, &subject, state_code).await;
        }

        let public_path = format!("/api/v1/spatial/parcels/{public_parcel}/stats");
        let Json(public_stats) = parcel_stats(
            State(state.clone()),
            Path(public_parcel),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&public_path),
        )
        .await
        .expect("anonymous public parcel stats");
        assert_eq!(public_stats.name, "privacy-spatial-public");
        assert!(public_stats.holder.is_empty());
        let public_area = public_stats.area_m2.expect("public area");
        assert!(public_stats.geometry.is_some());

        let redacted_path = format!("/api/v1/spatial/parcels/{redacted_parcel}/stats");
        let Json(redacted_stats) = parcel_stats(
            State(state.clone()),
            Path(redacted_parcel),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&redacted_path),
        )
        .await
        .expect("anonymous redacted parcel placeholder");
        assert_eq!(redacted_stats.name, "redacted");
        assert!(redacted_stats.holder.is_empty());
        assert_eq!(redacted_stats.status, "redacted");
        assert!(redacted_stats.onchain_id.is_none());
        assert!(redacted_stats.area_m2.is_none());
        assert!(redacted_stats.geometry.is_none());
        assert!(redacted_stats.centroid.is_none());

        let restricted_path = format!("/api/v1/spatial/parcels/{restricted_parcel}/stats");
        let error = parcel_stats(
            State(state.clone()),
            Path(restricted_parcel),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&restricted_path),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));

        let (owner_auth, owner_headers) = test_support::signed_wallet(&owner_key, &restricted_path);
        let Json(owner_restricted) = parcel_stats(
            State(state.clone()),
            Path(restricted_parcel),
            owner_auth,
            owner_headers,
            test_support::uri(&restricted_path),
        )
        .await
        .expect("owner reads restricted parcel stats");
        assert_eq!(owner_restricted.name, "privacy-spatial-restricted");
        assert_eq!(owner_restricted.holder, owner_wallet);

        let near_path = "/api/v1/spatial/parcels/near";
        let Json(near) = parcels_near(
            State(state.clone()),
            Query(NearParams {
                lon: lon + 0.0005,
                lat: lat + 0.0005,
                radius_m: 1000.0,
                limit: 100,
            }),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(near_path),
        )
        .await
        .expect("anonymous near search");
        assert!(near.iter().any(|row| row.id == public_parcel));
        let redacted_near = near
            .iter()
            .find(|row| row.id == redacted_parcel)
            .expect("redacted parcel placeholder in near search");
        assert_eq!(redacted_near.name, "redacted");
        assert!(redacted_near.holder.is_empty());
        assert!(redacted_near.area_m2.is_none());
        assert!(redacted_near.distance_m.is_none());
        assert!(!near.iter().any(|row| row.id == restricted_parcel));
        assert!(!near.iter().any(|row| row.id == tombstoned_parcel));

        let zone_id: Uuid = sqlx::query_scalar(
            "INSERT INTO pilot_zones (name, geometry) \
             VALUES ($1, ST_SetSRID(ST_MakeEnvelope( \
                 $2::double precision, $3::double precision, \
                 $4::double precision, $5::double precision, 4326), 4326)) \
             RETURNING id",
        )
        .bind(format!("privacy-zone-{}", Uuid::new_v4()))
        .bind(lon - 0.005)
        .bind(lat - 0.005)
        .bind(lon + 0.006)
        .bind(lat + 0.006)
        .fetch_one(&pool)
        .await
        .expect("seed pilot zone");
        let Json(zone_rows) = zone_stats(
            State(state.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri("/api/v1/spatial/zones/stats"),
        )
        .await
        .expect("anonymous zone stats");
        let zone = zone_rows
            .iter()
            .find(|row| row.zone_id == zone_id)
            .expect("seeded zone stats");
        assert_eq!(zone.parcel_count, Some(2));
        let total_area = zone.total_area_m2.expect("zone total area");
        assert!(
            (total_area - public_area).abs() < 0.01,
            "redacted parcel area must not leak into zone aggregate: total={total_area}, public={public_area}"
        );

        sqlx::query("DELETE FROM pilot_zones WHERE id = $1")
            .bind(zone_id)
            .execute(&pool)
            .await
            .expect("cleanup pilot zone");
        test_support::cleanup(
            &pool,
            &parcels,
            &[
                onchain_public,
                onchain_restricted,
                onchain_redacted,
                onchain_tombstoned,
            ],
        )
        .await;
    }

    #[test]
    fn lon_lat_validation() {
        assert!(validate_lon_lat(11.6, 3.98).is_ok());
        assert!(validate_lon_lat(200.0, 0.0).is_err());
        assert!(validate_lon_lat(0.0, -100.0).is_err());
    }

    #[test]
    fn radius_bounds() {
        fn ok(r: f64) -> bool {
            r > 0.0 && r <= 100_000.0
        }
        assert!(ok(1000.0));
        assert!(!ok(0.0));
        assert!(!ok(-5.0));
        assert!(!ok(200_000.0));
    }

    #[test]
    fn limit_clamped_1_to_100() {
        assert_eq!(0i64.clamp(1, 100), 1);
        assert_eq!(500i64.clamp(1, 100), 100);
        assert_eq!(20i64.clamp(1, 100), 20);
    }

    #[test]
    fn default_radius_and_limit() {
        assert_eq!(default_radius(), 1000.0);
        assert_eq!(default_limit(), 20);
    }

    #[tokio::test]
    async fn cell_endpoint_returns_stable_cell() {
        let Json(cell) = cell_at(Query(CellParams {
            lon: 11.5,
            lat: 3.85,
            level: 8,
        }))
        .await
        .unwrap();
        assert_eq!(cell.level, 8);
        assert_eq!(cell.id, format!("q/8/{}/{}", cell.x, cell.y));
        assert!(cell.bounds.min_lon <= 11.5 && 11.5 <= cell.bounds.max_lon);
        assert!(cell.bounds.min_lat <= 3.85 && 3.85 <= cell.bounds.max_lat);
    }

    #[tokio::test]
    async fn cell_endpoint_rejects_bad_level_and_coordinates() {
        let err = cell_at(Query(CellParams {
            lon: 0.0,
            lat: 0.0,
            level: 31,
        }))
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));

        let err = cell_at(Query(CellParams {
            lon: 200.0,
            lat: 0.0,
            level: 4,
        }))
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn cover_endpoint_returns_ordered_cells() {
        let Json(cover) = cover_cells(Query(CoverParams {
            min_lon: 11.49,
            min_lat: 3.84,
            max_lon: 11.53,
            max_lat: 3.88,
            level: 10,
        }))
        .await
        .unwrap();
        assert!(cover.count > 0);
        assert_eq!(cover.count, cover.cells.len());
        assert!(
            cover
                .cells
                .windows(2)
                .all(|pair| (pair[0].y, pair[0].x) <= (pair[1].y, pair[1].x))
        );
    }

    #[tokio::test]
    async fn cover_endpoint_rejects_oversized_query() {
        let err = cover_cells(Query(CoverParams {
            min_lon: -180.0,
            min_lat: -90.0,
            max_lon: 180.0,
            max_lat: 90.0,
            level: 20,
        }))
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));
    }
}
