// RFC-006 assurance levels + operation sensitivity policy (verifier-side).
// Levels A0-A3 are orthogonal to validator capability levels 0-3; they gate
// operations, never identity existence. No universal reputation score.
export type AssuranceLevel = 'A0' | 'A1' | 'A2' | 'A3'

export const ASSURANCE_ORDER: Record<AssuranceLevel, number> = {
  A0: 0,
  A1: 1,
  A2: 2,
  A3: 3,
}

export type Operation =
  | 'create_identity'
  | 'observe'
  | 'submit_evidence'
  | 'draft_claim'
  | 'endorse_others'
  | 'recovery_guardian'
  | 'validator_attestation'
  | 'notarized_attestation'
  | 'rights_transfer'
  | 'high_value_escrow_release'
  | 'governance'

export interface OperationPolicy {
  minLevel: AssuranceLevel
  requiresCapability?: boolean
  requiresRole?: boolean
  requiresDisputeWindow?: boolean
  requiresJurisdictionCredential?: boolean
}

export const OPERATION_POLICY: Record<Operation, OperationPolicy> = {
  create_identity: { minLevel: 'A0' },
  observe: { minLevel: 'A0' },
  submit_evidence: { minLevel: 'A0' },
  draft_claim: { minLevel: 'A0' },
  endorse_others: { minLevel: 'A1' },
  recovery_guardian: { minLevel: 'A1' },
  validator_attestation: { minLevel: 'A1', requiresCapability: true },
  notarized_attestation: { minLevel: 'A2' },
  rights_transfer: {
    minLevel: 'A3',
    requiresJurisdictionCredential: true,
    requiresDisputeWindow: true,
  },
  high_value_escrow_release: {
    minLevel: 'A3',
    requiresJurisdictionCredential: true,
    requiresDisputeWindow: true,
  },
  governance: { minLevel: 'A3', requiresRole: true },
}

export interface CredentialSignal {
  issuer: string
  domain?: string
  jurisdiction?: string
  status: 'active' | 'suspended' | 'revoked'
  valid: boolean
  expiresAt?: number
}

export interface AssuranceSignals {
  /** Distinct active MHE introductions of this identity. */
  introductions: number
  /** Distinct independent assurance roots among introducers (optional). */
  independentIntroducerRoots?: number
  /** Jurisdiction spread among introducers (optional). */
  introductionsJurisdictions?: number
  /** Verified credentials held by the identity. */
  credentials?: CredentialSignal[]
  /** Independent uniqueness domains composed (TDUN federated/threshold modes). */
  independentDomains?: number
  jurisdictions?: number
  capabilityLevel?: number
  stakeBonded?: boolean
  role?: string
}

export interface AssuranceResult {
  level: AssuranceLevel
  reasons: string[]
}

/** Evaluate signals against the assurance ladder. Verifiers may override. */
export function evaluateAssurance(signals: AssuranceSignals, nowSeconds = Math.floor(Date.now() / 1000)): AssuranceResult {
  const validCredentials = (signals.credentials ?? []).filter(
    (c) => c.valid && c.status === 'active' && (c.expiresAt === undefined || c.expiresAt > nowSeconds),
  )
  const domains = signals.independentDomains ?? 0
  const jurisdictions = signals.jurisdictions ?? 0

  if (validCredentials.length === 0 && signals.introductions >= 2) {
    const roots = signals.independentIntroducerRoots ?? signals.introductions
    if (roots < 2) return { level: 'A0', reasons: ['Introductions are not independent (same assurance root).'] }
  }

  // A3: high assurance — independent domains + jurisdiction spread + a valid credential.
  if (validCredentials.length >= 1 && domains >= 2 && jurisdictions >= 2) {
    return { level: 'A3', reasons: ['Credential verified', `${domains} independent domains`, `${jurisdictions} jurisdictions`] }
  }
  // A2: independently attested — a valid active issuer credential.
  if (validCredentials.length >= 1) {
    return { level: 'A2', reasons: ['Valid issuer credential'] }
  }
  // A1: community-recognized — at least two independent introductions.
  if (signals.introductions >= 2) {
    return { level: 'A1', reasons: [`${signals.introductions} independent introductions`] }
  }
  return { level: 'A0', reasons: ['Self-controlled identity'] }
}

export interface OperationContext {
  capabilityLevel?: number
  role?: string
  hasJurisdictionCredential?: boolean
  hasDisputeWindow?: boolean
  stakeBonded?: boolean
}

export interface OperationDecision {
  allowed: boolean
  missing: string[]
}

/** Verifier/application policy check; protocol never bans users. */
export function canPerform(
  operation: Operation,
  level: AssuranceLevel,
  context: OperationContext = {},
): OperationDecision {
  const policy = OPERATION_POLICY[operation]
  const missing: string[] = []
  if (ASSURANCE_ORDER[level] < ASSURANCE_ORDER[policy.minLevel]) {
    missing.push(`assurance ${policy.minLevel} required (have ${level})`)
  }
  if (policy.requiresCapability && (context.capabilityLevel ?? 0) < 1) {
    missing.push('validator capability level required')
  }
  if (policy.requiresRole && !context.role) missing.push('governance role required')
  if (policy.requiresDisputeWindow && !context.hasDisputeWindow) missing.push('dispute window required')
  if (policy.requiresJurisdictionCredential && !context.hasJurisdictionCredential) {
    missing.push('jurisdiction credential required')
  }
  return { allowed: missing.length === 0, missing }
}

// ---------------------------------------------------------------------------
// MHE edge semantics (Introduction / Endorsement / Verification)
// ---------------------------------------------------------------------------

export const MHE_ACTION = {
  INTRODUCTION: 0,
  ENDORSEMENT: 1,
  VERIFICATION: 2,
} as const

export interface MheEdge {
  fromIdentity: string
  toIdentity: string
  action: number
  scope: string
  claim?: string
  evidenceManifest?: string
  createdAt?: number
  expiresAt: number
  revokedAt: number
  /** Optional independent assurance root / jurisdiction hints for scorers. */
  fromRoot?: string
  jurisdiction?: string
}

export function isMheEdgeActive(edge: MheEdge, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  return edge.revokedAt === 0 && (edge.expiresAt === 0 || edge.expiresAt > nowSeconds)
}

export function activeIntroductions(
  edges: MheEdge[],
  targetIdentity: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): MheEdge[] {
  const seen = new Set<string>()
  const out: MheEdge[] = []
  for (const e of edges) {
    if (e.action !== MHE_ACTION.INTRODUCTION || e.toIdentity !== targetIdentity) continue
    if (!isMheEdgeActive(e, nowSeconds)) continue
    const key = e.fromRoot ?? e.fromIdentity
    if (seen.has(key)) continue
    seen.add(key)
    out.push(e)
  }
  return out
}

export function activeEndorsements(
  edges: MheEdge[],
  claim: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): MheEdge[] {
  const seen = new Set<string>()
  const out: MheEdge[] = []
  for (const e of edges) {
    if (e.action !== MHE_ACTION.ENDORSEMENT || e.claim !== claim) continue
    if (!isMheEdgeActive(e, nowSeconds)) continue
    if (seen.has(e.fromIdentity)) continue
    seen.add(e.fromIdentity)
    out.push(e)
  }
  return out
}

export function activeVerifications(
  edges: MheEdge[],
  claim: string,
  evidenceManifest: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): MheEdge[] {
  const seen = new Set<string>()
  const out: MheEdge[] = []
  for (const e of edges) {
    if (
      e.action !== MHE_ACTION.VERIFICATION ||
      e.claim !== claim ||
      e.evidenceManifest !== evidenceManifest
    ) {
      continue
    }
    if (!isMheEdgeActive(e, nowSeconds)) continue
    if (seen.has(e.fromIdentity)) continue
    seen.add(e.fromIdentity)
    out.push(e)
  }
  return out
}
