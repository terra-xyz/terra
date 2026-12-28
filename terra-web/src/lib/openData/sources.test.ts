import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ignCadastre, overpassBuildings } from './sources'
import { clearCache, fetchJson } from './cache'
import type { BboxQuery } from '../api'

describe('open data sources', () => {
  const franceBbox: BboxQuery = { minx: 2.2, miny: 48.8, maxx: 2.4, maxy: 48.9 }
  const cameroonBbox: BboxQuery = { minx: 11.5, miny: 3.8, maxx: 11.6, maxy: 3.9 }

  beforeEach(() => {
    clearCache()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    clearCache()
  })

  it('IGN cadastre claims coverage in France only', () => {
    expect(ignCadastre.covers(franceBbox)).toBe(true)
    expect(ignCadastre.covers(cameroonBbox)).toBe(false)
  })

  it('Overpass claims worldwide coverage', () => {
    expect(overpassBuildings.covers(franceBbox)).toBe(true)
    expect(overpassBuildings.covers(cameroonBbox)).toBe(true)
  })

  it('source ids and licenses are declared', () => {
    expect(ignCadastre.id).toBe('ign-cadastre')
    expect(ignCadastre.license).toContain('IGN')
    expect(overpassBuildings.id).toBe('overpass')
    expect(overpassBuildings.license).toContain('OpenStreetMap')
  })

  it('IGN requests GeoJSON Polygon geometry with a limit and preserves MultiPolygon parts', async () => {
    const feature = {
      type: 'Feature',
      properties: {
        idu: '75056123AB0045',
        section: 'AB',
        numero: '45',
        contenance: 420,
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[[2.35, 48.85], [2.351, 48.85], [2.351, 48.851], [2.35, 48.85]]],
          [[[2.352, 48.852], [2.353, 48.852], [2.353, 48.853], [2.352, 48.852]]],
        ],
      },
    }
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ type: 'FeatureCollection', features: [feature] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    const result = await ignCadastre.fetchParcels!(franceBbox, controller.signal)

    expect(fetchMock).toHaveBeenCalledOnce()
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.origin + url.pathname).toBe('https://apicarto.ign.fr/api/cadastre/parcelle')
    expect(url.searchParams.get('_limit')).toBe('200')
    const geom = JSON.parse(url.searchParams.get('geom') ?? '')
    expect(geom.type).toBe('Polygon')
    expect(geom.coordinates[0]).toEqual([
      [2.2, 48.8],
      [2.4, 48.8],
      [2.4, 48.9],
      [2.2, 48.9],
      [2.2, 48.8],
    ])

    expect(result.features).toHaveLength(1)
    expect(result.features[0].id).toBe('ign:75056123AB0045')
    expect(result.features[0].name).toBe('AB 45')
    expect(result.features[0].area_m2).toBe(420)
    expect(result.features[0].status).toBe('observed')
    const parsed = JSON.parse(result.features[0].geometry ?? '')
    expect(parsed.type).toBe('MultiPolygon')
    expect(parsed.coordinates).toHaveLength(2)
    expect(result.rawPayloadSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(result.adapterVersion).toBe('ign-cadastre-v3')
    expect(result.cacheStatus).toBe('live')
    const meta = result.featureMeta?.['ign:75056123AB0045']
    expect(meta?.recordId).toBe('ign:75056123AB0045')
    expect(meta?.attributes).toEqual({
      idu: '75056123AB0045',
      section: 'AB',
      numero: '45',
      contenance: '420',
    })
    expect(meta?.featurePayloadSha256).toMatch(/^[0-9a-f]{64}$/)

    // Second call for the same bbox is served from the positive cache.
    await ignCadastre.fetchParcels!(franceBbox, controller.signal)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('Overpass posts a bounded building query and parses ways with closing rings', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            elements: [
              {
                id: 101,
                tags: { name: 'Test', building: 'apartments', height: '12.5' },
                geometry: [
                  { lat: 48.851, lon: 2.351 },
                  { lat: 48.851, lon: 2.352 },
                  { lat: 48.852, lon: 2.352 },
                  { lat: 48.852, lon: 2.351 },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const result = await overpassBuildings.fetchBuildings!(
      franceBbox,
      new AbortController().signal,
    )
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://overpass-api.de/api/interpreter')
    expect(init.method).toBe('POST')
    // Overpass rejects cross-site browser Referer headers with HTTP 406.
    expect(init.referrerPolicy).toBe('no-referrer')
    expect(init.headers).toMatchObject({ 'content-type': 'application/x-www-form-urlencoded' })
    const body = new URLSearchParams(String(init.body))
    const query = body.get('data') ?? ''
    expect(query).toContain('way["building"](48.8,2.2,48.9,2.4)')
    expect(query).toContain('out geom;')

    expect(result.features).toHaveLength(1)
    const footprint = result.features[0]
    expect(footprint.osm_id).toBe(101)
    expect(footprint.height_m).toBeCloseTo(12.5)
    expect(footprint.geometry.coordinates[0]).toHaveLength(5)
    expect(footprint.geometry.coordinates[0][0]).toEqual(
      footprint.geometry.coordinates[0][4],
    )
    expect(result.adapterVersion).toBe('overpass-buildings-v3')
    expect(result.rawPayloadSha256).toMatch(/^[0-9a-f]{64}$/)
    const meta = result.featureMeta?.['101']
    expect(meta?.recordId).toBe('osm:way/101')
    expect(meta?.heightProvenance).toBe('mapped')
    expect(meta?.attributes).toMatchObject({
      osm_id: '101',
      osm_type: 'way',
      building: 'apartments',
      height: '12.5',
      name: 'Test',
    })
    expect(meta?.featurePayloadSha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('Overpass retries the canonical endpoint, then falls back to the community mirror', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockRejectedValueOnce(new Error('HTTP 406'))
      .mockRejectedValueOnce(new Error('HTTP 502'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ elements: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const result = await overpassBuildings.fetchBuildings!(
      cameroonBbox,
      new AbortController().signal,
    )
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0][0]).toBe('https://overpass-api.de/api/interpreter')
    expect(fetchMock.mock.calls[1][0]).toBe('https://overpass-api.de/api/interpreter')
    expect(fetchMock.mock.calls[2][0]).toBe(
      'https://overpass.private.coffee/api/interpreter',
    )
    expect(result.features).toEqual([])
    expect(result.sourceUrl).toBe('https://overpass.private.coffee/api/interpreter')
  })

  it('Overpass falls through all four endpoints in order and surfaces the last error', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockRejectedValueOnce(new Error('canonical down 1'))
      .mockRejectedValueOnce(new Error('canonical down 2'))
      .mockRejectedValueOnce(new Error('community down 1'))
      .mockRejectedValueOnce(new Error('community down 2'))
      .mockRejectedValueOnce(new Error('osm-fr down 1'))
      .mockRejectedValueOnce(new Error('osm-fr down 2'))
      .mockRejectedValueOnce(new Error('vk-maps down 1'))
      .mockRejectedValueOnce(new Error('vk-maps down 2'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      overpassBuildings.fetchBuildings!(cameroonBbox, new AbortController().signal),
    ).rejects.toThrow(/vk-maps down 2/)
    expect(fetchMock).toHaveBeenCalledTimes(8)
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'https://overpass-api.de/api/interpreter',
      'https://overpass-api.de/api/interpreter',
      'https://overpass.private.coffee/api/interpreter',
      'https://overpass.private.coffee/api/interpreter',
      'https://overpass.openstreetmap.fr/api/interpreter',
      'https://overpass.openstreetmap.fr/api/interpreter',
      'https://maps.vk.com/osm/tools/overpass/api/interpreter',
      'https://maps.vk.com/osm/tools/overpass/api/interpreter',
    ])
  })

  it('Overpass succeeds from the last mirror after earlier endpoints fail', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockRejectedValueOnce(new Error('canonical down 1'))
      .mockRejectedValueOnce(new Error('canonical down 2'))
      .mockRejectedValueOnce(new Error('community down 1'))
      .mockRejectedValueOnce(new Error('community down 2'))
      .mockRejectedValueOnce(new Error('osm-fr down 1'))
      .mockRejectedValueOnce(new Error('osm-fr down 2'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ elements: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const result = await overpassBuildings.fetchBuildings!(
      cameroonBbox,
      new AbortController().signal,
    )
    expect(fetchMock).toHaveBeenCalledTimes(7)
    expect(result.sourceUrl).toBe(
      'https://maps.vk.com/osm/tools/overpass/api/interpreter',
    )
  })

  it('fetchJson enforces its own timeout even with an external signal', async () => {
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    await expect(
      fetchJson('https://example.invalid', {
        signal: controller.signal,
        timeoutMs: 10,
      }),
    ).rejects.toThrow(/timed out after 10 ms/)
  })

  it('fetchJson aborts when the caller signal aborts', async () => {
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const pending = fetchJson('https://example.invalid', {
      signal: controller.signal,
      timeoutMs: 1000,
    })
    controller.abort()
    await expect(pending).rejects.toThrow(/Aborted/)
  })
})
