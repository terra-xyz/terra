//! Cost-aware compute-provider market and task budgeting (RFC-014 economics,
//! consolidation sections 11.1/11.2/11.4/11.5). Providers make voluntary
//! offers; the planner filters by capability/privacy/acceptance, enforces a
//! budget ceiling, optimizes total expected cost plus delivery risk among
//! eligible offers, and emits a quote/receipt. No silent quality/budget lowering.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderOffer {
    pub provider_id: String,
    /// `phone` | `cpu` | `gpu` | `npu` | `specialized`.
    pub capability_class: String,
    pub accepted_task_profile: bool,
    pub privacy_ok: bool,
    pub acceptance_ok: bool,
    pub price: u64, // micro-units (arbitrary, provider-quoted)
    pub expected_hours: f64,
    pub risk: f64, // 0..1 delivery risk
    pub sponsored: bool,
    /// Additional capability classes the provider can execute (if empty the
    /// single `capability_class` is used).
    #[serde(default)]
    pub capability_classes: Vec<String>,
    /// Output profiles the provider can satisfy (e.g. `minimum`, `standard`).
    #[serde(default)]
    pub output_profiles: Vec<String>,
    /// Privacy/access classifications the provider may process.
    #[serde(default)]
    pub privacy_classes: Vec<String>,
    /// Optional residency/geographic restriction declared by the offer.
    #[serde(default)]
    pub data_residency: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskBudget {
    pub max_cost: u64,
    pub deadline_hours: f64,
    pub min_quality: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskRequirements {
    /// Required capability classes; `["any"]` or empty means any eligible class.
    pub capability_classes: Vec<String>,
    /// Required privacy classification handling (e.g. `public`, `private`).
    pub privacy_requirement: String,
    /// Minimum acceptable output profile. Cheaper methods cannot silently lower this.
    pub output_profile: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReconstructionTask {
    pub task_id: String,
    pub requirements: TaskRequirements,
    pub budget: TaskBudget,
    pub input_digests: Vec<String>,
    pub processing_manifest_digest: String,
    pub dependencies: Vec<String>,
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
    pub quote_id: String,
    pub quoted_cost: u64,
    pub actual_cost: u64,
    pub cpu_time: Option<f64>,
    pub gpu_time: Option<f64>,
    pub npu_time: Option<f64>,
    pub memory_peak: Option<f64>,
    pub storage: Option<f64>,
    pub network: Option<f64>,
    pub completed_stages: Vec<String>,
    pub output_digests: Vec<String>,
    pub processing_manifest_digest: String,
    pub input_digests: Vec<String>,
    pub validation_status: String,
}

/// Accepted offer quote linked to the task, processing identity and inputs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourceQuote {
    pub quote_id: String,
    pub task_id: String,
    pub provider_id: String,
    pub capability_class: String,
    pub quoted_cost: u64,
    pub max_cost: u64,
    pub expected_hours: f64,
    pub risk: f64,
    pub output_profile: String,
    pub processing_manifest_digest: String,
    pub input_digests: Vec<String>,
    pub dependencies: Vec<String>,
    pub sponsored: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SelectionResult {
    pub outcome: Outcome,
    pub quote: Option<ResourceQuote>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ResourceUsage {
    pub cpu_time: Option<f64>,
    pub gpu_time: Option<f64>,
    pub npu_time: Option<f64>,
    pub memory_peak: Option<f64>,
    pub storage: Option<f64>,
    pub network: Option<f64>,
    pub completed_stages: Vec<String>,
}

fn quote_id_for(task: &ReconstructionTask, offer: &ProviderOffer, profile: &str) -> String {
    let identity = serde_json::json!({
        "task_id": task.task_id,
        "provider_id": offer.provider_id,
        "price": offer.price,
        "manifest": task.processing_manifest_digest,
        "inputs": task.input_digests,
        "deps": task.dependencies,
        "profile": profile,
    });
    let s = serde_json::to_string(&identity).unwrap_or_default();
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex_encode(&h.finalize())
}

fn offer_supports_capability(offer: &ProviderOffer, required: &[String]) -> bool {
    if required.is_empty() || required.iter().any(|c| c == "any") {
        return true;
    }
    if required.iter().any(|c| c == &offer.capability_class) {
        return true;
    }
    offer
        .capability_classes
        .iter()
        .any(|c| required.iter().any(|r| r == c))
}

fn offer_supports_privacy(offer: &ProviderOffer, requirement: &str) -> bool {
    if !offer.privacy_ok {
        return false;
    }
    if requirement.is_empty() || requirement == "any" {
        return true;
    }
    if offer.privacy_classes.is_empty() {
        // Fail closed: an offer that declares no privacy classes may only
        // process public work; private/restricted requirements need an
        // explicit matching declaration.
        return requirement == "public";
    }
    offer
        .privacy_classes
        .iter()
        .any(|p| p == requirement || p == "any")
}

fn offer_supports_profile(offer: &ProviderOffer, required_profile: &str) -> bool {
    if offer.output_profiles.is_empty() {
        return true;
    }
    offer.output_profiles.iter().any(|p| p == required_profile)
}

fn offer_is_eligible(
    offer: &ProviderOffer,
    requirements: &TaskRequirements,
    budget: &TaskBudget,
) -> bool {
    offer.accepted_task_profile
        && offer.privacy_ok
        && offer.acceptance_ok
        && offer_supports_capability(offer, &requirements.capability_classes)
        && offer_supports_privacy(offer, &requirements.privacy_requirement)
        && offer_supports_profile(offer, &requirements.output_profile)
        && offer_supports_profile(offer, &budget.min_quality)
}

fn expected_risk_cost(offer: &ProviderOffer) -> f64 {
    let risk = offer.risk.clamp(0.0, 1.0);
    offer.price as f64 * (1.0 + risk)
}

/// Select an eligible offer for a task, enforcing capability/privacy/acceptance
/// constraints, deadline, and the authorized budget ceiling without lowering
/// the task's declared quality profile. Returns a quote linked to task/input/
/// manifest identity.
pub fn select_task_offer(task: &ReconstructionTask, offers: &[ProviderOffer]) -> SelectionResult {
    let eligible: Vec<&ProviderOffer> = offers
        .iter()
        .filter(|offer| offer_is_eligible(offer, &task.requirements, &task.budget))
        .collect();
    if eligible.is_empty() {
        return SelectionResult {
            outcome: Outcome::NoEligibleOffer,
            quote: None,
        };
    }
    // Both the task's output profile and the budget's min_quality must be
    // satisfied by the eligibility filter above; the explicit profile is never
    // silently lowered. If no eligible offer fits the ceiling/deadline, defer
    // or re-scope rather than overrun.
    let fitting: Vec<&ProviderOffer> = eligible
        .into_iter()
        .filter(|offer| {
            offer.price <= task.budget.max_cost
                && offer.expected_hours <= task.budget.deadline_hours
        })
        .collect();
    if fitting.is_empty() {
        return SelectionResult {
            outcome: Outcome::OverBudget,
            quote: None,
        };
    }
    let best = fitting
        .into_iter()
        .min_by(|a, b| {
            expected_risk_cost(a)
                .partial_cmp(&expected_risk_cost(b))
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| {
                    a.expected_hours
                        .partial_cmp(&b.expected_hours)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .then_with(|| a.provider_id.cmp(&b.provider_id))
        })
        .expect("fitting offers is non-empty");
    let quote = ResourceQuote {
        quote_id: quote_id_for(task, best, &task.requirements.output_profile),
        task_id: task.task_id.clone(),
        provider_id: best.provider_id.clone(),
        capability_class: best.capability_class.clone(),
        quoted_cost: best.price,
        max_cost: task.budget.max_cost,
        expected_hours: best.expected_hours,
        risk: best.risk,
        output_profile: task.requirements.output_profile.clone(),
        processing_manifest_digest: task.processing_manifest_digest.clone(),
        input_digests: task.input_digests.clone(),
        dependencies: task.dependencies.clone(),
        sponsored: best.sponsored,
    };
    SelectionResult {
        outcome: Outcome::Assigned(best.provider_id.clone()),
        quote: Some(quote),
    }
}

/// Legacy selection helper (kept compatible): filters by accepted profile,
/// privacy, acceptance; enforces budget/deadline; minimizes price × (1+risk).
pub fn select_offer(
    offers: &[ProviderOffer],
    budget: &TaskBudget,
) -> (Outcome, Option<ResourceReceipt>) {
    let task = ReconstructionTask {
        task_id: "task-1".into(),
        requirements: TaskRequirements {
            capability_classes: vec!["any".into()],
            privacy_requirement: "public".into(),
            output_profile: budget.min_quality.clone(),
        },
        budget: budget.clone(),
        input_digests: vec![],
        processing_manifest_digest: "manifest".into(),
        dependencies: vec![],
    };
    let result = select_task_offer(&task, offers);
    match result.outcome {
        Outcome::Assigned(provider_id) => {
            let quote = result.quote.expect("assigned quote");
            let receipt = ResourceReceipt {
                task_id: quote.task_id.clone(),
                provider_id: provider_id.clone(),
                quote_id: quote.quote_id.clone(),
                quoted_cost: quote.quoted_cost,
                actual_cost: quote.quoted_cost,
                processing_manifest_digest: quote.processing_manifest_digest.clone(),
                input_digests: quote.input_digests.clone(),
                validation_status: "pending".into(),
                ..Default::default()
            };
            (Outcome::Assigned(provider_id), Some(receipt))
        }
        other => (other, None),
    }
}

/// Finalize a task receipt from an accepted quote. The receipt is linked to
/// the task, provider, quote, processing manifest and output digests, and
/// refuses an actual cost above the authorized budget.
pub fn finalize_receipt(
    quote: &ResourceQuote,
    actual_cost: u64,
    output_digests: Vec<String>,
    validation_status: &str,
    usage: ResourceUsage,
) -> Result<ResourceReceipt, String> {
    if output_digests.is_empty() {
        return Err("receipt requires at least one output digest".into());
    }
    if output_digests.iter().any(|d| d.trim().is_empty()) {
        return Err("output digests must not be empty".into());
    }
    if validation_status.trim().is_empty() {
        return Err("validation_status is required".into());
    }
    if actual_cost > quote.max_cost {
        return Err(format!(
            "actual cost {actual_cost} exceeds authorized budget {}",
            quote.max_cost
        ));
    }
    Ok(ResourceReceipt {
        task_id: quote.task_id.clone(),
        provider_id: quote.provider_id.clone(),
        quote_id: quote.quote_id.clone(),
        quoted_cost: quote.quoted_cost,
        actual_cost,
        cpu_time: usage.cpu_time,
        gpu_time: usage.gpu_time,
        npu_time: usage.npu_time,
        memory_peak: usage.memory_peak,
        storage: usage.storage,
        network: usage.network,
        completed_stages: usage.completed_stages,
        output_digests,
        processing_manifest_digest: quote.processing_manifest_digest.clone(),
        input_digests: quote.input_digests.clone(),
        validation_status: validation_status.to_string(),
    })
}

/// Explicit requester budget authorization. Budgets cannot be exceeded or
/// changed silently; the caller must supply a non-empty authorization
/// reference and the new ceiling must not reduce the authorized budget.
pub fn authorize_budget_update(
    current: &TaskBudget,
    new_max_cost: u64,
    new_deadline_hours: f64,
    authorization_ref: &str,
) -> Result<TaskBudget, String> {
    if authorization_ref.trim().is_empty() {
        return Err("explicit requester authorization reference is required".into());
    }
    if new_max_cost < current.max_cost {
        return Err("budget update must not lower the authorized ceiling".into());
    }
    if !new_deadline_hours.is_finite() || new_deadline_hours < current.deadline_hours {
        return Err("deadline update must not shorten the authorized deadline".into());
    }
    Ok(TaskBudget {
        max_cost: new_max_cost,
        deadline_hours: new_deadline_hours,
        min_quality: current.min_quality.clone(),
    })
}

/// Deduplicate by processing identity (§11.4.1): same inputs/manifest/deps
/// reuse the existing result instead of recomputing.
pub fn dedup_key(inputs: &[String], manifest_digest: &str, deps: &[String]) -> String {
    let mut inputs = inputs.to_vec();
    inputs.sort();
    let mut deps = deps.to_vec();
    deps.sort();
    let identity = serde_json::json!({
        "inputs": inputs,
        "manifest": manifest_digest,
        "deps": deps,
    });
    let mut h = Sha256::new();
    h.update(
        serde_json::to_string(&identity)
            .unwrap_or_default()
            .as_bytes(),
    );
    hex_encode(&h.finalize())
}

/// Content-addressed dedup cache keyed by the processing identity.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DedupCache {
    entries: HashMap<String, String>,
}

impl DedupCache {
    /// Return an existing validated output digest if the processing identity
    /// matches, otherwise record the new output digest. The boolean is `true`
    /// when an existing result was reused (no recomputation).
    pub fn lookup_or_record(
        &mut self,
        inputs: &[String],
        manifest_digest: &str,
        deps: &[String],
        output_digest: &str,
    ) -> (String, bool) {
        let key = dedup_key(inputs, manifest_digest, deps);
        if let Some(existing) = self.entries.get(&key) {
            return (existing.clone(), true);
        }
        self.entries.insert(key, output_digest.to_string());
        (output_digest.to_string(), false)
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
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
    deps: &HashMap<String, Vec<String>>,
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
    deps: &HashMap<String, Vec<String>>,
    all: &[String],
) -> Vec<String> {
    recompute_affected(changed, deps, all)
}

/// Benchmark record: cost per ACCEPTED result under a declared quality profile
/// (§11.5). Cheaper-but-rejected is not a lower-cost accepted result.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BenchmarkReport {
    pub dataset: String,
    pub engine: String,
    pub engine_version: String,
    pub hardware_class: String,
    pub provider_price: u64,
    pub accepted: bool,
    pub cost_per_accepted: Option<u64>,
    pub quality_metrics: serde_json::Value,
    #[serde(default)]
    pub model_checkpoint_identity: Option<String>,
    #[serde(default)]
    pub evidence_conditions: String,
    #[serde(default)]
    pub output_profile: String,
    #[serde(default)]
    pub acceptance_criteria: String,
    #[serde(default)]
    pub elapsed_seconds: Option<f64>,
    #[serde(default)]
    pub storage_cost: u64,
    #[serde(default)]
    pub transfer_cost: u64,
    #[serde(default)]
    pub total_cost: u64,
    #[serde(default)]
    pub resource_consumption: serde_json::Value,
    #[serde(default)]
    pub coverage: Option<f64>,
    #[serde(default)]
    pub geometric_error: Option<f64>,
    #[serde(default)]
    pub uncertainty: Option<f64>,
    #[serde(default)]
    pub validation_status: String,
    #[serde(default)]
    pub retry_count: u32,
    #[serde(default)]
    pub reproducibility_limitations: Vec<String>,
    #[serde(default)]
    pub baseline_comparison: Option<serde_json::Value>,
}

/// Finalize a benchmark report. Total cost includes provider price plus
/// relevant storage and transfer costs. `cost_per_accepted` is recorded only
/// for an accepted, non-rejected result; a cheaper rejected result has no
/// lower-cost accepted figure.
pub fn finalize_benchmark(mut b: BenchmarkReport) -> BenchmarkReport {
    let total = b
        .provider_price
        .saturating_add(b.storage_cost)
        .saturating_add(b.transfer_cost);
    b.total_cost = total;
    let validation_failed = matches!(
        b.validation_status.to_ascii_lowercase().as_str(),
        "rejected" | "failed" | "invalid" | "not_accepted"
    );
    if validation_failed {
        b.accepted = false;
    }
    b.cost_per_accepted = b.accepted.then_some(total);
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
            capability_classes: vec!["cpu".into()],
            output_profiles: vec!["standard".into()],
            privacy_classes: vec!["public".into()],
            data_residency: None,
        }
    }

    fn task(profile: &str, max_cost: u64) -> ReconstructionTask {
        ReconstructionTask {
            task_id: "task-42".into(),
            requirements: TaskRequirements {
                capability_classes: vec!["cpu".into()],
                privacy_requirement: "public".into(),
                output_profile: profile.into(),
            },
            budget: TaskBudget {
                max_cost,
                deadline_hours: 10.0,
                min_quality: profile.into(),
            },
            input_digests: vec!["img-a".into(), "img-b".into()],
            processing_manifest_digest: "manifest-digest-1".into(),
            dependencies: vec!["dep-1".into()],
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
            min_quality: "standard".into(),
        };
        let (o, receipt) = select_offer(&offers, &budget);
        assert_eq!(o, Outcome::Assigned("cheap".into()));
        assert_eq!(receipt.unwrap().provider_id, "cheap");
    }

    #[test]
    fn registers_and_filters_two_capability_classes() {
        let mut gpu = offer("gpu-provider", 80, 0.05, true);
        gpu.capability_class = "gpu".into();
        gpu.capability_classes = vec!["gpu".into()];
        let mut cpu = offer("cpu-provider", 120, 0.05, true);
        cpu.capability_class = "cpu".into();
        cpu.capability_classes = vec!["cpu".into()];
        let offers = vec![gpu.clone(), cpu.clone()];
        // CPU task rejects the cheaper GPU offer because capability doesn't match.
        let cpu_task = task("standard", 1000);
        let result = select_task_offer(&cpu_task, &offers);
        assert_eq!(result.outcome, Outcome::Assigned("cpu-provider".into()));
        // GPU task can only use the GPU offer.
        let mut gpu_task = task("standard", 1000);
        gpu_task.requirements.capability_classes = vec!["gpu".into()];
        let result = select_task_offer(&gpu_task, &offers);
        assert_eq!(result.outcome, Outcome::Assigned("gpu-provider".into()));
        let quote = result.quote.expect("quote");
        assert_eq!(quote.processing_manifest_digest, "manifest-digest-1");
        assert_eq!(quote.task_id, "task-42");
    }

    #[test]
    fn rejects_offer_failing_capability_privacy_or_acceptance() {
        let offers = vec![offer("bad", 10, 0.0, false)];
        let budget = TaskBudget {
            max_cost: 1000,
            deadline_hours: 10.0,
            min_quality: "standard".into(),
        };
        let (o, _) = select_offer(&offers, &budget);
        assert_eq!(o, Outcome::NoEligibleOffer);

        // privacy rejection
        let mut private_offer = offer("public-only", 10, 0.0, true);
        private_offer.privacy_classes = vec!["public".into()];
        let mut private_task = task("standard", 1000);
        private_task.requirements.privacy_requirement = "private".into();
        assert_eq!(
            select_task_offer(&private_task, &[private_offer]).outcome,
            Outcome::NoEligibleOffer
        );

        // acceptance/output-profile rejection (no silent quality lowering)
        let mut low_profile = offer("low-only", 5, 0.0, true);
        low_profile.output_profiles = vec!["minimum".into()];
        let high_task = task("high_assurance", 1000);
        assert_eq!(
            select_task_offer(&high_task, &[low_profile]).outcome,
            Outcome::NoEligibleOffer
        );
    }

    #[test]
    fn enforces_budget_ceiling_without_lowering_quality() {
        let offers = vec![offer("ok", 5000, 0.0, true)];
        let budget = TaskBudget {
            max_cost: 1000,
            deadline_hours: 10.0,
            min_quality: "standard".into(),
        };
        let (o, _) = select_offer(&offers, &budget);
        assert_eq!(o, Outcome::OverBudget);
        let result = select_task_offer(&task("standard", 1000), &offers);
        assert_eq!(result.outcome, Outcome::OverBudget);
        assert!(result.quote.is_none());
        // Explicit requester authorization is required to change budget.
        assert!(authorize_budget_update(&budget, 6000, 10.0, "").is_err());
        let updated = authorize_budget_update(&budget, 6000, 12.0, "req-auth-1").unwrap();
        assert_eq!(updated.max_cost, 6000);
        assert_eq!(
            select_task_offer(&task("standard", 6000), &offers).outcome,
            Outcome::Assigned("ok".into())
        );
    }

    #[test]
    fn quote_and_receipt_link_task_quote_manifest_and_output_digests() {
        let offers = vec![offer("worker-a", 250, 0.2, true)];
        let result = select_task_offer(&task("standard", 500), &offers);
        let quote = result.quote.unwrap();
        assert_eq!(quote.quoted_cost, 250);
        assert_eq!(quote.task_id, "task-42");
        assert_eq!(quote.processing_manifest_digest, "manifest-digest-1");
        assert_eq!(quote.input_digests, vec!["img-a", "img-b"]);
        assert_eq!(quote.quote_id.len(), 64);

        let receipt = finalize_receipt(
            &quote,
            240,
            vec!["output-digest-1".into()],
            "pending_validation",
            ResourceUsage {
                cpu_time: Some(42.0),
                memory_peak: Some(2048.0),
                completed_stages: vec!["reconstruct".into()],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(receipt.task_id, "task-42");
        assert_eq!(receipt.quote_id, quote.quote_id);
        assert_eq!(receipt.output_digests, vec!["output-digest-1"]);
        assert_eq!(receipt.processing_manifest_digest, "manifest-digest-1");
        assert_eq!(receipt.cpu_time, Some(42.0));

        // No receipt without output digest; no silent budget overrun.
        assert!(
            finalize_receipt(&quote, 100, vec![], "pending", ResourceUsage::default()).is_err()
        );
        assert!(
            finalize_receipt(
                &quote,
                9999,
                vec!["out".into()],
                "pending",
                ResourceUsage::default()
            )
            .is_err()
        );
    }

    #[test]
    fn dedup_reuses_identical_processing_identity() {
        let a = dedup_key(&["img1".into(), "img2".into()], "manifest-1", &[]);
        let c = dedup_key(&["img2".into(), "img1".into()], "manifest-1", &[]);
        assert_eq!(a, c, "input order should not create duplicate work");
        assert_ne!(a, dedup_key(&["img1".into()], "manifest-1", &[]));
        assert_ne!(
            a,
            dedup_key(&["img1".into(), "img2".into()], "manifest-2", &[])
        );
        assert_ne!(
            a,
            dedup_key(
                &["img1".into(), "img2".into()],
                "manifest-1",
                &["dep-1".into()]
            )
        );

        let mut cache = DedupCache::default();
        let (out, reused) =
            cache.lookup_or_record(&["img1".into(), "img2".into()], "manifest-1", &[], "out-1");
        assert_eq!(out, "out-1");
        assert!(!reused);
        let (out2, reused2) = cache.lookup_or_record(
            &["img2".into(), "img1".into()],
            "manifest-1",
            &[],
            "out-ignored",
        );
        assert_eq!(out2, "out-1");
        assert!(reused2);
        assert_eq!(cache.len(), 1);
    }

    #[test]
    fn incremental_recompute_only_affected() {
        let mut deps = HashMap::new();
        deps.insert("A".into(), vec![]);
        deps.insert("B".into(), vec!["A".into()]);
        deps.insert("C".into(), vec!["B".into()]);
        deps.insert("D".into(), vec![]);
        let all = vec![
            "A".to_string(),
            "B".to_string(),
            "C".to_string(),
            "D".to_string(),
        ];
        let affected = incremental_scope(&["A".to_string()], &deps, &all);
        assert!(affected.contains(&"A".to_string()));
        assert!(affected.contains(&"B".to_string()));
        assert!(affected.contains(&"C".to_string()));
        assert!(!affected.contains(&"D".to_string()));
        assert_eq!(affected.len(), 3);
    }

    #[test]
    fn benchmark_cost_per_accepted_includes_all_costs_and_excludes_rejected() {
        let mut base = BenchmarkReport {
            dataset: "yaounde-site-1".into(),
            engine: "colmap".into(),
            engine_version: "3.9".into(),
            hardware_class: "cpu".into(),
            provider_price: 42,
            accepted: true,
            cost_per_accepted: None,
            quality_metrics: json!({"coverage": 0.8, "geometric_error_m": 0.05}),
            model_checkpoint_identity: None,
            evidence_conditions: "24 overlapping phone images".into(),
            output_profile: "minimum".into(),
            acceptance_criteria: "profile-minimum/v1".into(),
            elapsed_seconds: Some(3600.0),
            storage_cost: 5,
            transfer_cost: 3,
            total_cost: 0,
            resource_consumption: json!({"cpu_seconds": 3400}),
            coverage: Some(0.8),
            geometric_error: Some(0.05),
            uncertainty: Some(0.06),
            validation_status: "technically_valid".into(),
            retry_count: 0,
            reproducibility_limitations: vec!["phone camera intrinsics estimated".into()],
            baseline_comparison: None,
        };
        let ok = finalize_benchmark(base.clone());
        assert_eq!(ok.total_cost, 50);
        assert_eq!(ok.cost_per_accepted, Some(50));
        assert_eq!(ok.validation_status, "technically_valid");

        base.accepted = false;
        base.provider_price = 1;
        let rejected = finalize_benchmark(base.clone());
        assert_eq!(rejected.cost_per_accepted, None);

        let mut inconsistent = base.clone();
        inconsistent.accepted = true;
        inconsistent.validation_status = "rejected".into();
        let rejected2 = finalize_benchmark(inconsistent);
        assert!(!rejected2.accepted);
        assert_eq!(rejected2.cost_per_accepted, None);
    }
}
