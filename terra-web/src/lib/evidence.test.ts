import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  evidenceFileUrl,
  getEvidenceVerification,
  listEvidence,
  uploadEvidence,
  type EvidenceUpload,
} from './evidence'

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const upload: EvidenceUpload = {
  id: 'ev-1',
  content_hash: 'a'.repeat(64),
  storage_ref: '2026/12/15/file.png',
  storage_backend: 'local',
  filename: 'file.png',
  content_type: 'image/png',
  size_bytes: 123,
  uploaded_by: 'wallet-1',
  parcel_id: 'parcel-1',
  created_at: '2026-12-15T00:00:00Z',
  quarantined: false,
  quarantine_reason: null,
  verified: true,
  verification_status: 'verified',
  verified_replica_count: 2,
}

describe('evidence client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('builds file URLs and lists filtered evidence with verification fields', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input))
        return jsonResponse([upload])
      }) as unknown as typeof fetch,
    )

    expect(evidenceFileUrl('ev-1')).toMatch(/\/evidence\/ev-1\/file$/)
    const rows = await listEvidence({ parcelId: 'parcel-1', contentHash: 'a'.repeat(64) })
    expect(calls[0]).toContain('/evidence?parcel_id=parcel-1&content_hash=')
    expect(rows[0].verification_status).toBe('verified')
    expect(rows[0].verified_replica_count).toBe(2)
  })

  it('reads the derived verification report', async () => {
    const report = {
      evidence_id: 'ev-1',
      content_hash: 'a'.repeat(64),
      status: 'verified',
      verified: true,
      quarantined: false,
      quarantine_reason: null,
      required_provider_classes: 2,
      verified_provider_class_count: 2,
      verified_replica_count: 2,
      verified_provider_classes: ['ipfs', 'object_storage'],
      proof_freshness_hours: 24,
      replicas: [],
    }
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input))
        return jsonResponse(report)
      }) as unknown as typeof fetch,
    )

    const result = await getEvidenceVerification('ev-1')
    expect(calls[0]).toMatch(/\/evidence\/ev-1\/verification$/)
    expect(result.verified).toBe(true)
    expect(result.verified_provider_classes).toEqual(['ipfs', 'object_storage'])
  })

  it('uploads with a canonical signed path and hashes the multipart body', async () => {
    const payloads: string[] = []
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return jsonResponse({
          id: 'ev-1',
          content_hash: 'a'.repeat(64),
          storage_ref: 'ref',
          filename: 'photo.png',
          content_type: 'image/png',
          size_bytes: 4,
          parcel_id: null,
        }, 201)
      }) as unknown as typeof fetch,
    )
    const signMessage = vi.fn(async (message: Uint8Array) => {
      payloads.push(new TextDecoder().decode(message))
      return new Uint8Array(64).fill(3)
    })
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'photo.png', { type: 'image/png' })

    const result = await uploadEvidence(file, {
      wallet: 'wallet-1',
      signMessage,
    })

    expect(result.id).toBe('ev-1')
    expect(calls[0].url).toMatch(/\/evidence\/upload$/)
    expect(payloads[0]).toMatch(/^POST\n\/api\/v1\/evidence\/upload\n[0-9a-f]{64}\n\d+$/)
    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('x-wallet')).toBe('wallet-1')
    expect(headers.get('x-body-hash')).toBe(payloads[0].split('\n')[2])
    expect(headers.get('authorization')).toMatch(/^Signature /)
  })
})
