//! Reconstruction accuracy discipline for RFC-013 / RFC-015 / Chapter 11.
//!
//! Rust mirror of `terra-web/src/lib/reconstructionAccuracy.ts`. Resolution
//! (GSD) is not accuracy. Relative accuracy (internal model consistency),
//! absolute accuracy (real-world coordinate placement), resolution (smallest
//! represented detail) and uncertainty (confidence in the measured geometry)
//! are reported separately. No phone capture without survey control and
//! independent checkpoints can receive a centimeter-grade absolute label, and
//! a fixed control-point count is never treated as sufficient — spatial
//! distribution and independent checkpoints are required.
//!
//! Numeric thresholds are verifier-side reference defaults, not protocol
//! guarantees or consensus constants.

use serde::{Deserialize, Serialize};

pub const DEFAULT_MAX_FACE_MATCH_AGE_SECONDS: i64 = 86_400;
/// Minimum coordinate span on each axis for a control-point set to count as
/// spatially distributed rather than clustered.
pub const MIN_CONTROL_SPAN: f64 = 0.2;
/// Minimum normalized triangle cross product relative to the control-point
/// bounding box for non-collinearity.
pub const MIN_CONTROL_AREA_RATIO: f64 = 0.05;

/// Capture method reported for the reconstruction input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ReconstructionCaptureMethod {
    Phone,
    Drone,
    Lidar,
    Satellite,
    Survey,
    #[default]
    Unknown,
}

/// Control-point provenance type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ControlPointType {
    Survey,
    GnssRtk,
    GnssConsumer,
    Image,
    Unknown,
}

/// A registered control point used to assess survey control quality.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReconstructionControlPoint {
    pub id: String,
    #[serde(rename = "type", alias = "point_type")]
    pub point_type: ControlPointType,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default, rename = "residual_m", alias = "residualM")]
    pub residual_m: Option<f64>,
}

/// A checkpoint held out from calibration/registration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndependentCheckpoint {
    pub id: String,
    #[serde(rename = "residual_m", alias = "residualM")]
    pub residual_m: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProcessingQuality {
    Low,
    Medium,
    High,
    Unknown,
}

/// Accuracy policy input attached to a reconstruction draft/package.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReconstructionAccuracyInput {
    /// Nominal ground sample distance / finest represented detail (metres).
    #[serde(rename = "resolution_m", alias = "resolutionM")]
    pub resolution_m: f64,
    #[serde(rename = "capture_method", alias = "captureMethod")]
    pub capture_method: ReconstructionCaptureMethod,
    #[serde(default, rename = "camera_calibrated", alias = "cameraCalibrated")]
    pub camera_calibrated: Option<bool>,
    #[serde(default)]
    pub crs: Option<String>,
    #[serde(default, rename = "elevation_reference", alias = "elevationReference")]
    pub elevation_reference: Option<String>,
    #[serde(default, rename = "processing_quality", alias = "processingQuality")]
    pub processing_quality: Option<ProcessingQuality>,
    #[serde(default, rename = "control_points", alias = "controlPoints")]
    pub control_points: Option<Vec<ReconstructionControlPoint>>,
    /// Checkpoints held out from calibration/registration; validates absolute error.
    #[serde(
        default,
        rename = "independent_checkpoints",
        alias = "independentCheckpoints"
    )]
    pub independent_checkpoints: Option<Vec<IndependentCheckpoint>>,
    #[serde(default, rename = "relative_accuracy_m", alias = "relativeAccuracyM")]
    pub relative_accuracy_m: Option<f64>,
    #[serde(default, rename = "uncertainty_m", alias = "uncertaintyM")]
    pub uncertainty_m: Option<f64>,
    /// Claimed by a contributor/engine; never accepted without validation.
    #[serde(
        default,
        rename = "claimed_absolute_accuracy_m",
        alias = "claimedAbsoluteAccuracyM"
    )]
    pub claimed_absolute_accuracy_m: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AccuracyGrade {
    SurveyGrade,
    Centimeter,
    Decimeter,
    Meter,
    Unverified,
}

impl AccuracyGrade {
    pub fn as_str(self) -> &'static str {
        match self {
            AccuracyGrade::SurveyGrade => "survey-grade",
            AccuracyGrade::Centimeter => "centimeter",
            AccuracyGrade::Decimeter => "decimeter",
            AccuracyGrade::Meter => "meter",
            AccuracyGrade::Unverified => "unverified",
        }
    }
}

impl std::fmt::Display for AccuracyGrade {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ControlDistribution {
    WellDistributed,
    Clustered,
    Unknown,
}

impl std::fmt::Display for ControlDistribution {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            ControlDistribution::WellDistributed => "well-distributed",
            ControlDistribution::Clustered => "clustered",
            ControlDistribution::Unknown => "unknown",
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResolutionAssessment {
    #[serde(rename = "value_m")]
    pub value_m: f64,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RelativeAssessment {
    #[serde(default, rename = "value_m", skip_serializing_if = "Option::is_none")]
    pub value_m: Option<f64>,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AbsoluteAssessment {
    #[serde(default, rename = "value_m", skip_serializing_if = "Option::is_none")]
    pub value_m: Option<f64>,
    pub grade: AccuracyGrade,
    pub independently_validated: bool,
    pub control_distribution: ControlDistribution,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UncertaintyAssessment {
    #[serde(rename = "value_m")]
    pub value_m: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AccuracyAssessment {
    pub resolution: ResolutionAssessment,
    pub relative: RelativeAssessment,
    pub absolute: AbsoluteAssessment,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uncertainty: Option<UncertaintyAssessment>,
    pub warnings: Vec<String>,
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AccuracyPolicyError {
    #[error("Resolution/GSD must be a positive finite number of metres.")]
    InvalidResolution,
}

fn is_finite_non_negative(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v >= 0.0)
}

fn is_survey_control(point_type: ControlPointType) -> bool {
    matches!(
        point_type,
        ControlPointType::Survey | ControlPointType::GnssRtk
    )
}

/**
 * Spatial distribution check over normalized coordinates. A count threshold is
 * not enough: two points are collinear, clustered points have limited spread,
 * and missing coordinates yield `unknown`.
 */
pub fn control_distribution(points: &[ReconstructionControlPoint]) -> ControlDistribution {
    let located: Vec<(f64, f64)> = points
        .iter()
        .filter_map(|point| match (point.x, point.y) {
            (Some(x), Some(y)) if x.is_finite() && y.is_finite() => Some((x, y)),
            _ => None,
        })
        .collect();
    if located.len() < 3 {
        return ControlDistribution::Unknown;
    }
    let min_x = located
        .iter()
        .map(|(x, _)| *x)
        .fold(f64::INFINITY, f64::min);
    let max_x = located
        .iter()
        .map(|(x, _)| *x)
        .fold(f64::NEG_INFINITY, f64::max);
    let min_y = located
        .iter()
        .map(|(_, y)| *y)
        .fold(f64::INFINITY, f64::min);
    let max_y = located
        .iter()
        .map(|(_, y)| *y)
        .fold(f64::NEG_INFINITY, f64::max);
    let span_x = max_x - min_x;
    let span_y = max_y - min_y;
    if span_x < MIN_CONTROL_SPAN || span_y < MIN_CONTROL_SPAN {
        return ControlDistribution::Clustered;
    }
    // Check whether points are effectively collinear (zero area triangle among
    // any triple).
    let mut max_cross = 0.0_f64;
    for i in 0..located.len() {
        for j in (i + 1)..located.len() {
            for k in (j + 1)..located.len() {
                let ax = located[j].0 - located[i].0;
                let ay = located[j].1 - located[i].1;
                let bx = located[k].0 - located[i].0;
                let by = located[k].1 - located[i].1;
                max_cross = max_cross.max((ax * by - ay * bx).abs());
            }
        }
    }
    if max_cross / (span_x * span_y) < MIN_CONTROL_AREA_RATIO {
        return ControlDistribution::Clustered;
    }
    ControlDistribution::WellDistributed
}

fn grade_from_rms(rms: f64) -> AccuracyGrade {
    if rms <= 0.02 {
        AccuracyGrade::SurveyGrade
    } else if rms <= 0.05 {
        AccuracyGrade::Centimeter
    } else if rms <= 0.5 {
        AccuracyGrade::Decimeter
    } else {
        AccuracyGrade::Meter
    }
}

fn rms_of_checkpoints(checkpoints: &[IndependentCheckpoint]) -> Option<f64> {
    if checkpoints.is_empty() {
        return None;
    }
    if checkpoints
        .iter()
        .any(|checkpoint| is_finite_non_negative(Some(checkpoint.residual_m)).is_none())
    {
        return None;
    }
    let mean_square = checkpoints
        .iter()
        .map(|checkpoint| checkpoint.residual_m * checkpoint.residual_m)
        .sum::<f64>()
        / checkpoints.len() as f64;
    Some(mean_square.sqrt())
}

/// Assess reconstruction accuracy without turning GSD or a fixed GCP count
/// into protocol guarantees. Thresholds are configurable reference defaults
/// for verifier-side policy, not consensus rules.
pub fn assess_reconstruction_accuracy(
    input: &ReconstructionAccuracyInput,
) -> Result<AccuracyAssessment, AccuracyPolicyError> {
    if !input.resolution_m.is_finite() || input.resolution_m <= 0.0 {
        return Err(AccuracyPolicyError::InvalidResolution);
    }
    let mut warnings: Vec<String> = Vec::new();
    let mut labels: Vec<String> = Vec::new();
    let points = input.control_points.as_deref().unwrap_or(&[]);
    let survey: Vec<ReconstructionControlPoint> = points
        .iter()
        .filter(|point| is_survey_control(point.point_type))
        .cloned()
        .collect();
    let distribution = control_distribution(&survey);
    let checkpoints = input.independent_checkpoints.as_deref().unwrap_or(&[]);
    let rms = rms_of_checkpoints(checkpoints);

    let resolution = ResolutionAssessment {
        value_m: input.resolution_m,
        note: "Nominal spatial resolution / GSD; not an absolute accuracy claim.".into(),
    };
    labels.push(format!(
        "resolution: {} m (GSD, not accuracy)",
        input.resolution_m
    ));

    let relative_value = is_finite_non_negative(input.relative_accuracy_m);
    let relative = match relative_value {
        Some(value) => RelativeAssessment {
            value_m: Some(value),
            note: "Internal model consistency only; does not establish real-world placement."
                .into(),
        },
        None => RelativeAssessment {
            value_m: None,
            note: "Relative accuracy was not measured.".into(),
        },
    };
    if let Some(value) = relative.value_m {
        labels.push(format!("relative accuracy: {value} m"));
    }

    let crs_missing = input
        .crs
        .as_deref()
        .map(|crs| crs.trim().is_empty() || crs.trim().eq_ignore_ascii_case("unknown"))
        .unwrap_or(true);
    if crs_missing {
        warnings.push(
            "CRS must be declared; absolute position/accuracy cannot be certified without it."
                .into(),
        );
    }
    let elevation_missing = input
        .elevation_reference
        .as_deref()
        .map(|value| value.trim().is_empty() || value.trim().eq_ignore_ascii_case("unknown"))
        .unwrap_or(true);
    if elevation_missing {
        warnings.push(
            "Elevation reference must be declared (EGM2008, WGS84-ELLIPSOID, local or unknown)."
                .into(),
        );
    }
    if input.camera_calibrated == Some(false) {
        warnings.push(
            "Camera calibration is missing; relative reconstruction quality is limited.".into(),
        );
    }
    if input.processing_quality == Some(ProcessingQuality::Low) {
        warnings
            .push("Low processing quality reported; do not present a high accuracy label.".into());
    }
    if !points.is_empty() && survey.is_empty() {
        warnings.push(
            "No survey-grade or RTK control points; consumer/image points do not establish absolute control."
                .into(),
        );
    }
    if points.len() < 3 {
        warnings.push(
            "Fewer than three located control points cannot demonstrate spatial distribution."
                .into(),
        );
    }
    if distribution != ControlDistribution::WellDistributed {
        warnings.push(format!(
            "Control-point distribution is {distribution}; point count alone is not sufficient for absolute accuracy."
        ));
    }

    let mut absolute_value: Option<f64> = None;
    let mut absolute_grade = AccuracyGrade::Unverified;
    let mut independently_validated = false;
    let phone_without_control = input.capture_method == ReconstructionCaptureMethod::Phone
        && (survey.is_empty() || distribution != ControlDistribution::WellDistributed);
    if phone_without_control {
        warnings.push(
            "Phone capture without survey control can never automatically receive a centimeter-grade label."
                .into(),
        );
    }

    match rms {
        None => {
            warnings.push(
                "Absolute accuracy unverified: independent checkpoints are missing or invalid."
                    .into(),
            );
            if let Some(claimed) = input.claimed_absolute_accuracy_m {
                warnings.push(format!(
                    "Claimed absolute accuracy ({claimed} m) is not accepted without independent checkpoints."
                ));
            }
        }
        Some(rms) => {
            independently_validated = true;
            absolute_value = Some(rms);
            absolute_grade = grade_from_rms(rms);
            if input.claimed_absolute_accuracy_m.is_some() {
                warnings.push(
                    "Claimed absolute accuracy was ignored; validated RMS is reported instead."
                        .into(),
                );
            }
            let survey_controlled =
                !survey.is_empty() && distribution == ControlDistribution::WellDistributed;
            if !survey_controlled {
                warnings.push(
                    "Absolute accuracy not certified: well-distributed survey/RTK control is required in addition to independent checkpoints."
                        .into(),
                );
                absolute_grade = AccuracyGrade::Unverified;
            }
            if phone_without_control {
                absolute_grade = AccuracyGrade::Unverified;
            }
        }
    }

    let uncertainty = is_finite_non_negative(input.uncertainty_m).map(|value_m| {
        labels.push(format!("uncertainty: ±{value_m} m"));
        UncertaintyAssessment { value_m }
    });
    if uncertainty.is_none() {
        warnings.push(
            "Uncertainty was not reported; keep it separate from accuracy and resolution.".into(),
        );
    }

    let rms_suffix = absolute_value
        .map(|value| format!(" (RMS {value} m)"))
        .unwrap_or_default();
    labels.push(format!("absolute accuracy: {absolute_grade}{rms_suffix}"));

    Ok(AccuracyAssessment {
        resolution,
        relative,
        absolute: AbsoluteAssessment {
            value_m: absolute_value,
            grade: absolute_grade,
            independently_validated,
            control_distribution: distribution,
        },
        uncertainty,
        warnings,
        labels,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn survey_points(coords: &[(f64, f64)]) -> Vec<ReconstructionControlPoint> {
        coords
            .iter()
            .enumerate()
            .map(|(index, (x, y))| ReconstructionControlPoint {
                id: format!("gcp-{}", index + 1),
                point_type: ControlPointType::Survey,
                x: Some(*x),
                y: Some(*y),
                residual_m: None,
            })
            .collect()
    }

    fn base_input() -> ReconstructionAccuracyInput {
        ReconstructionAccuracyInput {
            resolution_m: 0.01,
            capture_method: ReconstructionCaptureMethod::Drone,
            camera_calibrated: Some(true),
            crs: Some("EPSG:32632".into()),
            elevation_reference: Some("EGM2008".into()),
            processing_quality: Some(ProcessingQuality::High),
            control_points: Some(survey_points(&[(0.1, 0.1), (0.9, 0.1), (0.5, 0.9)])),
            independent_checkpoints: Some(vec![
                IndependentCheckpoint {
                    id: "cp-1".into(),
                    residual_m: 0.02,
                },
                IndependentCheckpoint {
                    id: "cp-2".into(),
                    residual_m: 0.03,
                },
                IndependentCheckpoint {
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
    fn gsd_alone_and_claimed_accuracy_are_never_verified() {
        let mut input = base_input();
        input.capture_method = ReconstructionCaptureMethod::Phone;
        input.control_points = Some(vec![]);
        input.independent_checkpoints = Some(vec![]);
        input.relative_accuracy_m = None;
        input.uncertainty_m = None;
        input.crs = None;
        input.elevation_reference = None;
        input.claimed_absolute_accuracy_m = Some(0.02);

        let result = assess_reconstruction_accuracy(&input).unwrap();
        assert_eq!(result.resolution.value_m, 0.01);
        assert!(
            result
                .resolution
                .note
                .contains("GSD; not an absolute accuracy claim")
        );
        assert_eq!(result.absolute.grade, AccuracyGrade::Unverified);
        assert_eq!(result.absolute.value_m, None);
        assert!(!result.absolute.independently_validated);
        let warnings = result.warnings.join(" ");
        assert!(warnings.contains("Claimed absolute accuracy"));
        assert!(warnings.contains("CRS"));
        assert!(warnings.contains("Elevation reference"));
        assert!(warnings.contains("Uncertainty was not reported"));
        let labels = result.labels.join(" ");
        assert!(!labels.contains("absolute accuracy: centimeter"));
        assert!(!labels.contains("absolute accuracy: survey-grade"));
    }

    #[test]
    fn fixed_two_gcp_demo_is_not_sufficient() {
        let two_points = survey_points(&[(0.1, 0.1), (0.9, 0.9)]);
        let mut input = base_input();
        input.control_points = Some(two_points);
        let result = assess_reconstruction_accuracy(&input).unwrap();
        assert_eq!(
            result.absolute.control_distribution,
            ControlDistribution::Unknown
        );
        assert_eq!(result.absolute.grade, AccuracyGrade::Unverified);
        assert!(
            result
                .warnings
                .join(" ")
                .contains("point count alone is not sufficient")
        );

        let mut good = base_input();
        good.control_points = Some(survey_points(&[
            (0.1, 0.1),
            (0.5, 0.1),
            (0.9, 0.1),
            (0.1, 0.9),
            (0.9, 0.9),
        ]));
        good.independent_checkpoints = Some(vec![
            IndependentCheckpoint {
                id: "cp-1".into(),
                residual_m: 0.03,
            },
            IndependentCheckpoint {
                id: "cp-2".into(),
                residual_m: 0.03,
            },
        ]);
        let good_result = assess_reconstruction_accuracy(&good).unwrap();
        assert_eq!(
            good_result.absolute.control_distribution,
            ControlDistribution::WellDistributed
        );
        assert_eq!(good_result.absolute.grade, AccuracyGrade::Centimeter);
    }

    #[test]
    fn rejects_clustered_collinear_and_non_survey_control() {
        let mut clustered = base_input();
        clustered.control_points = Some(survey_points(&[
            (0.40, 0.40),
            (0.42, 0.42),
            (0.44, 0.44),
            (0.46, 0.46),
        ]));
        let clustered_result = assess_reconstruction_accuracy(&clustered).unwrap();
        assert_eq!(
            clustered_result.absolute.control_distribution,
            ControlDistribution::Clustered
        );
        assert_eq!(clustered_result.absolute.grade, AccuracyGrade::Unverified);

        let collinear = survey_points(&[(0.0, 0.0), (0.5, 0.5), (1.0, 1.0)]);
        assert_eq!(
            control_distribution(&collinear),
            ControlDistribution::Clustered
        );
        let mut collinear_input = base_input();
        collinear_input.control_points = Some(collinear);
        assert_eq!(
            assess_reconstruction_accuracy(&collinear_input)
                .unwrap()
                .absolute
                .grade,
            AccuracyGrade::Unverified
        );

        let duplicate = survey_points(&[(0.5, 0.5), (0.5, 0.5), (0.5, 0.5)]);
        assert_eq!(
            control_distribution(&duplicate),
            ControlDistribution::Clustered
        );

        let mut consumer_only = base_input();
        consumer_only.control_points = Some(vec![
            ReconstructionControlPoint {
                id: "img-1".into(),
                point_type: ControlPointType::Image,
                x: Some(0.1),
                y: Some(0.1),
                residual_m: None,
            },
            ReconstructionControlPoint {
                id: "img-2".into(),
                point_type: ControlPointType::Image,
                x: Some(0.9),
                y: Some(0.1),
                residual_m: None,
            },
            ReconstructionControlPoint {
                id: "gnss-1".into(),
                point_type: ControlPointType::GnssConsumer,
                x: Some(0.5),
                y: Some(0.9),
                residual_m: None,
            },
        ]);
        let consumer_result = assess_reconstruction_accuracy(&consumer_only).unwrap();
        assert_eq!(consumer_result.absolute.grade, AccuracyGrade::Unverified);
        assert!(
            consumer_result
                .warnings
                .join(" ")
                .contains("No survey-grade or RTK control points")
        );
    }

    #[test]
    fn certifies_centimeter_only_with_distributed_control_and_checkpoints() {
        let mut input = base_input();
        input.claimed_absolute_accuracy_m = Some(0.0);
        let result = assess_reconstruction_accuracy(&input).unwrap();
        assert_eq!(result.resolution.value_m, 0.01);
        assert_eq!(result.relative.value_m, Some(0.015));
        assert_eq!(result.uncertainty.as_ref().map(|u| u.value_m), Some(0.03));
        assert_eq!(
            result.absolute.control_distribution,
            ControlDistribution::WellDistributed
        );
        assert!(result.absolute.independently_validated);
        let expected_rms = ((0.02_f64.powi(2) + 0.03_f64.powi(2) + 0.04_f64.powi(2)) / 3.0).sqrt();
        assert!((result.absolute.value_m.unwrap() - expected_rms).abs() < 1e-10);
        assert_eq!(result.absolute.grade, AccuracyGrade::Centimeter);
        assert!(
            result
                .warnings
                .join(" ")
                .contains("Claimed absolute accuracy")
        );
        let warnings = result.warnings.join(" ");
        assert!(!warnings.contains("not certified"));
        assert!(!warnings.contains("unverified"));
        let labels = result.labels.join(" ");
        assert!(labels.contains("absolute accuracy: centimeter"));
        assert!(labels.contains("resolution: 0.01 m (GSD, not accuracy)"));
        assert!(labels.contains("relative accuracy: 0.015 m"));
        assert!(labels.contains("uncertainty: ±0.03 m"));
    }

    #[test]
    fn uncontrolled_phone_capture_never_gets_centimeter_grade() {
        let mut input = base_input();
        input.capture_method = ReconstructionCaptureMethod::Phone;
        input.control_points = Some(vec![]);
        input.independent_checkpoints = Some(vec![
            IndependentCheckpoint {
                id: "cp-1".into(),
                residual_m: 0.005,
            },
            IndependentCheckpoint {
                id: "cp-2".into(),
                residual_m: 0.006,
            },
        ]);
        input.camera_calibrated = Some(false);

        let result = assess_reconstruction_accuracy(&input).unwrap();
        assert_eq!(result.absolute.grade, AccuracyGrade::Unverified);
        let warnings = result.warnings.join(" ");
        assert!(warnings.contains("Phone capture without survey control"));
        assert!(warnings.contains("Camera calibration is missing"));
        assert!(warnings.contains("not certified"));
        assert!(
            !result
                .labels
                .join(" ")
                .contains("absolute accuracy: centimeter")
        );
    }

    #[test]
    fn invalid_resolution_throws_and_invalid_checkpoints_are_unverified() {
        for bad in [0.0, -0.01, f64::NAN, f64::INFINITY] {
            let mut input = base_input();
            input.resolution_m = bad;
            assert!(matches!(
                assess_reconstruction_accuracy(&input),
                Err(AccuracyPolicyError::InvalidResolution)
            ));
        }

        let mut no_checkpoints = base_input();
        no_checkpoints.independent_checkpoints = Some(vec![]);
        let result = assess_reconstruction_accuracy(&no_checkpoints).unwrap();
        assert!(!result.absolute.independently_validated);
        assert_eq!(result.absolute.grade, AccuracyGrade::Unverified);
        assert!(
            result
                .warnings
                .join(" ")
                .contains("independent checkpoints are missing")
        );

        let mut invalid_checkpoint = base_input();
        invalid_checkpoint.independent_checkpoints = Some(vec![IndependentCheckpoint {
            id: "cp-1".into(),
            residual_m: f64::NAN,
        }]);
        let invalid = assess_reconstruction_accuracy(&invalid_checkpoint).unwrap();
        assert!(!invalid.absolute.independently_validated);
        assert_eq!(invalid.absolute.grade, AccuracyGrade::Unverified);
    }

    #[test]
    fn reports_meter_grade_for_large_validated_residuals_and_preserves_uncertainty() {
        let mut input = base_input();
        input.capture_method = ReconstructionCaptureMethod::Satellite;
        input.resolution_m = 30.0;
        input.independent_checkpoints = Some(vec![
            IndependentCheckpoint {
                id: "cp-1".into(),
                residual_m: 4.0,
            },
            IndependentCheckpoint {
                id: "cp-2".into(),
                residual_m: 6.0,
            },
        ]);
        input.uncertainty_m = Some(8.0);
        let result = assess_reconstruction_accuracy(&input).unwrap();
        assert_eq!(result.absolute.grade, AccuracyGrade::Meter);
        let expected_rms = ((16.0 + 36.0) / 2.0_f64).sqrt();
        assert!((result.absolute.value_m.unwrap() - expected_rms).abs() < 1e-10);
        assert_eq!(result.resolution.value_m, 30.0);
        assert_eq!(result.uncertainty.as_ref().map(|u| u.value_m), Some(8.0));
    }
}
