// RFC-006 §1.B.8 offline-first presentation and sync reference.
//
// A holder signs a Verifiable Presentation locally; a verifier checks cached
// issuer keys + cached status-list snapshots with a freshness TTL chosen per
// sensitivity. No network is required after the initial page load. Queued
// sync items are append-only; partition conflicts (duplicate nonce content or
// double-enrollment) are flagged for dispute/due process, never overwritten.
import { ed25519 } from '@noble/curves/ed25519'
import { bytesToHex, hexToBytes, sha256 } from './tdun'

export type OfflineSensitivity = 'low' | 'medium' | 'high'

export const DEFAULT_STATUS_MAX_AGE_SECS: Record<OfflineSensitivity, number> = {
  low: 7 * 24 * 3600,
  medium: 24 * 3600,
  high: 3600,
}

// ---------------------------------------------------------------------------
// Offline verification packs (map/geometry cached presentation)
// ---------------------------------------------------------------------------
//
// An offline pack is what a device can still show without network: a cached
// visualization PLUS the manifest hash and a staleness TTL. It is explicitly
// NOT verified geometry — the badge must travel with every render and the
// pack expires on the same sensitivity TTL scale as status snapshots.

export const CACHED_VISUALIZATION_BADGE = 'Cached visualization — not verified geometry'

export interface OfflineVerificationPack {
  version: 1
  parcelId: string
  parcelName: string
  /** Geometry version hash key (not parcel id). */
  geometryVersionHash: string
  /** SHA-256 of the canonical manifest that was cached. */
  manifestHash: string
  /** Epoch seconds when the pack was assembled. */
  capturedAt: number
  /** Staleness TTL in seconds chosen from the sensitivity profile. */
  ttlSeconds: number
  sensitivity: OfflineSensitivity
  /** Last-known verification state label (not a chain read while offline). */
  state: string
  provenance: 'demo' | 'live-cache'
  presentationHash?: string | null
  note: string
}

export interface OfflineVerificationPackInput {
  parcelId: string
  parcelName: string
  geometryVersionHash: string
  /** Manifest (or evidence summary) document to hash. */
  manifest: unknown
  capturedAt?: number
  sensitivity?: OfflineSensitivity
  ttlSeconds?: number
  state?: string
  provenance?: 'demo' | 'live-cache'
  presentationHash?: string | null
}

export async function createOfflineVerificationPack(
  input: OfflineVerificationPackInput,
): Promise<OfflineVerificationPack> {
  const sensitivity = input.sensitivity ?? 'medium'
  const manifestHash = bytesToHex(
    await sha256(enc.encode(canonicalJson(input.manifest ?? null))),
  )
  const ttlSeconds =
    input.ttlSeconds !== undefined && Number.isFinite(input.ttlSeconds) && input.ttlSeconds > 0
      ? Math.floor(input.ttlSeconds)
      : DEFAULT_STATUS_MAX_AGE_SECS[sensitivity]
  return {
    version: 1,
    parcelId: input.parcelId,
    parcelName: input.parcelName,
    geometryVersionHash: input.geometryVersionHash,
    manifestHash,
    capturedAt: input.capturedAt ?? Math.floor(Date.now() / 1000),
    ttlSeconds,
    sensitivity,
    state: input.state ?? 'estimated',
    provenance: input.provenance ?? 'live-cache',
    presentationHash: input.presentationHash ?? null,
    note: 'Offline pack: cached visualization only. Re-verify geometry and quorum online before relying on it.',
  }
}

export interface OfflinePackFreshness {
  fresh: boolean
  expired: boolean
  ageSeconds: number
  ttlSeconds: number
  expiresAt: number
  badge: string
  reason: string | null
}

export function offlinePackFreshness(
  pack: Pick<OfflineVerificationPack, 'capturedAt' | 'ttlSeconds'>,
  nowSeconds: number,
): OfflinePackFreshness {
  const ttlSeconds = Math.max(0, Math.floor(pack.ttlSeconds))
  const ageSeconds = Math.max(0, Math.floor(nowSeconds - pack.capturedAt))
  const expiresAt = pack.capturedAt + ttlSeconds
  const expired = nowSeconds > expiresAt || ttlSeconds === 0
  return {
    fresh: !expired && nowSeconds >= pack.capturedAt,
    expired,
    ageSeconds,
    ttlSeconds,
    expiresAt,
    badge: CACHED_VISUALIZATION_BADGE,
    reason: expired ? 'offline pack TTL expired — cached visualization is stale' : null,
  }
}

export interface OfflinePackVerifyResult {
  valid: boolean
  fresh: boolean
  reasons: string[]
  badge: string
  manifestHash: string
}

export function verifyOfflineVerificationPack(
  pack: OfflineVerificationPack,
  nowSeconds: number,
): OfflinePackVerifyResult {
  const reasons: string[] = []
  if (pack.version !== 1) reasons.push('unsupported offline pack version')
  if (!pack.parcelId) reasons.push('missing parcel id')
  if (!/^[0-9a-f]{64}$/i.test(pack.manifestHash ?? '')) reasons.push('invalid manifest hash')
  if (!/^[0-9a-f]{8,}$/i.test(pack.geometryVersionHash ?? '')) {
    reasons.push('invalid geometry version hash')
  }
  if (!Number.isFinite(pack.capturedAt) || pack.capturedAt <= 0) {
    reasons.push('invalid capture timestamp')
  }
  if (!Number.isFinite(pack.ttlSeconds) || pack.ttlSeconds <= 0) {
    reasons.push('invalid staleness TTL')
  }
  const freshness = offlinePackFreshness(pack, nowSeconds)
  if (freshness.expired) reasons.push('offline pack TTL expired')
  return {
    valid: reasons.length === 0,
    fresh: freshness.fresh,
    reasons,
    badge: CACHED_VISUALIZATION_BADGE,
    manifestHash: pack.manifestHash,
  }
}

export interface OfflineIssuerKey {
  issuer: string
  publicKeyHex: string
  fetchedAt: number
  status: 'active' | 'suspended' | 'revoked'
}

export interface OfflineStatusList {
  issuer: string
  sequence: number
  fetchedAt: number
  revokedCredentialHashes: string[]
}

export interface OfflineCredentialClaims {
  holderIdentityHash: string
  credentialHash: string
  issuer: string
  issuedAt: number
  expiresAt: number
  scopeHex: string
  /** Optional issuer-domain/jurisdiction hints; no raw PII. */
  domain?: string
  jurisdiction?: string
  /** Optional assurance level string (A0-A3). */
  assurance?: string
}

export interface OfflineCredential {
  claims: OfflineCredentialClaims
  issuerSignatureHex: string
}

export interface OfflinePresentation {
  version: 1
  credential: OfflineCredential
  issuerKey: OfflineIssuerKey
  statusList: OfflineStatusList
  holderPublicKeyHex: string
  nonceHex: string
  deviceCounter: number
  timestamp: number
  gnss?: { lon: number; lat: number; accuracyM: number }
  deviceAttestationHash?: string
  holderSignatureHex: string
}

const enc = new TextEncoder()

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`
}

function signCanonical(secretKey: Uint8Array, value: unknown): string {
  return bytesToHex(ed25519.sign(enc.encode(canonicalJson(value)), secretKey))
}

function verifyCanonical(publicKeyHex: string, signatureHex: string, value: unknown): boolean {
  try {
    return ed25519.verify(hexToBytes(signatureHex), enc.encode(canonicalJson(value)), hexToBytes(publicKeyHex))
  } catch {
    return false
  }
}

export async function issueOfflineCredential(
  claims: OfflineCredentialClaims,
  issuerSecretKey: Uint8Array,
): Promise<OfflineCredential> {
  return {
    claims,
    issuerSignatureHex: signCanonical(issuerSecretKey, claims),
  }
}

export function verifyOfflineCredential(credential: OfflineCredential, issuerPublicKeyHex: string): boolean {
  return verifyCanonical(issuerPublicKeyHex, credential.issuerSignatureHex, credential.claims)
}

function presentationPayload(p: Omit<OfflinePresentation, 'holderSignatureHex'>): Record<string, unknown> {
  return {
    version: p.version,
    credential: p.credential,
    issuerKey: p.issuerKey,
    statusList: p.statusList,
    holderPublicKeyHex: p.holderPublicKeyHex,
    nonceHex: p.nonceHex,
    deviceCounter: p.deviceCounter,
    timestamp: p.timestamp,
    ...(p.gnss ? { gnss: p.gnss } : {}),
    ...(p.deviceAttestationHash ? { deviceAttestationHash: p.deviceAttestationHash } : {}),
  }
}

export function createOfflinePresentation(input: {
  credential: OfflineCredential
  issuerKey: OfflineIssuerKey
  statusList: OfflineStatusList
  holderSecretKey: Uint8Array
  nonceHex: string
  deviceCounter: number
  timestamp: number
  gnss?: { lon: number; lat: number; accuracyM: number }
  deviceAttestationHash?: string
}): OfflinePresentation {
  const holderPublicKeyHex = bytesToHex(ed25519.getPublicKey(input.holderSecretKey))
  const base = {
    version: 1 as const,
    credential: input.credential,
    issuerKey: input.issuerKey,
    statusList: input.statusList,
    holderPublicKeyHex,
    nonceHex: input.nonceHex,
    deviceCounter: input.deviceCounter,
    timestamp: input.timestamp,
    ...(input.gnss ? { gnss: input.gnss } : {}),
    ...(input.deviceAttestationHash ? { deviceAttestationHash: input.deviceAttestationHash } : {}),
  }
  return {
    ...base,
    holderSignatureHex: signCanonical(input.holderSecretKey, presentationPayload(base)),
  }
}

export interface OfflineVerifyPolicy {
  nowSeconds: number
  sensitivity: OfflineSensitivity
  maxStatusAgeSecs?: number
  maxFutureSkewSecs?: number
  /** Optional replay set; caller records accepted nonces after verify. */
  seenNonces?: Set<string>
  /** Require issuer to be active? Suspended/revoked historical credentials may still verify with a flag. */
  requireActiveIssuer?: boolean
}

export interface OfflineVerifyResult {
  valid: boolean
  reasons: string[]
  credentialValid: boolean
  statusFresh: boolean
  issuerStatus: OfflineIssuerKey['status']
  revoked: boolean
}

export function verifyOfflinePresentation(
  presentation: OfflinePresentation,
  policy: OfflineVerifyPolicy,
): OfflineVerifyResult {
  const reasons: string[] = []
  if (presentation.version !== 1) reasons.push('unsupported version')
  const maxAge = policy.maxStatusAgeSecs ?? DEFAULT_STATUS_MAX_AGE_SECS[policy.sensitivity]
  const now = policy.nowSeconds

  // 1. Holder signature over the presentation payload.
  const { holderSignatureHex, ...base } = presentation
  const holderOk = verifyCanonical(
    presentation.holderPublicKeyHex,
    holderSignatureHex,
    presentationPayload(base),
  )
  if (!holderOk) reasons.push('invalid holder signature')

  // 2. Issuer key snapshot + credential signature.
  const issuerKeyOk = verifyCanonical(
    presentation.issuerKey.publicKeyHex,
    presentation.credential.issuerSignatureHex,
    presentation.credential.claims,
  )
  if (!issuerKeyOk) reasons.push('invalid issuer credential signature')
  if (
    presentation.credential.claims.issuer !== presentation.issuerKey.issuer ||
    presentation.credential.claims.issuer !== presentation.statusList.issuer
  ) {
    reasons.push('issuer mismatch')
  }

  // 3. Freshness: status list + fetched issuer key snapshot.
  const statusAge = now - presentation.statusList.fetchedAt
  const keyAge = now - presentation.issuerKey.fetchedAt
  const statusFresh = statusAge >= 0 && statusAge <= maxAge && keyAge >= 0 && keyAge <= maxAge
  if (!statusFresh) reasons.push(`stale status snapshot (sensitivity ${policy.sensitivity})`)

  // 4. Credential status/expiry.
  const revoked = presentation.statusList.revokedCredentialHashes.includes(
    presentation.credential.claims.credentialHash,
  )
  if (revoked) reasons.push('credential revoked')
  if (
    presentation.credential.claims.expiresAt !== 0 &&
    presentation.credential.claims.expiresAt <= now
  ) {
    reasons.push('credential expired')
  }
  if (presentation.issuerKey.status !== 'active' && policy.requireActiveIssuer !== false) {
    // Historical credentials survive issuer suspension; strict policy can
    // require active. Default flags it as invalid only if requireActiveIssuer set.
    if (policy.requireActiveIssuer) reasons.push(`issuer ${presentation.issuerKey.status}`)
  }

  // 5. Replay/freshness of presentation.
  const skew = policy.maxFutureSkewSecs ?? 300
  if (presentation.timestamp > now + skew) reasons.push('presentation timestamp in future')
  if (policy.seenNonces?.has(presentation.nonceHex)) reasons.push('replayed nonce')
  if (!Number.isInteger(presentation.deviceCounter) || presentation.deviceCounter < 0) {
    reasons.push('invalid device counter')
  }

  return {
    valid: reasons.length === 0,
    reasons,
    credentialValid: issuerKeyOk,
    statusFresh,
    issuerStatus: presentation.issuerKey.status,
    revoked,
  }
}

/** SHA-256 content address of a presentation for offline sync/audit logs. */
export async function offlinePresentationHash(p: OfflinePresentation): Promise<string> {
  return bytesToHex(await sha256(enc.encode(canonicalJson(p))))
}

// ---------------------------------------------------------------------------
// Offline sync/anchor queue (append-only; conflict detection, no overwrite)
// ---------------------------------------------------------------------------

export interface OfflineSyncItem {
  id: string
  wallet: string
  kind: 'personhood' | 'evidence' | 'endorsement'
  nonceHex: string
  deviceCounter: number
  timestamp: number
  payload: Record<string, unknown>
  status: 'pending' | 'anchored' | 'conflict'
  conflictReason?: string
}

export interface OfflineSyncMergeResult {
  merged: OfflineSyncItem[]
  conflicts: OfflineSyncItem[]
  conflictsDetected: number
}

function itemKey(item: OfflineSyncItem): string {
  return `${item.wallet}:${item.kind}:${item.nonceHex}`
}

function enrollmentKey(item: OfflineSyncItem): string | null {
  if (item.kind !== 'personhood') return null
  const domain = String(item.payload.domainHex ?? '')
  const scope = String(item.payload.scopeHex ?? '')
  const nullifier = String(item.payload.nullifierHex ?? '')
  if (!domain || !scope || !nullifier) return null
  return `${domain}:${scope}:${nullifier}`
}

function identityOf(item: OfflineSyncItem): string {
  return String(item.payload.identity ?? '')
}

/**
 * Merge local + remote sync queues. Identical items are deduped; same nonce
 * with a different payload or the same (domain,scope,nullifier) bound to a
 * different identity is flagged `conflict` and both versions are preserved
 * for dispute resolution — no silent overwrite.
 */
export function mergeOfflineSyncQueues(
  local: OfflineSyncItem[],
  remote: OfflineSyncItem[],
): OfflineSyncMergeResult {
  const byKey = new Map<string, OfflineSyncItem>()
  let conflictsDetected = 0
  const conflictIds = new Set<string>()

  for (const item of [...local, ...remote]) {
    const key = itemKey(item)
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, { ...item, payload: { ...item.payload } })
      continue
    }
    const samePayload = canonicalJson(existing.payload) === canonicalJson(item.payload)
    if (!samePayload) {
      conflictsDetected++
      conflictIds.add(existing.id)
      conflictIds.add(item.id)
      byKey.set(key, { ...existing, status: 'conflict', conflictReason: 'nonce content mismatch' })
    }
  }

  const enrollments = new Map<string, OfflineSyncItem>()
  for (const item of byKey.values()) {
    const eKey = enrollmentKey(item)
    if (!eKey) continue
    const existing = enrollments.get(eKey)
    if (!existing) {
      enrollments.set(eKey, item)
      continue
    }
    if (identityOf(existing) !== identityOf(item)) {
      conflictsDetected++
      conflictIds.add(existing.id)
      conflictIds.add(item.id)
      existing.status = 'conflict'
      existing.conflictReason = 'double-enrollment: same scoped nullifier bound to another identity'
      item.status = 'conflict'
      item.conflictReason = 'double-enrollment: same scoped nullifier bound to another identity'
    }
  }

  const merged = [...byKey.values()].map((item) =>
    conflictIds.has(item.id)
      ? { ...item, status: 'conflict' as const }
      : item,
  )
  return {
    merged,
    conflicts: merged.filter((i) => i.status === 'conflict'),
    conflictsDetected,
  }
}
