import { describe, expect, it } from 'vitest'
import {
  activeEndorsements,
  activeIntroductions,
  activeVerifications,
  canPerform,
  evaluateAssurance,
  MHE_ACTION,
  type MheEdge,
} from './assurance'

const edge = (partial: Partial<MheEdge>): MheEdge => ({
  fromIdentity: 'A',
  toIdentity: 'B',
  action: MHE_ACTION.INTRODUCTION,
  scope: 's',
  expiresAt: 0,
  revokedAt: 0,
  ...partial,
})

describe('assurance levels and sensitivity matrix', () => {
  it('keeps basic participation free at A0 and gates higher-risk operations', () => {
    for (const op of ['create_identity', 'observe', 'submit_evidence', 'draft_claim'] as const) {
      expect(canPerform(op, 'A0').allowed).toBe(true)
    }
    expect(canPerform('endorse_others', 'A0').allowed).toBe(false)
    expect(canPerform('endorse_others', 'A1').allowed).toBe(true)
    expect(canPerform('validator_attestation', 'A1').allowed).toBe(false)
    expect(canPerform('validator_attestation', 'A1', { capabilityLevel: 1 }).allowed).toBe(true)
    expect(canPerform('notarized_attestation', 'A1').allowed).toBe(false)
    expect(canPerform('notarized_attestation', 'A2').allowed).toBe(true)
    expect(canPerform('rights_transfer', 'A2').allowed).toBe(false)
    expect(canPerform('rights_transfer', 'A3').allowed).toBe(false)
    expect(
      canPerform('rights_transfer', 'A3', {
        hasJurisdictionCredential: true,
        hasDisputeWindow: true,
      }).allowed,
    ).toBe(true)
    expect(canPerform('governance', 'A3').allowed).toBe(false)
    expect(canPerform('governance', 'A3', { role: 'council' }).allowed).toBe(true)
  })

  it('derives A0-A3 from independent signals rather than a single score', () => {
    const now = 1_700_000_000
    expect(evaluateAssurance({ introductions: 0 }, now).level).toBe('A0')
    expect(evaluateAssurance({ introductions: 1 }, now).level).toBe('A0')
    expect(evaluateAssurance({ introductions: 2 }, now).level).toBe('A1')
    expect(
      evaluateAssurance({ introductions: 2, independentIntroducerRoots: 1 }, now).level,
    ).toBe('A0')
    expect(
      evaluateAssurance(
        {
          introductions: 0,
          credentials: [{ issuer: 'i1', status: 'active', valid: true }],
        },
        now,
      ).level,
    ).toBe('A2')
    expect(
      evaluateAssurance(
        {
          introductions: 0,
          credentials: [{ issuer: 'i1', status: 'suspended', valid: true }],
        },
        now,
      ).level,
    ).toBe('A0')
    expect(
      evaluateAssurance(
        {
          introductions: 0,
          credentials: [{ issuer: 'i1', status: 'active', valid: true, expiresAt: now - 1 }],
        },
        now,
      ).level,
    ).toBe('A0')
    expect(
      evaluateAssurance(
        {
          introductions: 2,
          credentials: [{ issuer: 'i1', status: 'active', valid: true }],
          independentDomains: 2,
          jurisdictions: 2,
        },
        now,
      ).level,
    ).toBe('A3')
  })
})

describe('MHE edge semantics', () => {
  const now = 1_700_000_000
  it('keeps Introduction, Endorsement and Verification distinct', () => {
    const edges: MheEdge[] = [
      edge({ fromIdentity: 'A', action: MHE_ACTION.INTRODUCTION }),
      edge({ fromIdentity: 'C', action: MHE_ACTION.INTRODUCTION }),
      edge({ fromIdentity: 'D', action: MHE_ACTION.INTRODUCTION, revokedAt: now - 1 }),
      edge({ fromIdentity: 'A', action: MHE_ACTION.ENDORSEMENT, claim: 'claim1' }),
      edge({ fromIdentity: 'B', action: MHE_ACTION.ENDORSEMENT, claim: 'claim1' }),
      edge({
        fromIdentity: 'A',
        action: MHE_ACTION.VERIFICATION,
        claim: 'claim1',
        evidenceManifest: 'manifest1',
      }),
    ]
    expect(activeIntroductions(edges, 'B', now)).toHaveLength(2)
    expect(activeEndorsements(edges, 'claim1', now)).toHaveLength(2)
    expect(activeVerifications(edges, 'claim1', 'manifest1', now)).toHaveLength(1)
    expect(activeEndorsements(edges, 'claim2', now)).toHaveLength(0)
    expect(
      activeIntroductions([edge({ fromIdentity: 'A', fromRoot: 'root1' }), edge({ fromIdentity: 'C', fromRoot: 'root1' })], 'B', now),
    ).toHaveLength(1)
  })

  it('does not promote a Sybil ring that shares one assurance root', () => {
    const ring: MheEdge[] = ['A', 'B', 'C'].map((fromIdentity) =>
      edge({ fromIdentity, toIdentity: 'T', fromRoot: 'sybil-ring-root' }),
    )
    const intros = activeIntroductions(ring, 'T', now)
    // Three introductions from one root count as a single signal.
    expect(intros).toHaveLength(1)
    const independentRoots = new Set(intros.map((e) => e.fromRoot ?? e.fromIdentity)).size
    const result = evaluateAssurance(
      { introductions: ring.length, independentIntroducerRoots: independentRoots },
      now,
    )
    expect(result.level).toBe('A0')
    expect(result.reasons.join(' ')).toContain('not independent')
  })
})
