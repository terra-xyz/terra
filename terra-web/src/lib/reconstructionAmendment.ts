// Reconstruction amendment client (RFC-013/RFC-014/RFC-015, Book of Intents
// Chapter 11, 2026-12-26 amendment).
//
// Wire types mirror the Rust API's snake_case JSON. Client helpers here are
// presentation/preflight only: the geo-engine and API remain authoritative for
// eligibility, tolerance evaluation, validation-state transitions, and
// persisted records. Nothing in this module turns model confidence, GSD, or
// human-authored design geometry into protocol truth.

import { API_BASE } from './constants'
import { buildSignedHeaders, type WalletRequestSigner } from './signedRequest'
import type { ReconstructionAccuracyInputApi } from './reconstruction'

export type ProvenanceClass =
  | 'imported'
  | 'observed'
  | 'surveyed'
  | 'reconstructed'
  | 'inferred'
  | 'manually_corrected'
  | 'human_authored'
  | 'unknown'

export const PROVENANCE_CLASSES: readonly ProvenanceClass[] = [
  'imported',
  'observed',
  'surveyed',
  'reconstructed',
  'inferred',
  'manually_corrected',
  'human_authored',
  'unknown',
]

export type ValidationStateName =
  | 'pending'
  | 'technically_valid'
  | 'independently_valid'
  | 'rejected'

export const VALIDATION_STATES: readonly ValidationStateName[] = [
  'pending',
  'technically_valid',
  'independently_valid',
  'rejected',
]

export type AssetKind =
  | 'canonical_measurement'
  | 'measurement'
  | 'measurement_mesh'
  | 'measurement_point_cloud'
  | 'presentation_only'
  | 'splat'
  | 'neural_field'
  | 'lod_visual'
  | 'textures'

export const PRESENTATION_ASSET_KINDS: readonly string[] = [
  'presentation_only',
  'splat',
  'neural_field',
  'lod_visual',
  'textures',
]

export type UncertaintyStatus =
  | 'measured'
  | 'estimated'
  | 'model_reported'
  | 'unavailable'
  | 'not_estimated'

export const UNCERTAINTY_STATUSES: readonly UncertaintyStatus[] = [
  'measured',
  'estimated',
  'model_reported',
  'unavailable',
  'not_estimated',
]

export interface SupportMapUncertainty {
  method: string
  status: UncertaintyStatus | string
  value?: number
  interval?: [number, number]
  units?: string
  source?: string
  limitation?: string
}

export interface SupportMapRegion {
  region_id: string
  component_type?: string
  provenance_class: ProvenanceClass | string
  source_evidence_ids?: string[]
  uncertainty: SupportMapUncertainty
}

export type SupportMapWire = { regions: SupportMapRegion[] } | SupportMapRegion[]

export interface ProcessingManifest {
  input_evidence_ids: string[]
  input_digests: string[]
  engine_id: string
  software_version: string
  processing_mode: 'deterministic' | 'ai_assisted' | 'ai_inference' | string
  model_id?: string | null
  model_version?: string | null
  model_checkpoint_digest?: string | null
  runtime_identity?: string | null
  container_digest?: string | null
  configuration_digest?: string | null
  random_seed?: string | null
  hardware?: unknown
  coordinate_transforms?: unknown[]
  output_artifact_digest: string
  canonical_geometry_digest: string
  quality_uncertainty_report: unknown
  dependencies?: string[]
  source_artifact_digest?: string | null
  authoring_tool?: unknown
  conversion?: unknown
}

export interface BoundingVolumeWire {
  min: number[]
  max: number[]
}

export interface ComponentPackagePayload {
  component_id: string
  physical_entity_id: string
  parent_id?: string | null
  related_ids?: string[] | null
  component_type: string
  geometry_artifact: string
  format: string
  format_version: string
  geometry_digest: string
  digest_algorithm_version: string
  crs: string
  elevation_ref: string
  vertical_units: string
  local_frame?: unknown
  global_transform?: number[] | null
  bounding_volume: BoundingVolumeWire
  spatial_extent: unknown
  resolution: number
  lod: number
  source_evidence_refs: string[]
  reconstruction_engine_id: string
  reconstruction_engine_version: string
  processing_configuration?: unknown
  creation_timestamp: string
  resource_usage_receipt?: unknown
  accuracy?: number | null
  uncertainty?: number | null
  coverage?: unknown
  confidence?: number | null
  provenance_classification: ProvenanceClass | string
  dependencies?: string[] | null
  overlap_ids?: string[] | null
  privacy_classification: string
  access_policy: unknown
  validation_state?: string
  version_lineage: unknown
  evidence_support_map?: SupportMapWire | null
  source_artifact_digest?: string | null
  processing_manifest_digest?: string | null
  asset_kind?: AssetKind | string | null
  tolerance_profile_ref?: string | null
  accuracy_input?: ReconstructionAccuracyInputApi | null
}

export interface SubmitComponentRequest {
  package: ComponentPackagePayload
  geometry?: string
  processing_manifest?: ProcessingManifest
}

export interface ComponentRow {
  id: string
  component_id: string
  component_version: string
  physical_entity_id: string
  component_type: string
  validation_state: ValidationStateName | string
  geometry_digest: string
  digest_algorithm_version: string
  source_artifact_digest: string | null
  processing_manifest_digest: string | null
  package_digest: string | null
  processing_manifest: ProcessingManifest | null
  evidence_support_map: SupportMapWire | null
  asset_kind: AssetKind | string | null
  tolerance_profile_ref: string | null
  crs: string
  elevation_ref: string
  vertical_units: string
  bounding_volume: unknown
  spatial_extent: unknown
  resolution: number
  lod: number
  reconstruction_engine_id: string
  reconstruction_engine_version: string
  creation_timestamp: string
  provenance_classification: ProvenanceClass | string
  privacy_classification: string
  access_policy: unknown
  version_lineage: unknown
  accuracy_assessment: unknown
  created_at: string
}

// ---- CAD/BIM ingestion, scoped change sets, preserved conflicts ------------

export interface SemanticRelationship {
  subject: string
  predicate: string
  object: string
}

export interface CadSourceSubmission {
  source_artifact_digest: string
  source_format: string
  authoring_tool: string
  authoring_tool_version: string
  units: 'm' | 'ft'
  crs: string
  semantic_hierarchy: string[]
  conversion_loss?: string[]
  author?: string | null
  source_schema_version?: string | null
  adapter_id?: string
  adapter_version?: string
  conversion_settings?: unknown
  warnings?: string[]
  dropped_properties?: string[]
  semantic_relationships?: SemanticRelationship[]
  vertical_ref?: string | null
  global_transform?: number[] | null
  component_type?: string | null
  base_package_version?: string | null
  previous_version_id?: string | null
}

export interface CadSubmissionRequest extends CadSourceSubmission {
  component_id: string
  physical_entity_id: string
  /** Canonical GeoJSON geometry document produced by the adapter. */
  geometry: string
}

export interface CadBimSourceRow {
  id: string
  component_package_id: string | null
  component_id: string
  physical_entity_id: string
  source_artifact_digest: string
  source_format: string
  source_schema_version: string | null
  authoring_tool: string
  authoring_tool_version: string
  units: string
  crs: string
  vertical_ref: string | null
  semantic_hierarchy: unknown
  semantic_relationships: unknown
  conversion_loss: unknown
  warnings: unknown
  dropped_properties: unknown
  author: string | null
  adapter_id: string
  adapter_version: string
  conversion_settings: unknown
  global_transform: unknown
  base_package_version: string | null
  previous_version_id: string | null
  submitted_by: string | null
  created_at: string
}

export interface ComponentChangeSet {
  target_asset_id: string
  base_package_version: string
  added: string[]
  changed: string[]
  removed: string[]
  source_artifact_digest: string
  author?: string | null
  authoring_tool?: string | null
  authoring_tool_version?: string | null
  affected_dependencies?: string[]
}

export type ChangeOutcomeWire = 'accepted' | 'conflict_stale_base'

export interface PreservedConflict {
  change_set: ComponentChangeSet
  submitted_against: string
  current_base_version: string
  reason: string
}

export interface ChangeSetRequest extends ComponentChangeSet {
  all_components?: string[]
}

export interface ChangeSetResponse {
  id: string
  outcome: ChangeOutcomeWire | string
  affected_components: string[]
  unchanged_components: string[]
  resolved_version: string | null
  current_base_version: string
  conflict_id: string | null
  preserved_conflict: PreservedConflict | null
}

export interface ChangeSetRow {
  id: string
  target_asset_id: string
  base_package_version: string
  added: string[]
  changed: string[]
  removed: string[]
  source_artifact_digest: string
  author: string | null
  authoring_tool: string | null
  authoring_tool_version: string | null
  affected_dependencies: string[]
  current_base_version: string
  outcome: ChangeOutcomeWire | string
  affected_components: string[]
  unchanged_components: string[]
  resolved_version: string | null
  change_set: unknown
  preserved_conflict: unknown
  submitted_by: string | null
  created_at: string
}

export interface ComponentConflictRow {
  id: string
  change_set_id: string | null
  target_asset_id: string
  submitted_against: string
  current_base_version: string
  source_artifact_digest: string
  reason: string
  change_set: unknown
  status: 'open' | 'resolved' | 'dismissed' | string
  resolved_version: string | null
  resolved_by: string | null
  created_at: string
  resolved_at: string | null
}

// ---- Cost-aware compute market --------------------------------------------

export type CapabilityClass = 'phone' | 'cpu' | 'gpu' | 'npu' | 'specialized'

export const CAPABILITY_CLASSES: readonly CapabilityClass[] = [
  'phone',
  'cpu',
  'gpu',
  'npu',
  'specialized',
]

export interface ProviderOffer {
  provider_id: string
  capability_class: CapabilityClass | string
  accepted_task_profile: boolean
  privacy_ok: boolean
  acceptance_ok: boolean
  price: number
  expected_hours: number
  /** Delivery risk in [0, 1]; used only for expected cost, never trust. */
  risk: number
  sponsored: boolean
  capability_classes?: string[]
  output_profiles?: string[]
  privacy_classes?: string[]
  data_residency?: string | null
}

export interface ProviderOfferRow extends Required<ProviderOffer> {
  id: string
  active: boolean
  created_at: string
  updated_at: string
}

export interface TaskRequirements {
  capability_classes: string[]
  privacy_requirement: string
  output_profile: string
}

export interface TaskBudget {
  max_cost: number
  deadline_hours: number
  min_quality: string
}

export interface ReconstructionTask {
  task_id: string
  requirements: TaskRequirements
  budget: TaskBudget
  input_digests: string[]
  processing_manifest_digest: string
  dependencies: string[]
}

export interface TaskRow {
  task_id: string
  requirements: TaskRequirements
  budget: TaskBudget
  input_digests: string[]
  processing_manifest_digest: string
  dependencies: string[]
  status: string
  selection: SelectionResponse | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface ResourceQuote {
  quote_id: string
  task_id: string
  provider_id: string
  capability_class: string
  quoted_cost: number
  max_cost: number
  expected_hours: number
  risk: number
  output_profile: string
  processing_manifest_digest: string
  input_digests: string[]
  dependencies: string[]
  sponsored: boolean
}

export interface SelectionResponse {
  /** `assigned` | `over_budget` | `no_eligible_offer` */
  outcome: 'assigned' | 'over_budget' | 'no_eligible_offer' | string
  provider_id: string | null
  quote: ResourceQuote | null
}

export interface ResourceUsage {
  cpu_time?: number | null
  gpu_time?: number | null
  npu_time?: number | null
  memory_peak?: number | null
  storage?: number | null
  network?: number | null
  completed_stages?: string[]
}

export interface ReceiptRequest {
  actual_cost: number
  output_digests: string[]
  validation_status: string
  usage?: ResourceUsage
}

export interface ReceiptRow {
  id: string
  quote_id: string
  task_id: string
  provider_id: string
  quoted_cost: number
  actual_cost: number
  cpu_time: number | null
  gpu_time: number | null
  npu_time: number | null
  memory_peak: number | null
  storage: number | null
  network: number | null
  completed_stages: string[]
  output_digests: string[]
  processing_manifest_digest: string
  input_digests: string[]
  validation_status: string
  created_at: string
}

export interface DedupRequest {
  input_digests: string[]
  processing_manifest_digest: string
  dependencies?: string[]
  output_digest: string
}

export interface DedupResponse {
  processing_key: string
  output_digest: string
  reused: boolean
}

export interface IncrementalRequest {
  changed: string[]
  dependencies?: Record<string, string[]>
  all_components: string[]
}

export interface IncrementalResponse {
  recompute: string[]
  unaffected: string[]
}

export interface BenchmarkReport {
  dataset: string
  engine: string
  engine_version: string
  hardware_class: string
  provider_price: number
  accepted: boolean
  cost_per_accepted?: number | null
  quality_metrics: unknown
  model_checkpoint_identity?: string | null
  evidence_conditions?: string
  output_profile?: string
  acceptance_criteria?: string
  elapsed_seconds?: number | null
  storage_cost?: number
  transfer_cost?: number
  total_cost?: number
  resource_consumption?: unknown
  coverage?: number | null
  geometric_error?: number | null
  uncertainty?: number | null
  validation_status?: string
  retry_count?: number
  reproducibility_limitations?: string[]
  baseline_comparison?: unknown
}

export interface BenchmarkRequest extends BenchmarkReport {
  provider_id?: string | null
}

export interface BenchmarkResponse {
  id: string
  provider_id: string | null
  report: BenchmarkReport
  created_at: string
}

// ---- Uncertainty-to-capture tasking ---------------------------------------

export interface PlanCaptureTasksRequest {
  support_map?: SupportMapWire | null
  source_package_id?: string | null
  source_component_id?: string | null
  tolerance_profile_ref: string
}

export interface CaptureTaskRow {
  id: string
  task_id: string
  source_package_id: string | null
  source_component_id: string | null
  region_id: string
  priority: number
  reason: string
  current_status: string
  current_provenance: string
  target_profile: string
  required_uncertainty_m: number | null
  recommended_actions: unknown
  acceptance_criteria: unknown
  status: string
  created_by: string | null
  created_at: string
  updated_at: string
}

// ---- Tolerance profiles & adversarial findings ----------------------------

export interface ToleranceProfile {
  profile_id: string
  class: 'design' | 'measurement' | string
  description: string
  allowed_provenance: string[]
  max_uncertainty_m: number | null
  require_measured_uncertainty: boolean
  allows_unknown_regions: boolean
  require_independent_validation: boolean
}

/**
 * Verifier-side reference metadata mirrored from
 * `terra-geo::tolerance::tolerance_profiles()` for UI labels and capture-task
 * selectors. It is not a consensus constant and enforces nothing client-side;
 * the server-side registry and predicates remain authoritative.
 */
export const TOLERANCE_PROFILES: readonly ToleranceProfile[] = [
  {
    profile_id: 'design-only/v1',
    class: 'design',
    description:
      'Human-authored/CAD design geometry with no physical-correspondence claim. Remains pending; never a measurement validation.',
    allowed_provenance: ['human_authored', 'imported', 'manually_corrected', 'unknown'],
    max_uncertainty_m: null,
    require_measured_uncertainty: false,
    allows_unknown_regions: true,
    require_independent_validation: false,
  },
  {
    profile_id: 'measurement/coarse-v1',
    class: 'measurement',
    description: 'Coarse measurement reference profile (<= 2.0 m region uncertainty).',
    allowed_provenance: ['observed', 'surveyed', 'reconstructed', 'manually_corrected', 'imported'],
    max_uncertainty_m: 2.0,
    require_measured_uncertainty: true,
    allows_unknown_regions: false,
    require_independent_validation: false,
  },
  {
    profile_id: 'measurement/standard-v1',
    class: 'measurement',
    description: 'Standard measurement reference profile (<= 0.5 m region uncertainty).',
    allowed_provenance: ['observed', 'surveyed', 'reconstructed', 'manually_corrected', 'imported'],
    max_uncertainty_m: 0.5,
    require_measured_uncertainty: true,
    allows_unknown_regions: false,
    require_independent_validation: true,
  },
  {
    profile_id: 'measurement/survey-v1',
    class: 'measurement',
    description:
      'Survey reference profile (<= 0.05 m region uncertainty, survey control plus independent checkpoints).',
    allowed_provenance: ['observed', 'surveyed'],
    max_uncertainty_m: 0.05,
    require_measured_uncertainty: true,
    allows_unknown_regions: false,
    require_independent_validation: true,
  },
]

export function findToleranceProfile(profileId: string): ToleranceProfile | undefined {
  return TOLERANCE_PROFILES.find((profile) => profile.profile_id === profileId)
}

export interface AdversarialFinding {
  code: string
  severity: 'blocking' | 'warning' | string
  detail: string
  blocking: boolean
}

export interface AdversarialReport {
  passed: boolean
  findings: AdversarialFinding[]
}

// ---- Support-map helpers ---------------------------------------------------

export function supportMapRegions(map: SupportMapWire | null | undefined): SupportMapRegion[] {
  if (!map) return []
  return Array.isArray(map) ? map : Array.isArray(map.regions) ? map.regions : []
}

export interface SupportRegionGap {
  regionId: string
  provenance: string
  uncertaintyStatus: string
  reason: string
}

export interface SupportMapSummary {
  regions: number
  measured: number
  gaps: SupportRegionGap[]
}

/**
 * Summarize region-level evidence without averaging geometry or uncertainty.
 * Unknown provenance and missing/model-reported uncertainty are surfaced as
 * explicit gaps, never hidden behind a package-level confidence number.
 */
export function summarizeSupportMap(map: SupportMapWire | null | undefined): SupportMapSummary {
  const regions = supportMapRegions(map)
  let measured = 0
  const gaps: SupportRegionGap[] = []
  for (const region of regions) {
    const provenance = region.provenance_class || 'unknown'
    const status = region.uncertainty?.status || 'unavailable'
    if (status === 'measured') measured += 1
    if (provenance === 'unknown') {
      gaps.push({
        regionId: region.region_id,
        provenance,
        uncertaintyStatus: status,
        reason: 'unknown provenance is an evidence gap',
      })
    }
    if (status === 'model_reported') {
      gaps.push({
        regionId: region.region_id,
        provenance,
        uncertaintyStatus: status,
        reason: 'model-reported confidence is not physical uncertainty',
      })
    } else if (status === 'unavailable' || status === 'not_estimated') {
      gaps.push({
        regionId: region.region_id,
        provenance,
        uncertaintyStatus: status,
        reason: `uncertainty is ${status}`,
      })
    }
  }
  return { regions: regions.length, measured, gaps }
}

export function isPresentationOnlyAsset(assetKind: string | null | undefined): boolean {
  return assetKind !== null && assetKind !== undefined && PRESENTATION_ASSET_KINDS.includes(assetKind)
}

// ---- Digest identity helpers ----------------------------------------------

export interface DigestIdentities {
  sourceArtifact: string | null
  canonicalGeometry: string
  processingManifest: string | null
  packageContent: string | null
}

export function digestIdentities(row: {
  source_artifact_digest: string | null
  geometry_digest: string
  processing_manifest_digest: string | null
  package_digest: string | null
}): DigestIdentities {
  return {
    sourceArtifact: row.source_artifact_digest,
    canonicalGeometry: row.geometry_digest,
    processingManifest: row.processing_manifest_digest,
    packageContent: row.package_digest,
  }
}

/** Report any conflation among the three distinct digest identities. */
export function digestConflationErrors(row: {
  source_artifact_digest: string | null
  geometry_digest: string
  processing_manifest_digest: string | null
}): string[] {
  const errors: string[] = []
  const { source_artifact_digest: source, geometry_digest: geometry, processing_manifest_digest: manifest } =
    row
  if (source && source === geometry) {
    errors.push('source artifact digest equals canonical geometry digest')
  }
  if (manifest && manifest === geometry) {
    errors.push('processing manifest digest equals canonical geometry digest')
  }
  if (source && manifest && source === manifest) {
    errors.push('source artifact digest equals processing manifest digest')
  }
  return errors
}

// ---- Compute-market preflight helpers -------------------------------------

export interface EligibilityExplanation {
  eligible: boolean
  withinBudget: boolean
  selectable: boolean
  reasons: string[]
  expectedRiskCost: number
}

/**
 * Expected cost plus delivery risk used by the server's offer ordering:
 * `price * (1 + clamp(risk, 0, 1))`. Hardware class is never trust.
 */
export function expectedRiskCost(offer: Pick<ProviderOffer, 'price' | 'risk'>): number {
  const risk = Number.isFinite(offer.risk) ? Math.min(1, Math.max(0, offer.risk)) : 1
  const price = Number.isFinite(offer.price) ? Math.max(0, offer.price) : Number.POSITIVE_INFINITY
  return price * (1 + risk)
}

function offerSupportsCapability(offer: ProviderOffer, required: string[]): boolean {
  if (required.length === 0 || required.includes('any')) return true
  if (required.includes(offer.capability_class)) return true
  return (offer.capability_classes ?? []).some((capability) => required.includes(capability))
}

function offerSupportsPrivacy(offer: ProviderOffer, requirement: string): boolean {
  if (!offer.privacy_ok) return false
  if (!requirement || requirement === 'any') return true
  const declared = offer.privacy_classes ?? []
  if (declared.length === 0) {
    // Fail closed: an offer declaring no privacy classes may only handle
    // public work; private/restricted work needs an explicit declaration.
    return requirement === 'public'
  }
  return declared.some((entry) => entry === requirement || entry === 'any')
}

function offerSupportsProfile(offer: ProviderOffer, requiredProfile: string): boolean {
  const declared = offer.output_profiles ?? []
  if (declared.length === 0) return true
  return declared.includes(requiredProfile)
}

/**
 * Explain why an offer is or is not eligible for a task. Mirrors
 * `terra-geo::compute_market` eligibility rules as a client-side preview; the
 * server selection endpoint remains authoritative. This helper never lowers
 * the task's output profile or budget ceiling.
 */
export function explainOfferEligibility(
  offer: ProviderOffer,
  requirements: TaskRequirements,
  budget: TaskBudget,
): EligibilityExplanation {
  const reasons: string[] = []
  if (!offer.accepted_task_profile) reasons.push('provider does not accept this task profile')
  if (!offer.privacy_ok) reasons.push('provider does not accept the privacy requirement')
  if (!offer.acceptance_ok) reasons.push('provider does not accept the acceptance terms')
  if (!offerSupportsCapability(offer, requirements.capability_classes)) {
    reasons.push(`capability class '${offer.capability_class}' does not match task`)
  }
  if (!offerSupportsPrivacy(offer, requirements.privacy_requirement)) {
    reasons.push(`privacy class not declared for '${requirements.privacy_requirement}'`)
  }
  if (!offerSupportsProfile(offer, requirements.output_profile)) {
    reasons.push(`output profile '${requirements.output_profile}' is not supported`)
  }
  if (!offerSupportsProfile(offer, budget.min_quality)) {
    reasons.push(`minimum quality '${budget.min_quality}' is not supported`)
  }
  const eligible = reasons.length === 0
  const withinBudget =
    eligible &&
    offer.price <= budget.max_cost &&
    Number.isFinite(offer.expected_hours) &&
    offer.expected_hours > 0 &&
    offer.expected_hours <= budget.deadline_hours
  if (eligible && !withinBudget) {
    if (offer.price > budget.max_cost) {
      reasons.push('price exceeds authorized budget ceiling')
    }
    if (!(offer.expected_hours > 0) || offer.expected_hours > budget.deadline_hours) {
      reasons.push('expected duration exceeds deadline')
    }
  }
  return {
    eligible,
    withinBudget,
    selectable: eligible && withinBudget,
    reasons,
    expectedRiskCost: expectedRiskCost(offer),
  }
}

export interface SelectionPreview {
  outcome: 'assigned' | 'over_budget' | 'no_eligible_offer'
  providerId: string | null
  quote: ResourceQuote | null
}

/**
 * Client preview of offer selection (min expected cost x risk among eligible
 * and fitting offers; tie-break expected hours then provider id). Never
 * silently lowers quality or exceeds budget. Server response is authoritative.
 */
export function previewTaskSelection(
  task: ReconstructionTask,
  offers: ProviderOffer[],
): SelectionPreview {
  const eligible = offers.filter(
    (offer) => explainOfferEligibility(offer, task.requirements, task.budget).eligible,
  )
  if (eligible.length === 0) {
    return { outcome: 'no_eligible_offer', providerId: null, quote: null }
  }
  const fitting = eligible.filter((offer) => {
    const explanation = explainOfferEligibility(offer, task.requirements, task.budget)
    return explanation.selectable
  })
  if (fitting.length === 0) {
    return { outcome: 'over_budget', providerId: null, quote: null }
  }
  const best = [...fitting].sort((a, b) => {
    const costDiff = expectedRiskCost(a) - expectedRiskCost(b)
    if (costDiff !== 0) return costDiff
    const hoursDiff = a.expected_hours - b.expected_hours
    if (hoursDiff !== 0) return hoursDiff
    return a.provider_id.localeCompare(b.provider_id)
  })[0]
  return {
    outcome: 'assigned',
    providerId: best.provider_id,
    quote: {
      quote_id: 'server-issued-on-select',
      task_id: task.task_id,
      provider_id: best.provider_id,
      capability_class: best.capability_class,
      quoted_cost: best.price,
      max_cost: task.budget.max_cost,
      expected_hours: best.expected_hours,
      risk: best.risk,
      output_profile: task.requirements.output_profile,
      processing_manifest_digest: task.processing_manifest_digest,
      input_digests: task.input_digests,
      dependencies: task.dependencies,
      sponsored: best.sponsored,
    },
  }
}

export function selectionOutcomeLabel(outcome: string): string {
  switch (outcome) {
    case 'assigned':
      return 'Offer assigned (quote issued, not a validation claim)'
    case 'over_budget':
      return 'Deferred: eligible offers exceed budget/deadline (quality not lowered)'
    case 'no_eligible_offer':
      return 'No eligible offer meets capability/privacy/acceptance terms'
    default:
      return outcome
  }
}

export function validationStateLabel(state: string): string {
  switch (state) {
    case 'pending':
      return 'Pending (no validation claimed)'
    case 'technically_valid':
      return 'Technically valid (conformance checked, not independent validation)'
    case 'independently_valid':
      return 'Independently valid (independent checkpoints/control required)'
    case 'rejected':
      return 'Rejected (terminal)'
    default:
      return state
  }
}

// ---- Validation-state preflight -------------------------------------------

export interface ValidationTransitionPreview {
  allowed: boolean
  reasons: string[]
  /** True when a check is left to the authoritative server predicate. */
  serverChecksPending: boolean
}

export interface TransitionContext {
  validation_state: string
  asset_kind?: string | null
  tolerance_profile_ref?: string | null
  evidence_support_map?: SupportMapWire | null
  accuracy_input?: ReconstructionAccuracyInputApi | null
  resolution?: number
}

function nextValidationStates(current: string): ValidationStateName[] {
  switch (current) {
    case 'pending':
      return ['technically_valid', 'rejected']
    case 'technically_valid':
      return ['independently_valid', 'rejected']
    case 'independently_valid':
      return ['rejected']
    default:
      return []
  }
}

/**
 * Client-side preflight mirroring the obvious validation-state predicates in
 * `terra-geo::tolerance::predicate_allows_transition`. The API still evaluates
 * the full predicate (including support-map structure, tolerance compliance,
 * and accuracy assessment) before persisting a transition.
 */
export function preflightValidationTransition(
  pkg: TransitionContext,
  toState: string,
): ValidationTransitionPreview {
  const reasons: string[] = []
  const allowedNext = nextValidationStates(pkg.validation_state)
  if (!VALIDATION_STATES.includes(toState as ValidationStateName)) {
    return { allowed: false, reasons: [`unknown validation state '${toState}'`], serverChecksPending: false }
  }
  if (pkg.validation_state === 'rejected') {
    return { allowed: false, reasons: ['rejected is terminal'], serverChecksPending: false }
  }
  if (toState === 'rejected') {
    return {
      allowed: allowedNext.includes(toState as ValidationStateName),
      reasons: allowedNext.includes(toState as ValidationStateName)
        ? []
        : [`illegal transition '${pkg.validation_state}' -> '${toState}'`],
      serverChecksPending: false,
    }
  }
  if (!allowedNext.includes(toState as ValidationStateName)) {
    if (pkg.validation_state === 'rejected') {
      reasons.push('rejected is terminal')
    } else {
      reasons.push(`illegal transition '${pkg.validation_state}' -> '${toState}'`)
    }
  }

  const profile = pkg.tolerance_profile_ref ? findToleranceProfile(pkg.tolerance_profile_ref) : undefined
  if (pkg.tolerance_profile_ref && !profile) {
    reasons.push(`unknown tolerance profile '${pkg.tolerance_profile_ref}'`)
  }
  if (profile?.class === 'design') {
    reasons.push('design-only profile cannot claim measurement validation')
  }
  if (isPresentationOnlyAsset(pkg.asset_kind)) {
    reasons.push(`presentation-only asset '${pkg.asset_kind}' cannot inherit validation without conversion`)
  }
  if (!pkg.evidence_support_map || supportMapRegions(pkg.evidence_support_map).length === 0) {
    reasons.push('region-level evidence support map is required')
  }
  if (toState === 'independently_valid') {
    const checkpoints = pkg.accuracy_input?.independent_checkpoints ?? []
    if (checkpoints.length === 0) {
      reasons.push('independently_valid requires accuracy_input with independent checkpoints')
    }
    if (
      pkg.accuracy_input &&
      typeof pkg.resolution === 'number' &&
      Math.abs(pkg.accuracy_input.resolution_m - pkg.resolution) > 1e-9
    ) {
      reasons.push('accuracy_input resolution_m must match package resolution')
    }
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    // Structural support-map/accuracy evaluation on the stored package is
    // always re-run server-side; this preflight never substitutes for it.
    serverChecksPending: reasons.length === 0,
  }
}

// ---- Adversarial helpers ---------------------------------------------------

export function blockingAdversarialFindings(report: AdversarialReport): AdversarialFinding[] {
  return report.findings.filter((finding) => finding.blocking)
}

export function summarizeAdversarialReport(report: AdversarialReport): string {
  if (report.passed) return 'Adversarial checks passed'
  const blocking = blockingAdversarialFindings(report)
  if (blocking.length === 0) return 'Adversarial checks reported warnings only'
  return `Blocked: ${blocking.map((finding) => `${finding.code}: ${finding.detail}`).join('; ')}`
}

// ---- API client ------------------------------------------------------------

export class ReconstructionAmendmentApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ReconstructionAmendmentApiError'
    this.status = status
  }
}

async function errorFromResponse(
  res: Response,
  context: string,
): Promise<ReconstructionAmendmentApiError> {
  let detail = res.statusText || `HTTP ${res.status}`
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown }
    if (typeof body.error === 'string' && body.error.trim()) detail = body.error
    else if (typeof body.message === 'string' && body.message.trim()) detail = body.message
  } catch {
    /* non-JSON error body */
  }
  return new ReconstructionAmendmentApiError(
    `${context} failed (${res.status}): ${detail}`,
    res.status,
  )
}

function queryString(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function amendmentRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  signer: WalletRequestSigner | null | undefined,
  body: unknown,
  context: string,
): Promise<T> {
  const bodyText = body === undefined ? '' : JSON.stringify(body)
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (signer) {
    Object.assign(
      headers,
      await buildSignedHeaders(method, path, bodyText, signer.signMessage, signer.wallet),
    )
  }
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    ...(body !== undefined ? { body: bodyText } : {}),
    headers,
  })
  if (!res.ok) throw await errorFromResponse(res, context)
  return (await res.json()) as T
}

// Components (submission + alias lookup + validation state)
export async function submitComponentAmendment(
  input: SubmitComponentRequest,
  signer: WalletRequestSigner,
): Promise<ComponentRow> {
  const payload = {
    ...input.package,
    ...(input.geometry !== undefined ? { geometry: input.geometry } : {}),
    ...(input.processing_manifest !== undefined
      ? { processing_manifest: input.processing_manifest }
      : {}),
  }
  return amendmentRequest<ComponentRow>('POST', '/components', signer, payload, 'submit component')
}

/** Resolve a component by component_id, UUID alias, or 64-hex package digest. */
export async function getComponentByAlias(
  alias: string,
  signer?: WalletRequestSigner | null,
): Promise<ComponentRow> {
  return amendmentRequest<ComponentRow>(
    'GET',
    `/components/${encodeURIComponent(alias)}`,
    signer,
    undefined,
    'load component',
  )
}

export async function updateComponentValidationState(
  alias: string,
  toState: string,
  signer: WalletRequestSigner,
  reason?: string,
): Promise<ComponentRow> {
  return amendmentRequest<ComponentRow>(
    'POST',
    `/components/${encodeURIComponent(alias)}/validation-state`,
    signer,
    { to_state: toState, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
    'update validation state',
  )
}

// CAD/BIM ingestion + change sets + conflicts
export async function submitCadSource(
  input: CadSubmissionRequest,
  signer: WalletRequestSigner,
): Promise<{ package: ComponentRow; source: CadBimSourceRow }> {
  const [pkg, source] = await amendmentRequest<[ComponentRow, CadBimSourceRow]>(
    'POST',
    '/reconstruction/cad/submissions',
    signer,
    input,
    'submit CAD/BIM source',
  )
  return { package: pkg, source }
}

export async function listCadSources(componentId?: string): Promise<CadBimSourceRow[]> {
  return amendmentRequest<CadBimSourceRow[]>(
    'GET',
    `/reconstruction/cad/sources${queryString({ component_id: componentId })}`,
    null,
    undefined,
    'list CAD/BIM sources',
  )
}

export async function submitChangeSet(
  input: ChangeSetRequest,
  signer: WalletRequestSigner,
): Promise<ChangeSetResponse> {
  return amendmentRequest<ChangeSetResponse>(
    'POST',
    '/reconstruction/cad/change-sets',
    signer,
    { ...input, all_components: input.all_components ?? [] },
    'submit change set',
  )
}

export async function listChangeSets(targetAssetId?: string): Promise<ChangeSetRow[]> {
  return amendmentRequest<ChangeSetRow[]>(
    'GET',
    `/reconstruction/cad/change-sets${queryString({ target_asset_id: targetAssetId })}`,
    null,
    undefined,
    'list change sets',
  )
}

export async function listConflicts(
  status = 'open',
  targetAssetId?: string,
): Promise<ComponentConflictRow[]> {
  return amendmentRequest<ComponentConflictRow[]>(
    'GET',
    `/reconstruction/cad/conflicts${queryString({ status, target_asset_id: targetAssetId })}`,
    null,
    undefined,
    'list conflicts',
  )
}

export async function resolveConflict(
  conflictId: string,
  signer: WalletRequestSigner,
  input: { status?: 'resolved' | 'dismissed'; resolved_version?: string } = {},
): Promise<ComponentConflictRow> {
  return amendmentRequest<ComponentConflictRow>(
    'POST',
    `/reconstruction/cad/conflicts/${encodeURIComponent(conflictId)}/resolve`,
    signer,
    input,
    'resolve conflict',
  )
}

// Compute market
export async function createOffer(
  offer: ProviderOffer,
  signer: WalletRequestSigner,
): Promise<ProviderOfferRow> {
  return amendmentRequest<ProviderOfferRow>(
    'POST',
    '/reconstruction/compute/offers',
    signer,
    offer,
    'create offer',
  )
}

export async function listOffers(filters: {
  capability_class?: string
  active_only?: boolean
} = {}): Promise<ProviderOfferRow[]> {
  return amendmentRequest<ProviderOfferRow[]>(
    'GET',
    `/reconstruction/compute/offers${queryString(filters)}`,
    null,
    undefined,
    'list offers',
  )
}

export async function createTask(
  task: ReconstructionTask,
  signer: WalletRequestSigner,
): Promise<TaskRow> {
  return amendmentRequest<TaskRow>(
    'POST',
    '/reconstruction/compute/tasks',
    signer,
    task,
    'create task',
  )
}

export async function listTasks(status?: string): Promise<TaskRow[]> {
  return amendmentRequest<TaskRow[]>(
    'GET',
    `/reconstruction/compute/tasks${queryString({ status })}`,
    null,
    undefined,
    'list tasks',
  )
}

export async function selectOfferForTask(
  taskId: string,
  signer: WalletRequestSigner,
): Promise<SelectionResponse> {
  return amendmentRequest<SelectionResponse>(
    'POST',
    `/reconstruction/compute/tasks/${encodeURIComponent(taskId)}/select`,
    signer,
    {},
    'select offer',
  )
}

export async function createReceipt(
  quoteId: string,
  input: ReceiptRequest,
  signer: WalletRequestSigner,
): Promise<ReceiptRow> {
  return amendmentRequest<ReceiptRow>(
    'POST',
    `/reconstruction/compute/quotes/${encodeURIComponent(quoteId)}/receipts`,
    signer,
    input,
    'create receipt',
  )
}

export async function dedupLookup(
  input: DedupRequest,
  signer: WalletRequestSigner,
): Promise<DedupResponse> {
  return amendmentRequest<DedupResponse>(
    'POST',
    '/reconstruction/compute/dedup',
    signer,
    input,
    'dedup lookup',
  )
}

export async function incrementalScope(
  input: IncrementalRequest,
  signer: WalletRequestSigner,
): Promise<IncrementalResponse> {
  return amendmentRequest<IncrementalResponse>(
    'POST',
    '/reconstruction/compute/incremental',
    signer,
    input,
    'incremental scope',
  )
}

export async function createBenchmark(
  input: BenchmarkRequest,
  signer: WalletRequestSigner,
): Promise<BenchmarkResponse> {
  return amendmentRequest<BenchmarkResponse>(
    'POST',
    '/reconstruction/compute/benchmarks',
    signer,
    input,
    'create benchmark',
  )
}

export async function listBenchmarks(filters: {
  engine?: string
  hardware_class?: string
} = {}): Promise<BenchmarkResponse[]> {
  return amendmentRequest<BenchmarkResponse[]>(
    'GET',
    `/reconstruction/compute/benchmarks${queryString(filters)}`,
    null,
    undefined,
    'list benchmarks',
  )
}

// Uncertainty-to-capture tasking
export async function planCaptureTasks(
  input: PlanCaptureTasksRequest,
  signer: WalletRequestSigner,
): Promise<CaptureTaskRow[]> {
  return amendmentRequest<CaptureTaskRow[]>(
    'POST',
    '/reconstruction/capture-tasks/plan',
    signer,
    input,
    'plan capture tasks',
  )
}

export async function listCaptureTasks(filters: {
  status?: string
  source_component_id?: string
} = {}): Promise<CaptureTaskRow[]> {
  return amendmentRequest<CaptureTaskRow[]>(
    'GET',
    `/reconstruction/capture-tasks${queryString(filters)}`,
    null,
    undefined,
    'list capture tasks',
  )
}

/** Human-readable priority label for uncertainty-to-capture tasks. */
export function capturePriorityLabel(priority: number): string {
  if (priority <= 1) return 'Priority 1 — physical evidence gap'
  if (priority === 2) return 'Priority 2 — tolerance gap'
  return `Priority ${priority}`
}
