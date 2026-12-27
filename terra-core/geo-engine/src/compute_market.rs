//! Cost-aware compute-provider market and task budgeting (RFC-014 economics,
//! consolidation sections 11.1/11.2/11.4/11.5). Providers make voluntary
//! offers; the planner filters by capability/privacy/acceptance, enforces a
//! budget ceiling, optimizes total expected cost plus delivery risk among
//! eligible offers, and emits a resource receipt. No silent quality/budget lowering.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderOffer {
    pub provider_id: String,
    pub capability_class: String, // phone | cpu | gpu | npu | specialized
    pub accepted_task_profile: bool,
    pub privacy_ok: bool,
    pub acceptance_ok: bool,
    pub price: u64, // micro-units (arbitrary, provider-quoted)
    pub expected_hours: f64,
    pub risk: f64, // 0..1 delivery risk
    pub sponsored: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskBudget {
    pub max_cost: u64,
    pub deadline_hours: f64,
    pub min_quality: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum Outcome {
    Assigned(String), // provider_id
    OverBudget,       // eligible offers exceed ceiling -> defer/re-scope
    NoEligibleOffer,  // nothing meets capability/privacy/acceptance
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ResourceReceipt {
    pub task_id: String,
    pub provider_id: String,
    pub quoted_cost: u64,
    pub actual_cost: u64,
    pub cpu_time: Option<f64>,
    pub gpu_time: Option<f64>,
    pub memory_peak: Option<f64>,
    pub storage: Option<f64>,
    pub network: Option<f64>,
    pub completed_stages: Vec<String>,
    pub output_digests: Vec<String>,
    pub validation_status: String,
}

/// Filter eligible offers and enforce budget. Among eligible, pick min
/// (cost * risk_factor) = total expected cost/delivery risk (§11.1/§11.3).
pub fn select_offer(
    offers: &[ProviderOffer],
    budget: &TaskBudget,
) -> (Outcome, Option<ResourceReceipt>) {
    let eligible: Vec<&ProviderOffer> = offers
        .iter()
        .filter(|o| o.accepted_task_profile && o.privacy_ok && o.acceptance_ok)
        .collect();
    if eligible.is_empty() {
        return (Outcome::NoEligibleOffer, None);
    }
    // Any eligible offer that fits budget; if none fits, do not silently lower
    // quality -> defer/over budget.
    let fitting: Vec<&&ProviderOffer> = eligible
        .iter()
        .filter(|o| o.price <= budget.max_cost && o.expected_hours <= budget.deadline_hours)
        .collect();
    if fitting.is_empty() {
        return (Outcome::OverBudget, None);
    }
    // Cheapest sufficient engine: minimize cost*(1+risk) (§11.3/§11.4).
    let best = fitting
        .into_iter()
        .min_by(|a, b| {
            let ka = a.price as f64 * (1.0 + a.risk);
            let kb = b.price as f64 * (1.0 + b.risk);
            ka.partial_cmp(&kb).unwrap_or(std::cmp::Ordering::Equal)
        })
        .copied()
        .unwrap();
    let receipt = ResourceReceipt {
        task_id: "task-1".into(),
        provider_id: best.provider_id.clone(),
        quoted_cost: best.price,
        actual_cost: best.price,
        ..Default::default()
    };
    (Outcome::Assigned(best.provider_id.clone()), Some(receipt))
}

/// Deduplicate by processing identity (§11.4.1): same inputs/manifest/deps
/// reuse the existing result instead of recomputing.
pub fn dedup_key(inputs: &[String], manifest_digest: &str, deps: &[String]) -> String {
    let mut s = String::new();
    for i in inputs {
        s.push_str(i);
        s.push('|');
    }
    s.push_str(manifest_digest);
    for d in deps {
        s.push_str("::");
        s.push_str(d);
    }
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex_encode(&h.finalize())
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0xf) as usize] as char);
    }
    out
}

/// Dependency-aware recompute: only affected components are recomputed when
/// dependencies permit (§11.4.2). Returns the subset of component ids to
/// recompute given the changed set and their dependency edges.
pub fn recompute_affected(
    changed: &[String],
    deps: &std::collections::HashMap<String, Vec<String>>,
    all: &[String],
) -> Vec<String> {
    let mut seen: std::collections::HashSet<String> = changed.iter().cloned().collect();
    // BFS downstream: any component depending (transitively) on a changed one.
    loop {
        let mut grew = false;
        for (comp, ds) in deps {
            if ds.iter().any(|d| seen.contains(d)) && seen.insert(comp.clone()) {
                grew = true;
            }
        }
        if !grew {
            break;
        }
    }
    all.iter().filter(|c| seen.contains(*c)).cloned().collect()
}

/// Incremental processing: when only a scoped component changes, unrelated
/// outputs remain valid (RFC-015 §3.5.2 / §11.4.2).
pub fn incremental_scope(
    changed: &[String],
    deps: &std::collections::HashMap<String, Vec<String>>,
    all: &[String],
) -> Vec<String> {
    recompute_affected(changed, deps, all)
}

/// Benchmark record: cost per ACCEPTED result under a declared quality profile
/// (§11.5). Cheaper-but-rejected is not a lower-cost accepted result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BenchmarkReport {
    pub dataset: String,
    pub engine: String,
    pub engine_version: String,
    pub hardware_class: String,
    pub provider_price: u64,
    pub accepted: bool,
    pub cost_per_accepted: Option<u64>,
    pub quality_metrics: serde_json::Value,
}

pub fn finalize_benchmark(mut b: BenchmarkReport) -> BenchmarkReport {
    if b.accepted {
        b.cost_per_accepted = Some(b.provider_price);
    } else {
        b.cost_per_accepted = None;
    }
    b
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn offer(id: &str, price: u64, risk: f64, ok: bool) -> ProviderOffer {
        ProviderOffer {
            provider_id: id.into(),
            capability_class: "cpu".into(),
            accepted_task_profile: ok,
            privacy_ok: ok,
            acceptance_ok: ok,
            price,
            expected_hours: 1.0,
            risk,
            sponsored: false,
        }
    }

    #[test]
    fn picks_lower_cost_eligible_offer() {
        let offers = vec![
            offer("cheap", 100, 0.1, true),
            offer("pricy", 300, 0.0, true),
        ];
        let budget = TaskBudget {
            max_cost: 1000,
            deadline_hours: 10.0,
            min_quality: "min".into(),
        };
        let (o, receipt) = select_offer(&offers, &budget);
        assert_eq!(o, Outcome::Assigned("cheap".into()));
        assert_eq!(receipt.unwrap().provider_id, "cheap");
    }

    #[test]
    fn rejects_offer_failing_capability_or_acceptance() {
        let offers = vec![offer("bad", 10, 0.0, false)];
        let budget = TaskBudget {
            max_cost: 1000,
            deadline_hours: 10.0,
            min_quality: "min".into(),
        };
        let (o, _) = select_offer(&offers, &budget);
        assert_eq!(o, Outcome::NoEligibleOffer);
    }

    #[test]
    fn enforces_budget_ceiling_without_lowering_quality() {
        let offers = vec![offer("ok", 5000, 0.0, true)];
        let budget = TaskBudget {
            max_cost: 1000,
            deadline_hours: 10.0,
            min_quality: "min".into(),
        };
        let (o, _) = select_offer(&offers, &budget);
        assert_eq!(o, Outcome::OverBudget);
    }

    #[test]
    fn dedup_reuses_identical_processing_identity() {
        let a = dedup_key(&["img1".into(), "img2".into()], "manifest-1", &[]);
        let c = dedup_key(&["img1".into(), "img2".into()], "manifest-1", &[]);
        assert_eq!(a, c);
        assert_ne!(a, dedup_key(&["img1".into()], "manifest-1", &[]));
    }

    #[test]
    fn incremental_recompute_only_affected() {
        let mut deps = std::collections::HashMap::new();
        deps.insert("A".into(), vec![]);
        deps.insert("B".into(), vec!["A".into()]);
        deps.insert("C".into(), vec!["B".into()]);
        deps.insert("D".into(), vec![]);
        let affected = incremental_scope(
            &["A".to_string()],
            &deps,
            &[
                "A".to_string(),
                "B".to_string(),
                "C".to_string(),
                "D".to_string(),
            ],
        );
        assert!(affected.contains(&"A".to_string()));
        assert!(affected.contains(&"B".to_string()));
        assert!(affected.contains(&"C".to_string()));
        assert!(!affected.contains(&"D".to_string()));
    }

    #[test]
    fn benchmark_cost_per_accepted_only_when_accepted() {
        let ok = finalize_benchmark(BenchmarkReport {
            dataset: "d".into(),
            engine: "e".into(),
            engine_version: "1".into(),
            hardware_class: "cpu".into(),
            provider_price: 42,
            accepted: true,
            cost_per_accepted: None,
            quality_metrics: json!({}),
        });
        assert_eq!(ok.cost_per_accepted, Some(42));
        let bad = finalize_benchmark(BenchmarkReport {
            dataset: "d".into(),
            engine: "e".into(),
            engine_version: "1".into(),
            hardware_class: "cpu".into(),
            provider_price: 99,
            accepted: false,
            cost_per_accepted: None,
            quality_metrics: json!({}),
        });
        assert_eq!(bad.cost_per_accepted, None);
    }
}
