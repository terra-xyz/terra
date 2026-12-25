// ICAO NFC issuer domain reference implementation for RFC-006 §1.B.6.
//
// A passport/national-ID chip is read through a native or hybrid bridge
// (iOS, Android, HarmonyOS Next, or a ZKPassport-style wrapper) because Web NFC
// cannot perform ISO 7816 APDU reads across browsers. Only hashes, scoped
// nullifiers and explicit assurance flags leave the issuer/device boundary;
// MRZ, chip fields and biometric comparisons never become the uniqueness
// preimage or a public attestation field.
import {
  bytesToHex,
  documentDedupKey,
  deriveHolderSecret,
  tdunUniquenessInput,
} from './tdun'
import type {
  IssuerAttestationDraft,
  IssuerCapability,
  IssuerEvidenceRequest,
} from './issuer'

export const ICAO_NFC_ISSUER_DOMAIN = 'icao.nfc'
export const ICAO_PASSPORT_PROTOCOL = 'icao-9303'

export type ActiveAuthenticationStatus = 'verified' | 'not_aa_verified'

export interface PinnedCscaEntry {
  /** ICAO three-letter country code of the issuing state. */
  country: string
  name: string
  /** Lowercase SHA-256 fingerprint of the pinned CSCA certificate. */
  fingerprintSha256: string
  notBefore: number
  notAfter: number
  revoked?: boolean
}

export interface PinnedCscaList {
  readonly version: string
  readonly publishedAt: number
  readonly entries: readonly PinnedCscaEntry[]
}

const HEX64 = /^[0-9a-f]{64}$/

function isHex64(value: string): boolean {
  return HEX64.test(value.toLowerCase())
}

function assertTimestamp(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative timestamp.`)
}

/**
 * Build Terra's own pinned copy of the ICAO CSCA master list. Never trust a
 * vendor/vendor registry root directly: pin the certificates Terra reviewed
 * and record the version/publication time for rotation and audit trails.
 */
export function createPinnedCscaList(
  version: string,
  publishedAt: number,
  entries: PinnedCscaEntry[],
): PinnedCscaList {
  if (!version.trim()) throw new Error('Pinned CSCA list requires a version.')
  assertTimestamp('publishedAt', publishedAt)
  if (entries.length === 0) throw new Error('Pinned CSCA list requires at least one entry.')
  const seen = new Set<string>()
  const pinned: PinnedCscaEntry[] = []
  for (const entry of entries) {
    if (!entry.country.trim() || !entry.name.trim()) {
      throw new Error('CSCA entry requires country and name.')
    }
    if (!isHex64(entry.fingerprintSha256)) {
      throw new Error('CSCA fingerprint must be a SHA-256 hex digest.')
    }
    assertTimestamp('notBefore', entry.notBefore)
    assertTimestamp('notAfter', entry.notAfter)
    if (entry.notAfter <= entry.notBefore) throw new Error('CSCA entry validity window is empty.')
    const fingerprint = entry.fingerprintSha256.toLowerCase()
    const key = `${entry.country}:${fingerprint}`
    if (seen.has(key)) throw new Error('Duplicate CSCA entry.')
    seen.add(key)
    pinned.push(Object.freeze({ ...entry, fingerprintSha256: fingerprint }))
  }
  return Object.freeze({
    version,
    publishedAt,
    entries: Object.freeze(pinned),
  })
}

/** True only when the document's CSCA is in Terra's pinned list at `now`. */
export function isCscaTrusted(
  list: PinnedCscaList,
  country: string,
  fingerprintSha256: string,
  now: number,
): boolean {
  if (!isHex64(fingerprintSha256)) return false
  const fingerprint = fingerprintSha256.toLowerCase()
  return list.entries.some(
    (entry) =>
      entry.country === country &&
      entry.fingerprintSha256 === fingerprint &&
      !entry.revoked &&
      entry.notBefore <= now &&
      now < entry.notAfter,
  )
}

/** Native/hybrid document-reader bridge (ZKPassport-style wrapper). */
export type IcaoBridgePlatform = 'ios' | 'android' | 'harmonyos-next' | 'web'

export interface IcaoNfcReadRequest {
  issuerId: string
  scope: string
  timeoutMs?: number
}

export interface IcaoDocumentRead {
  protocol: typeof ICAO_PASSPORT_PROTOCOL
  issuerId: string
  country: string
  cscaFingerprintSha256: string
  sodSignature: Uint8Array
  sodValid: boolean
  expiresAt: number
  passiveAuthentication: { performed: boolean; verified: boolean }
  activeAuthentication: { supported: boolean; performed: boolean; verified: boolean }
  faceMatch: {
    performed: boolean
    passed: boolean
    reference: 'dg2' | 'other'
    matchedAt: number
  }
  holderChipSecret: Uint8Array
  holderRandomness: Uint8Array
}

/**
 * One interface over platform adapters (iOS NFC, Android NFC, HarmonyOS Next
 * native module, or a web shell with a native bridge). All reads happen on the
 * device; the bridge never uploads raw MRZ/chip/biometric data.
 */
export interface IcaoNfcBridge {
  readonly id: string
  readonly platform: IcaoBridgePlatform
  readonly hybrid: boolean
  isAvailable(): Promise<boolean>
  readDocument(request: IcaoNfcReadRequest): Promise<IcaoDocumentRead>
}

/** Read a document through a bridge, failing closed if it is unavailable. */
export async function readIcaoDocument(
  bridge: IcaoNfcBridge,
  request: IcaoNfcReadRequest,
): Promise<IcaoDocumentRead> {
  if (!(await bridge.isAvailable())) {
    throw new Error(`ICAO NFC bridge unavailable: ${bridge.id}.`)
  }
  const read = await bridge.readDocument(request)
  if (read.protocol !== ICAO_PASSPORT_PROTOCOL) {
    throw new Error('Unsupported document protocol.')
  }
  if (read.issuerId !== request.issuerId) {
    throw new Error('Document read issuer mismatch.')
  }
  return read
}

export interface IcaoIssuancePolicy {
  now?: number
  /** Scope bound into the scoped nullifier later (default: "personhood"). */
  scope?: string
  /** Maximum age of the issuer-side DG2 face match. Default: 24 hours. */
  maxFaceMatchAgeSeconds?: number
  /** High-assurance verifiers may require Active Authentication. Default: false. */
  requireActiveAuthentication?: boolean
  /** Default: true. */
  requireDocumentUnexpired?: boolean
}

export interface IcaoPublicAttestation {
  issuerDomain: typeof ICAO_NFC_ISSUER_DOMAIN
  protocol: typeof ICAO_PASSPORT_PROTOCOL
  country: string
  cscaFingerprintSha256: string
  aaStatus: ActiveAuthenticationStatus
  aaVerified: boolean
  documentDedupKeyHex: string
  scope: string
  issuedAt: number
  expiresAt: number
}

export interface IcaoIssuanceResult {
  accepted: boolean
  reasons: string[]
  warnings: string[]
  aaStatus: ActiveAuthenticationStatus
  subjectCommitment?: Uint8Array
  documentDedupKey?: Uint8Array
  publicAttestation?: IcaoPublicAttestation
}

/**
 * Evaluate a passport chip read for the ICAO NFC issuer domain.
 *
 * Requirements:
 * - Passive Authentication verifies SOD hashes and the CSCA is in Terra's
 *   pinned list (valid at `now`, not revoked).
 * - Strict face-match against the passport DG2 photo at the issuer, recent
 *   enough per policy.
 * - Active Authentication is preferred; when the chip does not support it or
 *   it was not performed, Passive Authentication remains valid and the
 *   attestation carries the explicit `not_aa_verified` flag. A failed AA proof
 *   is always rejected.
 * - Holder secret K combines the chip/document secret and holder randomness
 *   (never MRZ or public fields alone).
 */
export async function evaluateIcaoIssuance(
  read: IcaoDocumentRead,
  cscaList: PinnedCscaList,
  policy: IcaoIssuancePolicy = {},
): Promise<IcaoIssuanceResult> {
  const now = policy.now ?? Math.floor(Date.now() / 1000)
  const scope = policy.scope ?? 'personhood'
  const maxFaceMatchAge = policy.maxFaceMatchAgeSeconds ?? 86_400
  const reasons: string[] = []
  const warnings: string[] = []

  if (!scope) reasons.push('A non-empty scope is required.')
  if (read.protocol !== ICAO_PASSPORT_PROTOCOL) reasons.push('Unsupported document protocol.')
  if (!read.sodValid) reasons.push('SOD signature is not valid.')
  if (!read.passiveAuthentication.performed || !read.passiveAuthentication.verified) {
    reasons.push('Passive Authentication failed or was not performed.')
  }
  if (!isCscaTrusted(cscaList, read.country, read.cscaFingerprintSha256, now)) {
    reasons.push('CSCA certificate is not in the pinned master list or is expired/revoked.')
  }
  if (policy.requireDocumentUnexpired !== false && !(read.expiresAt > now)) {
    reasons.push('Document is expired.')
  }

  if (!read.faceMatch.performed) {
    reasons.push('Strict issuer face-match against DG2 was not performed.')
  } else {
    if (!read.faceMatch.passed) reasons.push('Issuer face-match failed.')
    if (read.faceMatch.reference !== 'dg2') {
      reasons.push('Face-match must compare against the passport DG2 photo.')
    }
    if (
      !Number.isFinite(read.faceMatch.matchedAt) ||
      read.faceMatch.matchedAt <= 0 ||
      read.faceMatch.matchedAt > now ||
      now - read.faceMatch.matchedAt > maxFaceMatchAge
    ) {
      reasons.push('Face-match is stale or has an invalid timestamp.')
    }
  }

  let aaStatus: ActiveAuthenticationStatus = 'not_aa_verified'
  if (read.activeAuthentication.performed) {
    if (read.activeAuthentication.verified) {
      aaStatus = 'verified'
    } else {
      reasons.push('Active Authentication proof failed.')
    }
  } else if (policy.requireActiveAuthentication) {
    reasons.push('Active Authentication is required by this verifier policy.')
  } else {
    warnings.push(
      'Active Authentication was not performed; accepted via Passive Authentication + face-match fallback (not AA-verified).',
    )
  }

  let holderSecret: Uint8Array | undefined
  try {
    holderSecret = await deriveHolderSecret(read.holderChipSecret, read.holderRandomness)
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : 'Holder secret derivation failed.')
  }

  if (reasons.length > 0 || !holderSecret) {
    return { accepted: false, reasons, warnings, aaStatus }
  }

  let dedupKey: Uint8Array
  try {
    dedupKey = await documentDedupKey(read.sodSignature)
  } catch (error) {
    return {
      accepted: false,
      reasons: [error instanceof Error ? error.message : 'Document dedup key derivation failed.'],
      warnings,
      aaStatus,
    }
  }

  const subjectCommitment = await tdunUniquenessInput(holderSecret)
  return {
    accepted: true,
    reasons: [],
    warnings,
    aaStatus,
    subjectCommitment,
    documentDedupKey: dedupKey,
    publicAttestation: {
      issuerDomain: ICAO_NFC_ISSUER_DOMAIN,
      protocol: read.protocol,
      country: read.country,
      cscaFingerprintSha256: read.cscaFingerprintSha256.toLowerCase(),
      aaStatus,
      aaVerified: aaStatus === 'verified',
      documentDedupKeyHex: bytesToHex(dedupKey),
      scope,
      issuedAt: now,
      expiresAt: read.expiresAt,
    },
  }
}

export interface PreviousIcaoEnrollment {
  documentDedupKeyHex: string
  scope: string
}

export interface TotalLossReenrollmentResult {
  accepted: boolean
  reasons: string[]
  warnings: string[]
  aaStatus: ActiveAuthenticationStatus
  bindingKind: 're-binding'
  /** Total-loss re-enrollment mints a fresh nullifier; it is never same-nullifier recovery. */
  recoveredSameIdentity: false
  subjectCommitment?: Uint8Array
  documentDedupKey?: Uint8Array
}

/**
 * Total-loss re-enrollment path: a holder who lost the device/secret presents
 * the same physical document again, passes the issuer DG2 face-match and gets
 * a fresh holder secret. This is explicitly a **re-binding** (new nullifier),
 * not recovery of the old nullifier; policy linking is the verifier's job.
 */
export async function evaluateTotalLossReenrollment(
  read: IcaoDocumentRead,
  previous: PreviousIcaoEnrollment,
  cscaList: PinnedCscaList,
  policy: IcaoIssuancePolicy = {},
): Promise<TotalLossReenrollmentResult> {
  const result = await evaluateIcaoIssuance(read, cscaList, policy)
  const reasons = [...result.reasons]
  const scope = policy.scope ?? 'personhood'
  if (!previous.scope) reasons.push('Previous enrollment scope is required.')
  else if (previous.scope !== scope) reasons.push('Previous enrollment scope does not match the new request.')
  if (
    result.documentDedupKey &&
    previous.documentDedupKeyHex.toLowerCase() !== bytesToHex(result.documentDedupKey)
  ) {
    reasons.push(
      'Total-loss re-enrollment must present the same physical document (SOD dedup key mismatch).',
    )
  }
  if (
    !result.accepted ||
    reasons.length > 0 ||
    !result.subjectCommitment ||
    !result.documentDedupKey
  ) {
    return {
      accepted: false,
      reasons,
      warnings: result.warnings,
      aaStatus: result.aaStatus,
      bindingKind: 're-binding',
      recoveredSameIdentity: false,
    }
  }
  return {
    accepted: true,
    reasons: [],
    warnings: [
      ...result.warnings,
      'Total-loss re-enrollment is a re-binding under a new holder secret: it yields a fresh nullifier, not recovery of the lost secret.',
    ],
    aaStatus: result.aaStatus,
    bindingKind: 're-binding',
    recoveredSameIdentity: false,
    subjectCommitment: result.subjectCommitment,
    documentDedupKey: result.documentDedupKey,
  }
}

export interface IcaoIssuerCapabilityOptions {
  issuerId: string
  issuerDomain: string
  jurisdiction?: string
  cscaList: PinnedCscaList
  policy?: IcaoIssuancePolicy
}

/**
 * Optional ICAO NFC issuer capability behind the replaceable `IssuerCapability`
 * interface. TDUN does not depend on this module; an issuer can register this
 * adapter alongside document, institutional or community capabilities.
 */
export function createIcaoIssuerCapability(options: IcaoIssuerCapabilityOptions): IssuerCapability {
  return {
    issuerId: options.issuerId,
    issuerDomain: options.issuerDomain,
    jurisdiction: options.jurisdiction,
    evidenceTypes: ['icao-nfc-passport'],
    async verify(request: IssuerEvidenceRequest): Promise<IssuerAttestationDraft | null> {
      if (request.evidenceType !== 'icao-nfc-passport') return null
      const read = request.evidence as IcaoDocumentRead | undefined
      if (!read) return null
      const result = await evaluateIcaoIssuance(read, options.cscaList, {
        ...options.policy,
        scope: request.scope,
        ...(request.now !== undefined ? { now: request.now } : {}),
      })
      if (
        !result.accepted ||
        !result.subjectCommitment ||
        !result.documentDedupKey ||
        !result.publicAttestation
      ) {
        return null
      }
      return {
        issuerId: options.issuerId,
        issuerDomain: options.issuerDomain,
        jurisdiction: options.jurisdiction ?? read.country,
        evidenceType: 'icao-nfc-passport',
        subjectCommitment: result.subjectCommitment,
        documentDedupKey: result.documentDedupKey,
        assurance: result.aaStatus === 'verified' ? 'A2' : 'A1',
        attributes: {
          issuingCountry: read.country,
          activeAuthentication: result.aaStatus,
          issuerDomain: ICAO_NFC_ISSUER_DOMAIN,
        },
        flags: result.aaStatus === 'verified' ? [] : ['not_aa_verified'],
        issuedAt: result.publicAttestation.issuedAt,
        expiresAt: read.expiresAt,
        scope: result.publicAttestation.scope,
      }
    },
  }
}
