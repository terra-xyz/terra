//! CAD/BIM human-authored ingestion and incremental component authoring
//! (RFC-015 amendment §3.5, Chapter 11). Preserves the original source
//! artifact separately from canonical geometry, reports conversion loss, and
//! supports scoped component change sets against a base version without
//! silently modifying unrelated components.

use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::canonical3d::{canonicalize, geometry_digest_hex};
use crate::component_package::{
    BoundingVolume, ComponentPackage, ProcessingManifest, processing_manifest_digest, validate,
    validate_with_geometry,
};

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0xf) as usize] as char);
    }
    out
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(bytes);
    hex_encode(&hash.finalize())
}

fn is_hex64(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

/// One semantic relationship retained from the source model (e.g.
/// `building-1 contains storey-1`, `facade-1 part-of building-1`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SemanticRelationship {
    pub subject: String,
    pub predicate: String,
    pub object: String,
}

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
    #[serde(default)]
    pub conversion_loss: Vec<String>,
    /// Attribution of the human author/contributor.
    #[serde(default)]
    pub author: Option<String>,
    /// Source schema/version where the format declares one.
    #[serde(default)]
    pub source_schema_version: Option<String>,
    /// Open, documented interchange adapter identity/version.
    #[serde(default)]
    pub adapter_id: String,
    #[serde(default)]
    pub adapter_version: String,
    /// Declared adapter/conversion settings (units normalization, axes, …).
    #[serde(default)]
    pub conversion_settings: serde_json::Value,
    /// Warnings emitted by the adapter (unsupported entities, dropped fields).
    #[serde(default)]
    pub warnings: Vec<String>,
    /// Properties present in the source but not representable canonically.
    #[serde(default)]
    pub dropped_properties: Vec<String>,
    /// Semantic hierarchy / containment / adjacency relationships retained.
    #[serde(default)]
    pub semantic_relationships: Vec<SemanticRelationship>,
    /// Declared vertical reference; defaults to EGM2008.
    #[serde(default)]
    pub vertical_ref: Option<String>,
    /// Local-to-global transform retained from the source when declared.
    #[serde(default)]
    pub global_transform: Option<Vec<f64>>,
    /// Optional component type declaration (defaults to semantic hierarchy leaf
    /// or `building`).
    #[serde(default)]
    pub component_type: Option<String>,
    /// Base package version for an incremental revised submission, if any.
    #[serde(default)]
    pub base_package_version: Option<String>,
    #[serde(default)]
    pub previous_version_id: Option<String>,
}

impl CadSourceSubmission {
    /// Fill adapter defaults for programmatic ingest callers.
    pub fn normalized(mut self) -> Self {
        if self.adapter_id.trim().is_empty() {
            self.adapter_id = "cad-bim-adapter".into();
        }
        if self.adapter_version.trim().is_empty() {
            self.adapter_version = "1.0.0".into();
        }
        if self.vertical_ref.is_none() {
            self.vertical_ref = Some("EGM2008".into());
        }
        self
    }
}

/// A scoped component change set against a known base package version.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ComponentChangeSet {
    pub target_asset_id: String,
    pub base_package_version: String,
    pub added: Vec<String>,
    pub changed: Vec<String>,
    pub removed: Vec<String>,
    pub source_artifact_digest: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub authoring_tool: Option<String>,
    #[serde(default)]
    pub authoring_tool_version: Option<String>,
    #[serde(default)]
    pub affected_dependencies: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum ChangeOutcome {
    Accepted,
    /// Base version is stale: preserve competing changes for resolution
    /// rather than silently applying (RFC-015 §3.5.2 / §10.2).
    ConflictStaleBase,
    /// Change set is malformed (empty/no target/overlapping edits).
    InvalidChangeSet,
}

/// Competing change set preserved when the base version has moved on.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreservedConflict {
    pub change_set: ComponentChangeSet,
    pub submitted_against: String,
    pub current_base_version: String,
    pub reason: String,
}

/// Result of applying (or refusing) a component change set.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangeApplication {
    pub outcome: ChangeOutcome,
    pub affected_components: Vec<String>,
    /// Components untouched by this scoped change (never silently modified).
    pub unchanged_components: Vec<String>,
    pub resolved_version: Option<String>,
    pub preserved_conflict: Option<PreservedConflict>,
    pub author: Option<String>,
}

/// In-memory/recorded change-set history preserving conflicts for resolution.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ChangeSetRegistry {
    pub applied: Vec<ChangeApplication>,
    pub conflicts: Vec<PreservedConflict>,
}

impl ChangeSetRegistry {
    pub fn apply(
        &mut self,
        current_base_version: &str,
        all_components: &[String],
        change: &ComponentChangeSet,
    ) -> ChangeApplication {
        let application =
            apply_component_change_with_context(current_base_version, all_components, change);
        match application.outcome {
            ChangeOutcome::Accepted => self.applied.push(application.clone()),
            ChangeOutcome::ConflictStaleBase => {
                if let Some(conflict) = &application.preserved_conflict {
                    self.conflicts.push(conflict.clone());
                }
            }
            ChangeOutcome::InvalidChangeSet => {}
        }
        application
    }

    /// Preserve an additional competing change set explicitly (e.g. when two
    /// change sets race against the same accepted base).
    pub fn preserve_conflict(&mut self, conflict: PreservedConflict) {
        self.conflicts.push(conflict);
    }
}

/// Compute the canonical digest of a source artifact string.
pub fn source_digest(source: &str) -> String {
    sha256_hex(source.as_bytes())
}

/// Compute the SHA-256 digest of raw source bytes (original source artifact).
pub fn compute_source_artifact_digest(bytes: &[u8]) -> String {
    sha256_hex(bytes)
}

fn validate_submission(submission: &CadSourceSubmission) -> Result<(), String> {
    if !is_hex64(&submission.source_artifact_digest) {
        return Err("source_artifact_digest must be a 64-character hex digest".into());
    }
    if submission.source_format.trim().is_empty() {
        return Err("source_format is required".into());
    }
    if submission.authoring_tool.trim().is_empty()
        || submission.authoring_tool_version.trim().is_empty()
    {
        return Err("authoring_tool and authoring_tool_version are required".into());
    }
    if !matches!(submission.units.as_str(), "m" | "ft") {
        return Err(format!(
            "units must be 'm' or 'ft', got '{}'",
            submission.units
        ));
    }
    if let Some(transform) = &submission.global_transform
        && transform.len() != 16
        && !transform.is_empty()
    {
        return Err("global_transform must be a 16-element 4x4 matrix".into());
    }
    Ok(())
}

/// Build a canonical package from a CAD source submission.
///
/// The package carries:
/// - `source_artifact_digest` = digest of the original source (never overwritten);
/// - `processing_manifest_digest` = digest of the declared conversion recipe;
/// - `provenance_classification = "human_authored"` (§3.5.3);
/// - conversion loss, warnings and dropped properties reported, not silently dropped;
/// - `validation_state` stays `pending` (design-only does not claim physical
///   verification / independent validation).
pub fn build_cad_package(
    submission: &CadSourceSubmission,
    canonical_geometry: &str,
    geometry_digest: String,
    component_id: String,
    physical_entity_id: String,
) -> Result<ComponentPackage, String> {
    let submission = submission.clone().normalized();
    validate_submission(&submission)?;

    // The canonical geometry digest must match the normalized geometry bytes.
    // Never accept an arbitrary digest that does not cover the artifact.
    let computed_digest = geometry_digest_hex(canonical_geometry).map_err(|e| e.to_string())?;
    if geometry_digest != computed_digest {
        return Err(
            "geometry_digest does not match the canonical terra-geom digest of canonical geometry"
                .into(),
        );
    }
    let canonical_document = canonicalize(canonical_geometry).map_err(|e| e.to_string())?;

    let extent: serde_json::Value =
        serde_json::from_str(canonical_geometry).map_err(|e| e.to_string())?;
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

    let component_type = submission
        .component_type
        .clone()
        .or_else(|| submission.semantic_hierarchy.last().cloned())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "building".to_string());
    let vertical_ref = submission
        .vertical_ref
        .clone()
        .unwrap_or_else(|| "EGM2008".to_string());

    let temporary = ComponentPackage {
        component_id: component_id.clone(),
        physical_entity_id: physical_entity_id.clone(),
        parent_id: None,
        related_ids: None,
        component_type: component_type.clone(),
        geometry_artifact: format!("cad://canonical/{component_id}.geojson"),
        format: "application/geo+json".to_string(),
        format_version: "1.0".to_string(),
        geometry_digest: geometry_digest.clone(),
        digest_algorithm_version: "terra-geom".to_string(),
        crs: submission.crs.clone(),
        elevation_ref: vertical_ref.clone(),
        vertical_units: submission.units.clone(),
        local_frame: submission.global_transform.as_ref().map(|t| {
            json!({
                "source": "cad",
                "transform": t,
            })
        }),
        global_transform: submission.global_transform.clone(),
        bounding_volume: bounding_volume.clone(),
        spatial_extent: extent.clone(),
        resolution: 0.01,
        lod: 0,
        source_evidence_refs: vec![submission.source_artifact_digest.clone()],
        reconstruction_engine_id: submission.adapter_id.clone(),
        reconstruction_engine_version: submission.adapter_version.clone(),
        processing_configuration: None,
        creation_timestamp: chrono::Utc::now().to_rfc3339(),
        resource_usage_receipt: None,
        accuracy: None,
        uncertainty: None,
        coverage: None,
        confidence: None,
        provenance_classification: "human_authored".to_string(),
        dependencies: if submission.base_package_version.is_some() {
            Some(vec![submission.base_package_version.clone().unwrap()])
        } else {
            None
        },
        overlap_ids: None,
        privacy_classification: "public".to_string(),
        access_policy: json!({ "read": "public" }),
        validation_state: "pending".to_string(), // design-only: never auto-verified
        version_lineage: json!({
            "previous_version_id": submission.previous_version_id,
            "base_package_version": submission.base_package_version,
        }),
        asset_kind: Some("canonical_measurement".to_string()),
        evidence_support_map: Some(json!({
            "regions": [{
                "region_id": component_type.clone(),
                "component_type": component_type.clone(),
                "provenance_class": "human_authored",
                "source_digests": [submission.source_artifact_digest.clone()],
                "human_review_ref": submission.author.clone(),
                "uncertainty": {
                    "method": "design_only_no_physical_correspondence",
                    "status": "not_estimated",
                    "limitations": "human-authored design geometry; physical correspondence not established until observations/surveys and a validation profile accept it"
                }
            }]
        })),
        source_artifact_digest: Some(submission.source_artifact_digest.clone()),
        processing_manifest_digest: None,
        tolerance_profile_ref: Some("design-only/v1".to_string()),
        accuracy_input: None,
    };

    // Build the processing/conversion manifest before finalizing the package.
    let conversion_manifest = json!({
        "adapter": submission.adapter_id,
        "adapter_version": submission.adapter_version,
        "source_format": submission.source_format,
        "source_schema_version": submission.source_schema_version,
        "authoring_tool": submission.authoring_tool,
        "authoring_tool_version": submission.authoring_tool_version,
        "author": submission.author,
        "vertical_ref": vertical_ref,
        "conversion_settings": submission.conversion_settings,
        "conversion_loss": submission.conversion_loss,
        "warnings": submission.warnings,
        "dropped_properties": submission.dropped_properties,
        "semantic_hierarchy": submission.semantic_hierarchy,
        "semantic_relationships": submission.semantic_relationships,
        "design_only": true,
        "physical_correspondence": "unverified",
    });
    let manifest = ProcessingManifest {
        input_evidence_ids: vec![format!("cad-source:{}", submission.source_artifact_digest)],
        input_digests: vec![submission.source_artifact_digest.clone()],
        engine_id: submission.adapter_id.clone(),
        software_version: submission.adapter_version.clone(),
        processing_mode: "deterministic".to_string(),
        model_id: None,
        model_version: None,
        model_checkpoint_digest: None,
        runtime_identity: Some(format!("cad-bim-adapter:{}", submission.adapter_version)),
        container_digest: None,
        configuration_digest: Some(sha256_hex(
            serde_json::to_string(&submission.conversion_settings)
                .unwrap_or_default()
                .as_bytes(),
        )),
        random_seed: None,
        hardware: None,
        coordinate_transforms: submission
            .global_transform
            .clone()
            .map(|t| vec![json!({ "local_to_global": t, "crs": submission.crs })])
            .unwrap_or_default(),
        output_artifact_digest: sha256_hex(canonical_document.as_bytes()),
        canonical_geometry_digest: geometry_digest.clone(),
        quality_uncertainty_report: json!({
            "status": "not_estimated",
            "method": "design_only_no_physical_correspondence",
            "limitations": "human-authored design geometry; content is not a verified physical survey"
        }),
        dependencies: submission
            .base_package_version
            .clone()
            .into_iter()
            .collect(),
        source_artifact_digest: Some(submission.source_artifact_digest.clone()),
        authoring_tool: Some(json!({
            "tool": submission.authoring_tool,
            "version": submission.authoring_tool_version,
            "author": submission.author,
        })),
        conversion: Some(conversion_manifest.clone()),
    };
    let manifest_digest = processing_manifest_digest(&manifest);

    let mut package = temporary;
    package.processing_manifest_digest = Some(manifest_digest.clone());
    package.processing_configuration = Some(json!({
        "adapter": submission.adapter_id,
        "adapter_version": submission.adapter_version,
        "authoring_tool": submission.authoring_tool,
        "authoring_tool_version": submission.authoring_tool_version,
        "source_format": submission.source_format,
        "source_schema_version": submission.source_schema_version,
        "author": submission.author,
        "conversion_settings": submission.conversion_settings,
        "conversion_loss": submission.conversion_loss,
        "warnings": submission.warnings,
        "dropped_properties": submission.dropped_properties,
        "semantic_hierarchy": submission.semantic_hierarchy,
        "semantic_relationships": submission.semantic_relationships,
        "design_only": true,
        "physical_correspondence": "unverified",
        "processing_manifest": manifest,
        "processing_manifest_digest": manifest_digest,
    }));
    if !submission.semantic_relationships.is_empty() {
        package.related_ids = Some(
            submission
                .semantic_relationships
                .iter()
                .map(|r| format!("{}:{}:{}", r.subject, r.predicate, r.object))
                .collect(),
        );
    }

    // Design-only packages must pass structural conformance and digest
    // integrity, but never claim independently_valid; validate enforces the
    // presentation/measurement and provenance rules.
    validate_with_geometry(&package, Some(canonical_geometry)).map_err(|e| e.to_string())?;
    validate(&package).map_err(|e| e.to_string())?;
    Ok(package)
}

/// Provenance class for authored geometry: new human design is
/// `human_authored`; editing an existing representation is
/// `manually_corrected`. Neither implies physical truth.
pub fn authored_geometry_provenance(is_edit_of_existing: bool) -> &'static str {
    if is_edit_of_existing {
        "manually_corrected"
    } else {
        "human_authored"
    }
}

fn validate_change_set(change: &ComponentChangeSet) -> Result<(), String> {
    if change.target_asset_id.trim().is_empty() {
        return Err("target_asset_id is required".into());
    }
    if change.base_package_version.trim().is_empty() {
        return Err("base_package_version is required".into());
    }
    if !is_hex64(&change.source_artifact_digest) {
        return Err("source_artifact_digest must be a 64-character hex digest".into());
    }
    if change.added.is_empty() && change.changed.is_empty() && change.removed.is_empty() {
        return Err("change set must add, change or remove at least one component".into());
    }
    let mut seen = std::collections::HashSet::new();
    for component in change
        .added
        .iter()
        .chain(change.changed.iter())
        .chain(change.removed.iter())
    {
        if component.trim().is_empty() {
            return Err("component identifiers must not be empty".into());
        }
        if !seen.insert(component) {
            return Err(format!(
                "component '{component}' appears in more than one change list"
            ));
        }
    }
    Ok(())
}

fn affected_from_change(change: &ComponentChangeSet) -> Vec<String> {
    change
        .added
        .iter()
        .chain(change.changed.iter())
        .chain(change.removed.iter())
        .cloned()
        .collect()
}

/// Apply a component change set against a base version.
/// Returns `ConflictStaleBase` when the base version does not match the
/// current version, preserving competing changes for resolution (no silent
/// merge/overwrite/apply to unrelated components).
pub fn apply_component_change(
    current_base_version: &str,
    change: &ComponentChangeSet,
) -> (ChangeOutcome, Vec<String>) {
    if validate_change_set(change).is_err() {
        return (ChangeOutcome::InvalidChangeSet, vec![]);
    }
    if current_base_version != change.base_package_version {
        return (ChangeOutcome::ConflictStaleBase, vec![]);
    }
    (ChangeOutcome::Accepted, affected_from_change(change))
}

/// Full change-set evaluation with explicit untouched-component accounting and
/// preserved conflict record on stale base.
pub fn apply_component_change_with_context(
    current_base_version: &str,
    all_components: &[String],
    change: &ComponentChangeSet,
) -> ChangeApplication {
    if let Err(reason) = validate_change_set(change) {
        return ChangeApplication {
            outcome: ChangeOutcome::InvalidChangeSet,
            affected_components: vec![],
            unchanged_components: all_components.to_vec(),
            resolved_version: None,
            preserved_conflict: Some(PreservedConflict {
                change_set: change.clone(),
                submitted_against: change.base_package_version.clone(),
                current_base_version: current_base_version.to_string(),
                reason,
            }),
            author: change.author.clone(),
        };
    }
    if current_base_version != change.base_package_version {
        let conflict = PreservedConflict {
            change_set: change.clone(),
            submitted_against: change.base_package_version.clone(),
            current_base_version: current_base_version.to_string(),
            reason: "stale base version: competing change requires resolution".into(),
        };
        return ChangeApplication {
            outcome: ChangeOutcome::ConflictStaleBase,
            affected_components: vec![],
            unchanged_components: all_components.to_vec(),
            resolved_version: None,
            preserved_conflict: Some(conflict),
            author: change.author.clone(),
        };
    }
    let affected = affected_from_change(change);
    let affected_set: std::collections::HashSet<&String> = affected.iter().collect();
    let unchanged: Vec<String> = all_components
        .iter()
        .filter(|component| !affected_set.contains(component))
        .cloned()
        .collect();
    let change_digest = sha256_hex(serde_json::to_string(change).unwrap_or_default().as_bytes());
    let resolved_version = format!("{}-{}", current_base_version, &change_digest[..12]);
    ChangeApplication {
        outcome: ChangeOutcome::Accepted,
        affected_components: affected,
        unchanged_components: unchanged,
        resolved_version: Some(resolved_version),
        preserved_conflict: None,
        author: change.author.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::component_package::{
        ProcessingManifest, package_content_digest, validate_provenance_class,
    };

    const CANONICAL_GEOMETRY: &str = r#"{
        "crs": "EPSG:4326",
        "elevation_ref": "EGM2008",
        "vertical_units": "m",
        "precision": 7,
        "type": "Polygon",
        "coordinates": [[[8.5,47.4,400.0],[8.6,47.4,401.0],[8.6,47.5,402.0],[8.5,47.5,401.0],[8.5,47.4,400.0]]]
    }"#;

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
            author: Some("contributor-1".into()),
            source_schema_version: Some("IFC4".into()),
            adapter_id: "ifc-adapter".into(),
            adapter_version: "0.1.0".into(),
            conversion_settings: json!({"units": "m", "axis": "ENU"}),
            warnings: vec!["dropped:IfcSpaceBoundary".into()],
            dropped_properties: vec!["Pset_CustomProperty".into()],
            semantic_relationships: vec![SemanticRelationship {
                subject: "facade-1".into(),
                predicate: "part-of".into(),
                object: "building-1".into(),
            }],
            vertical_ref: Some("EGM2008".into()),
            global_transform: Some(vec![
                1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 8.5, 47.4, 400.0, 1.0,
            ]),
            component_type: Some("facade".into()),
            base_package_version: None,
            previous_version_id: None,
        }
    }

    fn geometry_digest() -> String {
        geometry_digest_hex(CANONICAL_GEOMETRY).expect("canonical geometry digest")
    }

    fn build() -> ComponentPackage {
        let sub = submission();
        build_cad_package(
            &sub,
            CANONICAL_GEOMETRY,
            geometry_digest(),
            "comp-cad-1".into(),
            "entity-1".into(),
        )
        .expect("build cad package")
    }

    /// Build a CAD package from IFC source bytes using the `ifc-rs` crate.
    ///

    #[test]
    fn source_digest_preserved_separately() {
        let bytes = b"IFC-SOURCE-BYTES";
        let digest = compute_source_artifact_digest(bytes);
        assert_eq!(digest, source_digest("IFC-SOURCE-BYTES"));
        assert_eq!(digest.len(), 64);
        let mut sub = submission();
        sub.source_artifact_digest = digest.clone();
        let pkg = build_cad_package(
            &sub,
            CANONICAL_GEOMETRY,
            geometry_digest(),
            "comp-source".into(),
            "entity-source".into(),
        )
        .unwrap();
        assert_eq!(pkg.source_artifact_digest.as_deref(), Some(digest.as_str()));
        assert_ne!(pkg.geometry_digest, digest);
    }

    #[test]
    fn build_package_human_authored_pending_not_verified() {
        let pkg = build();
        assert_eq!(pkg.provenance_classification, "human_authored");
        assert_eq!(pkg.validation_state, "pending");
        assert_eq!(
            pkg.source_artifact_digest.as_deref(),
            Some(submission().source_artifact_digest.as_str())
        );
        assert!(pkg.processing_configuration.is_some());
        assert!(pkg.accuracy.is_none());
        // design-only is not independently verified
        assert_ne!(pkg.validation_state, "independently_valid");
    }

    #[test]
    fn conversion_manifest_retains_units_transform_semantics_and_loss() {
        let pkg = build();
        assert_eq!(pkg.crs, "EPSG:4326");
        assert_eq!(pkg.elevation_ref, "EGM2008");
        assert_eq!(pkg.vertical_units, "m");
        assert_eq!(pkg.global_transform.as_ref().map(Vec::len), Some(16));
        assert!(pkg.processing_manifest_digest.is_some());
        assert!(
            pkg.related_ids
                .as_ref()
                .unwrap()
                .iter()
                .any(|r| r.contains("part-of"))
        );
        let cfg = pkg.processing_configuration.as_ref().unwrap();
        assert_eq!(cfg["authoring_tool"], "Blender");
        assert_eq!(cfg["authoring_tool_version"], "4.2");
        assert_eq!(cfg["adapter"], "ifc-adapter");
        assert_eq!(cfg["design_only"], true);
        assert_eq!(cfg["physical_correspondence"], "unverified");
        let loss = cfg["conversion_loss"].as_array().unwrap();
        assert!(!loss.is_empty());
        let warnings = cfg["warnings"].as_array().unwrap();
        assert!(!warnings.is_empty());
        let dropped = cfg["dropped_properties"].as_array().unwrap();
        assert!(!dropped.is_empty());
        let hierarchy = cfg["semantic_hierarchy"].as_array().unwrap();
        assert_eq!(hierarchy.len(), 3);
        // manifest digest covers the embedded manifest
        let manifest: ProcessingManifest =
            serde_json::from_value(cfg["processing_manifest"].clone()).unwrap();
        assert_eq!(
            pkg.processing_manifest_digest.as_deref(),
            Some(processing_manifest_digest(&manifest).as_str())
        );
        assert_eq!(manifest.source_artifact_digest, pkg.source_artifact_digest);
        assert_eq!(manifest.processing_mode, "deterministic");
        assert!(manifest.model_id.is_none());
    }

    #[test]
    fn reject_wrong_geometry_digest_or_invalid_units() {
        let sub = submission();
        assert!(
            build_cad_package(
                &sub,
                CANONICAL_GEOMETRY,
                "ab".repeat(32),
                "comp-bad".into(),
                "entity-bad".into(),
            )
            .is_err()
        );
        let mut bad_units = submission();
        bad_units.units = "inches".into();
        assert!(
            build_cad_package(
                &bad_units,
                CANONICAL_GEOMETRY,
                geometry_digest(),
                "comp-units".into(),
                "entity-units".into(),
            )
            .is_err()
        );
    }

    #[test]
    fn provenance_distinguishes_authored_corrected_reconstructed_and_inferred() {
        let pkg = build();
        assert_eq!(pkg.provenance_classification, "human_authored");
        assert_eq!(authored_geometry_provenance(false), "human_authored");
        assert_eq!(authored_geometry_provenance(true), "manually_corrected");
        assert_ne!(pkg.provenance_classification, "manually_corrected");
        assert_ne!(pkg.provenance_classification, "reconstructed");
        assert_ne!(pkg.provenance_classification, "inferred");
        for class in [
            "human_authored",
            "manually_corrected",
            "reconstructed",
            "inferred",
            "unknown",
        ] {
            assert!(validate_provenance_class(class).is_ok());
        }
    }

    fn change_set(base: &str) -> ComponentChangeSet {
        ComponentChangeSet {
            target_asset_id: "asset-1".into(),
            base_package_version: base.into(),
            added: vec!["room-A".into()],
            changed: vec!["roof-1".into()],
            removed: vec![],
            source_artifact_digest: source_digest("CHANGE-SOURCE"),
            author: Some("architect-1".into()),
            authoring_tool: Some("Blender".into()),
            authoring_tool_version: Some("4.2".into()),
            affected_dependencies: vec!["facade-1".into()],
        }
    }

    #[test]
    fn stale_base_yields_conflict_and_preserves_competing_change() {
        let change = change_set("v1");
        let (outcome, affected) = apply_component_change("v2", &change);
        assert_eq!(outcome, ChangeOutcome::ConflictStaleBase);
        assert!(affected.is_empty());

        let all = vec![
            "roof-1".to_string(),
            "room-A".to_string(),
            "unrelated-tower".to_string(),
        ];
        let mut registry = ChangeSetRegistry::default();
        let app = registry.apply("v2", &all, &change);
        assert_eq!(app.outcome, ChangeOutcome::ConflictStaleBase);
        assert!(app.affected_components.is_empty());
        assert_eq!(app.unchanged_components, all);
        assert!(app.preserved_conflict.is_some());
        assert_eq!(registry.conflicts.len(), 1);
        assert_eq!(registry.conflicts[0].submitted_against, "v1");
        assert_eq!(registry.conflicts[0].current_base_version, "v2");
    }

    #[test]
    fn matching_base_accepts_scoped_change_without_touching_unrelated() {
        let change = change_set("v1");
        let all = vec!["roof-1".to_string(), "unrelated-tower".to_string()];
        let app = apply_component_change_with_context("v1", &all, &change);
        assert_eq!(app.outcome, ChangeOutcome::Accepted);
        assert_eq!(app.affected_components.len(), 2);
        assert_eq!(
            app.unchanged_components,
            vec!["unrelated-tower".to_string()]
        );
        assert!(app.resolved_version.is_some());
        assert_eq!(app.author.as_deref(), Some("architect-1"));

        let mut registry = ChangeSetRegistry::default();
        let applied = registry.apply("v1", &all, &change);
        assert_eq!(applied.outcome, ChangeOutcome::Accepted);
        assert_eq!(registry.applied.len(), 1);
        assert!(registry.conflicts.is_empty());
    }

    #[test]
    fn invalid_change_set_is_rejected() {
        let mut change = change_set("v1");
        change.added.clear();
        change.changed.clear();
        change.removed.clear();
        assert_eq!(
            apply_component_change("v1", &change).0,
            ChangeOutcome::InvalidChangeSet
        );
        let mut duplicate = change_set("v1");
        duplicate.changed = vec!["room-A".into()];
        assert_eq!(
            apply_component_change("v1", &duplicate).0,
            ChangeOutcome::InvalidChangeSet
        );
    }

    #[test]
    fn design_packages_with_same_content_share_identity_except_timestamp() {
        let a = build();
        let mut b = build();
        // creation_timestamp is part of package content, so regenerate with a
        // fixed timestamp projection via content digest over identical JSON
        // fields. The canonical geometry + manifest digests still match.
        assert_eq!(a.geometry_digest, b.geometry_digest);
        assert_eq!(a.processing_manifest_digest, b.processing_manifest_digest);
        assert_eq!(a.source_artifact_digest, b.source_artifact_digest);
        assert_eq!(package_content_digest(&a).len(), 64);
        b.accuracy_input = None;
        assert_eq!(a.asset_kind.as_deref(), Some("canonical_measurement"));
        assert!(a.evidence_support_map.is_some());
    }
}
