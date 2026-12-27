//! # Terra Geo SDK (`terra-geo`)
//!
//! The Terra SDK core for spatial data structures, geometry digests,
//! component-package conformance, signed manifests, and quadtree discovery.
//!
//! ## SDK identity
//! - Name: `terra-geo`
//! - Version: `0.1.0`
//! - Protocol schemas implemented:
//!   - RFC-015 (Spatial Component Package)
//!   - terra-geom (3D geometry digest)
//!   - `terra.manifest/v1` (signed content-addressed manifests)
//! - Module capabilities:
//!   - `canonical3d`: geometry canonicalization + digest (terra-geom)
//!   - `component_package`: RFC-015 Spatial Component Package + conformance
//!     validator (`validate`, `validate_with_geometry`), evidence support map,
//!     three distinct digest identities, processing manifest, validation-state
//!     transitions, content-addressed package identity
//!   - `cad_bim`: human-authored CAD/BIM ingestion, conversion-loss manifest,
//!     scoped component change sets, stale-base conflict preservation
//!   - `compute_market`: cost-aware provider offers, eligibility filters,
//!     budget ceiling, quote/receipt identity, dedup, incremental recompute,
//!     benchmark cost per accepted result
//!   - `tolerance`: reference tolerance profiles + validation-state predicates
//!   - `capture_tasking`: uncertainty-to-capture task planning from support maps
//!   - `adversarial`: adversarial validation checks (spoofing, digest
//!     conflation, presentation-as-measurement, hidden support gaps)
//!   - `manifest`: content-addressed signed manifests
//!     (`ContentAddress`, `ManifestPayload`, `SignedManifest`)
//!   - `spatial_index`: quadtree global-discovery partitions (ADR-020)
//!   - `access` / `graph` / `osm` / `poi` / `reach`: spatial access, road graph,
//!     OSM data, POIs, reachability
//! - Security assumptions: content-addressed artifact storage (SHA-256),
//!   Ed25519 domain-separated signatures, digest integrity verified before trust
//! - Upgrade/migration: schema versions are additive; digest algorithm versions
//!   are declared per-artifact (`digest_algorithm_version`) and never silently
//!   changed
//!
//! This crate is the official reference implementation of the Terra SDK
//! (directive §3 / §12). Modules communicate through documented, stable,
//! versioned interfaces. A change to one module does not force every other
//! module or application to upgrade.

pub mod access;
pub mod adversarial;
pub mod cad_bim;
pub mod canonical3d;
pub mod capture_tasking;
pub mod component_package;
pub mod compute_market;
pub mod graph;
pub mod manifest;
pub mod osm;
pub mod poi;
pub mod reach;
pub mod reconstruct;
pub mod reconstruction_accuracy;
pub mod spatial_index;
pub mod tolerance;

pub use access::{AccessPoint, nearest_road_access, road_access_along_boundary};
pub use adversarial::{
    AdversarialFinding, AdversarialReport, ensure_passes_adversarial_checks, run_adversarial_checks,
};
pub use cad_bim::{
    CadSourceSubmission, ChangeApplication, ChangeOutcome, ChangeSetRegistry, ComponentChangeSet,
    PreservedConflict, SemanticRelationship, apply_component_change,
    apply_component_change_with_context, authored_geometry_provenance, build_cad_package,
    compute_source_artifact_digest, source_digest,
};
pub use canonical3d::{
    GEOMETRY_DIGEST_DOMAIN, canonicalize as canonicalize_geometry, geometry_digest,
    geometry_digest_hex,
};
pub use capture_tasking::{CaptureTask, plan_capture_tasks, plan_package_capture_tasks};
pub use component_package::{
    ComponentPackage, ConformanceError, ProcessingManifest,
    ValidationState as ComponentValidationState, canonical_json_string, package_content_digest,
    processing_manifest_digest, validate, validate_processing_manifest, validate_state_transition,
    validate_support_map, validate_with_geometry,
};
pub use compute_market::{
    BenchmarkReport, DedupCache, Outcome as ComputeOutcome, ProviderOffer, ReconstructionTask,
    ResourceQuote, ResourceReceipt, ResourceUsage, SelectionResult, TaskBudget, TaskRequirements,
    authorize_budget_update, dedup_key, finalize_benchmark, finalize_receipt, incremental_scope,
    recompute_affected, select_offer, select_task_offer,
};
pub use graph::{RoadGraph, RoadSegment, build_graph};
pub use manifest::{
    CONTENT_ADDRESS_PREFIX, ContentAddress, MANIFEST_SCHEMA, MANIFEST_SIGNATURE_DOMAIN, MAX_LOD,
    ManifestError, ManifestObject, ManifestPayload, SignedManifest, ValidationState,
};
pub use osm::{BuildingFootprint, OsmData, Poi, RoadWay, read_osm_pbf};
pub use poi::{pois_near, pois_within};
pub use reach::{
    FLAG_ROAD_ACCESS, NetworkGraph, ROAD_ACCESS_THRESHOLD_M, ReachabilityReport, Route,
    access_digest, analyze, encode_metrics, is_sealed_highway, route_between,
};
pub use reconstruct::{
    ENGINE_ID as RECONSTRUCTION_ENGINE_ID, ENGINE_VERSION as RECONSTRUCTION_ENGINE_VERSION,
    ReconstructionOutput, ReconstructionRequest, ReconstructionSummary, reconstruct,
};
pub use reconstruction_accuracy::{
    AccuracyAssessment, AccuracyGrade, AccuracyPolicyError, ControlDistribution, ControlPointType,
    IndependentCheckpoint, ProcessingQuality, ReconstructionAccuracyInput,
    ReconstructionCaptureMethod, ReconstructionControlPoint, assess_reconstruction_accuracy,
    control_distribution,
};
pub use sdk_meta::{
    sdk_capabilities, sdk_name, sdk_schemas, sdk_security_assumptions, sdk_upgrade_migration,
    sdk_version,
};
pub use spatial_index::{
    GeoBounds, MAX_COVERAGE_CELLS, MAX_LEVEL, QuadCell, SpatialIndexError, covering_cells,
};
pub use tolerance::{
    RegionToleranceResult, ToleranceEvaluation, ToleranceProfile, evaluate_package_tolerance,
    evaluate_support_map, predicate_allows_transition, resolve_tolerance_profile,
    tolerance_profiles,
};

// ---------------------------------------------------------------------------
// SDK metadata (directive §3 / §12): declares the SDK identity, capabilities,
// schema versions, dependencies, security assumptions, and upgrade behavior so
// the SDK is an explicit, versioned standard rather than an implicit crate.
// ---------------------------------------------------------------------------
pub mod sdk_meta {
    //! Metadata describing the `terra-geo` SDK standard.

    /// SDK crate name.
    pub fn sdk_name() -> &'static str {
        "terra-geo"
    }
    /// SDK crate version (semver).
    pub fn sdk_version() -> &'static str {
        env!("CARGO_PKG_VERSION")
    }

    /// Capabilities exposed by this SDK module.
    pub fn sdk_capabilities() -> &'static [&'static str] {
        &[
            "geometry-digest: terra-geom (3D)",
            "component-package-conformance: RFC-015 Spatial Component Package",
            "signed-manifest: terra.manifest/v1 (ContentAddress, ManifestPayload, SignedManifest)",
            "quadtree-discovery: ADR-020 global-discovery cells (q/level/x/y)",
            "spatial-access: nearest-road access, road graph, OSM data, POIs, reachability",
            "automated-reconstruction: deterministic footprint/hull -> 3D RFC-015 component package",
            "reconstruction-accuracy: separate resolution/relative/absolute/uncertainty policy assessment",
            "reconstruction-amendment: evidence support map, three digests, processing manifest, validation-state predicates, content-addressed package identity",
            "cad-bim-ingestion: human-authored source digest, conversion-loss manifest, design-only pending package, scoped change sets with stale-base conflict preservation",
            "compute-market: provider offers by capability/privacy/acceptance, budget ceiling, quote/receipt identity, processing-key dedup, incremental recompute, benchmark cost per accepted result",
            "tolerance-profiles: reference profiles and validation-state transition predicates (design-only, coarse/standard/survey measurement)",
            "capture-tasking: uncertainty-to-capture task planning from region-level support maps",
            "adversarial-validation: spoofed provenance, digest conflation, presentation-as-measurement and hidden support-gap findings",
        ]
    }

    /// Protocol schemas implemented by this SDK. No feature-version suffixes:
    /// a schema is either the current one or explicitly labelled legacy.
    pub fn sdk_schemas() -> &'static [&'static str] {
        &[
            "RFC-015 Spatial Component Package",
            "terra-geom geometry digest",
            "terra.manifest/v1 signed manifest",
        ]
    }

    /// Direct crate dependencies.
    pub fn sdk_dependencies() -> &'static [(&'static str, &'static str)] {
        &[
            ("geo", "0.29"),
            ("geo-types", "0.7"),
            ("serde", "1"),
            ("serde_json", "1"),
            ("anyhow", "1"),
            ("ed25519-dalek", "2"),
            ("osmpbf", "0.3"),
            ("sha2", "0.10"),
            ("thiserror", "1"),
        ]
    }

    /// Security assumptions made by this SDK.
    pub fn sdk_security_assumptions() -> &'static [&'static str] {
        &[
            "Artifact storage is content-addressed (SHA-256); integrity is verified by digest, never trusted by path.",
            "Manifests are Ed25519 domain-separated signed; a signature is verified before trust.",
            "Digest integrity (rule 1 of RFC-015) is verified against geometry bytes before a component is accepted.",
        ]
    }

    /// Upgrade / migration behavior.
    pub fn sdk_upgrade_migration() -> &'static str {
        "Schema versions are additive and never silently changed. Digest algorithm \
         versions are declared per-artifact (`digest_algorithm_version`) so old \
         versions remain verifiable. A change to one SDK module does not force any \
         other module or application to upgrade (directive §4)."
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn sdk_metadata_is_well_formed() {
            assert!(!sdk_name().is_empty());
            assert!(!sdk_version().is_empty());
            assert!(!sdk_capabilities().is_empty());
            assert!(!sdk_schemas().is_empty());
            assert!(!sdk_security_assumptions().is_empty());
            assert!(!sdk_upgrade_migration().is_empty());
            for name in sdk_schemas() {
                assert!(!name.is_empty());
            }
            // The component-package conformance capability is present (RFC-015).
            assert!(
                sdk_capabilities()
                    .iter()
                    .any(|c| c.contains("component-package-conformance"))
            );
            // terra-geom geometry digest is declared.
            assert!(sdk_schemas().contains(&"terra-geom geometry digest"));
            for needle in [
                "reconstruction-amendment",
                "cad-bim-ingestion",
                "compute-market",
                "tolerance-profiles",
                "capture-tasking",
                "adversarial-validation",
            ] {
                assert!(
                    sdk_capabilities().iter().any(|c| c.contains(needle)),
                    "missing SDK capability {needle}"
                );
            }
        }
    }
}
