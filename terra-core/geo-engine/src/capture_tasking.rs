//! Uncertainty-to-capture tasking (RFC-015 §4.1, Chapter 11 §11.9).
//!
//! When a region-level evidence support map does not meet a declared tolerance
//! profile, the gap becomes an explicit capture task. Missing or model-reported
//! uncertainty is a reason to collect evidence, never a value to average away
//! or silently replace with a default.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::component_package::ComponentPackage;
use crate::tolerance::{RegionToleranceResult, evaluate_support_map, resolve_tolerance_profile};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureTask {
    pub task_id: String,
    pub region_id: String,
    /// 1 = highest priority (missing/unknown/model-reported physical support).
    pub priority: u8,
    pub reason: String,
    pub current_status: String,
    pub current_provenance: String,
    pub target_profile: String,
    pub required_uncertainty_m: Option<f64>,
    pub recommended_actions: Vec<String>,
    pub acceptance_criteria: Vec<String>,
}

fn task_id(profile: &str, region: &str, reasons: &[String]) -> String {
    let identity = format!("{profile}\n{region}\n{}", reasons.join("|"));
    let digest = Sha256::digest(identity.as_bytes());
    format!("capture-{:x}", digest)
        .chars()
        .take(24)
        .collect::<String>()
}

fn region_task(
    profile_id: &str,
    profile_class: &str,
    max_uncertainty_m: Option<f64>,
    result: &RegionToleranceResult,
) -> Option<CaptureTask> {
    if result.within_tolerance {
        return None;
    }
    let reasons = if result.reasons.is_empty() {
        vec!["region does not meet the declared tolerance profile".to_string()]
    } else {
        result.reasons.clone()
    };

    let physical_gap = matches!(
        result.uncertainty_status.as_str(),
        "unavailable" | "not_estimated" | "model_reported"
    ) || result.provenance_class == "unknown";
    let priority = if physical_gap { 1 } else { 2 };

    let mut actions: Vec<String> = Vec::new();
    fn push_unique(actions: &mut Vec<String>, action: &str) {
        if !actions.iter().any(|existing| existing == action) {
            actions.push(action.to_string());
        }
    }
    if result.provenance_class == "unknown" {
        push_unique(
            &mut actions,
            "capture source imagery/LiDAR or survey evidence for the region and record source evidence ids and digests",
        );
    }
    if matches!(
        result.uncertainty_status.as_str(),
        "unavailable" | "not_estimated"
    ) {
        push_unique(
            &mut actions,
            "collect additional capture or survey control for the region and report a numeric uncertainty with method and units",
        );
    }
    if result.uncertainty_status == "model_reported" {
        push_unique(
            &mut actions,
            "replace model-reported confidence with an independently measured/estimated uncertainty from survey control or checkpoints",
        );
    }
    if max_uncertainty_m.is_some() && physical_gap {
        push_unique(
            &mut actions,
            "re-capture the region with closer range, higher overlap, or surveyed control points",
        );
    } else if max_uncertainty_m.is_some() {
        push_unique(
            &mut actions,
            "add distributed survey control or independent checkpoints to tighten the region uncertainty",
        );
        push_unique(
            &mut actions,
            "re-capture the region at closer range or higher resolution",
        );
    }
    if profile_class == "measurement" && actions.is_empty() {
        push_unique(
            &mut actions,
            "obtain evidence that satisfies the declared measurement profile",
        );
    }

    let mut acceptance_criteria = Vec::new();
    if let Some(limit) = max_uncertainty_m {
        acceptance_criteria.push(format!(
            "region uncertainty measured/estimated and <= {limit} m"
        ));
    } else {
        acceptance_criteria.push(
            "region uncertainty explicitly reported with method, status and units".to_string(),
        );
    }
    acceptance_criteria.push(format!(
        "region provenance accepted by tolerance profile {profile_id}"
    ));
    acceptance_criteria.push(
        "support map updated with source evidence ids/digests and processing manifest reference"
            .to_string(),
    );

    Some(CaptureTask {
        task_id: task_id(profile_id, &result.region_id, &reasons),
        region_id: result.region_id.clone(),
        priority,
        reason: reasons.join("; "),
        current_status: result.uncertainty_status.clone(),
        current_provenance: result.provenance_class.clone(),
        target_profile: profile_id.to_string(),
        required_uncertainty_m: max_uncertainty_m,
        recommended_actions: actions,
        acceptance_criteria,
    })
}

/// Plan capture tasks from a region-level evidence support map. Returns no task
/// for regions that already satisfy the declared profile.
pub fn plan_capture_tasks(
    support_map: &Value,
    tolerance_profile_ref: &str,
) -> Result<Vec<CaptureTask>, String> {
    let profile = resolve_tolerance_profile(tolerance_profile_ref)
        .ok_or_else(|| format!("unknown tolerance profile '{tolerance_profile_ref}'"))?;
    let evaluation = evaluate_support_map(support_map, &profile)?;
    let mut tasks: Vec<CaptureTask> = evaluation
        .regions
        .iter()
        .filter_map(|region| {
            region_task(
                &profile.profile_id,
                &profile.class,
                profile.max_uncertainty_m,
                region,
            )
        })
        .collect();
    tasks.sort_by(|a, b| {
        a.priority
            .cmp(&b.priority)
            .then_with(|| a.region_id.cmp(&b.region_id))
    });
    Ok(tasks)
}

/// Plan capture tasks for a submitted package using its own tolerance profile
/// unless an explicit profile is supplied.
pub fn plan_package_capture_tasks(
    pkg: &ComponentPackage,
    tolerance_profile_ref: Option<&str>,
) -> Result<Vec<CaptureTask>, String> {
    let profile_id = tolerance_profile_ref
        .or(pkg.tolerance_profile_ref.as_deref())
        .ok_or_else(|| "package has no tolerance_profile_ref".to_string())?;
    let map = pkg
        .evidence_support_map
        .as_ref()
        .ok_or_else(|| "package has no evidence support map".to_string())?;
    plan_capture_tasks(map, profile_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn support_map(uncertainty: Value, provenance: &str) -> Value {
        json!({
            "regions": [{
                "region_id": "roof-plane-1",
                "component_type": "roof",
                "provenance_class": provenance,
                "source_evidence_ids": ["ev-1"],
                "uncertainty": uncertainty
            }]
        })
    }

    #[test]
    fn adequate_region_produces_no_capture_task() {
        let map = support_map(
            json!({"method":"survey","status":"measured","value":0.02,"units":"m"}),
            "surveyed",
        );
        let tasks = plan_capture_tasks(&map, "measurement/standard-v1").unwrap();
        assert!(tasks.is_empty());
    }

    #[test]
    fn missing_uncertainty_becomes_high_priority_capture_task() {
        let map = support_map(
            json!({"method":"none","status":"not_estimated"}),
            "reconstructed",
        );
        let tasks = plan_capture_tasks(&map, "measurement/standard-v1").unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].priority, 1);
        assert_eq!(tasks[0].region_id, "roof-plane-1");
        assert_eq!(tasks[0].required_uncertainty_m, Some(0.5));
        assert!(tasks[0].reason.contains("not_estimated"));
        assert!(!tasks[0].recommended_actions.is_empty());
        // Deterministic id for identical input.
        let again = plan_capture_tasks(&map, "measurement/standard-v1").unwrap();
        assert_eq!(tasks[0].task_id, again[0].task_id);
    }

    #[test]
    fn model_reported_confidence_is_not_physical_uncertainty() {
        let map = support_map(
            json!({"method":"model_confidence","status":"model_reported","value":0.01,"units":"m","source":"model"}),
            "reconstructed",
        );
        let tasks = plan_capture_tasks(&map, "measurement/survey-v1").unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].priority, 1);
        assert!(tasks[0].current_status == "model_reported");
    }

    #[test]
    fn widened_uncertainty_generates_targeted_task() {
        let map = support_map(
            json!({"method":"gnss","status":"estimated","interval":[0.4,1.2],"units":"m"}),
            "observed",
        );
        let tasks = plan_capture_tasks(&map, "measurement/standard-v1").unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].priority, 2);
        assert!(tasks[0].reason.contains("exceeds profile limit"));
    }

    #[test]
    fn unknown_tolerance_profile_is_rejected() {
        let map = support_map(json!({"method":"none","status":"not_estimated"}), "unknown");
        assert!(plan_capture_tasks(&map, "does-not-exist").is_err());
    }
}
