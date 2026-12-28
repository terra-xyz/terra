// Chain-truth verification state derivation.
//
// A parcel/geometry state is derived ONLY from what the chain proves, never
// from UI heuristics:
//   frozen             Parcel account status FROZEN (5, RFC-007 freeze)
//   disputed           Parcel account status DISPUTED (4)
//   superseded         historical GeometryVersion (not the newest anchored one)
//   validator-verified at least 2 distinct non-submitter ClaimReview approvals
//                      meeting the claim's required quorum (approve == 0;
//                      rejections and owner self-reviews never count)
//   evidence-backed    EvidenceManifest + EvidenceArtifact anchored, no quorum
//   observed           observation / legacy attestation recorded, no manifest
//   estimated          nothing else on-chain
import type { OffChainParcel, VerificationState } from './api'
import { VERIFICATION_STATE_COLORS } from './api'
import { geometryPartsHash, geometryVersionHash, parseAreaParts, sanitizeRing, type LonLat } from './geo'

/** On-chain `parcel_status` values (lib.rs `parcel_status` module). */
export const ONCHAIN_PARCEL_STATUS = {
  DISPUTED: 4,
  FROZEN: 5,
} as const

/** ClaimReview decision codes (claim_review.rs `review_decision`). */
export const REVIEW_DECISION_APPROVE = 0
export const REVIEW_DECISION_REJECT = 1

/** Minimum independent approvals needed before a parcel can render green. */
export const MIN_QUORUM_APPROVALS = 2

export interface ClaimReviewLike {
  reviewer: string
  decision: number
}

export interface ClaimVerificationInput {
  claim: {
    submittedBy: string
    status?: number
    attestationCount?: number
    requiredAttestations?: number
  }
  reviews?: ClaimReviewLike[]
  evidenceManifestCount?: number
  evidenceArtifactCount?: number
  observationCount?: number
  attestationCount?: number
  /** Parcel account status (0..3 normal, 4 DISPUTED, 5 FROZEN). */
  parcelStatus?: number | null
  /** True when this geometry version is not the newest anchored version. */
  superseded?: boolean
}

export interface VerificationDerivation {
  state: VerificationState
  approvals: number
  requiredApprovals: number
  rejected: number
  ownerSelfReviewsIgnored: number
  evidenceManifests: number
  evidenceArtifacts: number
  observations: number
  legacyAttestations: number
  frozen: boolean
  disputed: boolean
  superseded: boolean
  /** Human-readable chain reasons behind the state (for tooltips/tests). */
  reasons: string[]
}

export function requiredApprovalQuorum(claim: { requiredAttestations?: number }): number {
  const required = Number.isFinite(claim.requiredAttestations)
    ? Math.floor(Number(claim.requiredAttestations))
    : 0
  return Math.max(MIN_QUORUM_APPROVALS, required)
}

/** Count distinct reviewer wallets whose approval is independent of the owner. */
export function countIndependentApprovals(
  submittedBy: string,
  reviews: ClaimReviewLike[] = [],
): { approvals: number; rejected: number; ownerSelfReviewsIgnored: number } {
  const approvers = new Set<string>()
  const rejecters = new Set<string>()
  let ownerSelf = 0
  for (const review of reviews) {
    const reviewer = (review.reviewer ?? '').trim()
    if (!reviewer) continue
    if (reviewer === submittedBy) {
      ownerSelf += 1
      continue
    }
    if (review.decision === REVIEW_DECISION_APPROVE) approvers.add(reviewer)
    else if (review.decision === REVIEW_DECISION_REJECT) rejecters.add(reviewer)
  }
  // A wallet that both approved and rejected (not expected on-chain, but be
  // conservative) counts only if it never rejected.
  for (const reviewer of rejecters) approvers.delete(reviewer)
  return { approvals: approvers.size, rejected: rejecters.size, ownerSelfReviewsIgnored: ownerSelf }
}

export function deriveVerificationState(input: ClaimVerificationInput): VerificationDerivation {
  const reviews = countIndependentApprovals(input.claim.submittedBy, input.reviews)
  const requiredApprovals = requiredApprovalQuorum(input.claim)
  const manifests = Math.max(0, input.evidenceManifestCount ?? 0)
  const artifacts = Math.max(0, input.evidenceArtifactCount ?? 0)
  const observations = Math.max(0, input.observationCount ?? 0)
  const legacyAttestations = Math.max(0, input.attestationCount ?? 0)
  const frozen = input.parcelStatus === ONCHAIN_PARCEL_STATUS.FROZEN
  const disputed = input.parcelStatus === ONCHAIN_PARCEL_STATUS.DISPUTED
  const superseded = Boolean(input.superseded)
  const reasons: string[] = []

  let state: VerificationState
  if (frozen) {
    state = 'frozen'
    reasons.push('parcel status FROZEN on-chain (RFC-007 freeze)')
  } else if (disputed) {
    state = 'disputed'
    reasons.push('parcel status DISPUTED on-chain')
  } else if (superseded) {
    state = 'superseded'
    reasons.push('geometry version superseded by a newer anchored version')
  } else if (reviews.approvals >= requiredApprovals) {
    state = 'validator-verified'
    reasons.push(
      `${reviews.approvals} distinct non-submitter ClaimReview approvals (quorum ${requiredApprovals})`,
    )
  } else if (manifests > 0 && artifacts > 0) {
    state = 'evidence-backed'
    reasons.push(`${manifests} EvidenceManifest / ${artifacts} EvidenceArtifact anchored, quorum not met`)
  } else if (observations > 0 || legacyAttestations > 0) {
    state = 'observed'
    reasons.push(
      `${observations} observation(s) / ${legacyAttestations} legacy attestation(s), no manifest`,
    )
  } else {
    state = 'estimated'
    reasons.push('no independent review or evidence manifest on-chain')
  }

  if (reviews.ownerSelfReviewsIgnored > 0) {
    reasons.push(`${reviews.ownerSelfReviewsIgnored} owner self-review(s) ignored`)
  }
  if (reviews.rejected > 0) reasons.push(`${reviews.rejected} rejection review(s) recorded`)

  return {
    state,
    approvals: reviews.approvals,
    requiredApprovals,
    rejected: reviews.rejected,
    ownerSelfReviewsIgnored: reviews.ownerSelfReviewsIgnored,
    evidenceManifests: manifests,
    evidenceArtifacts: artifacts,
    observations,
    legacyAttestations,
    frozen,
    disputed,
    superseded,
    reasons,
  }
}

export function verificationStyle(state: VerificationState | undefined) {
  return VERIFICATION_STATE_COLORS[state ?? 'estimated']
}

/** Styling lookup key for a parcel: geometry version hash, never parcel id. */
export function parcelGeometryKey(parcel: OffChainParcel): string | null {
  const parts = parseAreaParts(parcel.geometry)
  return geometryPartsHash(parts)
}

/** Structural shape of a ClaimBundle for chain-truth derivation. */
export interface ClaimBundleLike {
  claim: {
    address?: string
    submittedBy: string
    status?: number
    requiredAttestations?: number
    evidenceCount?: number
  }
  parcel: { status: number } | null
  evidence: { manifestAddress: string | null; artifactAddress: string | null }[]
  observations: unknown[]
  attestations: unknown[]
  reviews: { reviewer: string; decision: number; createdAt?: number }[]
}

export function deriveFromClaimBundle(
  bundle: ClaimBundleLike,
  opts: { superseded?: boolean } = {},
): { derivation: VerificationDerivation; summary: ParcelVerificationSummary } {
  const manifests = new Set<string>()
  let artifacts = 0
  for (const item of bundle.evidence) {
    if (item.manifestAddress) manifests.add(item.manifestAddress)
    if (item.artifactAddress) artifacts += 1
  }
  let lastAttestationAt: number | null = null
  for (const review of bundle.reviews) {
    if (typeof review.createdAt === 'number' && review.createdAt > (lastAttestationAt ?? 0)) {
      lastAttestationAt = review.createdAt
    }
  }
  const derivation = deriveVerificationState({
    claim: {
      submittedBy: bundle.claim.submittedBy,
      requiredAttestations: bundle.claim.requiredAttestations,
      status: bundle.claim.status,
    },
    reviews: bundle.reviews.map((r) => ({ reviewer: r.reviewer, decision: r.decision })),
    evidenceManifestCount: manifests.size,
    evidenceArtifactCount: artifacts,
    observationCount: bundle.observations.length,
    attestationCount: bundle.attestations.length,
    parcelStatus: bundle.parcel?.status ?? null,
    superseded: opts.superseded,
  })
  const summary = makeSummary(derivation, {
    claimAddress: bundle.claim.address ?? null,
    evidenceCount: bundle.evidence.length,
    manifestCount: manifests.size,
    artifactCount: artifacts,
    lastAttestationAt,
    parcelStatus: FrozenStatusLabel(derivation.state),
  })
  return { derivation, summary }
}

function FrozenStatusLabel(state: VerificationState): string {
  switch (state) {
    case 'frozen':
      return 'FROZEN'
    case 'disputed':
      return 'DISPUTED'
    case 'validator-verified':
      return 'VERIFIED'
    case 'superseded':
      return 'SUPERSEDED'
    default:
      return state.toUpperCase()
  }
}

/** Demo-only summary fixture (never presented as chain state). */
export function demoVerificationSummary(
  state: VerificationState,
  extra: Partial<ParcelVerificationSummary> = {},
): ParcelVerificationSummary {
  const accuracy = accuracyClassForState(state)
  const evidence = state === 'validator-verified' || state === 'evidence-backed' ? 3 : state === 'observed' ? 2 : 0
  return {
    state,
    claimAddress: null,
    parcelStatus: state,
    evidenceCount: evidence,
    manifestCount: state === 'validator-verified' || state === 'evidence-backed' ? 1 : 0,
    artifactCount: evidence,
    attestationCount: state === 'validator-verified' ? 3 : state === 'observed' ? 1 : 0,
    requiredApprovals: MIN_QUORUM_APPROVALS,
    lastAttestationAt: null,
    geometryVersion: null,
    accuracyClass: accuracy.code,
    accuracyLabel: accuracy.label,
    reasons: ['demo fixture — not chain state'],
    ...extra,
  }
}

/**
 * Summary for an external open-data observation (demo-open). It is shown with
 * the same amber `observed` styling as a recorded observation, but the reasons
 * and accuracy label state clearly that no Terra claim or chain record exists.
 */
export function externalObservationSummary(
  parcel: OffChainParcel,
  opts: { sourceId?: string; retrievedAt?: string } = {},
): ParcelVerificationSummary {
  const accuracy = accuracyClassForState('observed')
  const source = opts.sourceId || 'external open-data source'
  const retrieved = opts.retrievedAt ? ` (retrieved ${opts.retrievedAt.slice(0, 16)})` : ''
  return {
    state: 'observed',
    claimAddress: null,
    parcelStatus: 'EXTERNAL OBSERVATION',
    evidenceCount: 0,
    manifestCount: 0,
    artifactCount: 0,
    attestationCount: 0,
    requiredApprovals: MIN_QUORUM_APPROVALS,
    lastAttestationAt: null,
    geometryVersion: null,
    accuracyClass: accuracy.code,
    accuracyLabel: `${accuracy.code} · external open-data observation — not Terra-verified`,
    reasons: [
      `External open-data observation from ${source}${retrieved} — not a Terra claim or verification.`,
      `Parcel ${parcel.id} is read-only demo data and has no on-chain record in this mode.`,
    ],
  }
}

/** Build a verificationStates map keyed by geometry version hash. */
export function buildVerificationStatesMap(
  parcels: OffChainParcel[],
  stateFor: (parcel: OffChainParcel, index: number) => VerificationState | null,
): Record<string, VerificationState> {
  const states: Record<string, VerificationState> = {}
  parcels.forEach((parcel, index) => {
    const key = parcelGeometryKey(parcel)
    if (!key) return
    const state = stateFor(parcel, index)
    if (state) states[key] = state
  })
  return states
}

/** Deterministic demo cycle covering all seven states (explicitly demo-only). */
export const DEMO_STATE_CYCLE: VerificationState[] = [
  'estimated',
  'observed',
  'evidence-backed',
  'validator-verified',
  'disputed',
  'frozen',
  'superseded',
]

export function demoStateForIndex(index: number): VerificationState {
  return DEMO_STATE_CYCLE[Math.abs(index) % DEMO_STATE_CYCLE.length]
}

/** Deterministic demo fixture state for an address-like id. */
export function demoStateForAddress(address: string): VerificationState {
  let sum = 0
  const value = address || 'demo'
  for (let i = 0; i < value.length; i += 1) sum = (sum + value.charCodeAt(i)) % 997
  return demoStateForIndex(sum)
}

/** Accuracy class disclosure for the parcel panel (honest, state-bound). */
export function accuracyClassForState(state: VerificationState): {
  code: 'A0' | 'A1' | 'A2' | 'A3'
  label: string
} {
  switch (state) {
    case 'validator-verified':
      return { code: 'A3', label: 'A3 · independent validator quorum' }
    case 'evidence-backed':
      return { code: 'A2', label: 'A2 · anchored evidence manifest' }
    case 'observed':
      return { code: 'A1', label: 'A1 · observation recorded' }
    case 'disputed':
    case 'frozen':
      return { code: 'A1', label: 'A1 · on-chain hold, transfer state not final' }
    case 'superseded':
      return { code: 'A1', label: 'A1 · historical anchored version' }
    case 'estimated':
    default:
      return { code: 'A0', label: 'A0 · no on-chain validation' }
  }
}

export interface VerificationStateUpdate {
  geometryVersion: number
  state: VerificationState
  reviewCount: number
  evidenceCount: number
  manifestCount: number
  lastAttestationAt: number | null
  accuracyClass: string
  reasons: string[]
}

export interface ParcelVerificationSummary {
  state: VerificationState
  claimAddress: string | null
  parcelStatus: string
  evidenceCount: number
  manifestCount: number
  artifactCount: number
  attestationCount: number
  requiredApprovals: number
  lastAttestationAt: number | null
  geometryVersion: number | null
  accuracyClass: string
  accuracyLabel: string
  reasons: string[]
}

export function makeSummary(
  derivation: VerificationDerivation,
  extra: Partial<ParcelVerificationSummary> = {},
): ParcelVerificationSummary {
  const accuracy = accuracyClassForState(derivation.state)
  return {
    state: derivation.state,
    claimAddress: null,
    parcelStatus: derivation.state,
    evidenceCount: derivation.evidenceManifests,
    manifestCount: derivation.evidenceManifests,
    artifactCount: derivation.evidenceArtifacts,
    attestationCount: derivation.approvals,
    requiredApprovals: derivation.requiredApprovals,
    lastAttestationAt: null,
    geometryVersion: null,
    accuracyClass: accuracy.code,
    accuracyLabel: accuracy.label,
    reasons: derivation.reasons,
    ...extra,
  }
}

/** Convert a polygon ring to the geometry-version hash key used by maps. */
export function ringVerificationKey(ring: LonLat[]): string | null {
  const sanitized = sanitizeRing(ring)
  return sanitized.length >= 3 ? geometryVersionHash(sanitized) : null
}
