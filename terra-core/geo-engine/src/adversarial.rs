//! Adversarial validation checks for reconstruction packages (Chapter 11
//! §11.9, RFC-015 amendment).
//!
//! These checks are deliberately conservative and non-destructive: they report
//! blocking findings for spoofed provenance, conflated digests, presentation
//! assets posing as measurements, model-reported uncertainty presented as
//! physical truth, and support-map gaps hidden behind a validation state. They
//! never alter geometry or average conflicting values.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::component_package::{
    ComponentPackage, ConformanceError, ValidationState, validate_support_map,
    validate_with_geometry,
};
use crate::tolerance::{evaluate_package_tolerance, resolve_tolerance_profile};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AdversarialFinding {
    pub code: String,
    pub severity: String,
    pub detail: String,
    pub blocking: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdversarialReport {
    pub passed: bool,
    pub findings: Vec<AdversarialFinding>,
}

fn finding(code: &str, detail: impl Into<String>, blocking: bool) -> AdversarialFinding {
    AdversarialFinding {
        code: code.to_string(),
        severity: if blocking { "blocking" } else { "warning" }.to_string(),
        detail: detail.into(),
        blocking,
    }
}

fn code_for_error(err: &ConformanceError) -> &'static str {
    match err {
        ConformanceError::DigestIntegrity => "geometry_digest_mismatch",
        ConformanceError::CrsInvalid(_) => "crs_invalid",
        ConformanceError::ElevationRefInvalid(_) => "elevation_ref_invalid",
        ConformanceError::VerticalUnitsInvalid(_) => "vertical_units_invalid",
        ConformanceError::BoundingVolumeInconsistent => "bounding_volume_inconsistent",
        ConformanceError::ProvenanceIncomplete => "provenance_incomplete",
        ConformanceError::PrivacyInvalid => "privacy_invalid",
        ConformanceError::AccuracyInvalid(_) => "accuracy_claim_unsupported",
        ConformanceError::EvidenceSupportMapInvalid
        | ConformanceError::EvidenceSupportMapEntryInvalid
        | ConformanceError::EvidenceSupportMapEmpty
        | ConformanceError::SupportMapInvalid(_) => "evidence_support_map_invalid",
        ConformanceError::DigestConflation => "digest_conflation",
        ConformanceError::InvalidProvenance(_) => "invalid_provenance",
        ConformanceError::PresentationAsMeasurement => "presentation_asset_as_measurement",
        ConformanceError::ValidationStateInvalid(_) => "validation_state_invalid",
        ConformanceError::ProcessingManifestInvalid(_) => "processing_manifest_invalid",
    }
}

/// Run adversarial checks against a package (optionally with its geometry
/// document). Returns blocking findings for any attempt to claim trust that the
/// package's evidence does not support.
pub fn run_adversarial_checks(pkg: &ComponentPackage, geometry: Option<&str>) -> AdversarialReport {
    let mut findings = Vec::new();

    if let Err(err) = validate_with_geometry(pkg, geometry) {
        let code = err
            .downcast_ref::<ConformanceError>()
            .map(code_for_error)
            .unwrap_or("conformance_error");
        findings.push(finding(code, err.to_string(), true));
    }

    // Digest identity conflation across the three identities.
    let source = pkg
        .source_artifact_digest
        .as_deref()
        .filter(|s| !s.is_empty());
    let manifest = pkg
        .processing_manifest_digest
        .as_deref()
        .filter(|s| !s.is_empty());
    if ((source.is_some() && source == Some(pkg.geometry_digest.as_str()))
        || (manifest.is_some() && manifest == Some(pkg.geometry_digest.as_str()))
        || (source.is_some() && source == manifest))
        && !findings.iter().any(|f| f.code == "digest_conflation")
    {
        findings.push(finding(
            "digest_conflation",
            "source artifact, canonical geometry, and processing manifest digests must remain distinct",
            true,
        ));
    }

    let state = ValidationState::parse(&pkg.validation_state).ok();
    let non_pending = matches!(
        state,
        Some(ValidationState::TechnicallyValid | ValidationState::IndependentlyValid)
    );

    // Human-authored/unknown provenance is not physical verification.
    if matches!(
        pkg.provenance_classification.as_str(),
        "human_authored" | "unknown"
    ) && non_pending
    {
        findings.push(finding(
            "unverified_provenance_claimed_valid",
            format!(
                "provenance '{}' cannot claim validation_state '{}' without physical evidence",
                pkg.provenance_classification, pkg.validation_state
            ),
            true,
        ));
    }

    // Presentation-only assets cannot inherit measurement validation.
    if let Some(kind) = pkg.asset_kind.as_deref()
        && matches!(
            kind,
            "presentation_only" | "splat" | "neural_field" | "lod_visual" | "textures"
        )
        && non_pending
        && !findings
            .iter()
            .any(|f| f.code == "presentation_asset_as_measurement")
    {
        findings.push(finding(
            "presentation_asset_as_measurement",
            format!(
                "presentation-only asset_kind '{kind}' cannot inherit validation_state '{}'",
                pkg.validation_state
            ),
            true,
        ));
    }

    // Numeric accuracy claim without independently validated checkpoints.
    if pkg.accuracy.is_some() {
        let valid = pkg.accuracy_input.is_some()
            && crate::component_package::assess_package_accuracy(pkg)
                .ok()
                .flatten()
                .is_some_and(|assessment| assessment.absolute.independently_validated);
        if !valid {
            findings.push(finding(
                "accuracy_claim_without_independent_validation",
                "numeric accuracy claim lacks independently validated checkpoints/control",
                true,
            ));
        }
    }

    // Support map structure, duplicates, and hidden gaps.
    if let Some(map) = &pkg.evidence_support_map {
        if let Err(err) = validate_support_map(map)
            && !findings
                .iter()
                .any(|f| f.code == "evidence_support_map_invalid")
            && !findings
                .iter()
                .any(|f| f.code == "evidence_support_map_empty")
        {
            findings.push(finding(
                "evidence_support_map_invalid",
                err.to_string(),
                true,
            ));
        }
        let entries: &[Value] = match map {
            Value::Array(arr) => arr.as_slice(),
            Value::Object(obj) => obj
                .get("regions")
                .and_then(Value::as_array)
                .map(|a| a.as_slice())
                .unwrap_or(&[]),
            _ => &[],
        };
        let mut seen = std::collections::HashSet::new();
        let mut duplicates = Vec::new();
        for entry in entries {
            if let Some(region_id) = entry.get("region_id").and_then(Value::as_str)
                && !seen.insert(region_id.to_string())
            {
                duplicates.push(region_id.to_string());
            }
        }
        if !duplicates.is_empty() {
            findings.push(finding(
                "duplicate_support_region",
                format!(
                    "support map declares duplicate region ids: {}",
                    duplicates.join(", ")
                ),
                true,
            ));
        }

        if non_pending {
            for entry in entries {
                let region_id = entry
                    .get("region_id")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown");
                let provenance = entry
                    .get("provenance_class")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown");
                let status = entry
                    .get("uncertainty")
                    .and_then(|u| u.get("status"))
                    .and_then(Value::as_str)
                    .unwrap_or("unavailable");
                if provenance == "unknown"
                    || matches!(status, "unavailable" | "not_estimated" | "model_reported")
                {
                    findings.push(finding(
                        "support_gap_hidden_by_validation_state",
                        format!(
                            "region '{region_id}' (provenance={provenance}, uncertainty_status={status}) cannot support validation_state '{}'",
                            pkg.validation_state
                        ),
                        true,
                    ));
                }
            }
        }
    }

    // Tolerance profile existence and compliance when a measurement validation
    // state is claimed.
    if let Some(profile_ref) = pkg.tolerance_profile_ref.as_deref() {
        if resolve_tolerance_profile(profile_ref).is_none() {
            findings.push(finding(
                "unknown_tolerance_profile",
                format!("tolerance profile '{profile_ref}' is not registered"),
                true,
            ));
        } else if non_pending
            && let Ok(evaluation) = evaluate_package_tolerance(pkg, Some(profile_ref))
            && !evaluation.compliant
        {
            findings.push(finding(
                "tolerance_profile_not_satisfied",
                evaluation.blocking.join("; "),
                true,
            ));
        }
    }

    let passed = !findings.iter().any(|f| f.blocking);
    AdversarialReport { passed, findings }
}

/// Convenience: return `Err` if any blocking adversarial finding exists.
pub fn ensure_passes_adversarial_checks(
    pkg: &ComponentPackage,
    geometry: Option<&str>,
) -> Result<AdversarialReport, String> {
    let report = run_adversarial_checks(pkg, geometry);
    if report.passed {
        Ok(report)
    } else {
        let blocking: Vec<String> = report
            .findings
            .iter()
            .filter(|f| f.blocking)
            .map(|f| format!("{}: {}", f.code, f.detail))
            .collect();
        Err(blocking.join("; "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::canonical3d::geometry_digest_hex;
    use crate::component_package::BoundingVolume;
    use serde_json::json;

    const GEOM: &str = r#"{"crs":"EPSG:4326","elevation_ref":"EGM2008","vertical_units":"m","precision":6,"type":"Polygon","coordinates":[[[8.5,47.4,400.0],[8.6,47.4,400.0],[8.6,47.5,400.0],[8.5,47.5,400.0],[8.5,47.4,400.0]]]}"#;

    fn pkg() -> ComponentPackage {
        let digest = geometry_digest_hex(GEOM).unwrap();
        ComponentPackage {
            component_id: "adv-1".into(),
            physical_entity_id: "parcel-1".into(),
            parent_id: None,
            related_ids: None,
            component_type: "roof".into(),
            geometry_artifact: "https://example.test/roof.geojson".into(),
            format: "application/geo+json".into(),
            format_version: "1.0".into(),
            geometry_digest: digest.clone(),
            digest_algorithm_version: "terra-geom".into(),
            crs: "EPSG:4326".into(),
            elevation_ref: "EGM2008".into(),
            vertical_units: "m".into(),
            local_frame: None,
            global_transform: None,
            bounding_volume: BoundingVolume {
                min: vec![8.4, 47.3, 399.0],
                max: vec![8.7, 47.6, 401.0],
            },
            spatial_extent: serde_json::from_str(GEOM).unwrap(),
            resolution: 0.02,
            lod: 0,
            source_evidence_refs: vec!["ev-1".into()],
            reconstruction_engine_id: "engine".into(),
            reconstruction_engine_version: "1.0".into(),
            processing_configuration: None,
            creation_timestamp: "2026-12-27T00:00:00Z".into(),
            resource_usage_receipt: None,
            accuracy: None,
            uncertainty: None,
            coverage: None,
            confidence: Some(0.9),
            provenance_classification: "reconstructed".into(),
            dependencies: None,
            overlap_ids: None,
            privacy_classification: "public".into(),
            access_policy: json!({ "read": "public" }),
            validation_state: "pending".into(),
            version_lineage: json!({}),
            evidence_support_map: Some(json!({
                "regions": [{
                    "region_id": "roof-plane-1",
                    "provenance_class": "reconstructed",
                    "source_evidence_ids": ["ev-1"],
                    "uncertainty": {
                        "method": "photogrammetry-rms",
                        "status": "estimated",
                        "value": 0.05,
                        "units": "m"
                    }
                }]
            })),
            source_artifact_digest: None,
            processing_manifest_digest: None,
            asset_kind: Some("canonical_measurement".into()),
            tolerance_profile_ref: Some("measurement/standard-v1".into()),
            accuracy_input: None,
        }
    }

    #[test]
    fn clean_package_passes_adversarial_checks() {
        let report = run_adversarial_checks(&pkg(), Some(GEOM));
        assert!(report.passed, "{:?}", report.findings);
    }

    #[test]
    fn tampered_geometry_is_detected() {
        let mut p = pkg();
        p.geometry_digest = "0".repeat(64);
        let report = run_adversarial_checks(&p, Some(GEOM));
        assert!(!report.passed);
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.code == "geometry_digest_mismatch")
        );
    }

    #[test]
    fn presentation_only_cannot_claim_measurement_validation() {
        let mut p = pkg();
        p.asset_kind = Some("splat".into());
        p.validation_state = "technically_valid".into();
        let report = run_adversarial_checks(&p, Some(GEOM));
        assert!(!report.passed);
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.code == "presentation_asset_as_measurement")
        );
    }

    #[test]
    fn conflated_digests_are_detected() {
        let mut p = pkg();
        p.source_artifact_digest = Some(p.geometry_digest.clone());
        p.processing_manifest_digest = Some(p.geometry_digest.clone());
        let report = run_adversarial_checks(&p, Some(GEOM));
        assert!(!report.passed);
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.code == "digest_conflation")
        );
    }

    #[test]
    fn model_reported_support_gap_cannot_hide_behind_validation_state() {
        let mut p = pkg();
        p.validation_state = "technically_valid".into();
        p.evidence_support_map = Some(json!({
            "regions": [{
                "region_id": "facade-1",
                "provenance_class": "reconstructed",
                "source_evidence_ids": ["ev-1"],
                "uncertainty": {
                    "method": "model-confidence",
                    "status": "model_reported",
                    "value": 0.01,
                    "units": "m",
                    "source": "model"
                }
            }]
        }));
        let report = run_adversarial_checks(&p, Some(GEOM));
        assert!(!report.passed);
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.code == "support_gap_hidden_by_validation_state")
        );
    }

    #[test]
    fn duplicate_regions_are_rejected() {
        let mut p = pkg();
        let region = json!({
            "region_id": "dup",
            "provenance_class": "reconstructed",
            "source_evidence_ids": ["ev-1"],
            "uncertainty": {
                "method": "photogrammetry-rms",
                "status": "estimated",
                "value": 0.05,
                "units": "m"
            }
        });
        p.evidence_support_map = Some(json!({ "regions": [region.clone(), region] }));
        let report = run_adversarial_checks(&p, Some(GEOM));
        assert!(!report.passed);
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.code == "duplicate_support_region")
        );
    }

    #[test]
    fn human_authored_cannot_claim_independent_validity() {
        let mut p = pkg();
        p.provenance_classification = "human_authored".into();
        p.tolerance_profile_ref = Some("design-only/v1".into());
        p.validation_state = "independently_valid".into();
        p.evidence_support_map = Some(json!({
            "regions": [{
                "region_id": "design-1",
                "provenance_class": "human_authored",
                "source_evidence_ids": ["cad-source"],
                "uncertainty": {
                    "method": "design-only",
                    "status": "not_estimated"
                }
            }]
        }));
        let report = run_adversarial_checks(&p, Some(GEOM));
        assert!(!report.passed);
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.code == "unverified_provenance_claimed_valid")
        );
    }
}
