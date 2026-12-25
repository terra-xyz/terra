import { describe, expect, it } from 'vitest'
import { MHE_ACTION, type MheEdge } from './assurance'
import {
  evaluateUndocumentedAssurance,
  type PhysicalEvidenceAttestation,
  type UndocumentedPhysicalEvidence,
} from './undocumented'

const NOW = 1_800_000_000
const MANIFEST = 'cd'.repeat(32)

function edge(overrides: Partial<MheEdge> = {}): MheEdge {
  return {
    fromIdentity: 'A',
    toIdentity: 'T',
    action: MHE_ACTION.INTRODUCTION,
    scope: 'personhood',
    expiresAt: 0,
    revokedAt: 0,
    ...overrides,
  }
}

function attestation(overrides: Partial<PhysicalEvidenceAttestation> = {}): PhysicalEvidenceAttestation {
  return {
    validatorId: 'v1',
    independentRoot: 'validator-root-1',
    capabilityLevel: 2,
    attested: true,
    evidenceManifest: MANIFEST,
    ...overrides,
  }
}

function physicalEvidence(
  attestations: PhysicalEvidenceAttestation[] = [
    attestation(),
    attestation({ validatorId: 'v2', independentRoot: 'validator-root-2' }),
  ],
): UndocumentedPhysicalEvidence {
  return { manifestHash: MANIFEST, attestations }
}

const birthCertificate = {
  ocrExtracted: true,
  commitmentHex: 'ab'.repeat(32),
  validatorConfirmed: true,
}

describe('undocumented-person assurance path (A0–A2)', () => {
  it('keeps A0 existence unconditional and never excludes the person', () => {
    const result = evaluateUndocumentedAssurance({ targetIdentity: 'T', edges: [], now: NOW })
    expect(result.level).toBe('A0')
    expect(result.protocolExcluded).toBe(false)
    expect(result.communityRoots).toBe(0)
    expect(result.validatorRoots).toBe(0)
    expect(result.missingForA2.join(' ')).toMatch(/community roots/)
    expect(result.missingForA2.join(' ')).toMatch(/birth-certificate OCR/)
    expect(result.missingForA2.join(' ')).toMatch(/physical-evidence/)
  })

  it('promotes to A1 only with independent community introductions/endorsements', () => {
    const twoRoots = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({ fromIdentity: 'B', fromRoot: 'root-2' }),
      ],
      now: NOW,
    })
    expect(twoRoots.level).toBe('A1')
    expect(twoRoots.communityRoots).toBe(2)

    const duplicateRoot = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({ fromIdentity: 'B', fromRoot: 'root-1' }),
      ],
      now: NOW,
    })
    expect(duplicateRoot.level).toBe('A0')
    expect(duplicateRoot.communityRoots).toBe(1)

    const inactive = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1', revokedAt: NOW - 1 }),
        edge({ fromIdentity: 'B', fromRoot: 'root-2', expiresAt: NOW - 1 }),
      ],
      now: NOW,
    })
    expect(inactive.level).toBe('A0')

    const withEndorsement = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({
          fromIdentity: 'B',
          fromRoot: 'root-2',
          action: MHE_ACTION.ENDORSEMENT,
          claim: 'personhood',
        }),
      ],
      now: NOW,
    })
    expect(withEndorsement.level).toBe('A1')

    const wrongClaim = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({
          fromIdentity: 'B',
          fromRoot: 'root-2',
          action: MHE_ACTION.ENDORSEMENT,
          claim: 'business',
        }),
      ],
      now: NOW,
    })
    expect(wrongClaim.level).toBe('A0')
  })

  it('reaches A2 with birth-certificate OCR confirmation and validator quorum', () => {
    const result = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({ fromIdentity: 'B', fromRoot: 'root-2' }),
      ],
      birthCertificate,
      physicalEvidence: physicalEvidence(),
      now: NOW,
    })
    expect(result.level).toBe('A2')
    expect(result.communityRoots).toBe(2)
    expect(result.validatorRoots).toBe(2)
    expect(result.missingForA2).toEqual([])
    expect(result.protocolExcluded).toBe(false)
  })

  it('stays at A1 while birth certificate or physical evidence is incomplete', () => {
    const base = {
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({ fromIdentity: 'B', fromRoot: 'root-2' }),
      ],
      now: NOW,
    }
    const cases = [
      { ...base, physicalEvidence: physicalEvidence() },
      {
        ...base,
        birthCertificate: { ...birthCertificate, ocrExtracted: false },
        physicalEvidence: physicalEvidence(),
      },
      {
        ...base,
        birthCertificate: { ...birthCertificate, validatorConfirmed: false },
        physicalEvidence: physicalEvidence(),
      },
      {
        ...base,
        birthCertificate: { ...birthCertificate, commitmentHex: 'not-a-commitment' },
        physicalEvidence: physicalEvidence(),
      },
      { ...base, birthCertificate },
      {
        ...base,
        birthCertificate,
        physicalEvidence: physicalEvidence([attestation()]),
      },
      {
        ...base,
        birthCertificate,
        physicalEvidence: physicalEvidence([
          attestation(),
          attestation({ validatorId: 'v2', independentRoot: 'validator-root-1' }),
        ]),
      },
      {
        ...base,
        birthCertificate,
        physicalEvidence: physicalEvidence([
          attestation(),
          attestation({ validatorId: 'v2', independentRoot: 'validator-root-2', capabilityLevel: 0 }),
        ]),
      },
      {
        ...base,
        birthCertificate,
        physicalEvidence: physicalEvidence([
          attestation(),
          attestation({
            validatorId: 'v2',
            independentRoot: 'validator-root-2',
            attested: false,
          }),
        ]),
      },
      {
        ...base,
        birthCertificate,
        physicalEvidence: physicalEvidence([
          attestation(),
          attestation({
            validatorId: 'v2',
            independentRoot: 'validator-root-2',
            evidenceManifest: 'ef'.repeat(32),
          }),
        ]),
      },
    ]
    for (const input of cases) {
      const result = evaluateUndocumentedAssurance(input)
      expect(result.level).toBe('A1')
      expect(result.protocolExcluded).toBe(false)
      expect(result.missingForA2.length).toBeGreaterThan(0)
    }
  })

  it('lets verifiers set thresholds without the protocol banning anyone', () => {
    const strict = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({ fromIdentity: 'B', fromRoot: 'root-2' }),
      ],
      birthCertificate,
      physicalEvidence: physicalEvidence(),
      policy: { minCommunityRoots: 3 },
      now: NOW,
    })
    expect(strict.level).toBe('A0')
    expect(strict.protocolExcluded).toBe(false)

    const noCertPolicy = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({ fromIdentity: 'B', fromRoot: 'root-2' }),
      ],
      physicalEvidence: physicalEvidence(),
      policy: { requireBirthCertificateForA2: false },
      now: NOW,
    })
    expect(noCertPolicy.level).toBe('A2')

    const highCapability = evaluateUndocumentedAssurance({
      targetIdentity: 'T',
      edges: [
        edge({ fromIdentity: 'A', fromRoot: 'root-1' }),
        edge({ fromIdentity: 'B', fromRoot: 'root-2' }),
      ],
      birthCertificate,
      physicalEvidence: physicalEvidence([
        attestation({ capabilityLevel: 1 }),
        attestation({ validatorId: 'v2', independentRoot: 'validator-root-2', capabilityLevel: 1 }),
      ]),
      policy: { minValidatorCapability: 2 },
      now: NOW,
    })
    expect(highCapability.level).toBe('A1')
    expect(highCapability.protocolExcluded).toBe(false)
  })
})
