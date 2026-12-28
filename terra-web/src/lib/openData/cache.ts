// Small viewport-bounded cache for open-data demo responses.
//
// - Positive cache: short fresh TTL, then a stale-while-revalidate window.
// - Negative cache: empty cells cached briefly so repeated camera moves do not
//   hammer the provider for an empty viewport.
// - Keys include provider, kind, query geometry and adapter/schema version.
// - Fetching supports cancellation, real timeouts, retry/backoff on transient
//   failures (429 / 5xx / network), and per-provider concurrency limits.

import type { BboxQuery } from '../api'
import type { CacheStatus, OpenDataSourceResult } from './types'

export const POSITIVE_TTL_MS = 5 * 60 * 1000 // 5 minutes fresh
export const POSITIVE_STALE_TTL_MS = 30 * 60 * 1000 // serve stale while revalidating
export const NEGATIVE_TTL_MS = 2 * 60 * 1000 // 2 minutes for empty cells

interface CacheEntry<T> {
  value: T
  fetchedAt: number
  kind: 'positive' | 'negative'
}

const cache = new Map<string, CacheEntry<unknown>>()
const revalidating = new Set<string>()

export type CacheHit = 'fresh' | 'stale' | 'negative' | 'live'

export interface CacheState<T> {
  value: T
  fetchedAt: number
  ageMs: number
  kind: 'positive' | 'negative'
  stale: boolean
}

export function cacheKey(
  provider: string,
  kind: 'parcels' | 'buildings',
  bbox: BboxQuery,
  adapterVersion: string,
): string {
  // Normalise coordinates to 6 decimals (≈11 cm) so equivalent viewport
  // queries share cache entries without conflating distinct AOIs.
  const n = (v: number) => Number(v.toFixed(6))
  return `${provider}:${kind}:${adapterVersion}:${n(bbox.minx)},${n(bbox.miny)},${n(bbox.maxx)},${n(bbox.maxy)}`
}

export function getCacheState<T>(key: string): CacheState<T> | null {
  const entry = cache.get(key)
  if (!entry) return null
  const ageMs = Date.now() - entry.fetchedAt
  if (entry.kind === 'negative') {
    if (ageMs > NEGATIVE_TTL_MS) {
      cache.delete(key)
      return null
    }
    return {
      value: entry.value as T,
      fetchedAt: entry.fetchedAt,
      ageMs,
      kind: 'negative',
      stale: false,
    }
  }
  if (ageMs > POSITIVE_STALE_TTL_MS) {
    cache.delete(key)
    return null
  }
  return {
    value: entry.value as T,
    fetchedAt: entry.fetchedAt,
    ageMs,
    kind: 'positive',
    stale: ageMs > POSITIVE_TTL_MS,
  }
}

/** Fresh positive cache value only (legacy helper; returns null for stale/negative). */
export function getCached<T>(key: string): T | null {
  const state = getCacheState<T>(key)
  if (!state || state.kind !== 'positive' || state.stale) return null
  return state.value
}

export function setCached<T>(key: string, value: T): void {
  cache.set(key, { value, fetchedAt: Date.now(), kind: 'positive' })
}

export function setNegative<T>(key: string, value?: T): void {
  cache.set(key, {
    value: value as unknown,
    fetchedAt: Date.now(),
    kind: 'negative',
  })
}

export function clearCache(): void {
  cache.clear()
  revalidating.clear()
}

export interface FetchOptions {
  signal?: AbortSignal
  timeoutMs?: number
  /** Additional fetch attempts after the first failure (429/5xx/network/timeout). */
  retries?: number
  /** Base delay for exponential backoff; respects Retry-After when present. */
  retryBaseMs?: number
  /** Additional fetch options (method, headers, body). `signal` is managed here. */
  init?: Omit<RequestInit, 'signal'>
}

export class HttpError extends Error {
  status: number
  retryAfterMs?: number
  constructor(status: number, message: string, retryAfterMs?: number) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

export class TimeoutError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause ? { cause } : undefined)
    this.name = 'TimeoutError'
  }
}

function abortError(): Error {
  try {
    return new DOMException('Aborted', 'AbortError')
  } catch {
    return new Error('Aborted')
  }
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || /aborted|cancelled/i.test(err.message))
  )
}

function retryAfterMs(res: Response): number | undefined {
  const raw = res.headers?.get?.('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const date = Date.parse(raw)
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  return undefined
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function fetchOnce<T>(url: string, opts: FetchOptions): Promise<{ data: T; text: string; status: number }> {
  const controller = new AbortController()
  const external = opts.signal
  let timedOut = false
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  const onExternalAbort = () => controller.abort()
  if (external) {
    if (external.aborted) controller.abort()
    else external.addEventListener('abort', onExternalAbort, { once: true })
  }
  if (opts.timeoutMs && opts.timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, opts.timeoutMs)
  }
  try {
    if (external?.aborted) throw abortError()
    // Do not send a cross-origin Referer to public open-data providers:
    // Overpass rejects browser requests carrying a cross-site Referer (406).
    const res = await fetch(url, {
      referrerPolicy: 'no-referrer',
      ...opts.init,
      signal: controller.signal,
    })
    const text = await res.text()
    if (timedOut) {
      throw new TimeoutError(`Request timed out after ${opts.timeoutMs} ms`)
    }
    if (external?.aborted) throw abortError()
    if (!res.ok) {
      throw new HttpError(res.status, `HTTP ${res.status}`, retryAfterMs(res))
    }
    return { data: JSON.parse(text) as T, text, status: res.status }
  } catch (err) {
    if (timedOut) {
      throw new TimeoutError(`Request timed out after ${opts.timeoutMs} ms`, err)
    }
    if (external?.aborted) throw abortError()
    throw err
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
    external?.removeEventListener('abort', onExternalAbort)
  }
}

function isRetryable(err: unknown): boolean {
  if (err instanceof HttpError) return err.status === 429 || err.status >= 500
  if (err instanceof TimeoutError) return true
  if (isAbortError(err)) return false
  // Network failure (fetch TypeError, DNS, reset) — retryable.
  return err instanceof Error
}

/** Fetch JSON with cancellation, a real timeout, and optional retry/backoff. */
export async function fetchJson<T>(
  url: string,
  opts: FetchOptions = {},
): Promise<{ data: T; text: string; status: number }> {
  const retries = Math.max(0, opts.retries ?? 0)
  const baseDelay = Math.max(0, opts.retryBaseMs ?? 400)
  let lastError: unknown = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fetchOnce<T>(url, opts)
    } catch (err) {
      lastError = err
      if (opts.signal?.aborted) throw abortError()
      if (isAbortError(err)) throw err
      if (attempt >= retries || !isRetryable(err)) throw err
      const delay =
        err instanceof HttpError && err.retryAfterMs !== undefined
          ? Math.min(err.retryAfterMs, 10_000)
          : baseDelay * 2 ** attempt
      await sleep(delay, opts.signal)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed')
}

// ---- Per-provider concurrency limits ---------------------------------------

const DEFAULT_CONCURRENCY = 2
const PROVIDER_LIMITS: Record<string, number> = {
  default: DEFAULT_CONCURRENCY,
  ign: 2,
  overpass: 1,
  snapshot: 4,
}

interface Waiter {
  resolve: () => void
  reject: (err: unknown) => void
  cleanup?: () => void
}

const activeByProvider = new Map<string, number>()
const queuesByProvider = new Map<string, Waiter[]>()

export function providerConcurrency(provider: string): number {
  return PROVIDER_LIMITS[provider] ?? DEFAULT_CONCURRENCY
}

function drainQueue(provider: string): void {
  const limit = providerConcurrency(provider)
  const active = activeByProvider.get(provider) ?? 0
  if (active >= limit) return
  const queue = queuesByProvider.get(provider)
  if (!queue || queue.length === 0) return
  const waiter = queue.shift()!
  waiter.cleanup?.()
  activeByProvider.set(provider, active + 1)
  waiter.resolve()
}

/** Run `fn` once a per-provider concurrency slot is free. Abort-aware. */
export async function withProviderLimit<T>(
  provider: string,
  fn: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw abortError()
  const limit = providerConcurrency(provider)
  const active = activeByProvider.get(provider) ?? 0
  if (active < limit) {
    activeByProvider.set(provider, active + 1)
  } else {
    await new Promise<void>((resolve, reject) => {
      const queue = queuesByProvider.get(provider) ?? []
      const waiter: Waiter = {
        resolve,
        reject,
        cleanup: () => {
          if (signal) signal.removeEventListener('abort', onAbort)
        },
      }
      const onAbort = () => {
        const idx = queue.indexOf(waiter)
        if (idx >= 0) queue.splice(idx, 1)
        reject(abortError())
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true })
      queue.push(waiter)
      queuesByProvider.set(provider, queue)
    })
  }
  try {
    return await fn()
  } finally {
    const next = Math.max(0, (activeByProvider.get(provider) ?? 1) - 1)
    activeByProvider.set(provider, next)
    drainQueue(provider)
  }
}

// ---- Cached source fetch helper (negative cache + SWR) ---------------------

export interface CachedSourceOutcome<T> {
  result: T
  cacheHit: CacheHit
  revalidation?: Promise<void>
}

type SourceResultLike = OpenDataSourceResult<unknown>

/**
 * Cache-aware source fetch:
 *  - fresh positive entry -> returned as `cached`
 *  - stale positive entry -> returned immediately as `cached`, refreshed in
 *    the background (stale-while-revalidate)
 *  - fresh negative entry -> returns the cached empty result as `cached`
 *  - otherwise loads live; empty results are stored in the negative cache.
 */
export async function cachedSourceFetch<T extends SourceResultLike>(
  key: string,
  signal: AbortSignal,
  loader: (signal: AbortSignal) => Promise<T>,
): Promise<CachedSourceOutcome<T>> {
  const state = getCacheState<T>(key)
  if (state) {
    if (state.kind === 'negative') {
      const stored = state.value ?? ({ features: [], cacheStatus: 'cached' } as unknown as T)
      return {
        result: {
          ...stored,
          cacheStatus: 'cached',
          negativeCacheHit: true,
        },
        cacheHit: 'negative',
      }
    }
    if (!state.stale) {
      return {
        result: { ...state.value, cacheStatus: 'cached' },
        cacheHit: 'fresh',
      }
    }
    // Stale-while-revalidate: return stale immediately and refresh in the
    // background. Deduplicate concurrent background refreshes per key.
    let revalidation: Promise<void> | undefined
    if (!revalidating.has(key)) {
      revalidating.add(key)
      const controller = new AbortController()
      revalidation = loader(controller.signal)
        .then((fresh) => {
          if (fresh.features.length === 0) setNegative(key, fresh)
          else setCached(key, fresh)
        })
        .catch(() => {
          /* keep serving the stale value if revalidation fails */
        })
        .finally(() => {
          revalidating.delete(key)
        })
    }
    return {
      result: {
        ...state.value,
        cacheStatus: 'cached',
        staleWhileRevalidate: true,
      },
      cacheHit: 'stale',
      revalidation,
    }
  }

  const fresh = await loader(signal)
  const result = { ...fresh, cacheStatus: 'live' as CacheStatus }
  if (fresh.features.length === 0) setNegative(key, result)
  else setCached(key, result)
  return { result, cacheHit: 'live' }
}

/** Cancel an in-flight fetch by its AbortSignal. */
export function abortSignal(signal: AbortSignal | undefined): AbortSignal | undefined {
  return signal
}
