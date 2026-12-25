// Undocumented-person assurance path for RFC-006 §1.B.2/§1.B.6.
//
// Terra's differentiator is that people without passports or national IDs are
// admitted, never banned. A0 is free existence with no document. A1 comes from
// independent community introductions/endorsements. A2 adds a birth-certificate
// OCR extract confirmed by a validator plus a validator quorum confirming
// physical evidence. Verifiers set the thresholds; the protocol only returns
// signals and a level.
import { isMheEdgeActive, MHE_ACTION, type MheEdge } from './assurance'

const HEX64 = /^[0-9a-f]{64}$/

export interface UndocumentedPolicy {
  /** Independent community roots required for A1. Default: 2. */
  minCommunityRoots?: number
  /** Distinct validator roots required for A2 physical-evidence confirmation. Default: 2. */
  minValidatorQuorum?: number
  /** Minimum validator capability level for A2 confirmation. Default: 1. */
  minValidatorCapability?: number
  /** Default: true. */
  requireBirthCertificateForA2?: boolean
}

export interface UndocumentedBirthCertificate {
  /** OCR/AI extraction produced a parsed commitment; a validator still decides. */
  ocrExtracted: boolean
  /** SHA-256 hex commitment to the extracted fields; raw bytes stay off-chain. */
  commitmentHex: string
  /** A qualified validator confirmed the OCR extract and evidence match. */
  validatorConfirmed: boolean
}

export interface PhysicalEvidenceAttestation {
  validatorId: string
  /** Independence root; defaults to validatorId. */
  independentRoot?: string
  capabilityLevel: number
  attested: boolean
  /** Must match the manifest being confirmed. */
  evidenceManifest: string
}

export interface UndocumentedPhysicalEvidence {
  /** SHA-256 hex commitment to the physical-evidence manifest. */
  manifestHash: string
  attestations: PhysicalEvidenceAttestation[]
}

export interface UndocumentedInput {
  targetIdentity: string
  edges: MheEdge[]
  birthCertificate?: UndocumentedBirthCertificate
  physicalEvidence?: UndocumentedPhysicalEvidence
  policy?: UndocumentedPolicy
  /** Claim name used for community endorsements. Default: "personhood". */
  claim?: string
  now?: number
}

export interface UndocumentedResult {
  level: 'A0' | 'A1' | 'A2'
  reasons: string[]
  missingForA2: string[]
  /** Always false: the protocol never bans/excludes a person from A0. */
  protocolExcluded: false
  communityRoots: number
  validatorRoots: number
}

function isHex64(value: string): boolean {
  return HEX64.test(value.toLowerCase())
}

function communityRootsFor(
  edges: MheEdge[],
  targetIdentity: string,
  claim: string,
  now: number,
): { count: number; roots: string[] } {
  const roots = new Set<string>()
  for (const edge of edges) {
    if (!isMheEdgeActive(edge, now)) continue
    if (edge.toIdentity !== targetIdentity) continue
    const isIntroduction = edge.action === MHE_ACTION.INTRODUCTION
    const isEndorsement = edge.action === MHE_ACTION.ENDORSEMENT && edge.claim === claim
    if (!isIntroduction && !isEndorsement) continue
    roots.add(edge.fromRoot ?? edge.fromIdentity)
  }
  return { count: roots.size, roots: [...roots] }
}

function validatorRootsFor(
  evidence: UndocumentedPhysicalEvidence | undefined,
  minCapability: number,
): { count: number; roots: string[] } {
  const roots = new Set<string>()
  if (!evidence || !isHex64(evidence.manifestHash)) return { count: 0, roots: [] }
  for (const attestation of evidence.attestations) {
    if (!attestation.validatorId || !attestation.attested) continue
    if (attestation.capabilityLevel < minCapability) continue
    if (attestation.evidenceManifest.toLowerCase() !== evidence.manifestHash.toLowerCase()) continue
    roots.add(attestation.independentRoot ?? attestation.validatorId)
  }
  return { count: roots.size, roots: [...roots] }
}

/**
 * Evaluate A0/A1/A2 signals for a person without standard identity documents.
 * The result is signal-only: verifiers choose the thresholds they accept and
 * no branch can exclude the person from A0 existence.
 */
export function evaluateUndocumentedAssurance(input: UndocumentedInput): UndocumentedResult {
  const now = input.now ?? Math.floor(Date.now() / 1000)
  const policy = input.policy ?? {}
  const minCommunity = policy.minCommunityRoots ?? 2
  const minValidators = policy.minValidatorQuorum ?? 2
  const minCapability = policy.minValidatorCapability ?? 1
  const requireBirthCertificate = policy.requireBirthCertificateForA2 !== false
  const claim = input.claim ?? 'personhood'

  const community = communityRootsFor(input.edges, input.targetIdentity, claim, now)
  const validators = validatorRootsFor(input.physicalEvidence, minCapability)

  const missingForA2: string[] = []
  if (community.count < minCommunity) {
    missingForA2.push(`community roots ${community.count}/${minCommunity}`)
  }
  const cert = input.birthCertificate
  if (requireBirthCertificate) {
    if (!cert) {
      missingForA2.push('birth-certificate OCR extract')
    } else {
      if (!cert.ocrExtracted) missingForA2.push('birth-certificate OCR extraction')
      if (!isHex64(cert.commitmentHex)) missingForA2.push('birth-certificate commitment')
      if (!cert.validatorConfirmed) missingForA2.push('birth-certificate validator confirmation')
    }
  }
  if (!input.physicalEvidence) {
    missingForA2.push('physical-evidence manifest')
  } else if (!isHex64(input.physicalEvidence.manifestHash)) {
    missingForA2.push('valid physical-evidence manifest hash')
  }
  if (validators.count < minValidators) {
    missingForA2.push(`physical-evidence validator quorum ${validators.count}/${minValidators}`)
  }

  const reasons: string[] = ['A0 existence is unconditional.']
  const hasA1 = community.count >= minCommunity
  if (hasA1) reasons.push(`${community.count} independent community roots satisfy A1.`)

  const hasA2 = hasA1 && missingForA2.length === 0
  if (hasA2) reasons.push('Birth certificate confirmed and physical-evidence validator quorum satisfied A2.')

  return {
    level: hasA2 ? 'A2' : hasA1 ? 'A1' : 'A0',
    reasons,
    missingForA2: hasA2 ? [] : missingForA2,
    protocolExcluded: false,
    communityRoots: community.count,
    validatorRoots: validators.count,
  }
}
