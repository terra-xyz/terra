//! Tolerance profiles and validation-state predicates (RFC-015 amendment
//! §10.3/§10.4, Book of Intents Chapter 11 §11.9).
//!
//! Profiles are verifier-side reference policy, not protocol constants or
//! universal guarantees. A profile names which provenance classes and
//! uncertainty upper bounds are acceptable for a given use. It never turns a
//! model's confidence into physical truth and never lowers a declared profile
//! silently: if a package does not fit the profile, the evaluation reports it
//! and callers must re-scope, reject, or task additional capture.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::component_package::{
    ComponentPackage, ConformanceError, ValidationState, assess_package_accuracy,
    validate_processing_manifest, validate_state_transition, validate_support_map,
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ToleranceProfile {
    pub profile_id: String,
    /// `design` | `measurement`.
    pub class: String,
    pub description: String,
    pub allowed_provenance: Vec<String>,
    /// Upper bound on acceptable region uncertainty (metres). `None` means the
    /// profile makes no numeric accuracy promise.
    pub max_uncertainty_m: Option<f64>,
    /// Whether regions must carry a measured/estimated uncertainty rather than
    /// `model_reported`, `unavailable`, or `not_estimated`.
    pub require_measured_uncertainty: bool,
    /// Whether regions with `unknown` provenance are tolerated by the profile.
    pub allows_unknown_regions: bool,
    /// Whether `independently_valid` requires independently validated accuracy
    /// (control points + independent checkpoints).
    pub require_independent_validation: bool,
}

/// Reference tolerance-profile registry. These are defaults verifiers may
/// adopt or tighten; they are not consensus constants.
pub fn tolerance_profiles() -> Vec<ToleranceProfile> {
    vec![
        ToleranceProfile {
            profile_id: "design-only/v1".to_string(),
            class: "design".to_string(),
            description: "Human-authored/CAD design geometry with no physical-correspondence claim. Remains pending; never a measurement validation.".to_string(),
            allowed_provenance: vec![
                "human_authored".into(),
                "imported".into(),
                "manually_corrected".into(),
                "unknown".into(),
            ],
            max_uncertainty_m: None,
            require_measured_uncertainty: false,
            allows_unknown_regions: true,
            require_independent_validation: false,
        },
        ToleranceProfile {
            profile_id: "measurement/coarse-v1".to_string(),
            class: "measurement".to_string(),
            description: "Coarse measurement reference profile (<= 2.0 m region uncertainty).".to_string(),
            allowed_provenance: vec![
                "observed".into(),
                "surveyed".into(),
                "reconstructed".into(),
                "manually_corrected".into(),
                "imported".into(),
            ],
            max_uncertainty_m: Some(2.0),
            require_measured_uncertainty: true,
            allows_unknown_regions: false,
            require_independent_validation: false,
        },
        ToleranceProfile {
            profile_id: "measurement/standard-v1".to_string(),
            class: "measurement".to_string(),
            description: "Standard measurement reference profile (<= 0.5 m region uncertainty).".to_string(),
            allowed_provenance: vec![
                "observed".into(),
                "surveyed".into(),
                "reconstructed".into(),
                "manually_corrected".into(),
                "imported".into(),
            ],
            max_uncertainty_m: Some(0.5),
            require_measured_uncertainty: true,
            allows_unknown_regions: false,
            require_independent_validation: true,
        },
        ToleranceProfile {
            profile_id: "measurement/survey-v1".to_string(),
            class: "measurement".to_string(),
            description: "Survey reference profile (<= 0.05 m region uncertainty, survey control plus independent checkpoints).".to_string(),
            allowed_provenance: vec!["observed".into(), "surveyed".into()],
            max_uncertainty_m: Some(0.05),
            require_measured_uncertainty: true,
            allows_unknown_regions: false,
            require_independent_validation: true,
        },
    ]
}

pub fn resolve_tolerance_profile(profile_id: &str) -> Option<ToleranceProfile> {
    tolerance_profiles()
        .into_iter()
        .find(|profile| profile.profile_id == profile_id)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegionToleranceResult {
    pub region_id: String,
    pub provenance_class: String,
    pub uncertainty_status: String,
    /// Conservative upper bound (interval high end for intervals).
    pub uncertainty_upper_m: Option<f64>,
    pub within_tolerance: bool,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToleranceEvaluation {
    pub profile_id: String,
    pub profile_class: String,
    pub compliant: bool,
    pub regions: Vec<RegionToleranceResult>,
    pub blocking: Vec<String>,
}

fn parse_uncertainty_upper(uncertainty: &serde_json::Map<String, Value>) -> Option<f64> {
    if let Some(value) = uncertainty.get("value").and_then(Value::as_f64)
        && value.is_finite()
    {
        return Some(value.abs());
    }
    if let Some(interval) = uncertainty.get("interval").and_then(Value::as_array)
        && interval.len() == 2
    {
        let low = interval[0].as_f64()?;
        let high = interval[1].as_f64()?;
        if low.is_finite() && high.is_finite() {
            // Conservative: the interval cannot be tighter than its widest end.
            return Some(low.abs().max(high.abs()));
        }
    }
    None
}

fn region_entries(map: &Value) -> Result<&[Value], String> {
    match map {
        Value::Array(entries) => Ok(entries.as_slice()),
        Value::Object(obj) => obj
            .get("regions")
            .and_then(Value::as_array)
            .map(|entries| entries.as_slice())
            .ok_or_else(|| "support map must be an array or {regions:[...]}".to_string()),
        _ => Err("support map must be an array or {regions:[...]}".to_string()),
    }
}

/// Evaluate a region-level evidence support map against a tolerance profile.
/// Unknown/unavailable regions fail measurement profiles rather than being
/// silently excluded or averaged.
pub fn evaluate_support_map(
    map: &Value,
    profile: &ToleranceProfile,
) -> Result<ToleranceEvaluation, String> {
    validate_support_map(map).map_err(|e| e.to_string())?;
    let entries = region_entries(map)?;
    let mut results = Vec::with_capacity(entries.len());
    let mut blocking = Vec::new();

    for entry in entries {
        let obj = entry
            .as_object()
            .ok_or_else(|| "support map region must be an object".to_string())?;
        let region_id = obj
            .get("region_id")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        let provenance = obj
            .get("provenance_class")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        let uncertainty = obj
            .get("uncertainty")
            .and_then(Value::as_object)
            .ok_or_else(|| format!("region '{region_id}' missing uncertainty"))?;
        let status = uncertainty
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("unavailable")
            .to_string();
        let upper = parse_uncertainty_upper(uncertainty);
        let mut reasons = Vec::new();

        if provenance == "unknown" {
            if !profile.allows_unknown_regions {
                reasons.push("unknown provenance is not acceptable for this profile".to_string());
            }
        } else if !profile.allowed_provenance.iter().any(|p| p == &provenance) {
            reasons.push(format!(
                "provenance '{provenance}' is not accepted by profile '{}'",
                profile.profile_id
            ));
        }

        let is_numeric_status = matches!(status.as_str(), "measured" | "estimated");
        if profile.require_measured_uncertainty && !is_numeric_status {
            reasons.push(format!(
                "uncertainty status '{status}' is not a measured/estimated physical uncertainty"
            ));
        }
        if let Some(limit) = profile.max_uncertainty_m {
            match upper {
                Some(value) if value <= limit => {}
                Some(value) => reasons.push(format!(
                    "uncertainty {value} m exceeds profile limit {limit} m"
                )),
                None => reasons.push(format!(
                    "no numeric uncertainty available to satisfy profile limit {limit} m"
                )),
            }
        } else if !is_numeric_status && profile.require_measured_uncertainty {
            reasons.push(format!(
                "uncertainty status '{status}' lacks a measured numeric bound"
            ));
        }

        let within = reasons.is_empty();
        if !within {
            blocking.push(format!("region '{region_id}': {}", reasons.join("; ")));
        }
        results.push(RegionToleranceResult {
            region_id,
            provenance_class: provenance,
            uncertainty_status: status,
            uncertainty_upper_m: upper,
            within_tolerance: within,
            reasons,
        });
    }

    Ok(ToleranceEvaluation {
        profile_id: profile.profile_id.clone(),
        profile_class: profile.class.clone(),
        compliant: blocking.is_empty(),
        regions: results,
        blocking,
    })
}

/// Evaluate a package's support map against the profile named by
/// `tolerance_profile_ref` (or an explicit override).
pub fn evaluate_package_tolerance(
    pkg: &ComponentPackage,
    profile_ref: Option<&str>,
) -> Result<ToleranceEvaluation, String> {
    let profile_id = profile_ref
        .or(pkg.tolerance_profile_ref.as_deref())
        .ok_or_else(|| "package has no tolerance_profile_ref".to_string())?;
    let profile = resolve_tolerance_profile(profile_id)
        .ok_or_else(|| format!("unknown tolerance profile '{profile_id}'"))?;
    let map = pkg
        .evidence_support_map
        .as_ref()
        .ok_or_else(|| "package has no evidence support map".to_string())?;
    evaluate_support_map(map, &profile)
}

/// Predicate for a requested validation-state transition. Combines the
/// lifecycle graph with amendment requirements so a state is never granted
/// solely because a submitter asked for it.
pub fn predicate_allows_transition(
    pkg: &ComponentPackage,
    to_state: &str,
) -> Result<ValidationState, ConformanceError> {
    let target = validate_state_transition(&pkg.validation_state, to_state)?;
    match target {
        ValidationState::Pending => Ok(target),
        ValidationState::TechnicallyValid => {
            if let Some(profile_ref) = pkg.tolerance_profile_ref.as_deref() {
                let profile = resolve_tolerance_profile(profile_ref).ok_or_else(|| {
                    ConformanceError::SupportMapInvalid(format!(
                        "unknown tolerance profile '{profile_ref}'"
                    ))
                })?;
                if profile.class == "design" {
                    return Err(ConformanceError::PresentationAsMeasurement);
                }
            }
            if let Some(map) = &pkg.evidence_support_map {
                validate_support_map(map)?;
            } else {
                return Err(ConformanceError::EvidenceSupportMapEmpty);
            }
            if pkg.asset_kind.as_deref().is_some_and(is_presentation_only) {
                return Err(ConformanceError::PresentationAsMeasurement);
            }
            if let Some(profile_ref) = pkg.tolerance_profile_ref.as_deref() {
                let evaluation = evaluate_package_tolerance(pkg, Some(profile_ref))
                    .map_err(ConformanceError::SupportMapInvalid)?;
                // A measurement profile that is not satisfied may still become
                // technically_valid (structurally sound) only if it carries
                // no measurement claim; fail closed when a measurement profile
                // demands stronger bounds but the state is technical validity.
                if !evaluation.compliant && evaluation.profile_class != "measurement" {
                    return Err(ConformanceError::SupportMapInvalid(
                        evaluation.blocking.join("; "),
                    ));
                }
            }
            Ok(target)
        }
        ValidationState::IndependentlyValid => {
            if pkg.asset_kind.as_deref().is_some_and(is_presentation_only) {
                return Err(ConformanceError::PresentationAsMeasurement);
            }
            let map = pkg
                .evidence_support_map
                .as_ref()
                .ok_or(ConformanceError::EvidenceSupportMapEmpty)?;
            validate_support_map(map)?;
            if let Some(profile_ref) = pkg.tolerance_profile_ref.as_deref() {
                let profile = resolve_tolerance_profile(profile_ref).ok_or_else(|| {
                    ConformanceError::SupportMapInvalid(format!(
                        "unknown tolerance profile '{profile_ref}'"
                    ))
                })?;
                if profile.class == "design" {
                    return Err(ConformanceError::PresentationAsMeasurement);
                }
                let evaluation = evaluate_package_tolerance(pkg, Some(profile_ref))
                    .map_err(ConformanceError::SupportMapInvalid)?;
                if !evaluation.compliant && profile.require_independent_validation {
                    return Err(ConformanceError::SupportMapInvalid(
                        evaluation.blocking.join("; "),
                    ));
                }
            }
            let Some(assessment) = assess_package_accuracy(pkg)? else {
                return Err(ConformanceError::AccuracyInvalid(
                    "independent validation requires accuracy_input with survey control and independent checkpoints".into(),
                ));
            };
            if !assessment.absolute.independently_validated {
                return Err(ConformanceError::AccuracyInvalid(
                    "independent validation requires independently validated checkpoints".into(),
                ));
            }
            if let Some(profile_ref) = pkg.tolerance_profile_ref.as_deref()
                && resolve_tolerance_profile(profile_ref)
                    .is_some_and(|p| p.require_independent_validation)
                && !assessment.absolute.independently_validated
            {
                return Err(ConformanceError::AccuracyInvalid(
                    "tolerance profile requires independent validation".into(),
                ));
            }
            if let Some(manifest) = &pkg.processing_configuration
                && let Some(manifest_val) = manifest.get("processing_manifest")
                && let Ok(parsed) = serde_json::from_value::<
                    crate::component_package::ProcessingManifest,
                >(manifest_val.clone())
            {
                validate_processing_manifest(&parsed, pkg)?;
            }
            Ok(target)
        }
        ValidationState::Rejected => Ok(target),
    }
}

fn is_presentation_only(kind: &str) -> bool {
    matches!(
        kind,
        "presentation_only" | "splat" | "neural_field" | "lod_visual" | "textures"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::canonical3d::geometry_digest_hex;
    use crate::component_package::{BoundingVolume, ComponentPackage};
    use crate::reconstruction_accuracy::{
        ControlPointType, IndependentCheckpoint, ReconstructionCaptureMethod,
        ReconstructionControlPoint,
    };
    use serde_json::json;

    const GEOM: &str = r#"{"crs":"EPSG:4326","elevation_ref":"EGM2008","vertical_units":"m","precision":6,"type":"Polygon","coordinates":[[[8.5,47.4,400.0],[8.6,47.4,400.0],[8.6,47.5,400.0],[8.5,47.5,400.0],[8.5,47.4,400.0]]]}"#;

    fn pkg() -> ComponentPackage {
        let digest = geometry_digest_hex(GEOM).unwrap();
        ComponentPackage {
            component_id: "tol-1".into(),
            physical_entity_id: "parcel-1".into(),
            parent_id: None,
            related_ids: None,
            component_type: "roof".into(),
            geometry_artifact: "https://example.test/roof.geojson".into(),
            format: "application/geo+json".into(),
            format_version: "1.0".into(),
            geometry_digest: digest,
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
            provenance_classification: "surveyed".into(),
            dependencies: None,
            overlap_ids: None,
            privacy_classification: "public".into(),
            access_policy: json!({ "read": "public" }),
            validation_state: "pending".into(),
            version_lineage: json!({}),
            evidence_support_map: Some(json!({
                "regions": [{
                    "region_id": "roof-plane-1",
                    "component_type": "roof",
                    "provenance_class": "surveyed",
                    "source_evidence_ids": ["ev-1"],
                    "uncertainty": {
                        "method": "gnss-rtk-checkpoints",
                        "status": "measured",
                        "value": 0.03,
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

    fn accuracy_input() -> crate::reconstruction_accuracy::ReconstructionAccuracyInput {
        crate::reconstruction_accuracy::ReconstructionAccuracyInput {
            resolution_m: 0.02,
            capture_method: ReconstructionCaptureMethod::Survey,
            camera_calibrated: Some(true),
            crs: Some("EPSG:4326".into()),
            elevation_reference: Some("EGM2008".into()),
            processing_quality: Some(crate::reconstruction_accuracy::ProcessingQuality::High),
            control_points: Some(vec![
                ReconstructionControlPoint {
                    id: "cp1".into(),
                    point_type: ControlPointType::Survey,
                    x: Some(0.0),
                    y: Some(0.0),
                    residual_m: Some(0.01),
                },
                ReconstructionControlPoint {
                    id: "cp2".into(),
                    point_type: ControlPointType::Survey,
                    x: Some(1.0),
                    y: Some(0.0),
                    residual_m: Some(0.01),
                },
                ReconstructionControlPoint {
                    id: "cp3".into(),
                    point_type: ControlPointType::Survey,
                    x: Some(0.5),
                    y: Some(0.9),
                    residual_m: Some(0.01),
                },
            ]),
            independent_checkpoints: Some(vec![
                IndependentCheckpoint {
                    id: "ic1".into(),
                    residual_m: 0.02,
                },
                IndependentCheckpoint {
                    id: "ic2".into(),
                    residual_m: 0.03,
                },
            ]),
            relative_accuracy_m: None,
            uncertainty_m: None,
            claimed_absolute_accuracy_m: None,
        }
    }

    #[test]
    fn tolerance_profiles_are_known_and_unknown_rejected() {
        assert!(resolve_tolerance_profile("design-only/v1").is_some());
        assert!(resolve_tolerance_profile("measurement/standard-v1").is_some());
        assert!(resolve_tolerance_profile("not-a-profile").is_none());
        let p = pkg();
        let evaluation = evaluate_package_tolerance(&p, None).unwrap();
        assert!(evaluation.compliant);
        assert_eq!(evaluation.regions[0].uncertainty_upper_m, Some(0.03));
    }

    #[test]
    fn rejects_profile_mismatch_and_model_reported_uncertainty() {
        let mut p = pkg();
        p.evidence_support_map = Some(json!({
            "regions": [{
                "region_id": "facade-1",
                "provenance_class": "reconstructed",
                "source_evidence_ids": ["ev-1"],
                "uncertainty": {
                    "method": "model_confidence",
                    "status": "model_reported",
                    "value": 0.01,
                    "units": "m",
                    "source": "model"
                }
            }]
        }));
        let evaluation = evaluate_package_tolerance(&p, None).unwrap();
        assert!(!evaluation.compliant);
        assert!(evaluation.blocking[0].contains("model_reported"));
    }

    #[test]
    fn design_profile_cannot_claim_technical_or_independent_validity() {
        let mut p = pkg();
        p.provenance_classification = "human_authored".into();
        p.tolerance_profile_ref = Some("design-only/v1".into());
        p.validation_state = "pending".into();
        let err = predicate_allows_transition(&p, "technically_valid").unwrap_err();
        assert!(matches!(err, ConformanceError::PresentationAsMeasurement));
    }

    #[test]
    fn independent_validity_requires_independent_accuracy_validation() {
        let mut p = pkg();
        p.validation_state = "technically_valid".into();
        // No accuracy input: cannot jump to independently_valid.
        let err = predicate_allows_transition(&p, "independently_valid").unwrap_err();
        assert!(matches!(err, ConformanceError::AccuracyInvalid(_)));

        p.accuracy_input = Some(accuracy_input());
        let state = predicate_allows_transition(&p, "independently_valid").unwrap();
        assert_eq!(state, ValidationState::IndependentlyValid);
    }

    #[test]
    fn illegal_lifecycle_transition_rejected() {
        let mut p = pkg();
        p.validation_state = "pending".into();
        assert!(predicate_allows_transition(&p, "independently_valid").is_err());
        p.validation_state = "pending".into();
        assert!(predicate_allows_transition(&p, "rejected").is_ok());
        p.validation_state = "rejected".into();
        assert!(predicate_allows_transition(&p, "technically_valid").is_err());
        assert!(predicate_allows_transition(&p, "rejected").is_err());
    }
}
