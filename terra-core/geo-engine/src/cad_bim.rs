//! CAD/BIM human-authored ingestion and incremental component authoring
//! (RFC-015 amendment §3.5, Chapter 11). Preserves the original source
//! artifact separately from canonical geometry, reports conversion loss, and
//! supports scoped component change sets against a base version without
//! silently modifying unrelated components.

use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0xf) as usize] as char);
    }
    out
}

use crate::component_package::{validate, BoundingVolume, ComponentPackage};

/// A human-authored source file/submission with its original digest preserved.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CadSourceSubmission {
    /// Content digest of the ORIGINAL source file (e.g. IFC, RVT, DWG export).
    pub source_artifact_digest: String,
    pub source_format: String,
    pub authoring_tool: String,
    pub authoring_tool_version: String,
    pub units: String,
    pub crs: String,
    pub semantic_hierarchy: Vec<String>,
    /// Entities dropped/unsupported by the adapter (conversion loss).
    pub conversion_loss: Vec<String>,
}

/// A scoped component change set against a known base package version.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentChangeSet {
    pub target_asset_id: String,
    pub base_package_version: String,
    pub added: Vec<String>,
    pub changed: Vec<String>,
    pub removed: Vec<String>,
    pub source_artifact_digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum ChangeOutcome {
    Accepted,
    /// Base version is stale: preserve competing changes for resolution
    /// rather than silently applying (RFC-015 §3.5.2 / §10.2).
    ConflictStaleBase,
}

/// Compute the canonical digest of a source artifact string.
pub fn source_digest(source: &str) -> String {
    let mut h = Sha256::new();
    h.update(source.as_bytes());
    hex_encode(&h.finalize())
}

/// Build a canonical measurement package from a CAD source submission.
///
/// The package carries:
/// - `source_artifact_digest` = digest of the original source (never overwritten);
/// - `provenance_classification = "human_authored"` (§3.5.3);
/// - conversion loss reported, not silently dropped;
/// - `validation_state` stays `pending` (design-only does not claim physical
///   verification / independent validation).
pub fn build_cad_package(
    submission: &CadSourceSubmission,
    canonical_geometry: &str,
    geometry_digest: String,
    component_id: String,
    physical_entity_id: String,
) -> Result<ComponentPackage, String> {
    // Reject if the adapter dropped everything it should report (i.e. empty
    // semantic hierarchy with non-zero loss is a red flag, but still allowed
    // as long as loss is reported).
    let extent: serde_json::Value = serde_json::from_str(canonical_geometry)
            .map_err(|e| e.to_string())?;
    // Compute a bounding volume that encloses the polygon extents (rule 6).
    let coords = extent
        .get("coordinates")
        .and_then(|c| c.as_array())
        .and_then(|rings| rings.first())
        .and_then(|ring| ring.as_array())
        .cloned()
        .unwrap_or_default();
    let mut min = [f64::INFINITY, f64::INFINITY, f64::INFINITY];
    let mut max = [f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for pt in coords.iter().filter_map(|p| p.as_array()) {
        let x = pt.first().and_then(|v| v.as_f64()).unwrap_or(0.0);
        let y = pt.get(1).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let z = pt.get(2).and_then(|v| v.as_f64()).unwrap_or(0.0);
        min[0] = min[0].min(x);
        min[1] = min[1].min(y);
        min[2] = min[2].min(z);
        max[0] = max[0].max(x);
        max[1] = max[1].max(y);
        max[2] = max[2].max(z);
    }
    if min[0] == f64::INFINITY {
        min = [0.0, 0.0, 0.0];
        max = [0.0, 0.0, 0.0];
    }
    let bounding_volume = BoundingVolume {
        min: min.to_vec(),
        max: max.to_vec(),
    };
    let package = ComponentPackage {
        component_id: component_id.clone(),
        physical_entity_id,
        parent_id: None,
        related_ids: None,
        component_type: "building".to_string(),
        geometry_artifact: format!("cad://canonical/{component_id}.geojson"),
        format: "application/geo+json".to_string(),
        format_version: "1.0".to_string(),
        geometry_digest,
        digest_algorithm_version: "terra-geom".to_string(),
        crs: submission.crs.clone(),
        elevation_ref: "EGM2008".to_string(),
        vertical_units: submission.units.clone(),
        local_frame: None,
        global_transform: None,
        bounding_volume,
        spatial_extent: extent,
        resolution: 0.1,
        lod: 0,
        source_evidence_refs: vec![submission.source_artifact_digest.clone()],
        reconstruction_engine_id: "cad-bim-adapter".to_string(),
        reconstruction_engine_version: "1.0.0".to_string(),
        processing_configuration: Some(json!({
            "adapter": "cad-bim",
            "authoring_tool": submission.authoring_tool,
            "authoring_tool_version": submission.authoring_tool_version,
            "source_format": submission.source_format,
            "conversion_loss": submission.conversion_loss,
        })),
        creation_timestamp: chrono::Utc::now().to_rfc3339(),
        resource_usage_receipt: None,
        accuracy: None,
        uncertainty: None,
        coverage: None,
        confidence: None,
        provenance_classification: "human_authored".to_string(),
        dependencies: None,
        overlap_ids: None,
        privacy_classification: "public".to_string(),
        access_policy: json!({ "read": "public" }),
        validation_state: "pending".to_string(), // design-only: never auto-verified
        version_lineage: json!({ "previous_version_id": null }),
        asset_kind: Some("canonical_measurement".to_string()),
        evidence_support_map: None,
        source_artifact_digest: Some(submission.source_artifact_digest.clone()),
        processing_manifest_digest: None,
        tolerance_profile_ref: None,
        accuracy_input: None,
    };
    // Design-only packages must pass structural conformance but never claim
    // independently_valid; validate enforces the presentation/measurement rules.
    validate(&package).map_err(|e| e.to_string())?;
    Ok(package)
}

/// Apply a component change set against a base version.
/// Returns `ConflictStaleBase` when the base version does not match the
/// current version, preserving competing changes for resolution (no silent
/// merge/overwrite/apply to unrelated components).
pub fn apply_component_change(
    current_base_version: &str,
    change: &ComponentChangeSet,
) -> (ChangeOutcome, Vec<String>) {
    if current_base_version != change.base_package_version {
        return (ChangeOutcome::ConflictStaleBase, vec![]);
    }
    // Accepted: scoped change set recorded; unrelated components untouched.
    let affected: Vec<String> = change
        .added
        .iter()
        .chain(change.changed.iter())
        .chain(change.removed.iter())
        .cloned()
        .collect();
    (ChangeOutcome::Accepted, affected)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn submission() -> CadSourceSubmission {
        CadSourceSubmission {
            source_artifact_digest: source_digest("IFC-SOURCE-BYTES"),
            source_format: "application/ifc".to_string(),
            authoring_tool: "Blender".to_string(),
            authoring_tool_version: "4.2".to_string(),
            units: "m".to_string(),
            crs: "EPSG:4326".to_string(),
            semantic_hierarchy: vec!["site".into(), "building".into(), "facade".into()],
            conversion_loss: vec!["unsupported-entity:IfcBuildingElementProxy".into()],
        }
    }

    #[test]
    fn source_digest_preserved_separately() {
        let s = submission();
        assert_eq!(s.source_artifact_digest, source_digest("IFC-SOURCE-BYTES"));
        assert_eq!(s.source_artifact_digest.len(), 64);
    }

    #[test]
    fn build_package_human_authored_pending_not_verified() {
        let pkg = build_cad_package(
            &submission(),
            "{\"type\":\"Polygon\",\"coordinates\":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}",
            "ab".repeat(32),
            "comp-cad-1".into(),
            "entity-1".into(),
        )
        .unwrap();
        assert_eq!(pkg.provenance_classification, "human_authored");
        assert_eq!(pkg.validation_state, "pending");
        assert_eq!(
            pkg.source_artifact_digest.as_deref(),
            Some(submission().source_artifact_digest.as_str())
        );
        assert!(pkg.processing_configuration.is_some());
    }

    #[test]
    fn conversion_loss_reported() {
        let pkg = build_cad_package(
            &submission(),
            "{\"type\":\"Polygon\",\"coordinates\":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}",
            "ab".repeat(32),
            "comp-cad-2".into(),
            "entity-2".into(),
        )
        .unwrap();
        let cfg = pkg.processing_configuration.unwrap();
        let loss = cfg["conversion_loss"].as_array().unwrap();
        assert!(!loss.is_empty());
    }

    #[test]
    fn stale_base_yields_conflict_not_silent_apply() {
        let change = ComponentChangeSet {
            target_asset_id: "asset-1".into(),
            base_package_version: "v1".into(),
            added: vec!["room-A".into()],
            changed: vec![],
            removed: vec![],
            source_artifact_digest: "cd".into(),
        };
        let (outcome, affected) = apply_component_change("v2", &change);
        assert_eq!(outcome, ChangeOutcome::ConflictStaleBase);
        assert!(affected.is_empty());
    }

    #[test]
    fn matching_base_accepts_scoped_change() {
        let change = ComponentChangeSet {
            target_asset_id: "asset-1".into(),
            base_package_version: "v1".into(),
            added: vec!["room-A".into()],
            changed: vec!["roof-1".into()],
            removed: vec![],
            source_artifact_digest: "cd".into(),
        };
        let (outcome, affected) = apply_component_change("v1", &change);
        assert_eq!(outcome, ChangeOutcome::Accepted);
        assert_eq!(affected.len(), 2);
    }
}
