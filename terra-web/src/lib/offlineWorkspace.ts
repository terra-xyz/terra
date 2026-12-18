// Client-side helpers for the offline identity workspace (RFC-006 §1.B.8).
// All operations stay in the browser; no API/chain calls are made here.
import { ed25519 } from '@noble/curves/ed25519'
import type { OfflineSyncItemInput, OfflineSyncRow } from './api'
import { bytesToHex } from './tdun'
import {
  createOfflinePresentation,
  issueOfflineCredential,
  mergeOfflineSyncQueues,
  offlinePresentationHash,
  type OfflineCredentialClaims,
  type OfflineIssuerKey,
  type OfflinePresentation,
  type OfflineStatusList,
  type OfflineSyncItem,
  type OfflineSyncMergeResult,
} from './offlineBundle'

export interface OfflineDemoInput {
  nowSeconds?: number
  issuer?: string
  domain?: string
  jurisdiction?: string
  assurance?: string
  scopeHex?: string
  expiresInHours?: number
}

export interface OfflineDemoResult {
  presentation: OfflinePresentation
  presentationJson: string
  presentationHashHex: string
  issuerPublicKeyHex: string
  holderPublicKeyHex: string
}

function randomHex(byteLength: number): string {
  const out = new Uint8Array(byteLength)
  crypto.getRandomValues(out)
  return bytesToHex(out)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Build a complete local demo credential + offline presentation. */
export async function createOfflineDemoPresentation(
  input: OfflineDemoInput = {},
): Promise<OfflineDemoResult> {
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000)
  const issuerSecret = ed25519.utils.randomSecretKey()
  const holderSecret = ed25519.utils.randomSecretKey()
  const issuer = input.issuer?.trim() || 'Pilot University'
  const domain = input.domain?.trim() || 'pilot-campus'
  const jurisdiction = input.jurisdiction?.trim() || 'CM'
  const assurance = input.assurance?.trim() || 'A2'
  const scopeHex = input.scopeHex?.trim() || randomHex(32)
  const expiresInHours = Math.max(1, Math.floor(input.expiresInHours ?? 168))
  const expiresAt = now + expiresInHours * 3600

  const claims: OfflineCredentialClaims = {
    holderIdentityHash: randomHex(32),
    credentialHash: randomHex(32),
    issuer,
    issuedAt: now - 60,
    expiresAt,
    scopeHex,
    domain,
    jurisdiction,
    assurance,
  }
  const credential = await issueOfflineCredential(claims, issuerSecret)
  const issuerKey: OfflineIssuerKey = {
    issuer,
    publicKeyHex: bytesToHex(ed25519.getPublicKey(issuerSecret)),
    fetchedAt: now - 30,
    status: 'active',
  }
  const statusList: OfflineStatusList = {
    issuer,
    sequence: 1,
    fetchedAt: now - 30,
    revokedCredentialHashes: [],
  }
  const presentation = createOfflinePresentation({
    credential,
    issuerKey,
    statusList,
    holderSecretKey: holderSecret,
    nonceHex: randomHex(16),
    deviceCounter: 0,
    timestamp: now,
    gnss: { lon: 11.5, lat: 3.86, accuracyM: 8 },
  })
  return {
    presentation,
    presentationJson: JSON.stringify(presentation, null, 2),
    presentationHashHex: await offlinePresentationHash(presentation),
    issuerPublicKeyHex: issuerKey.publicKeyHex,
    holderPublicKeyHex: bytesToHex(ed25519.getPublicKey(holderSecret)),
  }
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

function validatePresentation(value: unknown): value is OfflinePresentation {
  if (!isRecord(value) || value.version !== 1) return false
  if (!isString(value.holderPublicKeyHex) || !isString(value.nonceHex)) return false
  if (!isNumber(value.timestamp) || !isNumber(value.deviceCounter)) return false
  if (!isString(value.holderSignatureHex)) return false
  if (!isRecord(value.issuerKey) || !isRecord(value.statusList) || !isRecord(value.credential)) return false
  const issuerKey = value.issuerKey
  if (!isString(issuerKey.issuer) || !isString(issuerKey.publicKeyHex) || !isNumber(issuerKey.fetchedAt)) return false
  if (issuerKey.status !== 'active' && issuerKey.status !== 'suspended' && issuerKey.status !== 'revoked') return false
  const statusList = value.statusList
  if (!isString(statusList.issuer) || !isNumber(statusList.sequence) || !isNumber(statusList.fetchedAt)) return false
  if (!Array.isArray(statusList.revokedCredentialHashes) || !statusList.revokedCredentialHashes.every(isString)) return false
  const credential = value.credential
  if (!isString(credential.issuerSignatureHex) || !isRecord(credential.claims)) return false
  const claims = credential.claims
  for (const key of [
    'holderIdentityHash',
    'credentialHash',
    'issuer',
    'scopeHex',
  ] as const) {
    if (!isString(claims[key])) return false
  }
  if (!isNumber(claims.issuedAt) || !isNumber(claims.expiresAt)) return false
  return true
}

export function parseOfflinePresentationJson(text: string): ParseResult<OfflinePresentation> {
  if (!text.trim()) return { ok: false, error: 'Presentation JSON is empty.' }
  try {
    const parsed: unknown = JSON.parse(text)
    if (!validatePresentation(parsed)) {
      return { ok: false, error: 'Presentation JSON is missing required RFC-006 fields.' }
    }
    return { ok: true, value: parsed }
  } catch {
    return { ok: false, error: 'Presentation JSON could not be parsed.' }
  }
}

function validateSyncItem(value: unknown): value is OfflineSyncItem {
  if (!isRecord(value)) return false
  if (!isString(value.id) || !isString(value.wallet) || !isString(value.nonceHex)) return false
  if (value.kind !== 'personhood' && value.kind !== 'evidence' && value.kind !== 'endorsement') return false
  if (value.status !== 'pending' && value.status !== 'anchored' && value.status !== 'conflict') return false
  if (!isNumber(value.deviceCounter) || !isNumber(value.timestamp)) return false
  return isRecord(value.payload)
}

export function parseOfflineSyncQueueJson(text: string): ParseResult<OfflineSyncItem[]> {
  if (!text.trim()) return { ok: false, error: 'Sync queue JSON is empty.' }
  try {
    const parsed: unknown = JSON.parse(text)
    if (!Array.isArray(parsed) || !parsed.every(validateSyncItem)) {
      return { ok: false, error: 'Sync queue must be an array of valid queue items.' }
    }
    return { ok: true, value: parsed }
  } catch {
    return { ok: false, error: 'Sync queue JSON could not be parsed.' }
  }
}

export function mergeOfflineQueueJson(
  localText: string,
  remoteText: string,
): ParseResult<OfflineSyncMergeResult> {
  const local = parseOfflineSyncQueueJson(localText)
  if (!local.ok) return { ok: false, error: `Local queue: ${local.error}` }
  const remote = parseOfflineSyncQueueJson(remoteText)
  if (!remote.ok) return { ok: false, error: `Remote queue: ${remote.error}` }
  return { ok: true, value: mergeOfflineSyncQueues(local.value, remote.value) }
}

export function offlineSyncItemsToInputs(items: OfflineSyncItem[]): OfflineSyncItemInput[] {
  return items.map((item) => ({
    kind: item.kind,
    nonceHex: item.nonceHex,
    deviceCounter: item.deviceCounter,
    timestamp: item.timestamp,
    payload: item.payload,
  }))
}

export function offlineSyncRowsToItems(rows: OfflineSyncRow[]): OfflineSyncItem[] {
  return rows.map((row) => ({
    id: row.id,
    wallet: row.wallet,
    kind: row.kind as OfflineSyncItem['kind'],
    nonceHex: row.nonceHex,
    deviceCounter: row.deviceCounter,
    timestamp: row.timestamp,
    payload: row.payload,
    status: row.status as OfflineSyncItem['status'],
    ...(row.conflictReason ? { conflictReason: row.conflictReason } : {}),
  }))
}

export interface OfflineConflictExample {
  local: OfflineSyncItem[]
  remote: OfflineSyncItem[]
  localJson: string
  remoteJson: string
}

/** Sample queues demonstrating nonce mismatch + double-enrollment detection. */
export function offlineConflictExample(): OfflineConflictExample {
  const base = {
    wallet: 'wallet-demo',
    kind: 'personhood' as const,
    deviceCounter: 1,
    timestamp: 1_800_000_000,
    status: 'pending' as const,
  }
  const local: OfflineSyncItem[] = [
    {
      ...base,
      id: 'local-1',
      nonceHex: 'aa',
      payload: { identity: 'idA', domainHex: '01', scopeHex: '09', nullifierHex: '04', note: 'v1' },
    },
    {
      ...base,
      id: 'local-2',
      nonceHex: 'bb',
      deviceCounter: 2,
      payload: { identity: 'idA', domainHex: '01', scopeHex: '02', nullifierHex: '03' },
    },
  ]
  const remote: OfflineSyncItem[] = [
    {
      ...base,
      id: 'remote-1',
      nonceHex: 'aa',
      payload: { identity: 'idA', domainHex: '01', scopeHex: '09', nullifierHex: '04', note: 'v2' },
    },
    {
      ...base,
      id: 'remote-2',
      nonceHex: 'cc',
      deviceCounter: 2,
      payload: { identity: 'idB', domainHex: '01', scopeHex: '02', nullifierHex: '03' },
    },
  ]
  return {
    local,
    remote,
    localJson: JSON.stringify(local, null, 2),
    remoteJson: JSON.stringify(remote, null, 2),
  }
}
