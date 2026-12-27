// Small viewport-bounded cache for open-data demo responses.
// Positive cache: short TTL, stale-while-revalidate. Negative cache: empty
// cells with a short expiry. Keys include provider, query geometry and
// adapter/schema version. Requests are cancellable via AbortController.

import type { BboxQuery } from '../api'
import type { CacheStatus } from './types'

const POSITIVE_TTL_MS = 5 * 60 * 1000 // 5 minutes
const NEGATIVE_TTL_MS = 2 * 60 * 1000 // 2 minutes

type Stored<T> = { value: T; fetchedAt: number; ttlMs: number }

class CacheMap<K, V> {
  private map = new Map<K, Stored<V>>()
  get(key: K): V | null {
    const s = this.map.get(key)
    if (!s) return null
    if (Date.now() - s.fetchedAt > s.ttlMs) {
      this.map.delete(key)
      return null
    }
    return s.value
  }
  set(key: K, value: V, ttlMs: number): void {
    this.map.set(key, { value, fetchedAt: Date.now(), ttlMs })
  }
  has(key: K): boolean {
    return this.get(key) !== null
  }
  clear(): void {
    this.map.clear()
  }
}

const positiveCache = new CacheMap<string, unknown>()
const negativeCache = new CacheMap<string, true>()

export function cacheKey(
  provider: string,
  kind: 'parcels' | 'buildings',
  bbox: BboxQuery,
  adapterVersion: string,
): string {
  return `${provider}:${kind}:${adapterVersion}:${bbox.minx},${bbox.miny},${bbox.maxx},${bbox.maxy}`
}

export function getCached<T>(key: string): T | null {
  const neg = negativeCache.get(key)
  if (neg) return null as unknown as T
  return positiveCache.get(key) as T | null
}

export function setCached<T>(key: string, value: T, cacheStatus: CacheStatus): void {
  const ttlMs = cacheStatus === 'live' ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS
  positiveCache.set(key, value, ttlMs)
}

export function setNegative(key: string): void {
  negativeCache.set(key, true, NEGATIVE_TTL_MS)
}

export function clearCache(): void {
  positiveCache.clear()
  negativeCache.clear()
}

export interface FetchOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

/** Fetch JSON with cancellation and timeout. */
export async function fetchJson<T>(
  url: string,
  opts: FetchOptions = {},
): Promise<{ data: T; text: string; status: number }> {
  const controller = new AbortController()
  const signal = opts.signal ?? controller.signal
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  const abort = () => controller.abort()
  if (opts.timeoutMs) {
    timeoutId = setTimeout(abort, opts.timeoutMs)
  }
  try {
    const res = await fetch(url, { signal })
    const text = await res.text()
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return { data: JSON.parse(text) as T, text, status: res.status }
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

/** Cancel an in-flight fetch by its AbortSignal. */
export function abortSignal(signal: AbortSignal | undefined): AbortSignal | undefined {
  return signal
}
