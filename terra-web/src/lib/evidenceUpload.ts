// Browser-side evidence hashing + upload adapter for the Claims Board.
//
// SHA-256 is always computed in the browser over the exact artifact bytes.
// Public storage is provider-configured with environment values:
//   VITE_IPFS_API_URL          Kubo-compatible /api/v0/add endpoint (pin=true)
//   VITE_IPFS_GATEWAY          optional http gateway (default https://ipfs.io)
//   VITE_ARWEAVE_UPLOAD_URL    endpoint accepting raw bytes and returning { id }
//   VITE_EVIDENCE_UPLOAD_URL   generic multipart upload endpoint returning
//                              { storage_ref | url, url? }
// Without a configured provider the file stays in this browser as an explicit
// local preview (marked as not publicly resolvable), never presented as IPFS
// or Arweave.

export type EvidenceStorageProvider = 'ipfs' | 'arweave' | 'configured' | 'local-preview'

export interface UploadedEvidence {
  fileName: string
  contentType: string
  sizeBytes: number
  sha256Hex: string
  storageReference: string
  url: string
  provider: EvidenceStorageProvider
  public: boolean
  notice: string | null
}

export interface EvidenceHashCheck {
  ok: boolean
  fetchedHash: string | null
  message: string
}

const localBlobs = new Map<string, { bytes: Uint8Array; type: string; url: string }>()

function envValue(key: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[key]
  return typeof value === 'string' ? value.trim() : ''
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function sha256Bytes(input: BufferSource | Uint8Array): Promise<Uint8Array> {
  const source = input instanceof Uint8Array ? input : new Uint8Array(input as ArrayBuffer)
  const digest = await crypto.subtle.digest('SHA-256', source as BufferSource)
  return new Uint8Array(digest)
}

export async function sha256Hex(input: BufferSource | Uint8Array): Promise<string> {
  return toHex(await sha256Bytes(input))
}

export function isPdfOrImage(file: Pick<File, 'type' | 'name'>): boolean {
  if (file.type === 'application/pdf') return true
  if (file.type.startsWith('image/')) return true
  return /\.(pdf|png|jpe?g|webp|gif|heic|tiff?)$/i.test(file.name)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const SAFE_IPFS_CID_RE = /^[A-Za-z0-9]+(?:\/[A-Za-z0-9._-]+)*$/
const SAFE_ARWEAVE_ID_RE = /^[A-Za-z0-9_-]{1,100}$/

function safeHttpUrl(value: string): string | null {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

export function resolveEvidenceUrl(storageReference: string): string | null {
  const ref = storageReference.trim()
  if (!ref) return null
  if (ref.startsWith('ipfs://')) {
    const cid = ref.slice('ipfs://'.length)
    if (!cid || !SAFE_IPFS_CID_RE.test(cid) || cid.includes('..')) return null
    const gateway = (envValue('VITE_IPFS_GATEWAY') || 'https://ipfs.io').replace(/\/+$/, '')
    return safeHttpUrl(`${gateway}/ipfs/${cid}`)
  }
  if (ref.startsWith('ar://')) {
    const id = ref.slice('ar://'.length)
    if (!SAFE_ARWEAVE_ID_RE.test(id)) return null
    return `https://arweave.net/${id}`
  }
  if (ref.startsWith('local://')) return localBlobs.get(ref)?.url ?? null
  if (/^https?:\/\//i.test(ref)) return safeHttpUrl(ref)
  if (ref.startsWith('/') && !ref.startsWith('//')) return `${window.location.origin}${ref}`
  return null
}

async function uploadToIpfs(bytes: Uint8Array, file: File): Promise<{ storageReference: string; url: string }> {
  const base = envValue('VITE_IPFS_API_URL').replace(/\/+$/, '')
  if (!base) throw new Error('IPFS upload endpoint is not configured.')
  const endpoint = /\/api\/v0\/add$/.test(base) ? `${base}?pin=true` : `${base}/api/v0/add?pin=true`
  const form = new FormData()
  form.append('file', new File([bytes as BlobPart], file.name, { type: file.type || 'application/octet-stream' }))
  const res = await fetch(endpoint, { method: 'POST', body: form })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`IPFS upload failed (${res.status})${detail ? `: ${detail.slice(0, 180)}` : ''}`)
  }
  const body = (await res.json()) as { Hash?: string; hash?: string; cid?: string }
  const cid = (body.Hash ?? body.hash ?? body.cid ?? '').trim()
  if (!cid) throw new Error('IPFS endpoint returned no CID.')
  if (!SAFE_IPFS_CID_RE.test(cid) || cid.includes('..')) {
    throw new Error('IPFS endpoint returned an invalid CID.')
  }
  const gateway = (envValue('VITE_IPFS_GATEWAY') || 'https://ipfs.io').replace(/\/+$/, '')
  const url = safeHttpUrl(`${gateway}/ipfs/${cid}`)
  if (!url) throw new Error('IPFS gateway URL must use http or https.')
  return {
    storageReference: `ipfs://${cid}`,
    url,
  }
}

async function uploadToArweave(bytes: Uint8Array, file: File): Promise<{ storageReference: string; url: string }> {
  const endpoint = envValue('VITE_ARWEAVE_UPLOAD_URL')
  if (!endpoint) throw new Error('Arweave upload endpoint is not configured.')
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: bytes as BodyInit,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`Arweave upload failed (${res.status})${detail ? `: ${detail.slice(0, 180)}` : ''}`)
  }
  const text = await res.text()
  let id = text.trim()
  try {
    const json = JSON.parse(text) as { id?: string; tx_id?: string }
    id = json.id ?? json.tx_id ?? id
  } catch {
    /* plain-text transaction id */
  }
  if (!SAFE_ARWEAVE_ID_RE.test(id)) throw new Error('Arweave endpoint returned an invalid transaction id.')
  return {
    storageReference: `ar://${id}`,
    url: `https://arweave.net/${id}`,
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function uploadToConfiguredEndpoint(
  bytes: Uint8Array,
  file: File,
): Promise<{ storageReference: string; url: string }> {
  const endpoint = envValue('VITE_EVIDENCE_UPLOAD_URL')
  if (!endpoint) throw new Error('Generic evidence upload endpoint is not configured.')
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: file.name,
      contentType: file.type || 'application/octet-stream',
      dataBase64: bytesToBase64(bytes),
    }),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`Evidence upload failed (${res.status})${detail ? `: ${detail.slice(0, 180)}` : ''}`)
  }
  const body = (await res.json()) as { storage_ref?: string; storageReference?: string; url?: string; cid?: string }
  const ref = (body.storageReference ?? body.storage_ref ?? (body.url ? body.url : body.cid ? `ipfs://${body.cid}` : '')).trim()
  if (!ref) throw new Error('Upload endpoint returned no storage reference.')
  const validatedUrl = body.url ? safeHttpUrl(body.url) : null
  const url = validatedUrl ?? resolveEvidenceUrl(ref)
  if (!url) throw new Error('Upload endpoint returned an unsafe or invalid URL.')
  return { storageReference: ref, url }
}

export async function uploadEvidenceBlob(file: File): Promise<UploadedEvidence> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const sha256HexValue = await sha256Hex(bytes)
  const base = {
    fileName: file.name,
    contentType: file.type || 'application/octet-stream',
    sizeBytes: bytes.length,
    sha256Hex: sha256HexValue,
  }
  const ipfsConfigured = Boolean(envValue('VITE_IPFS_API_URL'))
  const arConfigured = Boolean(envValue('VITE_ARWEAVE_UPLOAD_URL'))
  const genericConfigured = Boolean(envValue('VITE_EVIDENCE_UPLOAD_URL'))
  if (ipfsConfigured) {
    const uploaded = await uploadToIpfs(bytes, file)
    return {
      ...base,
      ...uploaded,
      provider: 'ipfs',
      public: true,
      notice: null,
    }
  }
  if (arConfigured) {
    const uploaded = await uploadToArweave(bytes, file)
    return {
      ...base,
      ...uploaded,
      provider: 'arweave',
      public: true,
      notice: null,
    }
  }
  if (genericConfigured) {
    const uploaded = await uploadToConfiguredEndpoint(bytes, file)
    return {
      ...base,
      ...uploaded,
      provider: 'configured',
      public: /^https?:\/\//i.test(uploaded.url),
      notice: null,
    }
  }
  const storageReference = `local://sha256:${sha256HexValue}`
  const url = URL.createObjectURL(file)
  localBlobs.set(storageReference, { bytes, type: base.contentType, url })
  return {
    ...base,
    storageReference,
    url,
    provider: 'local-preview',
    public: false,
    notice:
      'No IPFS/Arweave upload endpoint is configured (VITE_IPFS_API_URL, VITE_ARWEAVE_UPLOAD_URL or VITE_EVIDENCE_UPLOAD_URL). The blob is kept only in this browser preview; the SHA-256 and preview URL can still be anchored on devnet.',
  }
}

export async function verifyEvidenceHash(
  storageReference: string,
  expectedHex: string,
): Promise<EvidenceHashCheck> {
  const expected = expectedHex.toLowerCase()
  const local = localBlobs.get(storageReference.trim())
  if (local) {
    const fetched = await sha256Hex(local.bytes)
    return {
      ok: fetched === expected,
      fetchedHash: fetched,
      message: fetched === expected ? 'Hash matches the stored bytes.' : 'Hash mismatch.',
    }
  }
  const url = resolveEvidenceUrl(storageReference)
  if (!url) {
    return { ok: false, fetchedHash: null, message: 'No resolvable URL for this storage reference.' }
  }
  try {
    const res = await fetch(url)
    if (!res.ok) return { ok: false, fetchedHash: null, message: `Fetch failed (${res.status}).` }
    const bytes = new Uint8Array(await res.arrayBuffer())
    const fetched = await sha256Hex(bytes)
    return {
      ok: fetched === expected,
      fetchedHash: fetched,
      message: fetched === expected ? 'Hash matches the fetched artifact.' : 'Hash mismatch: artifact changed.',
    }
  } catch (err) {
    return {
      ok: false,
      fetchedHash: null,
      message: `Could not fetch artifact (${err instanceof Error ? err.message : 'network/CORS error'}).`,
    }
  }
}
