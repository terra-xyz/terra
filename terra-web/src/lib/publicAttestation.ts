// Local public-attestation record store for the TDUN reference flow.
//
// This is a browser-local reference registry used by the TDUN lab and its
// verification page. It stores signed issuer attestations (synthetic demo
// attributes only) plus the issuer status snapshot at publication time, so a
// verifier can check the real Ed25519 signature, validity window, issuer
// status and revocation snapshot offline. It is NOT an on-chain registry or a
// production credential wallet.

import {
  applyIssuerStatusSnapshot,
  createIssuerRegistry,
  exportIssuerStatusSnapshot,
  findIssuer,
  issuerAttestationDigestHex,
  processIssuerAttestation,
  registerIssuer,
  verifyIssuerAttestation,
  type AttributeValue,
  type IssuerAttestationDraft,
  type IssuerEvidenceType,
  type IssuerRegistration,
  type IssuerStatus,
  type IssuerStatusSnapshot,
  type SignedIssuerAttestation,
} from './issuer'
import type { AssuranceLevel } from './assurance'
import { bytesToHex, hexToBytes } from './tdun'

export const PUBLIC_ATTESTATION_STORAGE_KEY = 'terra.tdun.publicAttestations.v1'
const MAX_STORED_RECORDS = 20

export interface SerializedIssuerRegistration {
  issuerId: string
  issuerDomain: string
  jurisdiction?: string
  evidenceTypes: IssuerEvidenceType[]
  publicKeyHex: string
  status?: IssuerStatus
  statusUpdatedAt?: number
}

export interface SerializedIssuerAttestationDraft {
  issuerId: string
  issuerDomain: string
  jurisdiction?: string
  evidenceType: IssuerEvidenceType
  subjectCommitmentHex: string
  documentDedupKeyHex?: string
  assurance: AssuranceLevel
  attributes: Record<string, AttributeValue>
  flags?: string[]
  issuedAt: number
  expiresAt: number
  scope: string
}

export interface SerializedSignedIssuerAttestation {
  payload: SerializedIssuerAttestationDraft
  signatureHex: string
}

export interface PublicAttestationRecord {
  version: 1
  id: string
  signed: SerializedSignedIssuerAttestation
  registration: SerializedIssuerRegistration
  issuerSnapshot: IssuerStatusSnapshot
  publishedAt: number
}

export interface PublicAttestationVerification {
  accepted: boolean
  id: string
  digestMatches: boolean
  signatureValid: boolean
  issuerStatus: IssuerStatus
  reasons: string[]
  issuerId: string
  issuerDomain: string
  jurisdiction?: string
  evidenceType: IssuerEvidenceType
  assurance: AssuranceLevel
  scope: string
  flags: string[]
  issuedAt: number
  expiresAt: number
  subjectCommitmentHex: string
  documentDedupKeyHex?: string
  attributeNames: string[]
}

export function serializeIssuerRegistration(
  registration: IssuerRegistration,
): SerializedIssuerRegistration {
  return {
    issuerId: registration.issuerId,
    issuerDomain: registration.issuerDomain,
    ...(registration.jurisdiction ? { jurisdiction: registration.jurisdiction } : {}),
    evidenceTypes: [...registration.evidenceTypes],
    publicKeyHex: bytesToHex(registration.publicKey),
    ...(registration.status ? { status: registration.status } : {}),
    ...(registration.statusUpdatedAt !== undefined
      ? { statusUpdatedAt: registration.statusUpdatedAt }
      : {}),
  }
}

export function deserializeIssuerRegistration(
  serialized: SerializedIssuerRegistration,
): IssuerRegistration {
  const publicKey = hexToBytes(serialized.publicKeyHex)
  if (publicKey.length !== 32) throw new Error('Issuer public key must be 32 bytes.')
  return {
    issuerId: serialized.issuerId,
    issuerDomain: serialized.issuerDomain,
    ...(serialized.jurisdiction ? { jurisdiction: serialized.jurisdiction } : {}),
    evidenceTypes: [...serialized.evidenceTypes],
    publicKey,
    ...(serialized.status ? { status: serialized.status } : {}),
    ...(serialized.statusUpdatedAt !== undefined
      ? { statusUpdatedAt: serialized.statusUpdatedAt }
      : {}),
  }
}

export function serializeSignedIssuerAttestation(
  signed: SignedIssuerAttestation,
): SerializedSignedIssuerAttestation {
  const { payload } = signed
  return {
    signatureHex: signed.signatureHex,
    payload: {
      issuerId: payload.issuerId,
      issuerDomain: payload.issuerDomain,
      ...(payload.jurisdiction ? { jurisdiction: payload.jurisdiction } : {}),
      evidenceType: payload.evidenceType,
      subjectCommitmentHex: bytesToHex(payload.subjectCommitment),
      ...(payload.documentDedupKey
        ? { documentDedupKeyHex: bytesToHex(payload.documentDedupKey) }
        : {}),
      assurance: payload.assurance,
      attributes: { ...payload.attributes },
      ...(payload.flags ? { flags: [...payload.flags] } : {}),
      issuedAt: payload.issuedAt,
      expiresAt: payload.expiresAt,
      scope: payload.scope,
    },
  }
}

export function deserializeSignedIssuerAttestation(
  serialized: SerializedSignedIssuerAttestation,
): SignedIssuerAttestation {
  const p = serialized.payload
  const payload: IssuerAttestationDraft = {
    issuerId: p.issuerId,
    issuerDomain: p.issuerDomain,
    ...(p.jurisdiction ? { jurisdiction: p.jurisdiction } : {}),
    evidenceType: p.evidenceType,
    subjectCommitment: hexToBytes(p.subjectCommitmentHex),
    ...(p.documentDedupKeyHex ? { documentDedupKey: hexToBytes(p.documentDedupKeyHex) } : {}),
    assurance: p.assurance,
    attributes: { ...p.attributes },
    ...(p.flags ? { flags: [...p.flags] } : {}),
    issuedAt: p.issuedAt,
    expiresAt: p.expiresAt,
    scope: p.scope,
  }
  return { payload, signatureHex: serialized.signatureHex }
}

function resolveStorage(storage?: Storage): Storage | null {
  if (storage) return storage
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function listPublicAttestations(storage?: Storage): PublicAttestationRecord[] {
  const target = resolveStorage(storage)
  if (!target) return []
  try {
    const raw = target.getItem(PUBLIC_ATTESTATION_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is PublicAttestationRecord =>
        typeof item === 'object' &&
        item !== null &&
        (item as PublicAttestationRecord).version === 1 &&
        typeof (item as PublicAttestationRecord).id === 'string',
    )
  } catch {
    return []
  }
}

/** Publish a signed demo attestation into the browser-local verifier store. */
export async function publishPublicAttestation(
  signed: SignedIssuerAttestation,
  registry: import('./issuer').IssuerRegistry,
  storage?: Storage,
  now = Math.floor(Date.now() / 1000),
): Promise<PublicAttestationRecord> {
  const registration = findIssuer(registry, signed.payload.issuerDomain)
  if (!registration) throw new Error('Cannot publish attestation for an unregistered issuer.')
  const id = await issuerAttestationDigestHex(signed)
  const record: PublicAttestationRecord = {
    version: 1,
    id,
    signed: serializeSignedIssuerAttestation(signed),
    registration: serializeIssuerRegistration(registration),
    issuerSnapshot: exportIssuerStatusSnapshot(registry),
    publishedAt: now,
  }
  const target = resolveStorage(storage)
  if (target) {
    const rest = listPublicAttestations(target).filter((existing) => existing.id !== id)
    target.setItem(
      PUBLIC_ATTESTATION_STORAGE_KEY,
      JSON.stringify([record, ...rest].slice(0, MAX_STORED_RECORDS)),
    )
  }
  return record
}

export function getPublicAttestation(
  id: string,
  storage?: Storage,
): PublicAttestationRecord | null {
  return listPublicAttestations(storage).find((record) => record.id === id) ?? null
}

/**
 * Verify a stored public attestation offline: real Ed25519 signature, record
 * digest, validity window, issuer status and revocation snapshot. Raw
 * attribute values are never returned for public display.
 */
export async function verifyPublicAttestationRecord(
  record: PublicAttestationRecord,
  options: { now?: number } = {},
): Promise<PublicAttestationVerification> {
  const now = options.now ?? Math.floor(Date.now() / 1000)
  const signed = deserializeSignedIssuerAttestation(record.signed)
  const registration = deserializeIssuerRegistration(record.registration)
  const registry = createIssuerRegistry([registration])
  applyIssuerStatusSnapshot(registry, record.issuerSnapshot)
  const effectiveRegistration = findIssuer(registry, registration.issuerDomain) ?? registration

  const digest = await issuerAttestationDigestHex(signed)
  const digestMatches = digest === record.id
  const signatureValid = verifyIssuerAttestation(signed, effectiveRegistration)
  const processed = await processIssuerAttestation(signed, registry, {
    now,
    scope: signed.payload.scope,
  })
  const reasons = [...processed.reasons]
  if (!digestMatches) reasons.push('Attestation digest does not match the stored record id.')

  return {
    accepted: processed.accepted && digestMatches,
    id: record.id,
    digestMatches,
    signatureValid,
    issuerStatus: effectiveRegistration.status ?? 'active',
    reasons,
    issuerId: signed.payload.issuerId,
    issuerDomain: signed.payload.issuerDomain,
    ...(signed.payload.jurisdiction ? { jurisdiction: signed.payload.jurisdiction } : {}),
    evidenceType: signed.payload.evidenceType,
    assurance: signed.payload.assurance,
    scope: signed.payload.scope,
    flags: signed.payload.flags ?? [],
    issuedAt: signed.payload.issuedAt,
    expiresAt: signed.payload.expiresAt,
    subjectCommitmentHex: bytesToHex(signed.payload.subjectCommitment),
    ...(signed.payload.documentDedupKey
      ? { documentDedupKeyHex: bytesToHex(signed.payload.documentDedupKey) }
      : {}),
    attributeNames: Object.keys(signed.payload.attributes).sort(),
  }
}

/** Re-export for callers that register the stored issuer into a new registry. */
export function registerStoredIssuer(
  registration: SerializedIssuerRegistration,
): IssuerRegistration {
  return deserializeIssuerRegistration(registration)
}

export function registerStoredIssuerInto(
  registry: import('./issuer').IssuerRegistry,
  registration: SerializedIssuerRegistration,
): void {
  registerIssuer(registry, deserializeIssuerRegistration(registration))
}
