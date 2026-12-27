//! Automated physical-world reconstruction engine (RFC-013 / RFC-015).
//!
//! Deterministic engine that turns capture points and/or a parcel footprint
//! into a conformant 3D Spatial Component Package:
//!
//! 1. Build the planar footprint: convex hull of ≥3 geotagged capture points,
//!    intersected with the parcel footprint when provided; otherwise the
//!    parcel footprint itself is used (honest `method` label).
//! 2. Extrude between the declared elevation bounds into a 3D
//!    `GeometryCollection` (footprint shell at z_min + roof surface at z_max)
//!    carrying the mandatory `terra-geom` positional metadata.
//! 3. Compute the canonical `terra-geom` digest over the 3D document.
//! 4. Emit an RFC-015 `ComponentPackage` with coordinates, bounding volume,
//!    provenance, engine identity, resource receipt, and confidence; validate
//!    it with `validate_with_geometry` (all 8 rules) before returning.
//!
//! The engine is vendor-neutral: any worker can call `reconstruct()` locally,
//! upload the artifact bytes, and submit the package to `POST /api/v1/components`.
//! It is deterministic for identical inputs, so replaying a job yields the
//! same geometry digest.

use anyhow::{Context, Result, anyhow, bail};
use geo::{Area, BooleanOps, ConvexHull, Coord, LineString, MultiPoint, Point, Polygon};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::canonical3d::geometry_digest_hex;
use crate::component_package::{BoundingVolume, ComponentPackage, validate_with_geometry};

pub const ENGINE_ID: &str = "terra-geo-reconstruct";
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReconstructionRequest {
    pub component_id: String,
    pub physical_entity_id: String,
    /// Geotagged capture points `[lon, lat]` (from EXIF/GNSS survey).
    pub capture_points: Option<Vec<[f64; 2]>>,
    /// Parcel footprint as GeoJSON Polygon/MultiPolygon (2D coordinates, no
    /// metadata required; metadata is filled in by the engine).
    pub parcel_geojson: Option<String>,
    /// `EGM2008` | `WGS84-ELLIPSOID` | `local` | `unknown`.
    pub elevation_ref: String,
    /// `m` | `ft`.
    pub vertical_units: String,
    /// Decimal places of the source data (part of the terra-geom digest).
    pub precision: u32,
    /// Elevation bounds in vertical units.
    pub elevation_min: f64,
    pub elevation_max: f64,
    pub source_evidence_refs: Vec<String>,
    pub creation_timestamp: Option<String>,
    pub provenance_classification: Option<String>,
    pub material: Option<String>,
    pub colour: Option<String>,
    pub roof_shape: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReconstructionOutput {
    pub component: ComponentPackage,
    /// 3D GeoJSON geometry document (with terra-geom positional metadata).
    pub geometry_geojson: String,
    /// Canonical `terra-geom` digest (hex).
    pub geometry_hash: String,
    /// How the footprint was derived: `capture-hull`, `capture-hull-clipped`,
    /// or `parcel-footprint`.
    pub method: String,
    pub area_m2: f64,
    pub height: f64,
    pub vertex_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReconstructionSummary {
    pub geometry_digest: String,
    pub component_type: String,
    pub format: String,
    pub area_m2: f64,
    pub height: f64,
    pub vertex_count: usize,
    pub method: String,
}

impl ReconstructionOutput {
    pub fn summary(&self) -> ReconstructionSummary {
        ReconstructionSummary {
            geometry_digest: self.geometry_hash.clone(),
            component_type: self.component.component_type.clone(),
            format: format!(
                "{}/{}",
                self.component.format, self.component.format_version
            ),
            area_m2: self.area_m2,
            height: self.height,
            vertex_count: self.vertex_count,
            method: self.method.clone(),
        }
    }
}

fn parse_polygon(geojson: &str) -> Result<Polygon<f64>> {
    let value: Value = serde_json::from_str(geojson).context("invalid parcel GeoJSON")?;
    let geom = if value.get("type").and_then(Value::as_str) == Some("Feature") {
        value
            .get("geometry")
            .cloned()
            .ok_or_else(|| anyhow!("parcel Feature has no geometry"))?
    } else {
        value
    };
    parse_polygon_value(&geom)
}

fn parse_polygon_value(geom: &Value) -> Result<Polygon<f64>> {
    match geom.get("type").and_then(Value::as_str) {
        Some("Polygon") => {
            let rings = geom
                .get("coordinates")
                .and_then(Value::as_array)
                .ok_or_else(|| anyhow!("Polygon has no coordinates"))?;
            polygon_from_rings(rings)
        }
        Some("MultiPolygon") => {
            let polys = geom
                .get("coordinates")
                .and_then(Value::as_array)
                .ok_or_else(|| anyhow!("MultiPolygon has no coordinates"))?;
            polys
                .iter()
                .filter_map(|p| p.as_array().and_then(|r| polygon_from_rings(r).ok()))
                .max_by(|a, b| {
                    a.unsigned_area()
                        .partial_cmp(&b.unsigned_area())
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .ok_or_else(|| anyhow!("MultiPolygon has no usable polygon"))
        }
        other => bail!("expected Polygon or MultiPolygon, got {other:?}"),
    }
}

fn polygon_from_rings(rings: &[Value]) -> Result<Polygon<f64>> {
    let exterior = ring_points(
        rings
            .first()
            .ok_or_else(|| anyhow!("Polygon has no exterior ring"))?,
    )?;
    if exterior.len() < 3 {
        bail!("Polygon exterior ring needs at least 3 distinct positions");
    }
    let mut interiors = Vec::new();
    for hole in rings.iter().skip(1) {
        if let Ok(points) = ring_points(hole)
            && points.len() >= 3
        {
            interiors.push(LineString::new(points));
        }
    }
    Ok(Polygon::new(LineString::new(exterior), interiors))
}

fn ring_points(ring: &Value) -> Result<Vec<Coord<f64>>> {
    let positions = ring
        .as_array()
        .ok_or_else(|| anyhow!("ring is not an array"))?;
    let mut out = Vec::with_capacity(positions.len());
    for position in positions {
        let coords = position
            .as_array()
            .ok_or_else(|| anyhow!("position is not an array"))?;
        let lon = coords
            .first()
            .and_then(Value::as_f64)
            .ok_or_else(|| anyhow!("position missing longitude"))?;
        let lat = coords
            .get(1)
            .and_then(Value::as_f64)
            .ok_or_else(|| anyhow!("position missing latitude"))?;
        if !lon.is_finite()
            || !lat.is_finite()
            || !(-180.0..=180.0).contains(&lon)
            || !(-90.0..=90.0).contains(&lat)
        {
            bail!("position out of range: [{lon}, {lat}]");
        }
        if out.last() != Some(&Coord { x: lon, y: lat }) {
            out.push(Coord { x: lon, y: lat });
        }
    }
    // Close the ring if the source omitted the repeated first vertex.
    if let (Some(first), Some(last)) = (out.first().copied(), out.last().copied())
        && first != last
    {
        out.push(first);
    }
    Ok(out)
}

fn hull_from_capture_points(points: &[[f64; 2]]) -> Result<Polygon<f64>> {
    let coords: Vec<Coord<f64>> = points.iter().map(|p| Coord { x: p[0], y: p[1] }).collect();
    if coords.len() < 3 {
        bail!("need at least 3 capture points to form a hull");
    }
    let points_vec: Vec<Point<f64>> = coords.into_iter().map(Point::from).collect();
    let hull = MultiPoint::new(points_vec).convex_hull();
    if hull.exterior().0.len() < 4 {
        bail!("capture points are collinear; cannot form a hull");
    }
    Ok(hull)
}

/// Equirectangular area approximation in square metres at the polygon's
/// mean latitude. Documented approximation (within a few % at parcel scale),
/// used for reporting only — the canonical digest is CRS-native.
fn approximate_area_m2(poly: &Polygon<f64>) -> f64 {
    let coords = &poly.exterior().0;
    if coords.len() < 4 {
        return 0.0;
    }
    let n = (coords.len() - 1) as f64;
    let mean_lat_rad = coords[..coords.len() - 1]
        .iter()
        .map(|c| c.y.to_radians())
        .sum::<f64>()
        / n;
    let m_per_deg_lat = 110_574.0;
    let m_per_deg_lon = 111_320.0 * mean_lat_rad.cos().abs();
    let mut twice_area = 0.0;
    for i in 0..coords.len() - 1 {
        let a = coords[i];
        let b = coords[i + 1];
        twice_area += (a.x * m_per_deg_lon) * (b.y * m_per_deg_lat)
            - (b.x * m_per_deg_lon) * (a.y * m_per_deg_lat);
    }
    twice_area.abs() / 2.0
}

fn ring_with_z(poly: &Polygon<f64>, z: f64) -> Value {
    let ring: Vec<Value> = poly
        .exterior()
        .0
        .iter()
        .map(|c| json!([c.x, c.y, z]))
        .collect();
    json!(ring)
}

fn min_max_coords(poly: &Polygon<f64>, z_min: f64, z_max: f64) -> (Vec<f64>, Vec<f64>, usize) {
    let mut min_lon = f64::INFINITY;
    let mut min_lat = f64::INFINITY;
    let mut max_lon = f64::NEG_INFINITY;
    let mut max_lat = f64::NEG_INFINITY;
    for c in &poly.exterior().0 {
        min_lon = min_lon.min(c.x);
        min_lat = min_lat.min(c.y);
        max_lon = max_lon.max(c.x);
        max_lat = max_lat.max(c.y);
    }
    (
        vec![min_lon, min_lat, z_min],
        vec![max_lon, max_lat, z_max],
        poly.exterior().0.len(),
    )
}

/// Run the deterministic reconstruction engine.
pub fn reconstruct(request: &ReconstructionRequest) -> Result<ReconstructionOutput> {
    if request.component_id.trim().is_empty() || request.physical_entity_id.trim().is_empty() {
        bail!("component_id and physical_entity_id are required");
    }
    if !matches!(
        request.elevation_ref.as_str(),
        "EGM2008" | "WGS84-ELLIPSOID" | "local" | "unknown"
    ) {
        bail!("unsupported elevation_ref '{}'", request.elevation_ref);
    }
    if !matches!(request.vertical_units.as_str(), "m" | "ft") {
        bail!("vertical_units must be 'm' or 'ft'");
    }
    if !request.elevation_min.is_finite()
        || !request.elevation_max.is_finite()
        || request.elevation_max < request.elevation_min
    {
        bail!("elevation_max must be >= elevation_min and both finite");
    }

    let parcel = match request.parcel_geojson.as_deref() {
        Some(raw) => Some(parse_polygon(raw).context("parsing parcel footprint")?),
        None => None,
    };
    let capture_points = request.capture_points.as_deref().unwrap_or(&[]);

    let (footprint, method) = if capture_points.len() >= 3 {
        let hull = hull_from_capture_points(capture_points)?;
        match parcel {
            Some(parcel_poly) => {
                let clipped = hull.intersection(&parcel_poly);
                let poly = clipped
                    .0
                    .into_iter()
                    .max_by(|a, b| {
                        a.unsigned_area()
                            .partial_cmp(&b.unsigned_area())
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
                    .ok_or_else(|| anyhow!("capture hull does not intersect parcel footprint"))?;
                if poly.exterior().0.len() < 4 {
                    bail!("capture hull intersection with parcel is empty");
                }
                (poly, "capture-hull-clipped".to_string())
            }
            None => (hull, "capture-hull".to_string()),
        }
    } else {
        match parcel {
            Some(poly) => (poly, "parcel-footprint".to_string()),
            None => bail!("need >= 3 capture points or a parcel footprint to reconstruct"),
        }
    };

    let area_m2 = approximate_area_m2(&footprint);
    let height = request.elevation_max - request.elevation_min;
    let (min_corner, max_corner, vertex_count) =
        min_max_coords(&footprint, request.elevation_min, request.elevation_max);
    let shell = ring_with_z(&footprint, request.elevation_min);
    let roof = ring_with_z(&footprint, request.elevation_max);

    // terra-geom requires CRS/elevation metadata on the document root.
    let geometry_doc = json!({
        "crs": "EPSG:4326",
        "elevation_ref": request.elevation_ref,
        "vertical_units": request.vertical_units,
        "precision": request.precision,
        "type": "GeometryCollection",
        "geometries": [
            { "type": "Polygon", "coordinates": [shell] },
            { "type": "Polygon", "coordinates": [roof] }
        ]
    });
    let geometry_geojson = serde_json::to_string(&geometry_doc)?;
    let geometry_hash = geometry_digest_hex(&geometry_geojson)
        .context("computing terra-geom digest for reconstructed geometry")?;

    let spatial_extent = json!({
        "type": "Polygon",
        "coordinates": [roof]
    });

    let creation_timestamp = request
        .creation_timestamp
        .clone()
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    let provenance = request
        .provenance_classification
        .clone()
        .unwrap_or_else(|| "reconstructed".to_string());
    let confidence = match method.as_str() {
        "capture-hull-clipped" => 0.8,
        "capture-hull" => 0.7,
        _ => 0.4,
    };

    let package = ComponentPackage {
        component_id: request.component_id.clone(),
        physical_entity_id: request.physical_entity_id.clone(),
        parent_id: None,
        related_ids: None,
        component_type: "building_extrusion".to_string(),
        geometry_artifact: format!("recon://{}/geometry.geojson", request.component_id),
        format: "application/geo+json".to_string(),
        format_version: "1.0".to_string(),
        geometry_digest: geometry_hash.clone(),
        digest_algorithm_version: "terra-geom".to_string(),
        crs: "EPSG:4326".to_string(),
        elevation_ref: request.elevation_ref.clone(),
        vertical_units: request.vertical_units.clone(),
        local_frame: None,
        global_transform: None,
        bounding_volume: BoundingVolume {
            min: min_corner,
            max: max_corner,
        },
        spatial_extent,
        resolution: match method.as_str() {
            "capture-hull-clipped" | "capture-hull" => 0.1,
            _ => 1.0,
        },
        lod: 1,
        source_evidence_refs: request.source_evidence_refs.clone(),
        reconstruction_engine_id: ENGINE_ID.to_string(),
        reconstruction_engine_version: ENGINE_VERSION.to_string(),
        processing_configuration: Some(json!({
            "engine": ENGINE_ID,
            "engine_version": ENGINE_VERSION,
            "method": method,
            "capture_point_count": capture_points.len(),
            "extrusion_bounds": {
                "min": request.elevation_min,
                "max": request.elevation_max,
                "units": request.vertical_units,
            },
            "material": request.material,
            "colour": request.colour,
            "roof_shape": request.roof_shape,
            "area_m2_approx": area_m2,
        })),
        creation_timestamp,
        resource_usage_receipt: None,
        // The deterministic engine cannot claim independently validated
        // absolute accuracy (RFC-015 §4.1): leave the numeric claim empty and
        // report only a coarse uncertainty bound until an accuracy assessment
        // with distributed survey control and checkpoints is supplied.
        accuracy: None,
        uncertainty: Some(if method == "parcel-footprint" {
            10.0
        } else {
            1.0
        }),
        coverage: None,
        confidence: Some(confidence),
        provenance_classification: provenance,
        dependencies: None,
        overlap_ids: None,
        privacy_classification: "public".to_string(),
        access_policy: json!({ "read": "public" }),
        validation_state: "pending".to_string(),
        version_lineage: json!({ "previous_version_id": null }),
        // RFC-015 amendment: canonical measurement + region support map and
        // the three distinct digest identities.
        asset_kind: Some("canonical_measurement".to_string()),
        evidence_support_map: Some(json!({
            "regions": [{
                "region_id": "extrusion-body",
                "component_type": "footprint",
                "provenance_class": "reconstructed",
                "source_evidence_ids": request.source_evidence_refs.clone(),
                "uncertainty": { "value": 1.0, "units": request.vertical_units, "method": "capture-hull", "status": "estimated" },
            }]
        })),
        source_artifact_digest: None,
        processing_manifest_digest: None,
        tolerance_profile_ref: None,
        accuracy_input: None,
    };

    // Fail closed: the package must pass every RFC-015 rule including the
    // digest-integrity check against the geometry document we just produced.
    validate_with_geometry(&package, Some(&geometry_geojson))
        .context("reconstructed component package failed RFC-015 conformance")?;

    Ok(ReconstructionOutput {
        component: package,
        geometry_geojson,
        geometry_hash,
        method,
        area_m2,
        height,
        vertex_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parcel_geojson() -> String {
        serde_json::json!({
            "type": "Polygon",
            "coordinates": [[
                [8.50, 47.40],
                [8.60, 47.40],
                [8.60, 47.50],
                [8.50, 47.50],
                [8.50, 47.40]
            ]]
        })
        .to_string()
    }

    fn base_request() -> ReconstructionRequest {
        ReconstructionRequest {
            component_id: "comp-recon-1".into(),
            physical_entity_id: "parcel-recon-1".into(),
            capture_points: None,
            parcel_geojson: Some(parcel_geojson()),
            elevation_ref: "EGM2008".into(),
            vertical_units: "m".into(),
            precision: 6,
            elevation_min: 400.0,
            elevation_max: 410.0,
            source_evidence_refs: vec!["capture-1".into()],
            creation_timestamp: Some("2026-12-23T00:00:00Z".into()),
            provenance_classification: None,
            material: Some("concrete".into()),
            colour: None,
            roof_shape: None,
        }
    }

    #[test]
    fn parcel_footprint_reconstruction_is_conformant_and_deterministic() {
        let request = base_request();
        let out = reconstruct(&request).expect("reconstruct");
        assert_eq!(out.method, "parcel-footprint");
        assert_eq!(out.component.format, "application/geo+json");
        assert_eq!(out.component.validation_state, "pending");
        assert_eq!(out.component.geometry_digest.len(), 64);
        assert!(out.area_m2 > 1.0);
        assert_eq!(out.height, 10.0);

        // Digest integrity + determinism.
        let again = reconstruct(&request).expect("reconstruct again");
        assert_eq!(out.geometry_hash, again.geometry_hash);
        assert_eq!(out.geometry_geojson, again.geometry_geojson);
        validate_with_geometry(&out.component, Some(&out.geometry_geojson)).unwrap();
    }

    #[test]
    fn capture_hull_is_clipped_to_the_parcel() {
        let mut request = base_request();
        request.capture_points = Some(vec![
            [8.45, 47.35],
            [8.70, 47.35],
            [8.70, 47.55],
            [8.45, 47.55],
        ]);
        let out = reconstruct(&request).expect("reconstruct hull");
        assert_eq!(out.method, "capture-hull-clipped");
        let full = reconstruct(&base_request()).unwrap();
        // Clipped hull can never be larger than the parcel footprint.
        assert!(out.area_m2 <= full.area_m2 + 1e-6);
    }

    #[test]
    fn reconstruction_rejects_invalid_inputs() {
        let mut request = base_request();
        request.parcel_geojson = None;
        request.capture_points = Some(vec![[8.5, 47.4], [8.6, 47.4]]);
        assert!(reconstruct(&request).is_err());

        let mut request = base_request();
        request.elevation_max = 100.0;
        request.elevation_min = 200.0;
        assert!(reconstruct(&request).is_err());

        let mut request = base_request();
        request.elevation_ref = "NAVD88".into();
        assert!(reconstruct(&request).is_err());
    }

    #[test]
    fn reconstructed_component_package_passes_rfc015_validation() {
        let out = reconstruct(&base_request()).unwrap();
        assert!(crate::component_package::validate(&out.component).is_ok());
        assert!(out.geometry_geojson.contains("EGM2008"));
        let summary = out.summary();
        assert_eq!(summary.geometry_digest, out.geometry_hash);
    }
}
