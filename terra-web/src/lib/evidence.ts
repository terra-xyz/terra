// Verification-media API client: gallery queries + signed multipart upload.
// The gallery reads are plain GETs; uploads reuse the SignedRequest auth
// protocol (Authorization: Signature …, x-timestamp, x-body-hash) so the
// server can record the caller's wallet as uploaded_by.

import { API_BASE } from './constants'
import { canonicalSignedPath } from './signedRequest'

export type EvidenceVerificationStatus = 'verified' | 'unverified' | 'quarantined'

export interface EvidenceUpload {
  id: string
  content_hash: string
  storage_ref: string
  storage_backend: string
  filename: string
  content_type: string
  size_bytes: number
  uploaded_by: string | null
  parcel_id: string | null
  created_at: string
  quarantined: boolean
  quarantine_reason: string | null
  verified: boolean
  verification_status: EvidenceVerificationStatus
  verified_replica_count: number
}

export interface EvidenceUploadResult {
  id: string
  content_hash: string
  storage_ref: string
  filename: string
  content_type: string
  size_bytes: number
  parcel_id: string | null
}

export interface EvidenceReplicaProof {
  replica_id: string
  provider_id: string
  provider_identifier: string
  provider_type: string
  provider_active: boolean
  replica_available: boolean
  last_proof_at: string | null
  qualifies: boolean
}

export interface EvidenceVerification {
  evidence_id: string
  content_hash: string
  status: EvidenceVerificationStatus
  verified: boolean
  quarantined: boolean
  quarantine_reason: string | null
  required_provider_classes: number
  verified_provider_class_count: number
  verified_replica_count: number
  verified_provider_classes: string[]
  proof_freshness_hours: number
  replicas: EvidenceReplicaProof[]
}

export function evidenceFileUrl(id: string): string {
  return `${API_BASE}/evidence/${encodeURIComponent(id)}/file`
}

export async function listEvidence(
  opts: { parcelId?: string; contentHash?: string } = {},
): Promise<EvidenceUpload[]> {
  const params = new URLSearchParams()
  if (opts.parcelId) params.set('parcel_id', opts.parcelId)
  if (opts.contentHash) params.set('content_hash', opts.contentHash)
  const qs = params.toString()
  const res = await fetch(`${API_BASE}/evidence${qs ? `?${qs}` : ''}`)
  if (!res.ok) throw new Error(`evidence list failed: ${res.status}`)
  return (await res.json()) as EvidenceUpload[]
}

export async function getEvidenceVerification(id: string): Promise<EvidenceVerification> {
  const res = await fetch(`${API_BASE}/evidence/${encodeURIComponent(id)}/verification`)
  if (!res.ok) throw new Error(`evidence verification failed: ${res.status}`)
  return (await res.json()) as EvidenceVerification
}

function sha256Hex(bytes: BufferSource): Promise<string> {
  return crypto.subtle.digest('SHA-256', bytes).then((digest) =>
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''),
  )
}

/**
 * Upload one file as verification media, optionally linked to a parcel.
 * `signMessage` is the connected wallet's Ed25519 message signer; the
 * multipart body is assembled here (not via FormData) so its exact bytes
 * can be hashed and signed for the SignedRequest protocol.
 */
export async function uploadEvidence(
  file: File,
  opts: {
    parcelId?: string
    wallet: string
    signMessage: (message: Uint8Array) => Promise<Uint8Array>
  },
): Promise<EvidenceUploadResult> {
  const randomBytes = new Uint8Array(12)
  crypto.getRandomValues(randomBytes)
  const boundarySuffix = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const boundary = `----TerraUpload${boundarySuffix}`
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []

  const pushPart = (header: string, body: Uint8Array | string) => {
    parts.push(enc.encode(`--${boundary}\r\n${header}\r\n`))
    parts.push(typeof body === 'string' ? enc.encode(body) : body)
    parts.push(enc.encode('\r\n'))
  }

  const safeFilename = file.name.replace(/["\r\n]/g, '')
  const safeContentType = (file.type || 'application/octet-stream').replace(/[\r\n]/g, '')
  pushPart(
    `Content-Disposition: form-data; name="file"; filename="${safeFilename}"\r\nContent-Type: ${safeContentType}`,
    new Uint8Array(await file.arrayBuffer()),
  )
  if (opts.parcelId) {
    pushPart('Content-Disposition: form-data; name="parcel_id"', opts.parcelId)
  }
  parts.push(enc.encode(`--${boundary}--\r\n`))

  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const part of parts) {
    body.set(part, offset)
    offset += part.length
  }

  const bodyHash = await sha256Hex(body)
  const timestamp = Math.floor(Date.now() / 1000)
  const payload = `POST\n${canonicalSignedPath('/evidence/upload')}\n${bodyHash}\n${timestamp}`
  const signature = await opts.signMessage(enc.encode(payload))
  const signatureBase64 = btoa(String.fromCharCode(...signature))

  const res = await fetch(`${API_BASE}/evidence/upload`, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      Authorization: `Signature ${signatureBase64}`,
      'x-timestamp': String(timestamp),
      'x-body-hash': bodyHash,
      'x-wallet': opts.wallet,
    },
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const err = await res.json()
      detail = err?.error ?? err?.message ?? detail
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`upload failed (${res.status}): ${detail}`)
  }
  return (await res.json()) as EvidenceUploadResult
}
