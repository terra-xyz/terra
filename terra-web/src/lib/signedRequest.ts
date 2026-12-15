import { API_BASE } from './constants'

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
  return new URL(`${base}${suffix}`, 'http://terra.invalid').pathname
}
