import { describe, expect, it } from 'vitest'
import {
  VERIFICATION_STATE_COLORS,
  VERIFICATION_STATE_ORDER,
  type OffChainParcel,
} from './api'
import { DEMO_PARCELS } from './demoData'
import { geometryVersionHash, sanitizeRing, type LonLat } from './geo'
import {
  MIN_QUORUM_APPROVALS,
  ONCHAIN_PARCEL_STATUS,
  REVIEW_DECISION_APPROVE,
  REVIEW_DECISION_REJECT,
  accuracyClassForState,
  buildVerificationStatesMap,
  countIndependentApprovals,
  demoStateForAddress,
  demoStateForIndex,
  demoVerificationSummary,
  deriveFromClaimBundle,
  deriveVerificationState,
  externalObservationSummary,
  makeSummary,
  parcelGeometryKey,
  requiredApprovalQuorum,
  ringVerificationKey,
  verificationStyle,
  type ClaimBundleLike,
} from './verificationState'

const owner = { submittedBy: 'owner-wallet' }

function parcelWithGeometry(id: string, ring: LonLat[]): OffChainParcel {
  return {
    id,
    name: `Parcel ${id}`,
    holder: 'holder-wallet',
    status: 'registered',
    geometry: JSON.stringify({ type: 'Polygon', coordinates: [ring] }),
    area_m2: null,
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
  }
}

describe('verification state taxonomy', () => {
  it('covers all seven states with colours in canonical order', () => {
    expect(VERIFICATION_STATE_ORDER).toHaveLength(7)
    expect(new Set(VERIFICATION_STATE_ORDER).size).toBe(7)
    expect(VERIFICATION_STATE_ORDER).toEqual([
      'estimated',
      'observed',
      'evidence-backed',
      'validator-verified',
      'disputed',
      'frozen',
      'superseded',
    ])
    for (const state of VERIFICATION_STATE_ORDER) {
      expect(VERIFICATION_STATE_COLORS[state]).toBeDefined()
      expect(VERIFICATION_STATE_COLORS[state].label.length).toBeGreaterThan(0)
      expect(VERIFICATION_STATE_COLORS[state].fill).toMatch(/^#[0-9a-f]{6}$/i)
    }
    expect(VERIFICATION_STATE_COLORS.superseded.dashed).toBe(true)
    expect(VERIFICATION_STATE_COLORS['validator-verified'].fill).toBe('#22c55e')
    expect(ONCHAIN_PARCEL_STATUS).toEqual({ DISPUTED: 4, FROZEN: 5 })
  })

  it('returns styling by state and falls back to estimated', () => {
    expect(verificationStyle('frozen')).toEqual(VERIFICATION_STATE_COLORS.frozen)
    expect(verificationStyle('superseded').dashed).toBe(true)
    expect(verificationStyle(undefined)).toEqual(VERIFICATION_STATE_COLORS.estimated)
  })
})

describe('independent ClaimReview quorum counting', () => {
  it('counts distinct non-submitter approvals and ignores owner self-reviews', () => {
    const result = countIndependentApprovals('owner', [
      { reviewer: 'owner', decision: REVIEW_DECISION_APPROVE },
      { reviewer: 'v1', decision: REVIEW_DECISION_APPROVE },
      { reviewer: 'v1', decision: REVIEW_DECISION_APPROVE },
      { reviewer: 'v2', decision: REVIEW_DECISION_APPROVE },
      { reviewer: 'v3', decision: REVIEW_DECISION_REJECT },
      { reviewer: '  ', decision: REVIEW_DECISION_APPROVE },
    ])
    expect(result).toEqual({ approvals: 2, rejected: 1, ownerSelfReviewsIgnored: 1 })
  })

  it('never counts a reviewer who both approved and rejected', () => {
    const result = countIndependentApprovals('owner', [
      { reviewer: 'v1', decision: REVIEW_DECISION_APPROVE },
      { reviewer: 'v1', decision: REVIEW_DECISION_REJECT },
      { reviewer: 'v2', decision: REVIEW_DECISION_APPROVE },
      { reviewer: 'v3', decision: REVIEW_DECISION_APPROVE },
    ])
    expect(result.approvals).toBe(2)
    expect(result.rejected).toBe(1)
  })

  it('requires at least two approvals unless the claim asks for more', () => {
    expect(MIN_QUORUM_APPROVALS).toBe(2)
    expect(requiredApprovalQuorum({})).toBe(2)
    expect(requiredApprovalQuorum({ requiredAttestations: 1 })).toBe(2)
    expect(requiredApprovalQuorum({ requiredAttestations: 3 })).toBe(3)
    expect(requiredApprovalQuorum({ requiredAttestations: 2.9 })).toBe(2)
    expect(requiredApprovalQuorum({ requiredAttestations: Number.NaN })).toBe(2)
    expect(requiredApprovalQuorum({ requiredAttestations: -4 })).toBe(2)
    expect(requiredApprovalQuorum({ requiredAttestations: Number.POSITIVE_INFINITY })).toBe(2)
  })
})

describe('deriveVerificationState (chain-truth rules)', () => {
  it('defaults to estimated with nothing anchored', () => {
    const result = deriveVerificationState({ claim: owner })
    expect(result.state).toBe('estimated')
    expect(result.approvals).toBe(0)
    expect(result.requiredApprovals).toBe(2)
    expect(result.reasons.join(' ')).toMatch(/no independent review/i)
  })

  it('does not turn green from owner self-review or a single approval', () => {
    const selfReview = deriveVerificationState({
      claim: owner,
      reviews: [{ reviewer: 'owner-wallet', decision: REVIEW_DECISION_APPROVE }],
    })
    expect(selfReview.state).toBe('estimated')
    expect(selfReview.ownerSelfReviewsIgnored).toBe(1)
    expect(selfReview.reasons.join(' ')).toMatch(/self-review/i)

    const single = deriveVerificationState({
      claim: owner,
      reviews: [{ reviewer: 'validator-1', decision: REVIEW_DECISION_APPROVE }],
    })
    expect(single.state).toBe('estimated')
    expect(single.approvals).toBe(1)
  })

  it('turns green only with two distinct non-submitter approvals', () => {
    const result = deriveVerificationState({
      claim: owner,
      reviews: [
        { reviewer: 'validator-1', decision: REVIEW_DECISION_APPROVE },
        { reviewer: 'validator-2', decision: REVIEW_DECISION_APPROVE },
        { reviewer: 'validator-3', decision: REVIEW_DECISION_REJECT },
      ],
    })
    expect(result.state).toBe('validator-verified')
    expect(result.approvals).toBe(2)
    expect(result.rejected).toBe(1)
    expect(result.reasons.join(' ')).toMatch(/2 distinct non-submitter ClaimReview approvals/)
  })

  it('honours a higher required quorum', () => {
    const twoOfThree = deriveVerificationState({
      claim: { ...owner, requiredAttestations: 3 },
      reviews: [
        { reviewer: 'validator-1', decision: REVIEW_DECISION_APPROVE },
        { reviewer: 'validator-2', decision: REVIEW_DECISION_APPROVE },
      ],
    })
    expect(twoOfThree.state).toBe('estimated')
    expect(twoOfThree.requiredApprovals).toBe(3)

    const threeOfThree = deriveVerificationState({
      claim: { ...owner, requiredAttestations: 3 },
      reviews: [
        { reviewer: 'validator-1', decision: REVIEW_DECISION_APPROVE },
        { reviewer: 'validator-2', decision: REVIEW_DECISION_APPROVE },
        { reviewer: 'validator-3', decision: REVIEW_DECISION_APPROVE },
      ],
    })
    expect(threeOfThree.state).toBe('validator-verified')
  })

  it('requires both manifest and artifact for evidence-backed', () => {
    const manifestOnly = deriveVerificationState({
      claim: owner,
      evidenceManifestCount: 1,
      evidenceArtifactCount: 0,
    })
    expect(manifestOnly.state).toBe('estimated')

    const artifactOnly = deriveVerificationState({
      claim: owner,
      evidenceManifestCount: 0,
      evidenceArtifactCount: 2,
    })
    expect(artifactOnly.state).toBe('estimated')

    const backed = deriveVerificationState({
      claim: owner,
      evidenceManifestCount: 1,
      evidenceArtifactCount: 2,
      observationCount: 2,
    })
    expect(backed.state).toBe('evidence-backed')
    expect(backed.evidenceManifests).toBe(1)
    expect(backed.evidenceArtifacts).toBe(2)
  })

  it('derives observed from observations or legacy attestations', () => {
    expect(
      deriveVerificationState({ claim: owner, observationCount: 1 }).state,
    ).toBe('observed')
    expect(
      deriveVerificationState({ claim: owner, attestationCount: 2 }).state,
    ).toBe('observed')
    expect(
      deriveVerificationState({
        claim: owner,
        evidenceManifestCount: -1,
        observationCount: 1,
      }).state,
    ).toBe('observed')
  })

  it('applies frozen, disputed and superseded precedence over quorum', () => {
    const greenReviews = [
      { reviewer: 'validator-1', decision: REVIEW_DECISION_APPROVE },
      { reviewer: 'validator-2', decision: REVIEW_DECISION_APPROVE },
    ]
    expect(
      deriveVerificationState({
        claim: owner,
        reviews: greenReviews,
        parcelStatus: ONCHAIN_PARCEL_STATUS.FROZEN,
      }).state,
    ).toBe('frozen')
    expect(
      deriveVerificationState({
        claim: owner,
        reviews: greenReviews,
        parcelStatus: ONCHAIN_PARCEL_STATUS.FROZEN,
        superseded: true,
      }).state,
    ).toBe('frozen')
    expect(
      deriveVerificationState({
        claim: owner,
        reviews: greenReviews,
        parcelStatus: ONCHAIN_PARCEL_STATUS.DISPUTED,
        superseded: true,
      }).state,
    ).toBe('disputed')
    expect(
      deriveVerificationState({
        claim: owner,
        reviews: greenReviews,
        superseded: true,
      }).state,
    ).toBe('superseded')
    // Normal on-chain statuses (0..3) never map to disputed/frozen.
    expect(
      deriveVerificationState({ claim: owner, parcelStatus: 3 }).state,
    ).toBe('estimated')
  })
})

describe('deriveFromClaimBundle and summaries', () => {
  const bundle: ClaimBundleLike = {
    claim: {
      address: 'claim-address',
      submittedBy: 'owner-wallet',
      requiredAttestations: 2,
      status: 2,
    },
    parcel: { status: 0 },
    evidence: [
      { manifestAddress: 'manifest-1', artifactAddress: 'artifact-1' },
      { manifestAddress: 'manifest-1', artifactAddress: 'artifact-2' },
      { manifestAddress: null, artifactAddress: null },
    ],
    observations: [{}, {}],
    attestations: [{}],
    reviews: [
      { reviewer: 'owner-wallet', decision: REVIEW_DECISION_APPROVE, createdAt: 1 },
      { reviewer: 'validator-1', decision: REVIEW_DECISION_APPROVE, createdAt: 10 },
      { reviewer: 'validator-2', decision: REVIEW_DECISION_APPROVE, createdAt: 20 },
    ],
  }

  it('derives quorum summary and distinct manifest/artifact counts', () => {
    const { derivation, summary } = deriveFromClaimBundle(bundle)
    expect(derivation.state).toBe('validator-verified')
    expect(derivation.ownerSelfReviewsIgnored).toBe(1)
    expect(summary.state).toBe('validator-verified')
    expect(summary.claimAddress).toBe('claim-address')
    expect(summary.parcelStatus).toBe('VERIFIED')
    expect(summary.evidenceCount).toBe(3)
    expect(summary.manifestCount).toBe(1)
    expect(summary.artifactCount).toBe(2)
    expect(summary.attestationCount).toBe(2)
    expect(summary.lastAttestationAt).toBe(20)
    expect(summary.accuracyClass).toBe('A3')
    expect(summary.reasons.join(' ')).toMatch(/quorum 2/i)
  })

  it('maps disputed, frozen and superseded statuses for the summary', () => {
    expect(
      deriveFromClaimBundle({ ...bundle, parcel: { status: 4 } }).summary.parcelStatus,
    ).toBe('DISPUTED')
    expect(
      deriveFromClaimBundle({ ...bundle, parcel: { status: 5 } }).summary.parcelStatus,
    ).toBe('FROZEN')
    const superseded = deriveFromClaimBundle(bundle, { superseded: true })
    expect(superseded.summary.state).toBe('superseded')
    expect(superseded.summary.parcelStatus).toBe('SUPERSEDED')
  })

  it('handles evidence-backed bundles without reviews and missing timestamps', () => {
    const { derivation, summary } = deriveFromClaimBundle({
      claim: { submittedBy: 'owner-wallet' },
      parcel: null,
      evidence: [{ manifestAddress: 'm1', artifactAddress: 'a1' }],
      observations: [],
      attestations: [],
      reviews: [{ reviewer: 'validator-1', decision: REVIEW_DECISION_APPROVE }],
    })
    expect(derivation.state).toBe('evidence-backed')
    expect(summary.state).toBe('evidence-backed')
    expect(summary.parcelStatus).toBe('EVIDENCE-BACKED')
    expect(summary.lastAttestationAt).toBeNull()
    expect(summary.claimAddress).toBeNull()
    expect(summary.accuracyClass).toBe('A2')
  })

  it('builds summaries and demo fixtures bound to state accuracy classes', () => {
    const summary = makeSummary(
      deriveVerificationState({ claim: owner, observationCount: 1 }),
      { geometryVersion: 2 },
    )
    expect(summary.state).toBe('observed')
    expect(summary.geometryVersion).toBe(2)
    expect(summary.accuracyClass).toBe('A1')
    expect(summary.accuracyLabel).toMatch(/observation recorded/i)

    const verified = demoVerificationSummary('validator-verified', {
      claimAddress: 'demo-claim',
      geometryVersion: 1,
    })
    expect(verified.claimAddress).toBe('demo-claim')
    expect(verified.geometryVersion).toBe(1)
    expect(verified.evidenceCount).toBe(3)
    expect(verified.manifestCount).toBe(1)
    expect(verified.artifactCount).toBe(3)
    expect(verified.attestationCount).toBe(3)
    expect(verified.requiredApprovals).toBe(2)
    expect(verified.accuracyClass).toBe('A3')
    expect(verified.reasons.join(' ')).toMatch(/demo fixture/i)

    const exhausted = demoVerificationSummary('disputed')
    expect(exhausted.state).toBe('disputed')
    expect(exhausted.evidenceCount).toBe(0)
    expect(exhausted.manifestCount).toBe(0)
    expect(exhausted.artifactCount).toBe(0)
    expect(exhausted.attestationCount).toBe(0)
    expect(exhausted.accuracyClass).toBe('A1')
  })

  it('exposes honest accuracy classes for all states', () => {
    const expected: Record<string, string> = {
      'validator-verified': 'A3',
      'evidence-backed': 'A2',
      observed: 'A1',
      disputed: 'A1',
      frozen: 'A1',
      superseded: 'A1',
      estimated: 'A0',
    }
    for (const state of VERIFICATION_STATE_ORDER) {
      const accuracy = accuracyClassForState(state)
      expect(accuracy.code).toBe(expected[state])
      expect(accuracy.label.startsWith(expected[state])).toBe(true)
    }
  })
})

describe('geometry-version keyed styling (never parcel id)', () => {
  const ringA: LonLat[] = [
    [11.5, 3.8],
    [11.6, 3.8],
    [11.6, 3.9],
    [11.5, 3.8],
  ]
  const ringB: LonLat[] = [
    [11.7, 3.8],
    [11.8, 3.8],
    [11.8, 3.9],
    [11.7, 3.8],
  ]

  it('hashes sanitized rings independently of parcel metadata', () => {
    const expected = geometryVersionHash(sanitizeRing(ringA))
    const p1 = parcelWithGeometry('parcel-1', ringA)
    const p2 = parcelWithGeometry('parcel-2', ringA)
    expect(parcelGeometryKey(p1)).toBe(expected)
    expect(parcelGeometryKey(p2)).toBe(expected)
    expect(parcelGeometryKey(p1)).toBe(parcelGeometryKey(p2))
    expect(parcelGeometryKey(parcelWithGeometry('parcel-3', ringB))).not.toBe(expected)
    expect(ringVerificationKey(ringA)).toBe(expected)
  })

  it('returns null for malformed or undersized geometry', () => {
    const bad = (geometry: string | null): OffChainParcel => ({
      ...parcelWithGeometry('bad', ringA),
      geometry,
    })
    expect(parcelGeometryKey(bad('not json'))).toBeNull()
    expect(parcelGeometryKey(bad(JSON.stringify({ type: 'Polygon', coordinates: [] })))).toBeNull()
    expect(
      parcelGeometryKey(
        bad(
          JSON.stringify({
            type: 'Polygon',
            coordinates: [[[11.5, 3.8], [11.6, 3.8]]],
          }),
        ),
      ),
    ).toBeNull()
    expect(ringVerificationKey([])).toBeNull()
  })

  it('keys verificationStates by geometry hash, not parcel id', () => {
    const parcels = [
      parcelWithGeometry('parcel-1', ringA),
      parcelWithGeometry('parcel-2', ringA),
      parcelWithGeometry('parcel-3', ringB),
      parcelWithGeometry('parcel-4', [[0, 0], [1, 1]]),
    ]
    const keyA = ringVerificationKey(ringA)
    const keyB = ringVerificationKey(ringB)
    expect(keyA).not.toBeNull()
    expect(keyB).not.toBeNull()
    const map = buildVerificationStatesMap(parcels, (parcel) =>
      parcel.id === 'parcel-2'
        ? 'validator-verified'
        : parcel.id === 'parcel-3'
          ? 'disputed'
          : 'observed',
    )
    expect(Object.keys(map).sort()).toEqual([keyA!, keyB!].sort())
    expect(map[keyA!]).toBe('validator-verified')
    expect(map[keyB!]).toBe('disputed')
    expect(map['parcel-1']).toBeUndefined()
    expect(map['parcel-3']).toBeUndefined()
  })

  it('keys bundled demo parcel geometry consistently', () => {
    const pilot = DEMO_PARCELS[0]
    expect(pilot).toBeDefined()
    const key = parcelGeometryKey(pilot)
    expect(key).toMatch(/^[0-9a-f]{8}$/)
    expect(parcelGeometryKey(parcelWithGeometry('other-id', JSON.parse(pilot.geometry!).coordinates[0]))).toBe(key)
  })

  it('keys MultiPolygon parcels across every part', () => {
    const multi = (second: LonLat[][]): OffChainParcel => ({
      ...parcelWithGeometry('multi', ringA),
      geometry: JSON.stringify({ type: 'MultiPolygon', coordinates: [[ringA], second] }),
    })
    const first = multi([ringB])
    const shifted = multi([
      [
        [12.0, 3.8],
        [12.1, 3.8],
        [12.1, 3.9],
        [12.0, 3.8],
      ],
    ])
    expect(parcelGeometryKey(first)).not.toBeNull()
    expect(parcelGeometryKey(first)).not.toBe(parcelGeometryKey(shifted))
    expect(parcelGeometryKey(first)).not.toBe(ringVerificationKey(ringA))
  })

  it('labels external open-data observations as not Terra-verified', () => {
    const parcel = parcelWithGeometry('ign:123', ringA)
    const summary = externalObservationSummary(parcel, {
      sourceId: 'ign-cadastre',
      retrievedAt: '2026-01-02T03:04:05Z',
    })
    expect(summary.state).toBe('observed')
    expect(summary.claimAddress).toBeNull()
    expect(summary.evidenceCount).toBe(0)
    expect(summary.manifestCount).toBe(0)
    expect(summary.artifactCount).toBe(0)
    expect(summary.accuracyLabel).toMatch(/not Terra-verified/)
    expect(summary.reasons.join(' ')).toMatch(/ign-cadastre/)
    expect(summary.reasons.join(' ')).toMatch(/not a Terra claim or verification/)
    expect(summary.reasons.join(' ')).toMatch(/read-only demo data/)
  })
})

describe('demo state cycle helpers', () => {
  it('cycles deterministically across all seven states', () => {
    const states = VERIFICATION_STATE_ORDER.map((_, index) => demoStateForIndex(index))
    expect(states).toEqual(VERIFICATION_STATE_ORDER)
    expect(demoStateForIndex(7)).toBe(demoStateForIndex(0))
    expect(demoStateForIndex(-1)).toBe(demoStateForIndex(1))
  })

  it('derives a stable state per demo address', () => {
    const a = demoStateForAddress('a11e0001d50c')
    expect(a).toBe(demoStateForAddress('a11e0001d50c'))
    expect(VERIFICATION_STATE_ORDER).toContain(a)
    expect(VERIFICATION_STATE_ORDER).toContain(demoStateForAddress(''))
    expect(DEMO_PARCELS[0].id.length).toBeGreaterThan(0)
  })
})
