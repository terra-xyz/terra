import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NEGATIVE_TTL_MS,
  POSITIVE_STALE_TTL_MS,
  POSITIVE_TTL_MS,
  cacheKey,
  cachedSourceFetch,
  clearCache,
  fetchJson,
  getCacheState,
  setCached,
  setNegative,
  withProviderLimit,
} from './cache'
import type { OpenDataSourceResult } from './types'

const bbox = { minx: 2.34, miny: 48.85, maxx: 2.36, maxy: 48.86 }

function result<T>(
  features: T[],
  overrides: Partial<OpenDataSourceResult<T>> = {},
): OpenDataSourceResult<T> {
  return {
    features,
    retrievedAt: '2026-12-28T00:00:00.000Z',
    sourceId: 'ign-cadastre',
    license: 'IGN',
    attribution: 'IGN',
    cacheStatus: 'live',
    ...overrides,
  }
}

describe('open data cache keys', () => {
  it('includes provider, kind, adapter version and rounds coordinates to 6 decimals', () => {
    const a = cacheKey('ign', 'parcels', bbox, 'ign-cadastre-v3')
    const b = cacheKey('ign', 'parcels', { ...bbox, minx: 2.3400001 }, 'ign-cadastre-v3')
    const c = cacheKey('overpass', 'parcels', bbox, 'ign-cadastre-v3')
    const d = cacheKey('ign', 'buildings', bbox, 'ign-cadastre-v3')
    const e = cacheKey('ign', 'parcels', bbox, 'ign-cadastre-v4')
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).not.toBe(d)
    expect(a).not.toBe(e)
  })
})

describe('open data positive and negative cache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-28T12:00:00Z'))
    clearCache()
  })

  afterEach(() => {
    clearCache()
    vi.useRealTimers()
  })

  it('serves fresh entries and marks entries stale after the fresh TTL without serving legacy getCached', async () => {
    const key = 'fresh-key'
    setCached(key, { hello: 'world' })
    expect(getCacheState<{ hello: string }>(key)?.stale).toBe(false)

    vi.advanceTimersByTime(POSITIVE_TTL_MS + 1)
    const stale = getCacheState<{ hello: string }>(key)
    expect(stale?.stale).toBe(true)
    expect(stale?.kind).toBe('positive')

    vi.advanceTimersByTime(POSITIVE_STALE_TTL_MS + 1)
    expect(getCacheState(key)).toBeNull()
  })

  it('expires negative cache entries after the short negative TTL', () => {
    const key = 'negative-key'
    setNegative(key, result([]))
    expect(getCacheState(key)?.kind).toBe('negative')
    vi.advanceTimersByTime(NEGATIVE_TTL_MS + 1)
    expect(getCacheState(key)).toBeNull()
  })

  it('returns fresh cached results without invoking the loader', async () => {
    const key = cacheKey('ign', 'parcels', bbox, 'v1')
    setCached(key, result([{ id: 'p1' }]))
    const loader = vi.fn(async () => result([{ id: 'p2' }]))
    const outcome = await cachedSourceFetch(key, new AbortController().signal, loader)
    expect(loader).not.toHaveBeenCalled()
    expect(outcome.cacheHit).toBe('fresh')
    expect(outcome.result.cacheStatus).toBe('cached')
    expect(outcome.result.features).toEqual([{ id: 'p1' }])
  })

  it('serves stale results immediately and refreshes in the background (SWR)', async () => {
    const key = cacheKey('ign', 'parcels', bbox, 'v1')
    setCached(key, result([{ id: 'old' }]))
    vi.advanceTimersByTime(POSITIVE_TTL_MS + 1)

    let resolveLoader!: (value: OpenDataSourceResult<{ id: string }>) => void
    const loader = vi.fn(
      () =>
        new Promise<OpenDataSourceResult<{ id: string }>>((resolve) => {
          resolveLoader = resolve
        }),
    )
    const outcome = await cachedSourceFetch(key, new AbortController().signal, loader)
    expect(outcome.cacheHit).toBe('stale')
    expect(outcome.result.cacheStatus).toBe('cached')
    expect(outcome.result.staleWhileRevalidate).toBe(true)
    expect(outcome.result.features).toEqual([{ id: 'old' }])
    expect(loader).toHaveBeenCalledOnce()

    resolveLoader(result([{ id: 'new' }]))
    await outcome.revalidation
    const refreshed = getCacheState<OpenDataSourceResult<{ id: string }>>(key)
    expect(refreshed?.stale).toBe(false)
    expect(refreshed?.value.features).toEqual([{ id: 'new' }])
  })

  it('deduplicates concurrent background revalidations per key', async () => {
    const key = cacheKey('ign', 'parcels', bbox, 'v1')
    setCached(key, result([{ id: 'old' }]))
    vi.advanceTimersByTime(POSITIVE_TTL_MS + 1)
    let resolveLoader!: (value: OpenDataSourceResult<{ id: string }>) => void
    const loader = vi.fn(
      () =>
        new Promise<OpenDataSourceResult<{ id: string }>>((resolve) => {
          resolveLoader = resolve
        }),
    )
    const [a, b] = await Promise.all([
      cachedSourceFetch(key, new AbortController().signal, loader),
      cachedSourceFetch(key, new AbortController().signal, loader),
    ])
    expect(loader).toHaveBeenCalledOnce()
    expect(a.result.features).toEqual([{ id: 'old' }])
    expect(b.result.features).toEqual([{ id: 'old' }])
    resolveLoader(result([{ id: 'new' }]))
    await Promise.all([a.revalidation, b.revalidation].filter(Boolean))
  })

  it('stores empty live results in the negative cache and reports negative hits', async () => {
    const key = cacheKey('ign', 'parcels', bbox, 'v1')
    const loader = vi.fn(async () => result([]))
    const first = await cachedSourceFetch(key, new AbortController().signal, loader)
    expect(first.cacheHit).toBe('live')
    expect(first.result.cacheStatus).toBe('live')
    expect(getCacheState(key)?.kind).toBe('negative')

    const second = await cachedSourceFetch(key, new AbortController().signal, loader)
    expect(loader).toHaveBeenCalledOnce()
    expect(second.cacheHit).toBe('negative')
    expect(second.result.cacheStatus).toBe('cached')
    expect(second.result.negativeCacheHit).toBe(true)
    expect(second.result.features).toEqual([])
  })

  it('keeps serving stale values if background revalidation fails', async () => {
    const key = cacheKey('ign', 'parcels', bbox, 'v1')
    setCached(key, result([{ id: 'old' }]))
    vi.advanceTimersByTime(POSITIVE_TTL_MS + 1)
    const loader = vi.fn(async () => {
      throw new Error('provider down')
    })
    const outcome = await cachedSourceFetch(key, new AbortController().signal, loader)
    await outcome.revalidation
    const state = getCacheState<OpenDataSourceResult<{ id: string }>>(key)
    expect(state?.value.features).toEqual([{ id: 'old' }])
  })
})

describe('fetchJson retry, backoff, Retry-After and abort', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('retries transient 500 responses and returns the parsed body on success', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('boom', { status: 500 }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const pending = fetchJson<{ ok: boolean }>('https://example.invalid/x', {
      retries: 1,
      retryBaseMs: 100,
    })
    await vi.advanceTimersByTimeAsync(100)
    await expect(pending).resolves.toMatchObject({ data: { ok: true }, status: 200 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('honours Retry-After seconds on 429 responses', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('slow down', { status: 429, headers: { 'retry-after': '1' } }),
      )
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const pending = fetchJson<{ ok: boolean }>('https://example.invalid/x', {
      retries: 1,
      retryBaseMs: 10,
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(500)
    await expect(pending).resolves.toMatchObject({ data: { ok: true } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry non-retryable 4xx responses', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('no', { status: 400 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      fetchJson('https://example.invalid/x', { retries: 2, retryBaseMs: 1 }),
    ).rejects.toThrow(/HTTP 400/)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('stops retrying promptly when the caller signal aborts during backoff', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('boom', { status: 503 }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const pending = fetchJson('https://example.invalid/x', {
      signal: controller.signal,
      retries: 1,
      retryBaseMs: 5000,
    })
    // Let the first fetch settle and enter the backoff sleep.
    await Promise.resolve()
    await Promise.resolve()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('enforces its own timeout even when the fetch never resolves', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const pending = fetchJson('https://example.invalid/x', { timeoutMs: 50, retries: 0 })
    const assertion = expect(pending).rejects.toThrow(/timed out after 50 ms/)
    await vi.advanceTimersByTimeAsync(60)
    await assertion
  })
})

describe('per-provider concurrency limits', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('serialises Overpass calls to one at a time and drains the queue', async () => {
    const events: string[] = []
    let releaseFirst!: () => void
    const first = withProviderLimit('overpass', async () => {
      events.push('start-1')
      await new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      events.push('end-1')
    })
    const second = withProviderLimit('overpass', async () => {
      events.push('start-2')
      events.push('end-2')
    })
    await Promise.resolve()
    expect(events).toEqual(['start-1'])

    releaseFirst()
    await Promise.all([first, second])
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2'])
  })

  it('allows two IGN calls concurrently but queues the third', async () => {
    const releases: (() => void)[] = []
    let started = 0
    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
    const task = () =>
      withProviderLimit('ign', async () => {
        started += 1
        await new Promise<void>((resolve) => releases.push(resolve))
      })
    const a = task()
    const b = task()
    const c = task()
    await flush()
    expect(started).toBe(2)
    releases.shift()!()
    await flush()
    expect(started).toBe(3)
    releases.forEach((r) => r())
    releases.shift()?.()
    await Promise.all([a, b, c])
  })

  it('removes an aborted queued waiter without consuming a slot', async () => {
    let releaseFirst!: () => void
    const first = withProviderLimit('overpass', async () => {
      await new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
    })
    await Promise.resolve()
    const controller = new AbortController()
    let ranQueued = false
    const queued = withProviderLimit(
      'overpass',
      async () => {
        ranQueued = true
      },
      controller.signal,
    )
    controller.abort()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    releaseFirst()
    await first
    expect(ranQueued).toBe(false)

    // The provider slot is free again.
    await withProviderLimit('overpass', async () => {
      ranQueued = true
    })
    expect(ranQueued).toBe(true)
  })

  it('rejects immediately when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const fn = vi.fn(async () => 'never')
    await expect(withProviderLimit('ign', fn, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fn).not.toHaveBeenCalled()
  })
})
