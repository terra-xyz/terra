use std::sync::Arc;

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use geo::{Coord, Distance, Haversine, Intersects, Point, Polygon, Rect};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use terra_geo::route_between;

use crate::error::AppError;
use crate::state::{AppState, GeoData};

#[derive(Debug, Deserialize)]
pub struct NearestRoadsParams {
    pub lon: f64,
    pub lat: f64,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    5
}

#[derive(Debug, Serialize)]
pub struct RoadAccess {
    pub lon: f64,
    pub lat: f64,
    pub distance_m: f64,
    pub road_name: Option<String>,
    pub highway: String,
}

#[derive(Debug, Deserialize)]
pub struct PoisParams {
    pub lon: f64,
    pub lat: f64,
    #[serde(default = "default_radius")]
    pub radius: f64,
    #[serde(default = "default_limit")]
    pub limit: usize,
    pub category: Option<String>,
}

fn default_radius() -> f64 {
    1000.0
}

#[derive(Debug, Serialize)]
pub struct Poi {
    pub id: i64,
    pub name: Option<String>,
    pub category: String,
    pub kind: String,
    pub lon: f64,
    pub lat: f64,
}

#[derive(Debug, Deserialize)]
pub struct BuildingsParams {
    pub minx: Option<f64>,
    pub miny: Option<f64>,
    pub maxx: Option<f64>,
    pub maxy: Option<f64>,
    #[serde(default = "default_building_limit")]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

fn default_building_limit() -> usize {
    500
}

#[derive(Debug, Deserialize)]
pub struct RouteParams {
    pub from_lon: f64,
    pub from_lat: f64,
    pub to_lon: f64,
    pub to_lat: f64,
}

#[derive(Debug, Serialize)]
pub struct RouteView {
    /// Ordered [lon, lat] coordinate pairs along the shortest road path.
    pub geometry: Vec<[f64; 2]>,
    /// Total network distance in metres.
    pub distance_m: f64,
    /// Road segment ids traversed, in order.
    pub segment_ids: Vec<i64>,
}

#[derive(Debug, Serialize)]
pub struct BuildingFootprintView {
    pub osm_id: i64,
    pub name: Option<String>,
    pub building: String,
    /// `building:part=*` value when this way is a building component.
    pub building_part: Option<String>,
    /// Mapped height in metres (`height=*`), when present.
    pub height_m: Option<f32>,
    /// Mapped storey count (`building:levels=*`), when present.
    pub levels: Option<i16>,
    /// Approximate mapped roof form (`roof:shape=*`), when present.
    pub roof_shape: Option<String>,
    /// Mapped roof height in metres (`roof:height=*`), when present.
    pub roof_height_m: Option<f32>,
    /// Mapped facade material/colour tags, when present.
    pub material: Option<String>,
    pub colour: Option<String>,
    pub roof_material: Option<String>,
    pub roof_colour: Option<String>,
    /// OSM-mapped building footprint; not a legal parcel outline.
    pub geometry: Value,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/nearest-roads", get(nearest_roads))
        .route("/pois", get(pois))
        .route("/buildings", get(buildings))
        .route("/route", get(route))
        .route("/stats", get(stats))
}

async fn buildings(
    State(state): State<AppState>,
    Query(params): Query<BuildingsParams>,
) -> Result<Json<Vec<BuildingFootprintView>>, AppError> {
    let geo = geo(&state)?;
    let bbox = match (params.minx, params.miny, params.maxx, params.maxy) {
        (Some(minx), Some(miny), Some(maxx), Some(maxy)) if minx <= maxx && miny <= maxy => {
            Some((minx, miny, maxx, maxy))
        }
        (None, None, None, None) => None,
        _ => {
            return Err(AppError::bad_request(
                "provide a complete, ordered building bbox",
            ));
        }
    };
    let limit = params.limit.clamp(1, 2000);
    let bbox = bbox.map(|(minx, miny, maxx, maxy)| {
        Rect::new(Coord { x: minx, y: miny }, Coord { x: maxx, y: maxy })
    });
    let footprints = geo
        .data
        .buildings
        .iter()
        .zip(&geo.building_bounds)
        .filter(|(building, bounds)| {
            let Some(bbox) = bbox else {
                return true;
            };
            footprint_intersects_bbox(building, **bounds, &bbox)
        })
        .skip(params.offset)
        .take(limit)
        .map(|(building, _)| building_view(building))
        .collect();
    Ok(Json(footprints))
}

fn building_view(building: &terra_geo::BuildingFootprint) -> BuildingFootprintView {
    BuildingFootprintView {
        osm_id: building.id,
        name: building.name.clone(),
        building: building.building.clone(),
        building_part: building.building_part.clone(),
        height_m: building.height_m,
        levels: building.levels,
        roof_shape: building.roof_shape.clone(),
        roof_height_m: building.roof_height_m,
        material: building.material.clone(),
        colour: building.colour.clone(),
        roof_material: building.roof_material.clone(),
        roof_colour: building.roof_colour.clone(),
        geometry: json!({
            "type": "Polygon",
            "coordinates": [building.ring.iter().map(|point| [point.x, point.y]).collect::<Vec<_>>()]
        }),
    }
}

fn footprint_intersects_bbox(
    building: &terra_geo::BuildingFootprint,
    bounds: Option<Rect<f64>>,
    bbox: &Rect<f64>,
) -> bool {
    let Some(bounds) = bounds else {
        return false;
    };
    if !bounds.intersects(bbox) {
        return false;
    }

    let footprint = Polygon::new(building.ring.clone().into(), vec![]);
    footprint.intersects(bbox)
}

async fn nearest_roads(
    State(state): State<AppState>,
    Query(params): Query<NearestRoadsParams>,
) -> Result<Json<Vec<RoadAccess>>, AppError> {
    let geo = geo(&state)?;
    let origin = Coord {
        x: params.lon,
        y: params.lat,
    };
    let hits = terra_geo::access::nearest_road_access(&geo.graph, origin, params.limit)
        .into_iter()
        .map(|h| RoadAccess {
            lon: h.point.x,
            lat: h.point.y,
            distance_m: h.distance_m,
            road_name: h.road_name,
            highway: h.highway,
        })
        .collect();
    Ok(Json(hits))
}

async fn pois(
    State(state): State<AppState>,
    Query(params): Query<PoisParams>,
) -> Result<Json<Vec<Poi>>, AppError> {
    let geo = geo(&state)?;
    let center = Coord {
        x: params.lon,
        y: params.lat,
    };

    let mut within = terra_geo::poi::pois_within(&geo.data, center, params.radius);
    within.sort_by(|a, b| {
        let da = Haversine::distance(
            Point::new(a.coord.x, a.coord.y),
            Point::new(center.x, center.y),
        );
        let db = Haversine::distance(
            Point::new(b.coord.x, b.coord.y),
            Point::new(center.x, center.y),
        );
        da.total_cmp(&db)
    });
    if let Some(category) = params.category.as_deref() {
        within.retain(|p| p.category == category);
    }
    within.truncate(params.limit);

    let hits = within
        .into_iter()
        .map(|p| Poi {
            id: p.id,
            name: p.name.clone(),
            category: p.category.clone(),
            kind: p.kind.clone(),
            lon: p.coord.x,
            lat: p.coord.y,
        })
        .collect();
    Ok(Json(hits))
}

async fn route(
    State(state): State<AppState>,
    Query(params): Query<RouteParams>,
) -> Result<Json<RouteView>, AppError> {
    let geo = geo(&state)?;
    let network = terra_geo::NetworkGraph::build(&geo.graph);
    let route = route_between(
        &network,
        Coord {
            x: params.from_lon,
            y: params.from_lat,
        },
        Coord {
            x: params.to_lon,
            y: params.to_lat,
        },
    )
    .ok_or_else(|| AppError::bad_request("no road path between the given coordinates"))?;
    Ok(Json(RouteView {
        geometry: route.geometry.into_iter().map(|c| [c.x, c.y]).collect(),
        distance_m: route.distance_m,
        segment_ids: route.segment_ids,
    }))
}

async fn stats(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    match &state.geo {
        Some(geo) => {
            let bbox = geo.graph.bbox.map(|r| {
                json!({
                    "min_lon": r.min().x,
                    "min_lat": r.min().y,
                    "max_lon": r.max().x,
                    "max_lat": r.max().y,
                })
            });
            Ok(Json(json!({
                "nodes": geo.data.nodes.len(),
                "roads": geo.data.roads.len(),
                "road_segments": geo.graph.segment_count(),
                "road_length_km": geo.graph.total_length_m() / 1000.0,
                "pois": geo.data.pois.len(),
                "building_footprints": geo.data.buildings.len(),
                "bbox": bbox,
            })))
        }
        None => Ok(Json(json!({ "loaded": false }))),
    }
}

fn geo(state: &AppState) -> Result<&Arc<GeoData>, AppError> {
    state.geo.as_ref().ok_or_else(|| {
        AppError::bad_request("OSM data not loaded (set OSM_PBF_PATH on the server)")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn footprint(coords: &[(f64, f64)]) -> terra_geo::BuildingFootprint {
        terra_geo::BuildingFootprint {
            id: 1,
            name: None,
            building: "yes".into(),
            building_part: None,
            height_m: None,
            levels: None,
            roof_shape: None,
            roof_height_m: None,
            material: None,
            colour: None,
            roof_material: None,
            roof_colour: None,
            ring: coords.iter().map(|(x, y)| Coord { x: *x, y: *y }).collect(),
        }
    }

    #[test]
    fn building_view_carries_osm_shape_attributes() {
        let mut building = footprint(&[(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 0.0)]);
        building.id = 77;
        building.building = "house".into();
        building.building_part = Some("roof".into());
        building.height_m = Some(9.5);
        building.levels = Some(3);
        building.roof_shape = Some("gabled".into());
        building.roof_height_m = Some(2.5);
        building.material = Some("brick".into());
        building.colour = Some("#aa8866".into());
        building.roof_material = Some("tile".into());
        building.roof_colour = Some("red".into());
        let view = building_view(&building);
        assert_eq!(view.osm_id, 77);
        assert_eq!(view.building_part.as_deref(), Some("roof"));
        assert_eq!(view.height_m, Some(9.5));
        assert_eq!(view.levels, Some(3));
        assert_eq!(view.roof_shape.as_deref(), Some("gabled"));
        assert_eq!(view.roof_height_m, Some(2.5));
        assert_eq!(view.material.as_deref(), Some("brick"));
        assert_eq!(view.colour.as_deref(), Some("#aa8866"));
        assert_eq!(view.roof_material.as_deref(), Some("tile"));
        assert_eq!(view.roof_colour.as_deref(), Some("red"));
        assert_eq!(view.geometry["type"], "Polygon");
    }

    #[test]
    fn bbox_intersection_includes_polygon_enclosing_bbox() {
        let building = footprint(&[
            (0.0, 0.0),
            (10.0, 0.0),
            (10.0, 10.0),
            (0.0, 10.0),
            (0.0, 0.0),
        ]);
        let bounds = Rect::new(Coord { x: 0.0, y: 0.0 }, Coord { x: 10.0, y: 10.0 });
        let bbox = Rect::new(Coord { x: 4.0, y: 4.0 }, Coord { x: 6.0, y: 6.0 });

        assert!(footprint_intersects_bbox(&building, Some(bounds), &bbox));
    }

    #[test]
    fn bbox_intersection_rejects_disjoint_polygons() {
        let building = footprint(&[(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0), (0.0, 0.0)]);
        let bounds = Rect::new(Coord { x: 0.0, y: 0.0 }, Coord { x: 1.0, y: 1.0 });
        let bbox = Rect::new(Coord { x: 2.0, y: 2.0 }, Coord { x: 3.0, y: 3.0 });

        assert!(!footprint_intersects_bbox(&building, Some(bounds), &bbox));
    }

    #[test]
    fn bbox_intersection_includes_crossing_polygon_without_inside_vertices() {
        let building = footprint(&[
            (-1.0, 0.4),
            (2.0, 0.4),
            (2.0, 0.6),
            (-1.0, 0.6),
            (-1.0, 0.4),
        ]);
        let bounds = Rect::new(Coord { x: -1.0, y: 0.4 }, Coord { x: 2.0, y: 0.6 });
        let bbox = Rect::new(Coord { x: 0.0, y: 0.0 }, Coord { x: 1.0, y: 1.0 });

        assert!(footprint_intersects_bbox(&building, Some(bounds), &bbox));
    }
}
