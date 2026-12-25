// Replaceable issuer interface for RFC-006 §1.B.6.
//
// Passport NFC is one optional issuer capability, not the foundation of
// identity. A credential/document issuer verifies presented evidence and signs
// an attestation; TDUN processes that attestation into a domain-scoped
// uniqueness signal; applications receive only the attributes and assurance
// they are authorized to request. The issuer never controls the holder's
// identity or wallet keys.
import { ed25519 } from '@noble/curves/ed25519'
import { ASSURANCE_ORDER, type AssuranceLevel } from './assurance'
import {
  bytesToHex,
  composeFederatedUniqueness,
  hexToBytes,
  sha256,
  type DomainUniquenessSignal,
} from './tdun'

export type IssuerEvidenceType =
  | 'icao-nfc-passport'
  | 'national-id'
  | 'birth-certificate-ocr'
  | 'institutional-credential'
  | 'community-attestation'

export type AttributeValue = string | number | boolean

export interface IssuerAttestationDraft {
  issuerId: string
  issuerDomain: string
  jurisdiction?: string
  evidenceType: IssuerEvidenceType
  /** Holder/domain commitment; never a wallet or Identity authority key. */
  subjectCommitment: Uint8Array
  documentDedupKey?: Uint8Array
  assurance: AssuranceLevel
  attributes: Record<string, AttributeValue>
  flags?: string[]
  issuedAt: number
  expiresAt: number
  scope: string
}

export interface SignedIssuerAttestation {
  payload: IssuerAttestationDraft
  signatureHex: string
}

export interface IssuerRegistration {
  issuerId: string
  issuerDomain: string
  jurisdiction?: string
  evidenceTypes: readonly IssuerEvidenceType[]
  publicKey: Uint8Array
  /** Operational status; defaults to `active`. Compromised/revoked issuers fail closed. */
  status?: IssuerStatus
  statusUpdatedAt?: number
}

export type IssuerStatus = 'active' | 'suspended' | 'compromised' | 'revoked'

export interface IssuerRegistry {
  readonly registrations: Map<string, IssuerRegistration>
  /** Attestation payload digests that have been revoked (digest -> reason). */
  readonly revokedAttestations: Map<string, string>
}

/** Offline-syncable snapshot of issuer status + attestation revocations. */
export interface IssuerStatusSnapshot {
  issuers: Array<{ issuerDomain: string; status: IssuerStatus; statusUpdatedAt?: number }>
  revokedAttestations: Array<{ digestHex: string; reason: string }>
}

export interface IssuerEvidenceRequest {
  evidenceType: IssuerEvidenceType
  scope: string
  /** Opaque evidence for the capability (e.g. ICAO NFC read result). */
  evidence: unknown
  now?: number
}

/** A replaceable issuer-capability implementation (document, institutional, community). */
export interface IssuerCapability {
  readonly issuerId: string
  readonly issuerDomain: string
  readonly jurisdiction?: string
  readonly evidenceTypes: readonly IssuerEvidenceType[]
  /** Verify presented evidence and return a draft, or null when rejected. */
  verify(request: IssuerEvidenceRequest): Promise<IssuerAttestationDraft | null>
}

function serializableDraft(draft: IssuerAttestationDraft): Record<string, unknown> {
  return {
    issuerId: draft.issuerId,
    issuerDomain: draft.issuerDomain,
    jurisdiction: draft.jurisdiction ?? null,
    evidenceType: draft.evidenceType,
    subjectCommitment: bytesToHex(draft.subjectCommitment),
    documentDedupKey: draft.documentDedupKey ? bytesToHex(draft.documentDedupKey) : null,
    assurance: draft.assurance,
    attributes: draft.attributes,
    flags: draft.flags ?? [],
    issuedAt: draft.issuedAt,
    expiresAt: draft.expiresAt,
    scope: draft.scope,
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

const encoder = new TextEncoder()

function attestationMessage(draft: IssuerAttestationDraft): Uint8Array {
  return encoder.encode(canonicalJson(serializableDraft(draft)))
}

/** Canonical bytes signed by an issuer; exported for deterministic test vectors. */
export function issuerAttestationMessage(draft: IssuerAttestationDraft): Uint8Array {
  return attestationMessage(draft)
}

export function createIssuerRegistry(entries: IssuerRegistration[] = []): IssuerRegistry {
  const registry: IssuerRegistry = {
    registrations: new Map(),
    revokedAttestations: new Map(),
  }
  for (const entry of entries) registerIssuer(registry, entry)
  return registry
}

export function registerIssuer(registry: IssuerRegistry, registration: IssuerRegistration): void {
  if (!registration.issuerId.trim() || !registration.issuerDomain.trim()) {
    throw new Error('Issuer registration requires issuerId and issuerDomain.')
  }
  if (registration.publicKey.length !== 32) {
    throw new Error('Issuer public key must be 32 bytes (Ed25519).')
  }
  if (registration.evidenceTypes.length === 0) {
    throw new Error('Issuer must support at least one evidence type.')
  }
  if (registry.registrations.has(registration.issuerDomain)) {
    throw new Error('Duplicate issuer domain.')
  }
  registry.registrations.set(registration.issuerDomain, {
    ...registration,
    status: registration.status ?? 'active',
    evidenceTypes: Object.freeze([...new Set(registration.evidenceTypes)]),
    publicKey: new Uint8Array(registration.publicKey),
  })
}

/**
 * Update an issuer's operational status (e.g. compromised key, suspension,
 * revocation). Non-active issuers fail closed for all attestations.
 */
export function setIssuerStatus(
  registry: IssuerRegistry,
  issuerDomain: string,
  status: IssuerStatus,
  now = Math.floor(Date.now() / 1000),
): void {
  const registration = registry.registrations.get(issuerDomain)
  if (!registration) throw new Error('Unknown issuer domain.')
  registry.registrations.set(issuerDomain, { ...registration, status, statusUpdatedAt: now })
}

/** True only while an issuer is active. */
export function isIssuerActive(registration: IssuerRegistration): boolean {
  return (registration.status ?? 'active') === 'active'
}

/** Canonical SHA-256 digest of an attestation payload (used for revocations). */
export async function issuerAttestationDigestHex(
  signed: SignedIssuerAttestation,
): Promise<string> {
  return bytesToHex(await sha256(attestationMessage(signed.payload)))
}

export function revokeIssuerAttestation(
  registry: IssuerRegistry,
  digestHex: string,
  reason = 'revoked',
): void {
  const clean = digestHex.toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error('Attestation digest must be a SHA-256 hex digest.')
  }
  registry.revokedAttestations.set(clean, reason)
}

export function isIssuerAttestationRevoked(
  registry: IssuerRegistry,
  digestHex: string,
): boolean {
  return registry.revokedAttestations.has(digestHex.toLowerCase())
}

/** Export current issuer statuses and revocations for offline sync. */
export function exportIssuerStatusSnapshot(registry: IssuerRegistry): IssuerStatusSnapshot {
  return {
    issuers: [...registry.registrations.values()].map((registration) => ({
      issuerDomain: registration.issuerDomain,
      status: registration.status ?? 'active',
      ...(registration.statusUpdatedAt !== undefined
        ? { statusUpdatedAt: registration.statusUpdatedAt }
        : {}),
    })),
    revokedAttestations: [...registry.revokedAttestations.entries()].map(
      ([digestHex, reason]) => ({ digestHex, reason }),
    ),
  }
}

/** Apply a synced status/revocation snapshot to a local verifier registry. */
export function applyIssuerStatusSnapshot(
  registry: IssuerRegistry,
  snapshot: IssuerStatusSnapshot,
): void {
  for (const issuer of snapshot.issuers) {
    if (!registry.registrations.has(issuer.issuerDomain)) continue
    setIssuerStatus(
      registry,
      issuer.issuerDomain,
      issuer.status,
      issuer.statusUpdatedAt ?? Math.floor(Date.now() / 1000),
    )
  }
  for (const revoked of snapshot.revokedAttestations) {
    revokeIssuerAttestation(registry, revoked.digestHex, revoked.reason)
  }
}

export function findIssuer(
  registry: IssuerRegistry,
  issuerDomain: string,
): IssuerRegistration | undefined {
  return registry.registrations.get(issuerDomain)
}

export function listIssuersFor(
  registry: IssuerRegistry,
  evidenceType: IssuerEvidenceType,
): IssuerRegistration[] {
  return [...registry.registrations.values()].filter((entry) =>
    entry.evidenceTypes.includes(evidenceType),
  )
}

export function signIssuerAttestation(
  draft: IssuerAttestationDraft,
  secretKey: Uint8Array,
): SignedIssuerAttestation {
  const signature = ed25519.sign(attestationMessage(draft), secretKey)
  return { payload: draft, signatureHex: bytesToHex(signature) }
}

export function verifyIssuerAttestation(
  signed: SignedIssuerAttestation,
  registration: IssuerRegistration,
): boolean {
  try {
    if (
      signed.payload.issuerId !== registration.issuerId ||
      signed.payload.issuerDomain !== registration.issuerDomain
    ) {
      return false
    }
    if (!registration.evidenceTypes.includes(signed.payload.evidenceType)) return false
    const signature = hexToBytes(signed.signatureHex)
    if (signature.length !== 64) return false
    return ed25519.verify(signature, attestationMessage(signed.payload), registration.publicKey)
  } catch {
    return false
  }
}

/** Run a capability, enforcing that its output matches its registered identity and request. */
export async function issueFromCapability(
  capability: IssuerCapability,
  request: IssuerEvidenceRequest,
): Promise<IssuerAttestationDraft> {
  if (!capability.evidenceTypes.includes(request.evidenceType)) {
    throw new Error(`Issuer capability does not support ${request.evidenceType}.`)
  }
  const draft = await capability.verify(request)
  if (!draft) throw new Error('Issuer rejected evidence.')
  if (
    draft.issuerId !== capability.issuerId ||
    draft.issuerDomain !== capability.issuerDomain ||
    draft.evidenceType !== request.evidenceType ||
    draft.scope !== request.scope
  ) {
    throw new Error('Issuer capability returned a mismatched attestation.')
  }
  return draft
}

export interface ProcessIssuerOptions {
  now?: number
  scope?: string
  requestedAttributes?: readonly string[]
  /** Verifier/application allowlist; nothing outside this list is disclosed. */
  authorizedAttributes?: readonly string[]
  requiredAssurance?: AssuranceLevel
}

export interface IssuerUniquenessResult {
  issuerDomain: string
  scope: string
  /** Input to the threshold OPRF; never leaves the holder/issuer boundary. */
  oprfInput: Uint8Array
  documentDedupKey?: Uint8Array
}

export interface ProcessIssuerResult {
  accepted: boolean
  reasons: string[]
  /** Canonical digest of the signed payload; used for revocation/sync. */
  attestationDigestHex: string
  issuerDomain?: string
  jurisdiction?: string
  assurance?: AssuranceLevel
  evidenceType?: IssuerEvidenceType
  uniqueness?: IssuerUniquenessResult
  domainUniquenessSignals: DomainUniquenessSignal[]
  disclosedAttributes: Record<string, AttributeValue>
  deniedAttributes: string[]
  flags: string[]
}

/**
 * Verify a signed attestation and derive only domain-scoped uniqueness signals
 * plus the authorized attribute subset. Unknown/extra fields (including any
 * attempted wallet/identity-authority fields) are never returned or signed.
 */
export async function processIssuerAttestation(
  signed: SignedIssuerAttestation,
  registry: IssuerRegistry,
  options: ProcessIssuerOptions = {},
): Promise<ProcessIssuerResult> {
  const now = options.now ?? Math.floor(Date.now() / 1000)
  const reasons: string[] = []
  const registration = findIssuer(registry, signed.payload.issuerDomain)
  if (!registration) reasons.push('Unknown issuer domain.')
  else if (!verifyIssuerAttestation(signed, registration)) reasons.push('Invalid issuer signature or registration mismatch.')
  else if (!isIssuerActive(registration)) reasons.push(`Issuer is ${registration.status}.`)

  const payload = signed.payload
  const attestationDigestHex = await issuerAttestationDigestHex(signed)
  if (registry.revokedAttestations.has(attestationDigestHex)) {
    reasons.push('Attestation has been revoked.')
  }
  if (!Number.isFinite(payload.issuedAt) || payload.issuedAt > now) reasons.push('Attestation is not yet valid.')
  if (!Number.isFinite(payload.expiresAt) || payload.expiresAt <= now) reasons.push('Attestation is expired.')
  if (payload.expiresAt <= payload.issuedAt) reasons.push('Attestation validity window is empty.')
  if (!payload.scope) reasons.push('Attestation scope is required.')
  if (options.scope !== undefined && payload.scope !== options.scope) {
    reasons.push('Attestation scope does not match the verifier request.')
  }
  if (
    options.requiredAssurance &&
    ASSURANCE_ORDER[payload.assurance] < ASSURANCE_ORDER[options.requiredAssurance]
  ) {
    reasons.push(`Assurance ${options.requiredAssurance} required.`)
  }
  if (payload.subjectCommitment.length < 16) reasons.push('Subject commitment is too short.')

  const requested = options.requestedAttributes ?? []
  const authorized = new Set(options.authorizedAttributes ?? [])
  const disclosedAttributes: Record<string, AttributeValue> = {}
  const deniedAttributes: string[] = []
  for (const key of requested) {
    if (authorized.has(key) && Object.hasOwn(payload.attributes, key)) {
      disclosedAttributes[key] = payload.attributes[key]
    } else {
      deniedAttributes.push(key)
    }
  }

  if (reasons.length > 0) {
    return {
      accepted: false,
      reasons,
      attestationDigestHex,
      domainUniquenessSignals: [],
      disclosedAttributes: {},
      deniedAttributes,
      flags: [],
    }
  }

  const proofDigest = attestationDigestHex
  const domainUniquenessSignals: DomainUniquenessSignal[] = [
    {
      domain: payload.issuerDomain,
      jurisdiction: payload.jurisdiction,
      active: true,
      proofRef: proofDigest,
    },
  ]

  return {
    accepted: true,
    reasons: [],
    attestationDigestHex,
    issuerDomain: payload.issuerDomain,
    jurisdiction: payload.jurisdiction,
    assurance: payload.assurance,
    evidenceType: payload.evidenceType,
    uniqueness: {
      issuerDomain: payload.issuerDomain,
      scope: payload.scope,
      oprfInput: payload.subjectCommitment,
      documentDedupKey: payload.documentDedupKey,
    },
    domainUniquenessSignals,
    disclosedAttributes,
    deniedAttributes,
    flags: payload.flags ?? [],
  }
}

/** Convenience: compose accepted issuer-domain signals with verifier thresholds. */
export function composeIssuerUniqueness(
  results: ProcessIssuerResult[],
  options: { requiredDomains?: number; requiredJurisdictions?: number } = {},
) {
  const signals = results.flatMap((result) =>
    result.accepted ? result.domainUniquenessSignals : [],
  )
  return composeFederatedUniqueness(signals, options)
}
