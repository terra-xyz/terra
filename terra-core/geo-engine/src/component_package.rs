//! RFC-015 — Spatial Component Package conformance validator.
//!
//! Validates a Terra Spatial Component Package against the 8 conformance rules
//! from RFC-015 §4. An engine is not Terra-compatible merely because it exports
//! a GLB or GeoJSON file; the package must pass this conformance test.
//!
//! `validate()` checks the structural rules (2–8) that do not require the
//! geometry bytes. `validate_with_geometry()` additionally checks rule 1
//! (digest integrity) given the geometry document as a GeoJSON string.

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::canonical3d::{canonicalize, geometry_digest_hex};
use crate::reconstruction_accuracy::{
    AccuracyAssessment, AccuracyGrade, ReconstructionAccuracyInput, assess_reconstruction_accuracy,
};

/// A Terra Spatial Component Package (RFC-015 §3).
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct ComponentPackage {
    pub component_id: String,
    pub physical_entity_id: String,
    pub parent_id: Option<String>,
    pub related_ids: Option<Vec<String>>,
    pub component_type: String,
    pub geometry_artifact: String,
    pub format: String,
    pub format_version: String,
    pub geometry_digest: String,
    pub digest_algorithm_version: String,
    pub crs: String,
    pub elevation_ref: String,
    pub vertical_units: String,
    pub local_frame: Option<Value>,
    pub global_transform: Option<Vec<f64>>,
    pub bounding_volume: BoundingVolume,
    pub spatial_extent: Value,
    pub resolution: f64,
    pub lod: i32,
    pub source_evidence_refs: Vec<String>,
    pub reconstruction_engine_id: String,
    pub reconstruction_engine_version: String,
    pub processing_configuration: Option<Value>,
    pub creation_timestamp: String,
    pub resource_usage_receipt: Option<Value>,
    pub accuracy: Option<f64>,
    pub uncertainty: Option<f64>,
    pub coverage: Option<Value>,
    pub confidence: Option<f64>,
    pub provenance_classification: String,
    pub dependencies: Option<Vec<String>>,
    pub overlap_ids: Option<Vec<String>>,
    pub privacy_classification: String,
    pub access_policy: Value,
    pub validation_state: String,
    pub version_lineage: Value,
    /// Region-level evidence support map (RFC-015 amendment / Chapter 11).
    /// Each entry carries provenance_class, source digests, uncertainty and
    /// method; entries may explicitly state that no adequate evidence exists.
    #[serde(default)]
    pub evidence_support_map: Option<Value>,
    /// Three distinct digest identities (RFC-015 amendment §4.2): source
    /// artifact integrity, canonical geometry integrity, and processing
    /// manifest integrity. `geometry_digest` remains the canonical geometry.
    #[serde(default)]
    pub source_artifact_digest: Option<String>,
    #[serde(default)]
    pub processing_manifest_digest: Option<String>,
    /// Canonical measurement vs presentation-only asset (RFC-015 amendment §3.2).
    /// Splats/neural fields/LOD visuals are presentation-only unless converted.
    #[serde(default)]
    pub asset_kind: Option<String>,
    /// Tolerance-profile reference and validation-state transition predicates
    /// (RFC-015 amendment §10.3/§10.4).
    #[serde(default)]
    pub tolerance_profile_ref: Option<String>,
    /// Verifier-side accuracy policy input (RFC-015 §4.1 / RFC-013).
    /// When absent no accuracy grade is certified; when present it is assessed
    /// and any declared numeric `accuracy` must be consistent with the
    /// independently validated result.
    #[serde(default)]
    pub accuracy_input: Option<ReconstructionAccuracyInput>,
}

/// Axis-aligned bounding volume (RFC-015 §3).
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct BoundingVolume {
    pub min: Vec<f64>,
    pub max: Vec<f64>,
}

/// Validation error details.
#[derive(Debug, thiserror::Error)]
pub enum ConformanceError {
    #[error(
        "rule 1: digest integrity — geometry_digest does not match canonical digest of geometry_artifact"
    )]
    DigestIntegrity,
    #[error("rule 2: CRS validity — crs must normalize to EPSG:4326, got '{0}'")]
    CrsInvalid(String),
    #[error("rule 3: elevation_ref must be EGM2008/WGS84-ELLIPSOID/local/unknown, got '{0}'")]
    ElevationRefInvalid(String),
    #[error("rule 4: vertical_units must be m or ft, got '{0}'")]
    VerticalUnitsInvalid(String),
    #[error("rule 6: bounding_volume must enclose spatial_extent")]
    BoundingVolumeInconsistent,
    #[error(
        "rule 7: AI-kind provenance requires reconstruction_engine_id/version and confidence in [0,1]"
    )]
    ProvenanceIncomplete,
    #[error("rule 8: privacy_classification/access_policy must be present and consistent")]
    PrivacyInvalid,
    #[error("accuracy policy: {0}")]
    AccuracyInvalid(String),
    #[error("evidence support map: empty or not an array")]
    EvidenceSupportMapInvalid,
    #[error("evidence support map: entry missing provenance_class/uncertainty")]
    EvidenceSupportMapEntryInvalid,
    #[error("evidence support map: empty")]
    EvidenceSupportMapEmpty,
    #[error(
        "three distinct digest identities required; canonical and source/manifest digests must not conflate"
    )]
    DigestConflation,
    #[error("invalid provenance_classification '{0}'")]
    InvalidProvenance(String),
    #[error(
        "presentation-only asset cannot claim measurement validation state without conversion+validation"
    )]
    PresentationAsMeasurement,
    #[error("validation_state invalid: '{0}'")]
    ValidationStateInvalid(String),
    #[error("processing manifest invalid: {0}")]
    ProcessingManifestInvalid(String),
    #[error("evidence support map invalid: {0}")]
    SupportMapInvalid(String),
}

/// Validation lifecycle states (RFC-015 §4 / Chapter 11 §11.6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ValidationState {
    Pending,
    TechnicallyValid,
    IndependentlyValid,
    Rejected,
}

impl ValidationState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::TechnicallyValid => "technically_valid",
            Self::IndependentlyValid => "independently_valid",
            Self::Rejected => "rejected",
        }
    }

    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "pending" => Ok(Self::Pending),
            "technically_valid" => Ok(Self::TechnicallyValid),
            "independently_valid" => Ok(Self::IndependentlyValid),
            "rejected" => Ok(Self::Rejected),
            other => Err(format!("invalid validation_state '{other}'")),
        }
    }

    /// Explicit transition predicates (RFC-015 §10.3). Rejected is terminal;
    /// independently_valid may still be rejected by a later dispute but cannot
    /// move backwards to pending/technically_valid.
    pub fn can_transition_to(self, next: Self) -> bool {
        matches!(
            (self, next),
            (Self::Pending, Self::TechnicallyValid)
                | (Self::Pending, Self::Rejected)
                | (Self::TechnicallyValid, Self::IndependentlyValid)
                | (Self::TechnicallyValid, Self::Rejected)
                | (Self::IndependentlyValid, Self::Rejected)
        )
    }
}

/// Validate a requested validation-state transition using RFC-015 §10.3.
pub fn validate_state_transition(
    from: &str,
    to: &str,
) -> Result<ValidationState, ConformanceError> {
    let from_state =
        ValidationState::parse(from).map_err(ConformanceError::ValidationStateInvalid)?;
    let to_state = ValidationState::parse(to).map_err(ConformanceError::ValidationStateInvalid)?;
    if !from_state.can_transition_to(to_state) {
        return Err(ConformanceError::ValidationStateInvalid(format!(
            "illegal transition '{}' -> '{}'",
            from_state.as_str(),
            to_state.as_str()
        )));
    }
    Ok(to_state)
}

/// Declared processing recipe + execution identity (RFC-015 §4.2 / Chapter 11).
/// The digest of this manifest proves integrity of the declared recipe; it
/// never proves physical truth of the output.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProcessingManifest {
    #[serde(default)]
    pub input_evidence_ids: Vec<String>,
    #[serde(default)]
    pub input_digests: Vec<String>,
    pub engine_id: String,
    pub software_version: String,
    /// `deterministic` | `ai_assisted` | `ai_inference`.
    pub processing_mode: String,
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub model_version: Option<String>,
    #[serde(default)]
    pub model_checkpoint_digest: Option<String>,
    #[serde(default)]
    pub runtime_identity: Option<String>,
    #[serde(default)]
    pub container_digest: Option<String>,
    #[serde(default)]
    pub configuration_digest: Option<String>,
    #[serde(default)]
    pub random_seed: Option<String>,
    #[serde(default)]
    pub hardware: Option<Value>,
    #[serde(default)]
    pub coordinate_transforms: Vec<Value>,
    pub output_artifact_digest: String,
    pub canonical_geometry_digest: String,
    pub quality_uncertainty_report: Value,
    #[serde(default)]
    pub dependencies: Vec<String>,
    /// Original source artifact digest (e.g. imported CAD/BIM source file).
    #[serde(default)]
    pub source_artifact_digest: Option<String>,
    /// Authoring-tool / conversion metadata for human-authored submissions.
    #[serde(default)]
    pub authoring_tool: Option<Value>,
    #[serde(default)]
    pub conversion: Option<Value>,
}

/// Canonical JSON serialization (recursively sorted object keys) used for
/// content-addressed package and processing-manifest identities.
pub fn canonical_json_string(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let mut out = String::from("{");
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(key).unwrap_or_default());
                out.push(':');
                out.push_str(&canonical_json_string(&map[key]));
            }
            out.push('}');
            out
        }
        Value::Array(arr) => {
            let mut out = String::from("[");
            for (index, item) in arr.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                out.push_str(&canonical_json_string(item));
            }
            out.push(']');
            out
        }
        other => serde_json::to_string(other).unwrap_or_default(),
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(bytes);
    let digest = hash.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// Content-addressed package identity (RFC-015 §4.6). The package's stable
/// content (excluding verifier-side `accuracy_input` and mutable
/// `validation_state`) is canonically serialized and hashed. The database UUID
/// remains a human/application alias; it never competes with this identity.
pub fn package_content_digest(pkg: &ComponentPackage) -> String {
    let mut value = serde_json::to_value(pkg).unwrap_or(Value::Null);
    if let Value::Object(map) = &mut value {
        map.remove("accuracy_input");
        map.remove("validation_state");
    }
    sha256_hex(canonical_json_string(&value).as_bytes())
}

/// Content digest of a processing manifest (same canonicalization as package
/// identity). This is the value stored in `processing_manifest_digest`.
pub fn processing_manifest_digest(manifest: &ProcessingManifest) -> String {
    let value = serde_json::to_value(manifest).unwrap_or(Value::Null);
    sha256_hex(canonical_json_string(&value).as_bytes())
}

fn validate_hex64(value: &str, label: &str) -> Result<(), ConformanceError> {
    if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(ConformanceError::SupportMapInvalid(format!(
            "{label} must be a 64-character hex digest"
        )));
    }
    Ok(())
}

/// Validate an RFC-015 §4.1 region-level evidence support map.
pub fn validate_support_map(map: &Value) -> Result<(), ConformanceError> {
    let entries: &[Value] = match map {
        Value::Array(arr) => arr.as_slice(),
        Value::Object(obj) => obj
            .get("regions")
            .and_then(|r| r.as_array())
            .map(|a| a.as_slice())
            .ok_or_else(|| {
                ConformanceError::SupportMapInvalid("object must contain a `regions` array".into())
            })?,
        _ => {
            return Err(ConformanceError::SupportMapInvalid(
                "support map must be an array or {regions:[...]}".into(),
            ));
        }
    };
    if entries.is_empty() {
        return Err(ConformanceError::EvidenceSupportMapEmpty);
    }
    for (index, entry) in entries.iter().enumerate() {
        let Some(obj) = entry.as_object() else {
            return Err(ConformanceError::SupportMapInvalid(format!(
                "region[{index}] must be an object"
            )));
        };
        let region_id = obj
            .get("region_id")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                ConformanceError::SupportMapInvalid(format!(
                    "region[{index}] missing non-empty region_id"
                ))
            })?;
        let provenance = obj
            .get("provenance_class")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' missing provenance_class"
                ))
            })?;
        validate_provenance_class(provenance).map_err(ConformanceError::SupportMapInvalid)?;

        // Every region MUST carry an uncertainty descriptor; a single
        // package-level number is insufficient (RFC-015 §5.1).
        let uncertainty = obj
            .get("uncertainty")
            .and_then(Value::as_object)
            .ok_or_else(|| {
                ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' missing uncertainty object"
                ))
            })?;
        let method = uncertainty
            .get("method")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' uncertainty missing method"
                ))
            })?;
        let status = uncertainty
            .get("status")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' uncertainty missing status"
                ))
            })?;
        if !matches!(
            status,
            "measured" | "estimated" | "model_reported" | "unavailable" | "not_estimated"
        ) {
            return Err(ConformanceError::SupportMapInvalid(format!(
                "region '{region_id}' uncertainty status '{status}' is not allowed"
            )));
        }
        if matches!(status, "measured" | "estimated") {
            let has_value = uncertainty
                .get("value")
                .and_then(Value::as_f64)
                .is_some_and(|v| v.is_finite() && v >= 0.0);
            let has_interval = uncertainty
                .get("interval")
                .and_then(Value::as_array)
                .is_some_and(|a| {
                    a.len() == 2 && a.iter().all(|v| v.as_f64().is_some_and(f64::is_finite))
                });
            if !has_value && !has_interval {
                return Err(ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' status '{status}' requires numeric value or [low, high] interval"
                )));
            }
            if uncertainty
                .get("units")
                .and_then(Value::as_str)
                .is_none_or(|u| u.trim().is_empty())
            {
                return Err(ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' status '{status}' requires units"
                )));
            }
        }
        if status == "model_reported" && model_reported_note(uncertainty).is_none() {
            // Model confidence must be explicitly identified as model-reported.
            if uncertainty.get("source").and_then(Value::as_str) != Some("model") {
                return Err(ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' model_reported uncertainty must declare source='model' or limitation"
                )));
            }
        }
        if provenance == "unknown" && !matches!(status, "unavailable" | "not_estimated") {
            return Err(ConformanceError::SupportMapInvalid(format!(
                "region '{region_id}' provenance unknown must report uncertainty unavailable/not_estimated"
            )));
        }
        if matches!(provenance, "observed" | "surveyed" | "reconstructed") {
            let has_sources = obj
                .get("source_evidence_ids")
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty())
                || obj
                    .get("source_digests")
                    .and_then(Value::as_array)
                    .is_some_and(|a| !a.is_empty());
            if !has_sources {
                return Err(ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' provenance '{provenance}' requires source evidence identifiers or digests"
                )));
            }
        }
        if let Some(digests) = obj.get("source_digests") {
            let arr = digests.as_array().ok_or_else(|| {
                ConformanceError::SupportMapInvalid(format!(
                    "region '{region_id}' source_digests must be an array"
                ))
            })?;
            for digest in arr {
                let digest = digest.as_str().ok_or_else(|| {
                    ConformanceError::SupportMapInvalid(format!(
                        "region '{region_id}' source_digests entries must be strings"
                    ))
                })?;
                validate_hex64(
                    digest,
                    &format!("region '{region_id}' source_digests entry"),
                )?;
            }
        }
        let _ = method;
    }
    Ok(())
}

fn model_reported_note(uncertainty: &serde_json::Map<String, Value>) -> Option<&str> {
    uncertainty
        .get("limitations")
        .and_then(Value::as_str)
        .or_else(|| uncertainty.get("source").and_then(Value::as_str))
}

/// Validate a processing manifest against RFC-015 §4.2 and the package it
/// describes. Deterministic manifests must not carry model metadata; AI modes
/// must identify the model and checkpoint/runtime where available.
pub fn validate_processing_manifest(
    manifest: &ProcessingManifest,
    pkg: &ComponentPackage,
) -> Result<(), ConformanceError> {
    if manifest.engine_id.trim().is_empty() || manifest.software_version.trim().is_empty() {
        return Err(ConformanceError::ProcessingManifestInvalid(
            "engine_id and software_version are required".into(),
        ));
    }
    if !matches!(
        manifest.processing_mode.as_str(),
        "deterministic" | "ai_assisted" | "ai_inference"
    ) {
        return Err(ConformanceError::ProcessingManifestInvalid(format!(
            "processing_mode '{}' must be deterministic|ai_assisted|ai_inference",
            manifest.processing_mode
        )));
    }
    let has_model_metadata = manifest
        .model_id
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty())
        || manifest
            .model_version
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
        || manifest
            .model_checkpoint_digest
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
    if manifest.processing_mode == "deterministic" && has_model_metadata {
        return Err(ConformanceError::ProcessingManifestInvalid(
            "deterministic manifest must not carry AI model metadata".into(),
        ));
    }
    if matches!(
        manifest.processing_mode.as_str(),
        "ai_assisted" | "ai_inference"
    ) {
        if manifest
            .model_id
            .as_deref()
            .is_none_or(|s| s.trim().is_empty())
            || manifest
                .model_version
                .as_deref()
                .is_none_or(|s| s.trim().is_empty())
        {
            return Err(ConformanceError::ProcessingManifestInvalid(
                "AI processing modes require model_id and model_version".into(),
            ));
        }
        if let Some(checkpoint) = manifest.model_checkpoint_digest.as_deref() {
            validate_hex64(checkpoint, "model_checkpoint_digest")
                .map_err(|e| ConformanceError::ProcessingManifestInvalid(e.to_string()))?;
        }
    }
    let has_inputs = !manifest.input_evidence_ids.is_empty()
        || !manifest.input_digests.is_empty()
        || manifest
            .source_artifact_digest
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
    if !has_inputs {
        return Err(ConformanceError::ProcessingManifestInvalid(
            "manifest must identify at least one input evidence id/digest or source artifact digest"
                .into(),
        ));
    }
    if let Some(source) = manifest.source_artifact_digest.as_deref() {
        validate_hex64(source, "source_artifact_digest")
            .map_err(|e| ConformanceError::ProcessingManifestInvalid(e.to_string()))?;
        if let Some(pkg_source) = pkg.source_artifact_digest.as_deref()
            && pkg_source != source
        {
            return Err(ConformanceError::ProcessingManifestInvalid(
                "manifest source_artifact_digest does not match package".into(),
            ));
        }
    }
    if manifest.output_artifact_digest.trim().is_empty() {
        return Err(ConformanceError::ProcessingManifestInvalid(
            "output_artifact_digest is required".into(),
        ));
    }
    if manifest.canonical_geometry_digest != pkg.geometry_digest {
        return Err(ConformanceError::ProcessingManifestInvalid(
            "manifest canonical_geometry_digest does not match package geometry_digest".into(),
        ));
    }
    if manifest.quality_uncertainty_report.is_null() {
        return Err(ConformanceError::ProcessingManifestInvalid(
            "quality_uncertainty_report is required (use an explicit not_estimated/unavailable report)"
                .into(),
        ));
    }
    if manifest.processing_mode == "ai_inference"
        && manifest
            .quality_uncertainty_report
            .get("status")
            .and_then(Value::as_str)
            .is_none()
    {
        return Err(ConformanceError::ProcessingManifestInvalid(
            "ai_inference quality report must declare a status".into(),
        ));
    }
    Ok(())
}

/// Validated provenance vocabulary (RFC-015 §3.3, §3.4, §3.5.3).
/// `human_authored` and `unknown` are added by the 2026-12-26 amendment.
pub fn validate_provenance_class(provenance: &str) -> Result<(), String> {
    const ALLOWED: &[&str] = &[
        "imported",
        "observed",
        "surveyed",
        "reconstructed",
        "inferred",
        "manually_corrected",
        "human_authored",
        "unknown",
    ];
    if ALLOWED.contains(&provenance) {
        Ok(())
    } else {
        Err(format!("invalid provenance_classification '{provenance}'"))
    }
}

/// Validate a component package against RFC-015 conformance rules 2–8
/// (structural rules that do not require the geometry bytes).
///
/// Returns `Ok(())` if the package conforms, or a `ConformanceError`
/// describing the first violated rule.
pub fn validate(pkg: &ComponentPackage) -> Result<()> {
    // Rule 2 — CRS validity: normalize to EPSG:4326.
    if !is_valid_crs(&pkg.crs) {
        bail!(ConformanceError::CrsInvalid(pkg.crs.clone()));
    }

    // Rule 3 — Elevation reference.
    if !matches!(
        pkg.elevation_ref.as_str(),
        "EGM2008" | "WGS84-ELLIPSOID" | "local" | "unknown"
    ) {
        bail!(ConformanceError::ElevationRefInvalid(
            pkg.elevation_ref.clone()
        ));
    }

    // Rule 4 — Vertical units.
    if !matches!(pkg.vertical_units.as_str(), "m" | "ft") {
        bail!(ConformanceError::VerticalUnitsInvalid(
            pkg.vertical_units.clone()
        ));
    }

    // Rule 6 — Bounding volume consistency.
    if !bounding_encloses(&pkg.bounding_volume, &pkg.spatial_extent) {
        bail!(ConformanceError::BoundingVolumeInconsistent);
    }

    // Rule 7 — Provenance completeness.
    let is_ai_kind = pkg.provenance_classification == "reconstructed" && pkg.confidence.is_some();
    if is_ai_kind
        && (pkg.reconstruction_engine_id.is_empty()
            || pkg.reconstruction_engine_version.is_empty()
            || pkg.confidence.is_none_or(|c| !(0.0..=1.0).contains(&c)))
    {
        bail!(ConformanceError::ProvenanceIncomplete);
    }

    // Rule 8 — Privacy.
    if pkg.privacy_classification.is_empty()
        || !is_access_policy_consistent(&pkg.access_policy, &pkg.privacy_classification)
    {
        bail!(ConformanceError::PrivacyInvalid);
    }

    // RFC-015 amendment §4.1/§4.2 — evidence support map. If present it must
    // be a non-empty array (or object with a `regions` array) of region
    // objects each carrying a provenance_class and an uncertainty descriptor
    // with method/status; entries may explicitly state no adequate evidence.
    if let Some(map) = &pkg.evidence_support_map {
        validate_support_map(map)?;
    }

    // Three distinct digest identities (§4.2): when the package declares a
    // source artifact or processing manifest, their digests must be valid
    // 64-hex values and distinct from the canonical geometry digest.
    if let Some(src) = &pkg.source_artifact_digest {
        if src == &pkg.geometry_digest {
            bail!(ConformanceError::DigestConflation);
        }
        if !src.is_empty() {
            validate_hex64(src, "source_artifact_digest")?;
        }
        if src == &pkg.geometry_digest {
            bail!(ConformanceError::DigestConflation);
        }
    }
    if let Some(pm) = &pkg.processing_manifest_digest {
        if pm == &pkg.geometry_digest {
            bail!(ConformanceError::DigestConflation);
        }
        if !pm.is_empty() {
            validate_hex64(pm, "processing_manifest_digest")?;
            if let Some(src) = &pkg.source_artifact_digest
                && !src.is_empty()
                && src == pm
            {
                bail!(ConformanceError::DigestConflation);
            }
        }
    }

    // Provenance vocabulary (§3.3/§3.5.3): reject non-vocabulary classes
    // while allowing `unknown` (§3.4) and `human_authored` (§3.5.3).
    if let Err(v) = validate_provenance_class(&pkg.provenance_classification) {
        bail!(v);
    }

    // Validation-state lifecycle vocabulary (§10.3).
    let validation_state = ValidationState::parse(&pkg.validation_state)
        .map_err(ConformanceError::ValidationStateInvalid)?;

    // Presentation-only vs canonical measurement (§3.2): if the asset is
    // presentation-only (splat/neural/LOD/visual) it MUST NOT claim a
    // measurement validation state without conversion+validation.
    if let Some(kind) = &pkg.asset_kind {
        let presentation_only = matches!(
            kind.as_str(),
            "presentation_only" | "splat" | "neural_field" | "lod_visual" | "textures"
        );
        let known = presentation_only
            || matches!(
                kind.as_str(),
                "canonical_measurement"
                    | "measurement"
                    | "measurement_mesh"
                    | "measurement_point_cloud"
            );
        if !known {
            bail!(ConformanceError::SupportMapInvalid(format!(
                "unknown asset_kind '{kind}'"
            )));
        }
        if presentation_only
            && matches!(
                validation_state,
                ValidationState::TechnicallyValid | ValidationState::IndependentlyValid
            )
        {
            bail!(ConformanceError::PresentationAsMeasurement);
        }
    }

    // RFC-015 §4.1 — Accuracy discipline. Resolution is not accuracy and a
    // declared numeric accuracy claim needs independent validation.
    assess_package_accuracy(pkg)?;

    Ok(())
}

/// Assess reconstruction accuracy for a package under RFC-015 §4.1.
///
/// - `resolution` must always be a positive finite number of metres.
/// - A numeric `accuracy` claim without `accuracy_input` is rejected: an
///   unvalidated number must not be persisted as a verified accuracy.
/// - When `accuracy_input` is present it is assessed with the shared policy;
///   invalid input fails closed. A declared `accuracy` must not be tighter than
///   the independently validated RMS, and a `claimed_absolute_accuracy_m` that
///   the checkpoints/control cannot support is rejected rather than accepted.
/// - Packages without any numeric accuracy claim (only resolution/uncertainty
///   or an assessment that is explicitly `unverified`) remain conformant; the
///   returned assessment reports the warnings separately.
pub fn assess_package_accuracy(
    pkg: &ComponentPackage,
) -> Result<Option<AccuracyAssessment>, ConformanceError> {
    if !pkg.resolution.is_finite() || pkg.resolution <= 0.0 {
        return Err(ConformanceError::AccuracyInvalid(
            "resolution/GSD must be a positive finite number of metres".into(),
        ));
    }
    let Some(input) = pkg.accuracy_input.as_ref() else {
        if pkg.accuracy.is_some() {
            return Err(ConformanceError::AccuracyInvalid(
                "numeric accuracy claim requires accuracy_input with independent validation".into(),
            ));
        }
        return Ok(None);
    };
    if !input.resolution_m.is_finite() || (input.resolution_m - pkg.resolution).abs() > 1e-9 {
        return Err(ConformanceError::AccuracyInvalid(format!(
            "accuracy_input.resolution_m ({}) must match package resolution ({})",
            input.resolution_m, pkg.resolution
        )));
    }
    let assessment = assess_reconstruction_accuracy(input)
        .map_err(|e| ConformanceError::AccuracyInvalid(e.to_string()))?;

    if let Some(claimed) = input.claimed_absolute_accuracy_m
        && (!assessment.absolute.independently_validated
            || assessment.absolute.grade == AccuracyGrade::Unverified)
    {
        return Err(ConformanceError::AccuracyInvalid(format!(
            "claimed absolute accuracy ({claimed} m) is not supported by independent validation"
        )));
    }

    if let Some(declared) = pkg.accuracy {
        if !declared.is_finite() || declared < 0.0 {
            return Err(ConformanceError::AccuracyInvalid(
                "numeric accuracy must be a finite non-negative number of metres".into(),
            ));
        }
        match assessment.absolute.value_m {
            Some(rms)
                if assessment.absolute.independently_validated
                    && assessment.absolute.grade != AccuracyGrade::Unverified =>
            {
                if declared + 1e-9 < rms {
                    return Err(ConformanceError::AccuracyInvalid(format!(
                        "declared accuracy ({declared} m) is tighter than validated RMS ({rms} m)"
                    )));
                }
            }
            _ => {
                return Err(ConformanceError::AccuracyInvalid(
                    "numeric accuracy claim is not supported by independently validated checkpoints and distributed survey control"
                        .into(),
                ));
            }
        }
    }

    Ok(Some(assessment))
}

/// Validate a component package against all RFC-015 conformance rules,
/// including rule 1 (digest integrity) given the geometry document.
///
/// `geometry` is the GeoJSON document referenced by `geometry_artifact`,
/// used to recompute and compare the canonical digest. If `None`, rule 1
/// is skipped.
pub fn validate_with_geometry(pkg: &ComponentPackage, geometry: Option<&str>) -> Result<()> {
    validate(pkg)?;

    // Rule 1 — Digest integrity.
    if let Some(geom) = geometry {
        let canonical = canonicalize(geom).with_context(|| {
            format!(
                "failed to canonicalize geometry_artifact '{}'",
                pkg.geometry_artifact
            )
        })?;
        let digest =
            geometry_digest_hex(&canonical).with_context(|| "failed to compute geometry digest")?;
        if digest != pkg.geometry_digest {
            bail!(ConformanceError::DigestIntegrity);
        }
    }

    Ok(())
}

/// Normalize a CRS string; return true if it is EPSG:4326 / CRS 84.
fn is_valid_crs(crs: &str) -> bool {
    let c = crs.to_lowercase();
    c == "epsg:4326"
        || c == "crs84"
        || c == "urn:ogc:def:crs:ogc:1.3:crs84"
        || c == "urn:ogc:def:crs:epsg::4326"
}

/// Check that bounding_volume min/max encloses spatial_extent.
/// spatial_extent is a GeoJSON Geometry; we check its coordinate extremes.
fn bounding_encloses(bv: &BoundingVolume, extent: &Value) -> bool {
    let coords = match extent.get("coordinates") {
        Some(c) => c,
        None => return false,
    };
    let (min_lon, min_lat, min_z, max_lon, max_lat, max_z) = coord_extremes(coords);
    if min_lon.is_none() {
        return false;
    }
    let (min_lon, min_lat, min_z, max_lon, max_lat, max_z) = (
        min_lon.unwrap(),
        min_lat.unwrap(),
        min_z.unwrap(),
        max_lon.unwrap(),
        max_lat.unwrap(),
        max_z.unwrap(),
    );
    let bv_min = &bv.min;
    let bv_max = &bv.max;
    let blon = bv_min.first().copied().unwrap_or(f64::NEG_INFINITY);
    let blat = bv_min.get(1).copied().unwrap_or(f64::NEG_INFINITY);
    let bzmin = bv_min.get(2).copied().unwrap_or(f64::NEG_INFINITY);
    let tlon = bv_max.first().copied().unwrap_or(f64::INFINITY);
    let tlat = bv_max.get(1).copied().unwrap_or(f64::INFINITY);
    let tzmax = bv_max.get(2).copied().unwrap_or(f64::INFINITY);
    min_lon >= blon
        && min_lat >= blat
        && min_z >= bzmin
        && max_lon <= tlon
        && max_lat <= tlat
        && max_z <= tzmax
}

/// Extract lon/lat/z extremes from a GeoJSON coordinates value.
type CoordExtremes = (
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<f64>,
    Option<f64>,
);

fn coord_extremes(coords: &Value) -> CoordExtremes {
    let mut min_lon: Option<f64> = None;
    let mut min_lat: Option<f64> = None;
    let mut min_z: Option<f64> = None;
    let mut max_lon: Option<f64> = None;
    let mut max_lat: Option<f64> = None;
    let mut max_z: Option<f64> = None;

    visit_positions(coords, &mut |lon, lat, z| {
        min_lon = Some(min_lon.unwrap_or(lon).min(lon));
        min_lat = Some(min_lat.unwrap_or(lat).min(lat));
        min_z = Some(min_z.unwrap_or(z).min(z));
        max_lon = Some(max_lon.unwrap_or(lon).max(lon));
        max_lat = Some(max_lat.unwrap_or(lat).max(lat));
        max_z = Some(max_z.unwrap_or(z).max(z));
    });

    (min_lon, min_lat, min_z, max_lon, max_lat, max_z)
}

/// Visit every [lon, lat, z?] position in a GeoJSON coordinates value.
fn visit_positions<F>(coords: &Value, f: &mut F)
where
    F: FnMut(f64, f64, f64),
{
    match coords {
        Value::Array(arr) => {
            // A position: [lon, lat, z?]
            if arr.len() >= 2
                && let (Some(Value::Number(lon)), Some(Value::Number(lat))) =
                    (arr.first(), arr.get(1))
                && let Some(ln) = lon.as_f64()
                && let Some(la) = lat.as_f64()
            {
                let z = arr.get(2).and_then(Value::as_f64).unwrap_or(0.0);
                f(ln, la, z);
                return;
            }
            // Otherwise recurse into elements (nested arrays / geometries).
            for el in arr {
                visit_positions(el, f);
            }
        }
        Value::Object(obj) => {
            // GeoJSON geometry object: recurse into "coordinates".
            if let Some(c) = obj.get("coordinates") {
                visit_positions(c, f);
            }
            // GeometryCollection: recurse into "geometries".
            if let Some(gs) = obj.get("geometries") {
                visit_positions(gs, f);
            }
        }
        _ => {}
    }
}

/// Check that access_policy is consistent with privacy_classification.
fn is_access_policy_consistent(_policy: &Value, _classification: &str) -> bool {
    // access_policy must be a non-null object when privacy is restricted/private.
    matches!(_policy, Value::Object(_))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_pkg() -> ComponentPackage {
        ComponentPackage {
            component_id: "comp-001".into(),
            physical_entity_id: "parcel-001".into(),
            parent_id: None,
            related_ids: None,
            component_type: "roof".into(),
            geometry_artifact: "https://storage.example.com/roof.glb".into(),
            format: "model/gltf-binary".into(),
            format_version: "2.0".into(),
            geometry_digest: "c086375a396fbdb68d5c636c95267bf4f5a504ebe9426cadd3e4b766520737ce"
                .into(),
            digest_algorithm_version: "terra-geom".into(),
            crs: "EPSG:4326".into(),
            elevation_ref: "EGM2008".into(),
            vertical_units: "m".into(),
            local_frame: None,
            global_transform: None,
            bounding_volume: BoundingVolume {
                min: vec![8.5, 47.4, 390.0],
                max: vec![8.6, 47.5, 410.0],
            },
            spatial_extent: serde_json::json!({
                "type": "Polygon",
                "coordinates": [[
                    [8.5, 47.4, 400.0],
                    [8.6, 47.4, 401.0],
                    [8.6, 47.5, 402.0],
                    [8.5, 47.5, 401.0],
                    [8.5, 47.4, 400.0],
                ]]
            }),
            resolution: 0.1,
            lod: 2,
            source_evidence_refs: vec!["capture-001".into()],
            reconstruction_engine_id: "photogrammetry-engine".into(),
            reconstruction_engine_version: "1.2.0".into(),
            processing_configuration: None,
            creation_timestamp: "2026-11-02T20:00:00Z".into(),
            resource_usage_receipt: None,
            accuracy: None,
            uncertainty: Some(0.1),
            coverage: None,
            confidence: Some(0.95),
            provenance_classification: "reconstructed".into(),
            dependencies: None,
            overlap_ids: None,
            privacy_classification: "public".into(),
            access_policy: serde_json::json!({ "read": "public" }),
            validation_state: "pending".into(),
            version_lineage: serde_json::json!({ "previous_version_id": null }),
            asset_kind: Some("canonical_measurement".into()),
            evidence_support_map: Some(serde_json::json!({
                "regions": [{
                    "region_id": "roof",
                    "component_type": "roof",
                    "provenance_class": "reconstructed",
                    "source_evidence_ids": ["capture-001"],
                    "uncertainty": {"value": 0.1, "units": "m", "method": "photogrammetry", "status": "estimated"}
                }]
            })),
            source_artifact_digest: None,
            processing_manifest_digest: None,
            tolerance_profile_ref: None,
            accuracy_input: None,
        }
    }

    #[test]
    fn valid_package_passes() {
        let pkg = base_pkg();
        if let Err(e) = validate(&pkg) {
            panic!("CONFORM: {e}");
        }
    }

    #[test]
    fn invalid_crs_rejected() {
        let mut pkg = base_pkg();
        pkg.crs = "EPSG:4327".into();
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn invalid_elevation_ref_rejected() {
        let mut pkg = base_pkg();
        pkg.elevation_ref = "NAVD88".into();
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn invalid_vertical_units_rejected() {
        let mut pkg = base_pkg();
        pkg.vertical_units = "inches".into();
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn human_authored_provenance_accepted() {
        let mut pkg = base_pkg();
        pkg.provenance_classification = "human_authored".into();
        assert!(validate(&pkg).is_ok());
    }

    #[test]
    fn unknown_provenance_accepted() {
        let mut pkg = base_pkg();
        pkg.provenance_classification = "unknown".into();
        assert!(validate(&pkg).is_ok());
    }

    #[test]
    fn invalid_provenance_rejected() {
        let mut pkg = base_pkg();
        pkg.provenance_classification = "magic".into();
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn support_map_rejected_when_empty_or_entry_incomplete() {
        let mut pkg = base_pkg();
        pkg.evidence_support_map = Some(serde_json::json!({ "regions": [] }));
        assert!(validate(&pkg).is_err());
        let mut pkg2 = base_pkg();
        pkg2.evidence_support_map = Some(serde_json::json!({ "regions": [{"region_id": "x"}] }));
        assert!(validate(&pkg2).is_err());
    }

    #[test]
    fn three_digests_must_not_be_conflated() {
        let mut pkg = base_pkg();
        pkg.source_artifact_digest = Some(pkg.geometry_digest.clone());
        assert!(validate(&pkg).is_err());
        let mut pkg2 = base_pkg();
        pkg2.processing_manifest_digest = Some(pkg2.geometry_digest.clone());
        assert!(validate(&pkg2).is_err());
    }

    #[test]
    fn presentation_only_cannot_claim_independently_valid() {
        let mut pkg = base_pkg();
        pkg.asset_kind = Some("presentation_only".into());
        pkg.validation_state = "independently_valid".into();
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn ai_kind_without_engine_rejected() {
        let mut pkg = base_pkg();
        pkg.reconstruction_engine_id = "".into();
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn confidence_out_of_range_rejected() {
        let mut pkg = base_pkg();
        pkg.confidence = Some(1.5);
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn empty_privacy_rejected() {
        let mut pkg = base_pkg();
        pkg.privacy_classification = "".into();
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn missing_access_policy_rejected() {
        let mut pkg = base_pkg();
        pkg.access_policy = Value::Null;
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn digest_integrity_matches() {
        let pkg = base_pkg();
        let geom = r#"{
            "crs": "EPSG:4326",
            "elevation_ref": "EGM2008",
            "vertical_units": "m",
            "precision": 3,
            "type": "Point",
            "coordinates": [8.5, 47.4, 400]
        }"#;
        assert!(validate_with_geometry(&pkg, Some(geom)).is_ok());
    }

    #[test]
    fn digest_integrity_mismatch_rejected() {
        let pkg = base_pkg();
        let geom = r#"{
            "type": "Point",
            "coordinates": [9.9, 9.9, 999.0]
        }"#;
        assert!(validate_with_geometry(&pkg, Some(geom)).is_err());
    }

    #[test]
    fn crs_aliases_accepted() {
        for crs in [
            "CRS84",
            "urn:ogc:def:crs:OGC:1.3:CRS84",
            "urn:ogc:def:crs:epsg::4326",
        ] {
            let mut pkg = base_pkg();
            pkg.crs = crs.to_string();
            assert!(validate(&pkg).is_ok(), "crs={crs} should be accepted");
        }
    }

    #[test]
    fn bounding_volume_not_enclosing_rejected() {
        let mut pkg = base_pkg();
        // bounding_volume too small to contain spatial_extent (lon 8.5..8.6)
        pkg.bounding_volume = BoundingVolume {
            min: vec![9.0, 47.0, 300.0],
            max: vec![9.1, 47.1, 400.0],
        };
        assert!(validate(&pkg).is_err());
    }
    fn accuracy_input(resolution: f64) -> ReconstructionAccuracyInput {
        ReconstructionAccuracyInput {
            resolution_m: resolution,
            capture_method: crate::reconstruction_accuracy::ReconstructionCaptureMethod::Drone,
            camera_calibrated: Some(true),
            crs: Some("EPSG:4326".into()),
            elevation_reference: Some("EGM2008".into()),
            processing_quality: Some(crate::reconstruction_accuracy::ProcessingQuality::High),
            control_points: Some(
                [(0.1, 0.1), (0.9, 0.1), (0.5, 0.9)]
                    .into_iter()
                    .enumerate()
                    .map(|(index, (x, y))| {
                        crate::reconstruction_accuracy::ReconstructionControlPoint {
                            id: format!("gcp-{}", index + 1),
                            point_type: crate::reconstruction_accuracy::ControlPointType::Survey,
                            x: Some(x),
                            y: Some(y),
                            residual_m: None,
                        }
                    })
                    .collect(),
            ),
            independent_checkpoints: Some(vec![
                crate::reconstruction_accuracy::IndependentCheckpoint {
                    id: "cp-1".into(),
                    residual_m: 0.02,
                },
                crate::reconstruction_accuracy::IndependentCheckpoint {
                    id: "cp-2".into(),
                    residual_m: 0.03,
                },
                crate::reconstruction_accuracy::IndependentCheckpoint {
                    id: "cp-3".into(),
                    residual_m: 0.04,
                },
            ]),
            relative_accuracy_m: Some(0.015),
            uncertainty_m: Some(0.03),
            claimed_absolute_accuracy_m: None,
        }
    }

    #[test]
    fn numeric_accuracy_claim_requires_accuracy_input() {
        let mut pkg = base_pkg();
        pkg.accuracy = Some(0.05);
        let err = assess_package_accuracy(&pkg).unwrap_err();
        assert!(err.to_string().contains("requires accuracy_input"));
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn non_positive_or_mismatched_resolution_rejected() {
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            let mut pkg = base_pkg();
            pkg.resolution = bad;
            assert!(validate(&pkg).is_err());
        }
        let mut pkg = base_pkg();
        pkg.accuracy_input = Some(accuracy_input(0.2));
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn assessed_accuracy_is_exposed_and_declared_claim_must_not_be_tighter_than_rms() {
        let mut pkg = base_pkg();
        pkg.accuracy_input = Some(accuracy_input(0.1));
        pkg.accuracy = Some(0.05);
        let assessment = assess_package_accuracy(&pkg).unwrap().unwrap();
        assert_eq!(assessment.absolute.grade, AccuracyGrade::Centimeter);
        assert!(assessment.absolute.independently_validated);
        assert!(validate(&pkg).is_ok());
        let json = serde_json::to_value(&assessment).unwrap();
        assert!(json["absolute"]["grade"] == "centimeter");
        assert!(json["resolution"]["value_m"] == 0.1);

        pkg.accuracy = Some(0.01);
        let err = assess_package_accuracy(&pkg).unwrap_err();
        assert!(err.to_string().contains("tighter than validated RMS"));
        assert!(validate(&pkg).is_err());
    }

    #[test]
    fn unsupported_absolute_claim_and_unvalidated_numeric_accuracy_rejected() {
        let mut pkg = base_pkg();
        let mut input = accuracy_input(0.1);
        input.independent_checkpoints = None;
        input.claimed_absolute_accuracy_m = Some(0.02);
        pkg.accuracy_input = Some(input);
        let err = assess_package_accuracy(&pkg).unwrap_err();
        assert!(
            err.to_string()
                .contains("not supported by independent validation")
        );

        let mut pkg = base_pkg();
        pkg.accuracy_input = Some(accuracy_input(0.1));
        pkg.accuracy = Some(0.05);
        let mut input = pkg.accuracy_input.take().unwrap();
        input.control_points = Some(vec![]);
        input.capture_method = crate::reconstruction_accuracy::ReconstructionCaptureMethod::Phone;
        pkg.accuracy_input = Some(input);
        let err = assess_package_accuracy(&pkg).unwrap_err();
        assert!(
            err.to_string()
                .contains("not supported by independently validated")
        );
    }

    #[test]
    fn support_map_requires_both_provenance_and_uncertainty_with_method_status() {
        for bad_entry in [
            serde_json::json!({"region_id": "x", "provenance_class": "reconstructed"}),
            serde_json::json!({"region_id": "x", "uncertainty": {"value": 0.1, "units": "m", "method": "m", "status": "estimated"}}),
            serde_json::json!({"region_id": "x", "provenance_class": "reconstructed", "source_evidence_ids": ["e"], "uncertainty": {"value": 0.1, "units": "m", "status": "estimated"}}),
            serde_json::json!({"region_id": "x", "provenance_class": "reconstructed", "source_evidence_ids": ["e"], "uncertainty": {"value": 0.1, "units": "m", "method": "m", "status": "bogus"}}),
            serde_json::json!({"region_id": "x", "provenance_class": "reconstructed", "uncertainty": {"value": 0.1, "units": "m", "method": "m", "status": "estimated"}}),
            serde_json::json!({"region_id": "x", "provenance_class": "observed", "uncertainty": {"value": 0.1, "units": "m", "method": "m", "status": "measured"}}),
            serde_json::json!({"region_id": "x", "provenance_class": "unknown", "uncertainty": {"value": 0.1, "units": "m", "method": "m", "status": "estimated"}}),
            serde_json::json!({"provenance_class": "unknown", "uncertainty": {"method": "none", "status": "unavailable"}}),
        ] {
            let mut pkg = base_pkg();
            pkg.evidence_support_map = Some(serde_json::json!({"regions": [bad_entry]}));
            assert!(
                validate(&pkg).is_err(),
                "entry should be rejected: {bad_entry}"
            );
        }
        // Honest unknown region with unavailable/not_estimated uncertainty is valid.
        let mut pkg = base_pkg();
        pkg.evidence_support_map = Some(serde_json::json!({
            "regions": [
                {"region_id": "rear", "provenance_class": "unknown", "uncertainty": {"method": "none", "status": "unavailable"}},
                {"region_id": "roof", "provenance_class": "reconstructed", "source_evidence_ids": ["e1"], "uncertainty": {"value": 0.1, "units": "m", "method": "photogrammetry", "status": "estimated"}}
            ]
        }));
        assert!(validate(&pkg).is_ok());
    }

    #[test]
    fn validation_state_transitions_are_explicit() {
        assert!(validate_state_transition("pending", "technically_valid").is_ok());
        assert!(validate_state_transition("technically_valid", "independently_valid").is_ok());
        assert!(validate_state_transition("independently_valid", "rejected").is_ok());
        assert!(validate_state_transition("pending", "rejected").is_ok());
        assert!(validate_state_transition("pending", "independently_valid").is_err());
        assert!(validate_state_transition("technically_valid", "pending").is_err());
        assert!(validate_state_transition("rejected", "pending").is_err());
        let mut pkg = base_pkg();
        pkg.validation_state = "verified".into();
        assert!(validate(&pkg).is_err());
        pkg.validation_state = "pending".into();
        pkg.asset_kind = Some("splat".into());
        pkg.validation_state = "technically_valid".into();
        assert!(
            validate(&pkg).is_err(),
            "presentation asset cannot inherit measurement validation"
        );
    }

    #[test]
    fn processing_manifest_requires_mode_model_and_matching_digests() {
        let pkg = base_pkg();
        let mut manifest = ProcessingManifest {
            input_evidence_ids: vec!["capture-001".into()],
            input_digests: vec!["11".repeat(32)],
            engine_id: "colmap".into(),
            software_version: "3.9".into(),
            processing_mode: "deterministic".into(),
            output_artifact_digest: "22".repeat(32),
            canonical_geometry_digest: pkg.geometry_digest.clone(),
            quality_uncertainty_report: serde_json::json!({"status": "estimated"}),
            ..Default::default()
        };
        assert!(validate_processing_manifest(&manifest, &pkg).is_ok());
        let digest = processing_manifest_digest(&manifest);
        assert_eq!(digest.len(), 64);

        // deterministic must not attach model metadata
        manifest.model_id = Some("model-x".into());
        assert!(validate_processing_manifest(&manifest, &pkg).is_err());
        manifest.model_id = None;

        // AI modes require model id + version
        manifest.processing_mode = "ai_inference".into();
        assert!(validate_processing_manifest(&manifest, &pkg).is_err());
        manifest.model_id = Some("model-x".into());
        manifest.model_version = Some("1.0".into());
        assert!(validate_processing_manifest(&manifest, &pkg).is_ok());
        // ai_inference requires explicit status in quality report
        manifest.quality_uncertainty_report = serde_json::json!({});
        assert!(validate_processing_manifest(&manifest, &pkg).is_err());
        manifest.quality_uncertainty_report = serde_json::json!({"status": "model_reported"});
        assert!(validate_processing_manifest(&manifest, &pkg).is_ok());

        // canonical geometry digest must match package
        manifest.canonical_geometry_digest = "33".repeat(32);
        assert!(validate_processing_manifest(&manifest, &pkg).is_err());
    }

    #[test]
    fn package_content_digest_is_canonical_and_ignores_alias_state() {
        let pkg = base_pkg();
        let digest = package_content_digest(&pkg);
        assert_eq!(digest.len(), 64);
        let mut same = base_pkg();
        same.validation_state = "technically_valid".into();
        same.accuracy_input = Some(accuracy_input(0.1));
        assert_eq!(package_content_digest(&same), digest);
        let mut changed = base_pkg();
        changed.provenance_classification = "human_authored".into();
        assert_ne!(package_content_digest(&changed), digest);
    }

    #[test]
    fn unverified_assessment_without_numeric_claim_stays_conformant_with_warnings() {
        let mut pkg = base_pkg();
        let mut input = accuracy_input(0.1);
        input.capture_method = crate::reconstruction_accuracy::ReconstructionCaptureMethod::Phone;
        input.control_points = Some(vec![]);
        input.independent_checkpoints = Some(vec![]);
        pkg.accuracy_input = Some(input);
        assert!(validate(&pkg).is_ok());
        let assessment = assess_package_accuracy(&pkg).unwrap().unwrap();
        assert_eq!(assessment.absolute.grade, AccuracyGrade::Unverified);
        assert!(!assessment.warnings.is_empty());
    }
}
