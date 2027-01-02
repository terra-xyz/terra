//! OGC API - Features (Part 1 Core + Part 2 CRS) interoperability endpoints.
//!
//! Exposes Terra parcels and OSM building footprints as standard GeoJSON
//! collections with explicit CRS metadata (`OGC:CRS84` / `EPSG:4326`),
//! bounding-box filtering, pagination, and LADM entity class annotations so
//! external GIS clients (QGIS, ArcGIS, GDAL) can consume Terra without
//! Solana-specific tooling.

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use geo::{Intersects, Polygon, Rect};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;

use crate::error::AppError;
use crate::state::AppState;

const CRS84_URI: &str = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";
const EPSG4326_URI: &str = "http://www.opengis.net/def/crs/EPSG/0/4326";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(landing))
        .route("/conformance", get(conformance))
        .route("/collections", get(collections))
        .route("/collections/{id}", get(collection))
        .route("/collections/{id}/items", get(collection_items))
        .route("/collections/{id}/items/{feature_id}", get(collection_item))
}

async fn landing() -> Json<Value> {
    Json(json!({
        "title": "Terra OGC API - Features",
        "description": "Standards-compliant geospatial feature access for Terra parcels and building footprints (EPSG:4326 / OGC:CRS84, LADM-mapped).",
        "links": [
            { "href": "/api/v1/ogc", "rel": "self", "type": "application/json", "title": "This document" },
            { "href": "/api/v1/ogc/conformance", "rel": "conformance", "type": "application/json", "title": "OGC API conformance classes" },
            { "href": "/api/v1/ogc/collections", "rel": "data", "type": "application/json", "title": "Feature collections" }
        ]
    }))
}

async fn conformance() -> Json<Value> {
    Json(json!({
        "conformsTo": [
            "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core",
            "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson",
            "http://www.opengis.net/spec/ogcapi-features-2/1.0/conf/crs"
        ]
    }))
}

fn collection_meta(id: &str) -> Option<Value> {
    match id {
        "parcels" => Some(json!({
            "id": "parcels",
            "title": "Terra Land Parcels (LA_SpatialUnit)",
            "description": "Registered and off-chain land parcels from the Terra PostGIS mirror, annotated with LADM class LA_SpatialUnit.",
            "itemType": "feature",
            "crs": [CRS84_URI, EPSG4326_URI],
            "storageCrs": CRS84_URI,
            "extent": {
                "spatial": {
                    "bbox": [[-180.0, -90.0, 180.0, 90.0]],
                    "crs": CRS84_URI
                }
            },
            "links": [
                { "href": "/api/v1/ogc/collections/parcels", "rel": "self", "type": "application/json" },
                { "href": "/api/v1/ogc/collections/parcels/items", "rel": "items", "type": "application/geo+json" },
                { "href": "/api/v1/ogc/collections/parcels/items?f=geojsonseq", "rel": "alternate", "type": "application/geo+json-seq", "title": "GeoJSON Text Sequences (RFC 8142)" }
            ]
        })),
        "buildings" => Some(json!({
            "id": "buildings",
            "title": "Terra Building Footprints (LA_LegalSpaceBuildingUnit)",
            "description": "OpenStreetMap building footprints loaded in the Terra geo engine, annotated with LADM class LA_LegalSpaceBuildingUnit.",
            "itemType": "feature",
            "crs": [CRS84_URI, EPSG4326_URI],
            "storageCrs": CRS84_URI,
            "extent": {
                "spatial": {
                    "bbox": [[-180.0, -90.0, 180.0, 90.0]],
                    "crs": CRS84_URI
                }
            },
            "links": [
                { "href": "/api/v1/ogc/collections/buildings", "rel": "self", "type": "application/json" },
                { "href": "/api/v1/ogc/collections/buildings/items", "rel": "items", "type": "application/geo+json" },
                { "href": "/api/v1/ogc/collections/buildings/items?f=geojsonseq", "rel": "alternate", "type": "application/geo+json-seq", "title": "GeoJSON Text Sequences (RFC 8142)" }
            ]
        })),
        _ => None,
    }
}

async fn collections() -> Json<Value> {
    Json(json!({
        "links": [
            { "href": "/api/v1/ogc/collections", "rel": "self", "type": "application/json" }
        ],
        "collections": [
            collection_meta("parcels").unwrap(),
            collection_meta("buildings").unwrap(),
        ]
    }))
}

async fn collection(Path(id): Path<String>) -> Result<Json<Value>, AppError> {
    collection_meta(&id)
        .map(Json)
        .ok_or_else(|| AppError::NotFound(format!("unknown OGC collection: {id}")))
}

#[derive(Debug, Deserialize)]
pub struct ItemsParams {
    pub bbox: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
    /// Optional format: `geojson` (default) or `geojsonseq` (RFC 8142).
    pub f: Option<String>,
}

fn default_limit() -> usize {
    100
}

fn parse_bbox(raw: Option<&str>) -> Result<Option<[f64; 4]>, AppError> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let parts: Vec<f64> = raw
        .split(',')
        .map(|p| p.trim().parse::<f64>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| AppError::bad_request("invalid bbox coordinates"))?;
    if parts.len() != 4 && parts.len() != 6 {
        return Err(AppError::bad_request(
            "bbox must have 4 (minx,miny,maxx,maxy) values",
        ));
    }
    let (minx, miny, maxx, maxy) = if parts.len() == 4 {
        (parts[0], parts[1], parts[2], parts[3])
    } else {
        (parts[0], parts[1], parts[3], parts[4])
    };
    if !minx.is_finite()
        || !miny.is_finite()
        || !maxx.is_finite()
        || !maxy.is_finite()
        || minx > maxx
        || miny > maxy
    {
        return Err(AppError::bad_request("invalid bbox bounds"));
    }
    Ok(Some([minx, miny, maxx, maxy]))
}

fn feature_collection_response(
    features: Vec<Value>,
    number_matched: usize,
    collection_id: &str,
    format: Option<&str>,
) -> impl IntoResponse {
    let now: DateTime<Utc> = Utc::now();
    if format.is_some_and(|f| f.eq_ignore_ascii_case("geojsonseq")) {
        let mut seq = String::new();
        for f in &features {
            seq.push('\x1e');
            seq.push_str(&f.to_string());
            seq.push('\n');
        }
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            "application/geo+json-seq; charset=utf-8".parse().unwrap(),
        );
        return (StatusCode::OK, headers, seq).into_response();
    }

    let body = json!({
        "type": "FeatureCollection",
        "crs": CRS84_URI,
        "timeStamp": now.to_rfc3339(),
        "numberMatched": number_matched,
        "numberReturned": features.len(),
        "links": [
            { "href": format!("/api/v1/ogc/collections/{collection_id}/items"), "rel": "self", "type": "application/geo+json" }
        ],
        "features": features,
    });
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        "application/geo+json; charset=utf-8".parse().unwrap(),
    );
    (StatusCode::OK, headers, Json(body)).into_response()
}

async fn query_parcel_features(
    state: &AppState,
    bbox: Option<[f64; 4]>,
    limit: usize,
    offset: usize,
) -> Result<(Vec<Value>, usize), AppError> {
    let rows = if let Some([minx, miny, maxx, maxy]) = bbox {
        sqlx::query(
            r#"
            SELECT
                p.id::text AS id,
                p.name,
                o.holder,
                p.status,
                ST_AsGeoJSON(p.geometry)::text AS geometry,
                ST_Area(p.geometry::geography)::float8 AS area_m2,
                p.onchain_id,
                p.created_at,
                p.updated_at,
                COUNT(*) OVER() AS total_count
            FROM parcels p
            JOIN parcel_ownership o ON o.parcel_id = p.id
            WHERE p.geometry && ST_MakeEnvelope($1, $2, $3, $4, 4326)
            ORDER BY p.created_at DESC
            LIMIT $5 OFFSET $6
            "#,
        )
        .bind(minx)
        .bind(miny)
        .bind(maxx)
        .bind(maxy)
        .bind(limit as i64)
        .bind(offset as i64)
        .fetch_all(&state.pool)
        .await?
    } else {
        sqlx::query(
            r#"
            SELECT
                p.id::text AS id,
                p.name,
                o.holder,
                p.status,
                ST_AsGeoJSON(p.geometry)::text AS geometry,
                ST_Area(p.geometry::geography)::float8 AS area_m2,
                p.onchain_id,
                p.created_at,
                p.updated_at,
                COUNT(*) OVER() AS total_count
            FROM parcels p
            JOIN parcel_ownership o ON o.parcel_id = p.id
            ORDER BY p.created_at DESC
            LIMIT $1 OFFSET $2
            "#,
        )
        .bind(limit as i64)
        .bind(offset as i64)
        .fetch_all(&state.pool)
        .await?
    };

    let matched = rows
        .first()
        .and_then(|r| r.try_get::<i64, _>("total_count").ok())
        .unwrap_or(0)
        .max(0) as usize;

    let features = rows
        .into_iter()
        .map(|row| {
            let id: String = row.get("id");
            let geom_str: Option<String> = row.get("geometry");
            let geometry: Value = geom_str
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(Value::Null);
            let created_at: DateTime<Utc> = row.get("created_at");
            let updated_at: DateTime<Utc> = row.get("updated_at");
            json!({
                "type": "Feature",
                "id": id,
                "geometry": geometry,
                "properties": {
                    "id": id,
                    "name": row.get::<String, _>("name"),
                    "holder": row.get::<String, _>("holder"),
                    "status": row.get::<String, _>("status"),
                    "area_m2": row.get::<Option<f64>, _>("area_m2"),
                    "onchain_id": row.get::<Option<String>, _>("onchain_id"),
                    "created_at": created_at.to_rfc3339(),
                    "updated_at": updated_at.to_rfc3339(),
                    "crs": "EPSG:4326",
                    "ladm_class": "LA_SpatialUnit"
                }
            })
        })
        .collect();

    Ok((features, matched))
}

fn building_to_feature(b: &terra_geo::BuildingFootprint) -> Value {
    json!({
        "type": "Feature",
        "id": b.id,
        "geometry": {
            "type": "Polygon",
            "coordinates": [b.ring.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()]
        },
        "properties": {
            "osm_id": b.id,
            "name": b.name,
            "building": b.building,
            "building_part": b.building_part,
            "height_m": b.height_m,
            "levels": b.levels,
            "roof_shape": b.roof_shape,
            "roof_height_m": b.roof_height_m,
            "material": b.material,
            "colour": b.colour,
            "roof_material": b.roof_material,
            "roof_colour": b.roof_colour,
            "crs": "EPSG:4326",
            "ladm_class": "LA_LegalSpaceBuildingUnit"
        }
    })
}

async fn collection_items(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(params): Query<ItemsParams>,
) -> Result<axum::response::Response, AppError> {
    let limit = params.limit.clamp(1, 500);
    let bbox = parse_bbox(params.bbox.as_deref())?;

    match id.as_str() {
        "parcels" => {
            let (features, matched) =
                query_parcel_features(&state, bbox, limit, params.offset).await?;
            Ok(
                feature_collection_response(features, matched, "parcels", params.f.as_deref())
                    .into_response(),
            )
        }
        "buildings" => {
            let Some(geo) = state.geo.as_ref() else {
                return Ok(feature_collection_response(
                    Vec::new(),
                    0,
                    "buildings",
                    params.f.as_deref(),
                )
                .into_response());
            };
            let rect = bbox.map(|[minx, miny, maxx, maxy]| Rect::new((minx, miny), (maxx, maxy)));
            let matching: Vec<&terra_geo::BuildingFootprint> = geo
                .data
                .buildings
                .iter()
                .enumerate()
                .filter(|(idx, b)| {
                    let Some(r) = rect else { return true };
                    let Some(bounds) = geo.building_bounds.get(*idx).copied().flatten() else {
                        return false;
                    };
                    if !bounds.intersects(&r) {
                        return false;
                    }
                    Polygon::new(b.ring.clone().into(), vec![]).intersects(&r)
                })
                .map(|(_, b)| b)
                .collect();
            let matched = matching.len();
            let features = matching
                .into_iter()
                .skip(params.offset)
                .take(limit)
                .map(building_to_feature)
                .collect();
            Ok(
                feature_collection_response(features, matched, "buildings", params.f.as_deref())
                    .into_response(),
            )
        }
        _ => Err(AppError::NotFound(format!("unknown OGC collection: {id}"))),
    }
}

async fn collection_item(
    State(state): State<AppState>,
    Path((id, feature_id)): Path<(String, String)>,
) -> Result<impl IntoResponse, AppError> {
    match id.as_str() {
        "parcels" => {
            let uuid = uuid::Uuid::parse_str(&feature_id)
                .map_err(|_| AppError::bad_request("invalid parcel UUID"))?;
            let row = sqlx::query(
                r#"
                SELECT
                    p.id::text AS id,
                    p.name,
                    o.holder,
                    p.status,
                    ST_AsGeoJSON(p.geometry)::text AS geometry,
                    ST_Area(p.geometry::geography)::float8 AS area_m2,
                    p.onchain_id,
                    p.created_at,
                    p.updated_at
                FROM parcels p
                JOIN parcel_ownership o ON o.parcel_id = p.id
                WHERE p.id = $1
                "#,
            )
            .bind(uuid)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| AppError::NotFound("parcel feature not found".into()))?;
            let geom_str: Option<String> = row.get("geometry");
            let geometry: Value = geom_str
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(Value::Null);
            let created_at: DateTime<Utc> = row.get("created_at");
            let updated_at: DateTime<Utc> = row.get("updated_at");
            let feature = json!({
                "type": "Feature",
                "id": feature_id,
                "geometry": geometry,
                "properties": {
                    "id": feature_id,
                    "name": row.get::<String, _>("name"),
                    "holder": row.get::<String, _>("holder"),
                    "status": row.get::<String, _>("status"),
                    "area_m2": row.get::<Option<f64>, _>("area_m2"),
                    "onchain_id": row.get::<Option<String>, _>("onchain_id"),
                    "created_at": created_at.to_rfc3339(),
                    "updated_at": updated_at.to_rfc3339(),
                    "crs": "EPSG:4326",
                    "ladm_class": "LA_SpatialUnit"
                }
            });
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                "application/geo+json; charset=utf-8".parse().unwrap(),
            );
            Ok((StatusCode::OK, headers, Json(feature)))
        }
        "buildings" => {
            let osm_id: i64 = feature_id
                .parse()
                .map_err(|_| AppError::bad_request("invalid building osm_id"))?;
            let geo = state
                .geo
                .as_ref()
                .ok_or_else(|| AppError::NotFound("geo dataset not loaded".into()))?;
            let b = geo
                .data
                .buildings
                .iter()
                .find(|b| b.id == osm_id)
                .ok_or_else(|| AppError::NotFound("building feature not found".into()))?;
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                "application/geo+json; charset=utf-8".parse().unwrap(),
            );
            Ok((StatusCode::OK, headers, Json(building_to_feature(b))))
        }
        _ => Err(AppError::NotFound(format!("unknown OGC collection: {id}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_4_and_6_element_bboxes() {
        assert_eq!(
            parse_bbox(Some("11.4,3.8,11.6,3.9")).unwrap(),
            Some([11.4, 3.8, 11.6, 3.9])
        );
        assert_eq!(
            parse_bbox(Some("11.4,3.8,0,11.6,3.9,100")).unwrap(),
            Some([11.4, 3.8, 11.6, 3.9])
        );
        assert!(parse_bbox(Some("12,3,11,4")).is_err());
        assert!(parse_bbox(Some("1,2")).is_err());
    }
}
