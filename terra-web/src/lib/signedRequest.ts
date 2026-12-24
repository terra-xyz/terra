import { API_BASE } from './constants'

export type MessageSigner = (message: Uint8Array) => Promise<Uint8Array>

export interface WalletRequestSigner {
  wallet: string
  signMessage: MessageSigner
}

/**
 * Canonical path signed by the API SignedRequest protocol.
 *
 * The backend verifies `METHOD\n/api/v1/...\nbody_hash\ntimestamp` with a
 * pathname only. `API_BASE` may be relative (`/api/v1`) or absolute
 * (`https://host/api/v1`), so signing must strip any origin before building
 * the payload.
 */
export function canonicalSignedPath(path: string): string {
  const base = API_BASE.replace(/\/+$/, '')
  const suffix = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${base}${suffix}`, 'http://terra.invalid')
  // Bind the query string into the signature too: the backend verifies
  // `METHOD\nPATH?QUERY\nbody_hash\ntimestamp` so a signed request cannot be
  // replayed against different query parameters.
  return `${url.pathname}${url.search}`
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

/**
 * Build Ed25519 request-signature headers matching `terra-core/api/src/auth.rs`
 * and `server/auth.ts`.
 */
export async function buildSignedHeaders(
  method: string,
  path: string,
  body: string,
  signMessage: MessageSigner,
  wallet?: string,
): Promise<Record<string, string>> {
  const enc = new TextEncoder()
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(body))
  const bodyHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const timestamp = Math.floor(Date.now() / 1000)
  const payload = `${method.toUpperCase()}\n${canonicalSignedPath(path)}\n${bodyHash}\n${timestamp}`
  const signature = await signMessage(enc.encode(payload))

  const headers: Record<string, string> = {
    Authorization: `Signature ${bytesToBase64(signature)}`,
    'x-timestamp': String(timestamp),
    'x-body-hash': bodyHash,
  }
  if (wallet) {
    headers['x-wallet'] = wallet
  }
  return headers
}
