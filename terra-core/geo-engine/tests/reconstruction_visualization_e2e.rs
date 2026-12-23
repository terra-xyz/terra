//! End-to-end verification of the automated reconstruction engine fed into
//! the distributed-visualization control plane:
//! reconstruction → RFC-015 package → content address → signed manifest →
//! quadtree discovery cells → scene-ready object reference.

use ed25519_dalek::SigningKey;
use serde_json::json;
use terra_geo::{
    ContentAddress, GeoBounds, ManifestObject, ManifestPayload, QuadCell, ReconstructionRequest,
    SignedManifest, ValidationState, covering_cells, reconstruct, validate_with_geometry,
};

fn request() -> ReconstructionRequest {
    ReconstructionRequest {
        component_id: "comp-vis-e2e".into(),
        physical_entity_id: "parcel-vis-e2e".into(),
        capture_points: Some(vec![
            [8.50, 47.40],
            [8.60, 47.40],
            [8.60, 47.50],
            [8.50, 47.50],
            [8.55, 47.45],
        ]),
        parcel_geojson: Some(
            json!({
                "type": "Polygon",
                "coordinates": [[
                    [8.50, 47.40],
                    [8.60, 47.40],
                    [8.60, 47.50],
                    [8.50, 47.50],
                    [8.50, 47.40]
                ]]
            })
            .to_string(),
        ),
        elevation_ref: "EGM2008".into(),
        vertical_units: "m".into(),
        precision: 6,
        elevation_min: 400.0,
        elevation_max: 412.5,
        source_evidence_refs: vec!["capture-vis-1".into()],
        creation_timestamp: Some("2026-12-23T00:00:00Z".into()),
        provenance_classification: Some("reconstructed".into()),
        material: Some("masonry".into()),
        colour: None,
        roof_shape: Some("gabled".into()),
    }
}

#[test]
fn reconstruction_to_signed_manifest_discovery_is_end_to_end_consistent() {
    // 1. Automated reconstruction engine.
    let out = reconstruct(&request()).expect("engine reconstructs");
    assert_eq!(out.method, "capture-hull-clipped");
    assert!(out.height > 0.0);
    validate_with_geometry(&out.component, Some(&out.geometry_geojson)).expect("RFC-015 valid");

    // 2. Data-plane package bytes are content-addressed.
    let package_bytes = serde_json::to_vec(&out.component).expect("serialize package");
    let package_address = ContentAddress::of(&package_bytes);
    assert!(package_address.verify_bytes(&package_bytes));

    // 3. Control-plane signed manifest references the component and its digest.
    let bv = &out.component.bounding_volume;
    let bounds = GeoBounds::new(bv.min[0], bv.min[1], bv.max[0], bv.max[1]).expect("valid bounds");
    let region_cell = QuadCell::from_point(8.55, 47.45, 6).expect("region cell");
    assert!(
        region_cell.bounds().encloses(&bounds),
        "region cell {} must enclose object bounds {:?}",
        region_cell,
        bounds
    );
    let object = ManifestObject {
        object_id: out.component.physical_entity_id.clone(),
        component_version_id: out.component.component_id.clone(),
        assembly_version_id: None,
        content: package_address,
        storage_reference: format!("content/sha256/{}", out.geometry_hash),
        bounds,
        available_lods: vec![0, 1, 2],
        validation_state: ValidationState::TechnicallyValid,
    };
    let payload = ManifestPayload::new(
        "ch-zug",
        "Zug, Switzerland",
        region_cell,
        1,
        vec![object],
        1_766_000_000,
    );
    let key = SigningKey::from_bytes(&[7u8; 32]);
    let manifest = SignedManifest::sign(payload, &key).expect("sign manifest");
    let address = manifest.verify().expect("manifest verifies");
    assert_eq!(address, manifest.content_address().unwrap());

    // 4. Serialized manifest round-trips through verify-on-parse; tamper fails.
    let json = manifest.to_json().expect("manifest json");
    let parsed = SignedManifest::from_json(&json).expect("round-trip verify");
    assert_eq!(parsed, manifest);
    let mut tampered = manifest.clone();
    tampered.payload.version = 2;
    assert!(tampered.verify().is_err());

    // 5. Quadtree discovery covering the object bounds includes its centroid cell.
    let cells = covering_cells(&bounds, 10).expect("covering cells");
    assert!(!cells.is_empty());
    let centroid_cell = QuadCell::from_point(8.55, 47.45, 10).expect("centroid cell");
    assert!(cells.contains(&centroid_cell));
    for cell in &cells {
        let id = cell.to_string();
        assert_eq!(id.parse::<QuadCell>().unwrap(), *cell);
    }

    // 6. Data-plane digest binding: geometry digest matches canonical engine output.
    let geometry_address = ContentAddress::of(out.geometry_geojson.as_bytes());
    assert!(geometry_address.verify_bytes(out.geometry_geojson.as_bytes()));
    assert_eq!(out.summary().geometry_digest, out.geometry_hash);
}
