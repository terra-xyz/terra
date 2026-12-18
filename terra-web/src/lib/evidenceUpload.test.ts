import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isPdfOrImage,
  resolveEvidenceUrl,
  sha256Hex,
  uploadEvidenceBlob,
  verifyEvidenceHash,
} from './evidenceUpload'

function makeFile(name: string, content: string, type: string): File {
  return new File([content], name, { type })
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('evidence upload adapters', () => {
  it('hashes bytes and validates PDF/image file types', async () => {
    // sha256("abc")
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(isPdfOrImage({ type: 'application/pdf', name: 'deed.pdf' })).toBe(true)
    expect(isPdfOrImage({ type: 'image/png', name: 'photo.bin' })).toBe(true)
    expect(isPdfOrImage({ type: 'text/plain', name: 'notes.txt' })).toBe(false)
  })

  it('keeps local previews explicitly non-public and re-checks locally held bytes', async () => {
    const file = makeFile('evidence.png', 'local-preview-bytes', 'image/png')
    const uploaded = await uploadEvidenceBlob(file)
    expect(uploaded.provider).toBe('local-preview')
    expect(uploaded.public).toBe(false)
    expect(uploaded.notice).toMatch(/No IPFS\/Arweave upload endpoint is configured/)
    expect(uploaded.storageReference).toBe(`local://sha256:${uploaded.sha256Hex}`)
    expect(uploaded.url).toBeTruthy()
    expect(resolveEvidenceUrl(uploaded.storageReference)).toBe(uploaded.url)

    const ok = await verifyEvidenceHash(uploaded.storageReference, uploaded.sha256Hex)
    expect(ok.ok).toBe(true)
    const bad = await verifyEvidenceHash(uploaded.storageReference, '0'.repeat(64))
    expect(bad.ok).toBe(false)
    expect(bad.message).toMatch(/mismatch/i)
  })

  it('uploads to Kubo-compatible IPFS and verifies through the gateway', async () => {
    vi.stubEnv('VITE_IPFS_API_URL', 'http://ipfs.test:5001')
    vi.stubEnv('VITE_IPFS_GATEWAY', 'http://gateway.test/ipfs-root/')
    const bytes = new TextEncoder().encode('ipfs-artifact')
    const hash = await sha256Hex(bytes)
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'http://ipfs.test:5001/api/v0/add?pin=true') {
        expect(init?.method).toBe('POST')
        expect(init?.body).toBeInstanceOf(FormData)
        return new Response(JSON.stringify({ Hash: 'bafyclaimevidence' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === 'http://gateway.test/ipfs-root/ipfs/bafyclaimevidence') {
        return new Response(bytes, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const uploaded = await uploadEvidenceBlob(makeFile('photo.png', 'ipfs-artifact', 'image/png'))
    expect(uploaded.provider).toBe('ipfs')
    expect(uploaded.public).toBe(true)
    expect(uploaded.storageReference).toBe('ipfs://bafyclaimevidence')
    expect(uploaded.url).toBe('http://gateway.test/ipfs-root/ipfs/bafyclaimevidence')
    expect(resolveEvidenceUrl(uploaded.storageReference)).toBe(uploaded.url)
    expect(uploaded.sha256Hex).toBe(hash)

    const checked = await verifyEvidenceHash(uploaded.storageReference, hash)
    expect(checked.ok).toBe(true)
    expect(checked.fetchedHash).toBe(hash)
  })

  it('surfaces IPFS upload errors and missing CIDs', async () => {
    vi.stubEnv('VITE_IPFS_API_URL', 'http://ipfs.test/api/v0/add')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('boom', { status: 503 })),
    )
    await expect(uploadEvidenceBlob(makeFile('a.png', 'x', 'image/png'))).rejects.toThrow(
      /IPFS upload failed \(503\)/,
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
    )
    await expect(uploadEvidenceBlob(makeFile('a.png', 'x', 'image/png'))).rejects.toThrow(/no CID/)
  })

  it('uploads raw bytes to an Arweave endpoint and resolves ar:// URLs', async () => {
    vi.stubEnv('VITE_ARWEAVE_UPLOAD_URL', 'http://arweave.test/tx')
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe('POST')
      expect(init?.body).toBeInstanceOf(Uint8Array)
      return new Response(JSON.stringify({ id: 'ar-tx-123' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const uploaded = await uploadEvidenceBlob(makeFile('doc.pdf', 'arweave-bytes', 'application/pdf'))
    expect(uploaded.provider).toBe('arweave')
    expect(uploaded.public).toBe(true)
    expect(uploaded.storageReference).toBe('ar://ar-tx-123')
    expect(uploaded.url).toBe('https://arweave.net/ar-tx-123')
    expect(resolveEvidenceUrl('ar://ar-tx-123')).toBe('https://arweave.net/ar-tx-123')
  })

  it('uses the generic configured upload endpoint and preserves returned references', async () => {
    vi.stubEnv('VITE_EVIDENCE_UPLOAD_URL', 'http://upload.test/evidence')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            storage_ref: 'ipfs://bafygeneric',
            url: 'http://cdn.test/bafygeneric',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )
    vi.stubEnv('VITE_IPFS_GATEWAY', 'http://gateway.test')
    const uploaded = await uploadEvidenceBlob(makeFile('evidence.png', 'generic-bytes', 'image/png'))
    expect(uploaded.provider).toBe('configured')
    expect(uploaded.public).toBe(true)
    expect(uploaded.storageReference).toBe('ipfs://bafygeneric')
    expect(uploaded.url).toBe('http://cdn.test/bafygeneric')
    expect(resolveEvidenceUrl('ipfs://bafygeneric')).toBe('http://gateway.test/ipfs/bafygeneric')
  })

  it('reports fetch failures during remote hash re-check', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })))
    const result = await verifyEvidenceHash('ipfs://missing', 'a'.repeat(64))
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/Fetch failed \(404\)/)
    expect(await verifyEvidenceHash('local://sha256:unknown', 'a'.repeat(64))).toMatchObject({
      ok: false,
      fetchedHash: null,
    })
  })

  it('rejects unsafe URL schemes and malformed storage references', async () => {
    expect(resolveEvidenceUrl('javascript:alert(1)')).toBeNull()
    expect(resolveEvidenceUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(resolveEvidenceUrl('//evil.example/payload')).toBeNull()
    expect(resolveEvidenceUrl('ipfs://../secret')).toBeNull()
    expect(resolveEvidenceUrl('ar://../../etc/passwd')).toBeNull()

    vi.stubEnv('VITE_EVIDENCE_UPLOAD_URL', 'http://upload.test/evidence')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ url: 'javascript:alert(1)' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )
    await expect(uploadEvidenceBlob(makeFile('x.png', 'bytes', 'image/png'))).rejects.toThrow(
      /unsafe or invalid URL/i,
    )
  })
})
