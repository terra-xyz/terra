// Deterministic port of terra-core/api/src/routes/demo_scenarios.rs.
// Same scenario name + seed always yields identical demo-prefixed output.
// No chain or live database state is written; every payload sets demo: true.

export interface DemoScenarioMeta {
  name: string
  description: string
  method: 'POST'
  path: string
}

export interface DemoScenarioEvent {
  seq: number
  t_offset_ms: number
  kind: string
  detail: string
  ref: string
}

export const DEMO_SCENARIOS: DemoScenarioMeta[] = [
  {
    name: 'parcel-registration',
    description: 'parcel → ownership right → spatial asset → geometry v0',
    method: 'POST',
    path: '/demo/scenarios/parcel-registration',
  },
  {
    name: 'verification',
    description: 'claim → evidence → observation → task → routing → quorum → verified',
    method: 'POST',
    path: '/demo/scenarios/verification',
  },
  {
    name: 'cross-border',
    description: 'jurisdictions → identity binding → membership → cross-border verification',
    method: 'POST',
    path: '/demo/scenarios/cross-border',
  },
  {
    name: 'dispute',
    description: 'dispute → freeze → adjudication → judgment → execution',
    method: 'POST',
    path: '/demo/scenarios/dispute',
  },
  {
    name: 'validator-routing',
    description: 'requirement → eligibility gates → deterministic winner + random gate',
    method: 'POST',
    path: '/demo/scenarios/validator-routing',
  },
  {
    name: 'spatial-update',
    description: 'canonical v1 → new observation → candidate → quorum → v2 appended',
    method: 'POST',
    path: '/demo/scenarios/spatial-update',
  },
  {
    name: 'fraud-review',
    description: 'fraud report → committee → votes → finalize → restriction',
    method: 'POST',
    path: '/demo/scenarios/fraud-review',
  },
  {
    name: 'recovery',
    description: 'heartbeats → validator offline → quorum check → injection → restored',
    method: 'POST',
    path: '/demo/scenarios/recovery',
  },
  {
    name: 'field-observation',
    description: 'external AR field client observation → evidence → hash → manifest → quorum → immutable record',
    method: 'POST',
    path: '/demo/scenarios/field-observation',
  },
]

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const MASK_64 = (1n << 64n) - 1n

class DeterministicRng {
  private state: bigint

  constructor(key: string) {
    let h = 0xcbf29ce484222325n
    const bytes = new TextEncoder().encode(key)
    for (const b of bytes) {
      h ^= BigInt(b)
      h = (h * 0x0100000001b3n) & MASK_64
    }
    this.state = h | 1n
  }

  nextU64(): bigint {
    let x = this.state
    x = (x ^ (x >> 12n)) & MASK_64
    x = (x ^ ((x << 25n) & MASK_64)) & MASK_64
    x = (x ^ (x >> 27n)) & MASK_64
    this.state = x
    return (x * 0x2545f4914f6cdd1dn) & MASK_64
  }

  below(n: number): number {
    return Number(this.nextU64() % BigInt(n))
  }

  account(): string {
    let out = 'demo'
    for (let i = 0; i < 40; i++) {
      out += B58[this.below(B58.length)]
    }
    return out
  }

  hashId(): string {
    let out = ''
    for (let i = 0; i < 4; i++) {
      out += this.nextU64().toString(16).padStart(16, '0')
    }
    return out
  }

  bps(): number {
    return this.below(10_000)
  }
}

class StoryBuilder {
  readonly events: DemoScenarioEvent[] = []
  readonly rng: DeterministicRng
  private tMs = 0

  constructor(scenario: string, seed: string) {
    this.rng = new DeterministicRng(`${scenario}|${seed}`)
  }

  push(kind: string, detail: string, ref: string): void {
    this.tMs += 180 + this.rng.below(900)
    this.events.push({
      seq: this.events.length,
      t_offset_ms: this.tMs,
      kind,
      detail,
      ref,
    })
  }

  attestors(count: number): { validator: string; seq: number }[] {
    const out: { validator: string; seq: number }[] = []
    for (let i = 0; i < count; i++) {
      const validator = this.rng.account()
      this.tMs += 200 + this.rng.below(700)
      out.push({ validator, seq: i })
    }
    return out
  }
}

function envelope(scenario: string, seed: string): Record<string, unknown> {
  return {
    demo: true,
    deterministic: true,
    scenario,
    seed,
    note: 'deterministic demo state — no chain state written; accounts are demo-prefixed labels',
    program: 'terra_registry',
  }
}

function buildParcelRegistration(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('parcel-registration', seed)
  const parcel = s.rng.hashId()
  const owner = s.rng.account()
  const spatial = s.rng.hashId()
  const geometry = s.rng.hashId()
  s.push('PARCEL_REGISTERED', 'register_parcel — status ACTIVE', parcel)
  s.push('OWNERSHIP_RIGHT_GRANTED', 'canonical OWNERSHIP Rights PDA minted', owner)
  s.push('SPATIAL_ASSET_INITIALIZED', 'init_spatial_asset — envelope 0..40 m', spatial)
  s.push('GEOMETRY_VERSION_APPENDED', 'append_geometry_version v0 — source SURVEY', geometry)
  s.push('EVIDENCE_SUBMITTED', 'evidence manifest linked to geometry claim', geometry)
  s.push('REGISTRATION_COMPLETE', 'parcel queryable, ownership derives from Rights PDA', parcel)
  return {
    ...envelope('parcel-registration', seed),
    result: 'REGISTERED',
    parcel: { id: parcel, status: 'ACTIVE' },
    ownership: { holder: owner, rights_kind: 0 },
    spatial_asset: { id: spatial, geometry_version: 0 },
    events: s.events,
  }
}

function buildVerification(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('verification', seed)
  const parcel = s.rng.hashId()
  const claim = s.rng.hashId()
  const task = s.rng.hashId()
  const manifest = s.rng.hashId()
  const validators = Array.from({ length: 4 }, () => s.rng.account())
  const eligibleCount = 3
  const draw = s.rng.bps()
  const admit = Math.floor(10_000 / eligibleCount)
  s.push('CLAIM_CREATED', 'create_claim — geometry + elevation claim open', claim)
  s.push('EVIDENCE_MANIFEST_SUBMITTED', 'submit_evidence_manifest — 3 artifacts', manifest)
  s.push('OBSERVATION_RECORDED', 'submit_observation — device GNSS', parcel)
  s.push('TASK_CREATED', 'create_verification_task — quorum 3 of 8', task)
  s.push(
    'TASK_ROUTED',
    `${eligibleCount} eligible via six gates; draw_bps ${draw} < admit ${admit} (0-based admission demo)`,
    task,
  )
  s.push('VALIDATOR_ASSIGNED', 'assignment created — status ASSIGNED', validators[0])
  const attestations = s.attestors(3)
  attestations.forEach((a, i) => {
    s.push('ATTESTATION_SUBMITTED', `submit_verification_attestation ${i}/3`, a.validator)
  })
  s.push('QUORUM_REACHED', '3/3 attestors — quorum satisfied', claim)
  s.push('CLAIM_VERIFIED', 'verify_claim — status VERIFIED', claim)
  s.push('GEOMETRY_VERSION_APPENDED', 'canonical geometry version appended', claim)
  return {
    ...envelope('verification', seed),
    result: 'VERIFIED',
    parcel: { id: parcel },
    claim: { id: claim, status: 'VERIFIED' },
    evidence: [manifest],
    validators,
    routing: {
      eligible: eligibleCount,
      winner: attestations[0].validator,
      draw_bps: draw,
      admit_bps: admit,
    },
    attestations,
    quorum: { required: 3, received: 3 },
    events: s.events,
  }
}

function buildCrossBorder(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('cross-border', seed)
  const jurA = 'ES'
  const jurB = 'PT'
  const identity = s.rng.account()
  const binding = s.rng.hashId()
  s.push('JURISDICTION_REGISTERED', 'register_jurisdiction — ES', jurA)
  s.push('JURISDICTION_REGISTERED', 'register_jurisdiction — PT', jurB)
  s.push('IDENTITY_BOUND', 'bind_identity — holder wallet linked', identity)
  s.push('MEMBERSHIP_VERIFIED', 'verify_jurisdiction_membership — ES active', jurA)
  s.push('CROSS_BORDER_BINDING_CREATED', 'create_cross_border_binding — ES → PT', binding)
  s.push('BINDING_STATUS_ACTIVE', 'set_cross_border_binding_status — ACTIVE', binding)
  s.push('CROSS_BORDER_VERIFIED', 'verify_cross_border — session linked', binding)
  return {
    ...envelope('cross-border', seed),
    result: 'VERIFIED',
    jurisdictions: [jurA, jurB],
    identity,
    binding: { id: binding, from: jurA, to: jurB, status: 'ACTIVE' },
    events: s.events,
  }
}

function buildDispute(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('dispute', seed)
  const parcel = s.rng.hashId()
  const dispute = s.rng.hashId()
  const judgment = s.rng.hashId()
  s.push('DISPUTE_FILED', 'file_dispute — boundary challenge', dispute)
  s.push('PARCEL_FROZEN', 'freeze_parcel — transfers blocked', parcel)
  s.push('ADJUDICATION_OPENED', 'adjudicate_dispute — panel seated', dispute)
  const committee = Array.from({ length: 3 }, () => s.rng.account())
  s.push('COMMITTEE_SELECTED', '3-validator adjudication committee', dispute)
  s.push('JUDGMENT_RENDERED', 'upheld — boundary corrected', judgment)
  s.push('JUDGMENT_EXECUTED', 'execute_judgment — parcel unfrozen, status updated', parcel)
  return {
    ...envelope('dispute', seed),
    result: 'JUDGMENT_EXECUTED',
    parcel: { id: parcel, status: 'ACTIVE' },
    dispute: { id: dispute, status: 'EXECUTED' },
    judgment,
    committee,
    events: s.events,
  }
}

function buildValidatorRouting(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('validator-routing', seed)
  const task = s.rng.hashId()
  const candidates = Array.from({ length: 6 }, () => s.rng.account())
  const eligible = 3
  const winnerIdx = s.rng.below(eligible)
  const draw = s.rng.bps()
  const admit = Math.floor(10_000 / eligible)
  const gatePass = draw < admit
  s.push('TASK_REQUIREMENTS_SET', 'min_tier 2, min_rep 5000, cap SURVEY, radius 900 km', task)
  s.push('CANDIDATES_GATHERED', '6 candidate profiles supplied as remaining accounts', task)
  s.push(
    'ELIGIBILITY_FILTERED',
    'availability → tier → reputation → capability → jurisdiction → geo',
    task,
  )
  const winner = candidates[winnerIdx]
  s.push('WINNER_SELECTED', 'select_winner over sorted eligible set', winner)
  s.push('RANDOM_GATE', `draw_bps ${draw} vs admit ${admit} — ${gatePass ? 'PASS' : 'REJECT'}`, winner)
  const result = gatePass ? 'ROUTED' : 'RETRY_NEXT_SLOT'
  s.push(
    gatePass ? 'ASSIGNMENT_CREATED' : 'NOT_ROUTE_WINNER',
    gatePass
      ? 'assignment status ASSIGNED'
      : 'route rejected — caller retries at next slot',
    winner,
  )
  return {
    ...envelope('validator-routing', seed),
    result,
    task: { id: task },
    candidates,
    routing: { eligible, winner, draw_bps: draw, admit_bps: admit, gate_pass: gatePass },
    events: s.events,
  }
}

function buildSpatialUpdate(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('spatial-update', seed)
  const spatial = s.rng.hashId()
  const observation = s.rng.hashId()
  const candidate = s.rng.hashId()
  s.push('GEOMETRY_V1_CANONICAL', 'v1 verified under survey provenance', spatial)
  s.push('OBSERVATION_RECORDED', 'submit_observation — LiDAR strip, +0.4 m', observation)
  s.push('CANDIDATE_GEOMETRY_DERIVED', 'candidate v2 envelope 0..40.4 m', candidate)
  s.push('TASK_CREATED', 'geometry verification task — quorum 3', candidate)
  const attestations = s.attestors(3)
  s.push('QUORUM_REACHED', '3/3 geometry attestations', candidate)
  s.push('GEOMETRY_V2_APPENDED', 'append_geometry_version v2 — DEM source', spatial)
  s.push('GEOMETRY_V2_VERIFIED', 'verify_geometry_version — canonical', spatial)
  return {
    ...envelope('spatial-update', seed),
    result: 'GEOMETRY_V2_VERIFIED',
    spatial_asset: { id: spatial, from_version: 1, to_version: 2 },
    observation,
    candidate,
    attestations,
    quorum: { required: 3, received: 3 },
    events: s.events,
  }
}

function buildFraudReview(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('fraud-review', seed)
  const report = s.rng.hashId()
  const offender = s.rng.account()
  const restriction = s.rng.hashId()
  s.push('FRAUD_REPORT_SUBMITTED', 'submit_fraud_report — false attestation', report)
  s.push('FRAUD_REVIEW_OPENED', 'open_fraud_review — committee pool filtered', report)
  const committee = Array.from({ length: 5 }, () => s.rng.account())
  s.push('COMMITTEE_SELECTED', '5-of-pool committee via seed + draw_bps', report)
  s.push('VOTES_CAST', '4 guilty / 1 abstain', report)
  s.push('REVIEW_FINALIZED', 'finalize_fraud_review — threshold met', report)
  s.push(
    'RESTRICTION_APPLIED',
    `capability restriction on ${offender} — SURVEY blocked`,
    restriction,
  )
  s.push('APPEAL_WINDOW_OPEN', 'file_fraud_appeal available until deadline', report)
  return {
    ...envelope('fraud-review', seed),
    result: 'RESTRICTION_APPLIED',
    report: { id: report, status: 'FINALIZED' },
    offender,
    restriction: { id: restriction, capability: 'SURVEY', status: 'ACTIVE' },
    committee,
    votes: { guilty: 4, abstain: 1, lenient: 0 },
    events: s.events,
  }
}

function buildRecovery(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('recovery', seed)
  const registry = s.rng.hashId()
  const offline = s.rng.account()
  const injected = s.rng.account()
  s.push('HEARTBEAT_OK', '3/3 validators within heartbeat window', registry)
  s.push('VALIDATOR_OFFLINE', 'heartbeat missed ×2', offline)
  s.push('SET_VALIDATOR_ACTIVE', 'marked inactive — effective quorum 2/3', offline)
  s.push('QUORUM_CHECK', 'check_quorum_reachable — degraded but above threshold', registry)
  s.push('EMERGENCY_INJECTION_QUEUED', 'queue_emergency_injection — recovery window 60 s', registry)
  s.push('EMERGENCY_INJECTION_EXECUTED', 'recovery validator injected', injected)
  s.push('HEARTBEAT_OK', '3/3 healthy — quorum restored', registry)
  return {
    ...envelope('recovery', seed),
    result: 'QUORUM_RESTORED',
    registry,
    failed_validator: offline,
    recovery_validator: injected,
    quorum: { required: 3, healthy: 3, during_incident: 2 },
    events: s.events,
  }
}

function buildFieldObservation(seed: string): Record<string, unknown> {
  const s = new StoryBuilder('field-observation', seed)
  const parcel = s.rng.hashId()
  const observation = s.rng.hashId()
  const evidence = s.rng.hashId()
  const manifest = s.rng.hashId()
  const spatial = s.rng.hashId()
  s.push(
    'EXTERNAL_OBSERVATION_SUBMITTED',
    'external AR field client — boundary observation captured',
    observation,
  )
  s.push(
    'EVIDENCE_SUBMITTED',
    'field evidence package assembled: photo, location, timestamp, device',
    evidence,
  )
  s.push(
    'EVIDENCE_COMMITTED',
    'SHA-256 digest of the field evidence committed',
    evidence,
  )
  s.push(
    'EVIDENCE_MANIFEST_SUBMITTED',
    'submit_evidence_manifest — field observation linked',
    manifest,
  )
  const attestations = s.attestors(3)
  attestations.forEach((a, i) => {
    s.push(
      'ATTESTATION_SUBMITTED',
      `submit_verification_attestation ${i}/3 — independent validator`,
      a.validator,
    )
  })
  s.push('QUORUM_REACHED', '3/3 independent validators — quorum satisfied', manifest)
  s.push('CLAIM_VERIFIED', 'verify_claim — status VERIFIED', parcel)
  s.push(
    'GEOMETRY_VERSION_APPENDED',
    'append_geometry_version — spatial record updated',
    spatial,
  )
  return {
    ...envelope('field-observation', seed),
    result: 'CLAIM_VERIFIED',
    badge: 'Imported · external AR field client (simulation)',
    parcel: { id: parcel, status: 'ACTIVE' },
    observation: { id: observation, client: 'external_ar_field_client' },
    evidence: { id: evidence, hash_algo: 'sha256' },
    manifest: { id: manifest, items: 1 },
    spatial_asset: { id: spatial, geometry_version: 1 },
    validators: attestations.map((a) => a.validator),
    attestations,
    quorum: { required: 3, received: 3 },
    events: s.events,
  }
}

export function runDemoScenario(name: string, seed = 'default'): Record<string, unknown> | null {
  switch (name) {
    case 'parcel-registration':
      return buildParcelRegistration(seed)
    case 'verification':
      return buildVerification(seed)
    case 'cross-border':
      return buildCrossBorder(seed)
    case 'dispute':
      return buildDispute(seed)
    case 'validator-routing':
      return buildValidatorRouting(seed)
    case 'spatial-update':
      return buildSpatialUpdate(seed)
    case 'fraud-review':
      return buildFraudReview(seed)
    case 'recovery':
      return buildRecovery(seed)
    case 'field-observation':
      return buildFieldObservation(seed)
    default:
      return null
  }
}
