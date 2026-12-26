// Secure ID-document intake API client.
//
// Every route is authenticated with the SignedRequest protocol (wallet
// Ed25519 signature over method, canonical path, body hash and timestamp).
// Uploads are assembled as a raw multipart body so the exact bytes can be
// hashed and signed. Responses never contain raw document bytes, raw OCR
// values, storage refs or wrapped keys.

import { API_BASE } from './constants'
import { buildSignedHeaders, canonicalSignedPath, type WalletRequestSigner } from './signedRequest'

export interface DocumentRequestView {
  id: string
  status: string
  content_type: string
  size_bytes: number
  page_count: number
  keyed_commitment: string
  uploaded_by_commitment: string
  forensic_session: string
  scan_passed: boolean | null
  scan_engine: string | null
  cdr_applied: boolean
  safe_rendition_commitment: string | null
  forensic_mark: string | null
  ocr_commitment: string | null
  ocr_attributes: string[]
  confirmed_by_commitment: string | null
  confirmed_at: string | null
  expires_at: string
  created_at: string
  updated_at: string
}

export interface DocumentQueueItemView {
  id: string
  status: string
  content_type: string
  size_bytes: number
  page_count: number
  scan_passed: boolean | null
  scan_engine: string | null
  cdr_applied: boolean
  ocr_attributes: string[]
  keyed_commitment: string
  uploaded_by_commitment: string
  expires_at: string
  created_at: string
  updated_at: string
}

export interface TierZeroDisclosure {
  request_id: string
  disclosure_tier: number
  status: string
  keyed_commitment: string
  ocr_commitment: string | null
  attribute_commitments: Record<string, string>
  confirmed_by_commitment: string
  confirmed_at: string
}

export interface PurgeReceipt {
  id: string
  status: string
  storage_purged: boolean
  key_destroyed: boolean
}

export class DocumentApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'DocumentApiError'
    this.status = status
  }
}

async function errorFromResponse(res: Response): Promise<DocumentApiError> {
  let detail = res.statusText || `HTTP ${res.status}`
  try {
    const body = (await res.json()) as { error?: string; message?: string }
    detail = body.error ?? body.message ?? detail
  } catch {
    /* non-JSON error body */
  }
  return new DocumentApiError(`document API failed (${res.status}): ${detail}`, res.status)
}

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) throw await errorFromResponse(res)
  return (await res.json()) as T
}

function signedUrl(path: string): string {
  return `${API_BASE}${path}`
}

async function signedJsonRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  signer: WalletRequestSigner,
): Promise<T> {
  const headers = await buildSignedHeaders(method, path, '', signer.signMessage, signer.wallet)
  const res = await fetch(signedUrl(path), { method, headers })
  return readJson<T>(res)
}

function sha256Hex(bytes: BufferSource): Promise<string> {
  return crypto.subtle.digest('SHA-256', bytes).then((digest) =>
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''),
  )
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * Upload one PDF/JPEG/PNG into encrypted private quarantine. The caller's
 * wallet signs the exact multipart bytes; the API stores only ciphertext.
 */
export async function uploadDocument(
  file: File,
  signer: WalletRequestSigner,
): Promise<DocumentRequestView> {
  const randomBytes = new Uint8Array(12)
  crypto.getRandomValues(randomBytes)
  const boundarySuffix = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const boundary = `----TerraDocument${boundarySuffix}`
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []

  const safeFilename = file.name.replace(/["\r\n]/g, '')
  const safeContentType = (file.type || 'application/octet-stream').replace(/[\r\n]/g, '')
  parts.push(
    enc.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeFilename}"\r\nContent-Type: ${safeContentType}\r\n\r\n`,
    ),
  )
  parts.push(new Uint8Array(await file.arrayBuffer()))
  parts.push(enc.encode(`\r\n--${boundary}--\r\n`))

  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const part of parts) {
    body.set(part, offset)
    offset += part.length
  }

  const bodyHash = await sha256Hex(body)
  const timestamp = Math.floor(Date.now() / 1000)
  const path = '/documents/upload'
  const payload = `POST\n${canonicalSignedPath(path)}\n${bodyHash}\n${timestamp}`
  const signature = await signer.signMessage(enc.encode(payload))

  const res = await fetch(signedUrl(path), {
    method: 'POST',
    body,
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      Authorization: `Signature ${bytesToBase64(signature)}`,
      'x-timestamp': String(timestamp),
      'x-body-hash': bodyHash,
      'x-wallet': signer.wallet,
    },
  })
  return readJson<DocumentRequestView>(res)
}

/** Fetch non-sensitive quarantine metadata for one request. */
export function getDocument(id: string, signer: WalletRequestSigner): Promise<DocumentRequestView> {
  return signedJsonRequest<DocumentRequestView>(
    'GET',
    `/documents/${encodeURIComponent(id)}`,
    signer,
  )
}

/** Ask the isolated sandbox boundary to process the quarantine ciphertext. */
export function processDocument(id: string, signer: WalletRequestSigner): Promise<DocumentRequestView> {
  return signedJsonRequest<DocumentRequestView>(
    'POST',
    `/documents/${encodeURIComponent(id)}/process`,
    signer,
  )
}

/** Distinct-validator confirmation returning Tier 0 keyed commitments only. */
export function confirmDocument(id: string, signer: WalletRequestSigner): Promise<TierZeroDisclosure> {
  return signedJsonRequest<TierZeroDisclosure>(
    'POST',
    `/documents/${encodeURIComponent(id)}/confirm`,
    signer,
  )
}

/** Reject/purge a non-confirmed request (ciphertext deleted + key destroyed). */
export function rejectDocument(id: string, signer: WalletRequestSigner): Promise<PurgeReceipt> {
  return signedJsonRequest<PurgeReceipt>(
    'POST',
    `/documents/${encodeURIComponent(id)}/reject`,
    signer,
  )
}

/** Pending processed requests awaiting distinct-validator confirmation. */
export function listDocumentQueue(signer: WalletRequestSigner): Promise<DocumentQueueItemView[]> {
  return signedJsonRequest<DocumentQueueItemView[]>('GET', '/documents/queue', signer)
}
