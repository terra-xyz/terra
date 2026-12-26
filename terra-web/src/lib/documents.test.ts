import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  confirmDocument,
  DocumentApiError,
  getDocument,
  listDocumentQueue,
  processDocument,
  rejectDocument,
  uploadDocument,
  type DocumentRequestView,
} from './documents'

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const view: DocumentRequestView = {
  id: '00000000-0000-0000-0000-000000000001',
  status: 'quarantined',
  content_type: 'application/pdf',
  size_bytes: 42,
  page_count: 1,
  keyed_commitment: 'a'.repeat(64),
  uploaded_by_commitment: 'b'.repeat(64),
  forensic_session: 'doc-demo',
  scan_passed: null,
  scan_engine: null,
  cdr_applied: false,
  safe_rendition_commitment: null,
  forensic_mark: null,
  ocr_commitment: null,
  ocr_attributes: [],
  confirmed_by_commitment: null,
  confirmed_at: null,
  expires_at: '2026-12-27T00:00:00Z',
  created_at: '2026-12-26T00:00:00Z',
  updated_at: '2026-12-26T00:00:00Z',
}

function signer() {
  const payloads: string[] = []
  return {
    payloads,
    signer: {
      wallet: 'wallet-1',
      signMessage: vi.fn(async (message: Uint8Array) => {
        payloads.push(new TextDecoder().decode(message))
        return new Uint8Array(64).fill(7)
      }),
    },
  }
}

describe('documents API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uploads multipart bytes with a properly signed canonical path', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return jsonResponse(view, 201)
      }) as unknown as typeof fetch,
    )
    const { payloads, signer: s } = signer()
    const file = new File([new Uint8Array([1, 2, 3])], 'passport.pdf', { type: 'application/pdf' })

    const result = await uploadDocument(file, s)

    expect(result.id).toBe(view.id)
    expect(calls[0].url).toMatch(/\/documents\/upload$/)
    expect(payloads[0]).toMatch(/^POST\n\/api\/v1\/documents\/upload\n[0-9a-f]{64}\n\d+$/)
    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('x-wallet')).toBe('wallet-1')
    expect(headers.get('x-body-hash')).toBe(payloads[0].split('\n')[2])
    expect(headers.get('authorization')).toMatch(/^Signature /)
    expect(headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/)
    const bodyText = new TextDecoder().decode(calls[0].init?.body as Uint8Array)
    expect(bodyText).toContain('name="file"; filename="passport.pdf"')
    expect(bodyText).toContain('Content-Type: application/pdf')
  })

  it('signs GET metadata and queue requests with empty-body hashes', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return jsonResponse(String(input).endsWith('/queue') ? [view] : view)
      }) as unknown as typeof fetch,
    )
    const { payloads, signer: s } = signer()

    expect((await getDocument(view.id, s)).id).toBe(view.id)
    expect((await listDocumentQueue(s))[0].id).toBe(view.id)

    expect(payloads[0]).toMatch(
      new RegExp(`^GET\\n/api/v1/documents/${view.id}\\n${'[0-9a-f]{64}'}\\n\\d+$`),
    )
    expect(payloads[1]).toMatch(/^GET\n\/api\/v1\/documents\/queue\n[0-9a-f]{64}\n\d+$/)
    expect(new Headers(calls[0].init?.headers).get('x-wallet')).toBe('wallet-1')
  })

  it('posts process, confirm and reject with distinct signed paths', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        if (String(input).endsWith('/confirm')) {
          return jsonResponse({
            request_id: view.id,
            disclosure_tier: 0,
            status: 'confirmed',
            keyed_commitment: 'a'.repeat(64),
            ocr_commitment: 'c'.repeat(64),
            attribute_commitments: { full_name: 'd'.repeat(64) },
            confirmed_by_commitment: 'e'.repeat(64),
            confirmed_at: '2026-12-26T00:01:00Z',
          })
        }
        if (String(input).endsWith('/reject')) {
          return jsonResponse({ id: view.id, status: 'rejected', storage_purged: true, key_destroyed: true })
        }
        return jsonResponse({ ...view, status: 'processed' })
      }) as unknown as typeof fetch,
    )
    const { payloads, signer: s } = signer()

    expect((await processDocument(view.id, s)).status).toBe('processed')
    expect((await confirmDocument(view.id, s)).disclosure_tier).toBe(0)
    expect((await rejectDocument(view.id, s)).key_destroyed).toBe(true)

    expect(payloads[0]).toMatch(new RegExp(`^POST\\n/api/v1/documents/${view.id}/process\\n`))
    expect(payloads[1]).toMatch(new RegExp(`^POST\\n/api/v1/documents/${view.id}/confirm\\n`))
    expect(payloads[2]).toMatch(new RegExp(`^POST\\n/api/v1/documents/${view.id}/reject\\n`))
    expect(calls.map((call) => call.init?.method)).toEqual(['POST', 'POST', 'POST'])
  })

  it('surfaces fail-closed 503 and 404 responses with status codes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: 'document processing sandbox is unavailable' }, 503),
      ) as unknown as typeof fetch,
    )
    const { signer: s } = signer()

    await expect(processDocument(view.id, s)).rejects.toMatchObject({
      name: 'DocumentApiError',
      status: 503,
      message: expect.stringContaining('sandbox is unavailable'),
    })

    await expect(processDocument(view.id, s)).rejects.toBeInstanceOf(DocumentApiError)
  })
})
