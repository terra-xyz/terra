import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OpenDataFetcher, fetchOpenData } from './engine'
import { clearCache } from './cache'
import { resetSnapshotCache } from './snapshot'
import { sha256Hex } from '../claims'
import type { OpenDataSnapshotArtifact, OpenDataSnapshotManifest, OpenDataStoryEvent } from './types'

const parisBbox = { minx: 2.35, miny: 48.85, maxx: 2.36, maxy: 48.86 }
const yaoundeBbox = { minx: 11.49, miny: 3.84, maxx: 11.51, maxy: 3.86 }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const ignFeature = {
  type: 'Feature',
  properties: {
    idu: '75056123AB0045',
    section: 'AB',
    numero: '45',
    contenance: 420,
  },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [2.35, 48.85],
        [2.36, 48.85],
        [2.36, 48.86],
        [2.35, 48.86],
        [2.35, 48.85],
      ],
    ],
  },
}

const overpassElement = {
  type: 'way',
  id: 101,
  tags: { name: 'Test', building: 'apartments', height: '12.5' },
  geometry: [
    { lat: 48.852, lon: 2.352 },
    { lat: 48.852, lon: 2.355 },
    { lat: 48.855, lon: 2.355 },
    { lat: 48.855, lon: 2.352 },
    { lat: 48.852, lon: 2.352 },
  ],
}

function liveFetchMock() {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.includes('apicarto.ign.fr')) {
      return jsonResponse({ type: 'FeatureCollection', features: [ignFeature] })
    }
    if (url.includes('overpass')) {
      return jsonResponse({ elements: [overpassElement] })
    }
    if (url.endsWith('/open-data/index.json')) {
      return jsonResponse({ schemaVersion: 1, generatedAt: new Date().toISOString(), artifacts: [] })
    }
    return new Response('unexpected', { status: 404 })
  })
}

describe('open-data engine orchestration (live provider responses)', () => {
  beforeEach(() => {
    clearCache()
    resetSnapshotCache()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    clearCache()
    resetSnapshotCache()
  })

  it('fetches IGN parcels + OSM buildings, attaches per-feature evidence, joins, and emits structured events', async () => {
    const fetchMock = liveFetchMock()
    vi.stubGlobal('fetch', fetchMock)

    const state = await fetchOpenData(parisBbox, new AbortController().signal)

    // Read-only provider calls only; no Terra API or chain endpoints.
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.every((u) => u.includes('apicarto.ign.fr') || u.includes('overpass'))).toBe(true)
    expect(urls.some((u) => /\/api\/v1|\/claim|terra-gscx|localhost|127\.0\.0\.1/.test(u))).toBe(false)

    expect(state.parcelSourceCovered).toBe(true)
    expect(state.parcels).toHaveLength(1)
    expect(state.buildings).toHaveLength(1)
    expect(state.links).toEqual([
      {
        buildingId: 101,
        parcelId: 'ign:75056123AB0045',
        method: 'centroid-containment',
        confidence: 'high',
      },
    ])

    const parcel = state.parcels[0]
    expect(parcel.__source).toBe('ign-cadastre')
    expect(parcel.__geometryOrigin).toBe('external-observation')
    expect(parcel.__verificationState).toBe('observed')
    expect(parcel.__illustrative).toBe(false)
    expect(parcel.__evidence.adapterVersion).toBe('ign-cadastre-v3')
    expect(parcel.__evidence.cacheStatus).toBe('live')
    expect(parcel.__evidence.verificationState).toBe('observed')
    expect(parcel.__evidence.sourceRecordId).toBe('ign:75056123AB0045')
    expect(parcel.__evidence.featurePayloadSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(parcel.__evidence.attributes).toMatchObject({
      idu: '75056123AB0045',
      section: 'AB',
      numero: '45',
    })

    const building = state.buildings[0]
    expect(building.__source).toBe('overpass')
    expect(building.__heightProvenance).toBe('mapped')
    expect(building.__evidence.sourceRecordId).toBe('osm:way/101')
    expect(building.__evidence.adapterVersion).toBe('overpass-buildings-v3')
    expect(building.__evidence.featurePayloadSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(building.__attributes).toMatchObject({
      osm_id: '101',
      osm_type: 'way',
      building: 'apartments',
      height: '12.5',
    })

    expect(state.evidence['ign-cadastre']).toMatchObject({
      sourceId: 'ign-cadastre',
      rawPayloadSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(state.evidence['overpass'].rawPayloadSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(state.attributionLines.join(' ')).toContain('ign-cadastre')
    expect(state.attributionLines.join(' ')).toContain('overpass')

    expect(state.rights).toHaveLength(1)
    expect(state.rights[0].illustrative).toBe(true)
    expect(state.rights[0].simulationLabel).toContain('not a real legal right')
    expect(state.parties).toHaveLength(1)
    expect(state.parties[0].illustrative).toBe(true)
    expect(state.parties[0].simulationLabel).toContain('not real ownership')

    const kinds = state.events.map((e) => e.kind)
    expect(kinds).toContain('OPEN_DATA_QUERY_REQUESTED')
    expect(kinds).toContain('OPEN_DATA_PARCELS_OBSERVED')
    expect(kinds).toContain('OPEN_DATA_BUILDINGS_OBSERVED')
    expect(kinds).toContain('OPEN_DATA_SPATIAL_JOIN')
    expect(kinds).toContain('OPEN_DATA_ILLUSTRATIVE_RIGHTS')
    expect(kinds).toContain('OPEN_DATA_ILLUSTRATIVE_PARTIES')

    const runIds = new Set(state.events.map((e) => e.runId))
    expect(runIds.size).toBe(1)
    state.events.forEach((ev, index) => {
      expect(ev.seq).toBe(index + 1)
      expect(ev.t_offset_ms).toBeGreaterThanOrEqual(0)
      expect(ev.ref).toBe('2.3500,48.8500,2.3600,48.8600')
      expect(['open-data', 'simulated']).toContain(ev.source)
      if (ev.kind.startsWith('OPEN_DATA_ILLUSTRATIVE')) expect(ev.source).toBe('simulated')
      else expect(ev.source).toBe('open-data')
    })
    const join = state.events.find((e) => e.kind === 'OPEN_DATA_SPATIAL_JOIN')!
    expect(join.count).toBe(1)
    expect(join.duration_ms).toBeGreaterThanOrEqual(0)

    // A second identical viewport query is served from the positive cache.
    const events: OpenDataStoryEvent[] = []
    const cached = await fetchOpenData(parisBbox, new AbortController().signal, (e) =>
      events.push(e),
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(cached.parcels).toHaveLength(1)
    expect(cached.cacheStatusBySource['ign-cadastre']).toBe('cached')
    expect(cached.events.map((e) => e.kind)).toContain('OPEN_DATA_CACHE_SERVED')
    expect(events.length).toBe(cached.events.length)
  })

  it('falls back to a SHA-256 verified bundled snapshot when the live parcel source is empty', async () => {
    const artifact: OpenDataSnapshotArtifact<Record<string, unknown>> = {
      schemaVersion: 1,
      artifactId: 'test-paris-parcels',
      provider: 'ign-cadastre',
      kind: 'parcels',
      bbox: { minx: 2.34, miny: 48.85, maxx: 2.37, maxy: 48.87 },
      retrievedAt: '2026-12-28T00:00:00.000Z',
      license: 'IGN test licence',
      attribution: 'IGN test',
      sourceUrl: 'https://apicarto.ign.fr/api/cadastre/parcelle',
      adapterVersion: 'ign-cadastre-v3',
      rawPayloadSha256: 'a'.repeat(64),
      features: [
        {
          id: 'ign:SNAP1',
          name: 'SNAP 1',
          holder: '',
          status: 'observed',
          geometry: JSON.stringify(ignFeature.geometry),
          area_m2: 420,
          created_at: '2026-12-28T00:00:00.000Z',
          updated_at: '2026-12-28T00:00:00.000Z',
        },
      ],
      featureMeta: {
        'ign:SNAP1': { recordId: 'ign:SNAP1', attributes: { idu: 'SNAP1' } },
      },
    }
    const artifactText = JSON.stringify(artifact)
    const artifactSha = await sha256Hex(artifactText)
    const manifest: OpenDataSnapshotManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-28T00:00:00.000Z',
      artifacts: [
        {
          id: artifact.artifactId,
          provider: 'ign-cadastre',
          kind: 'parcels',
          path: 'open-data/test-snapshot-parcels.json',
          bbox: artifact.bbox,
          retrievedAt: artifact.retrievedAt,
          license: artifact.license,
          attribution: artifact.attribution,
          adapterVersion: artifact.adapterVersion,
          sha256: artifactSha,
          featureCount: 1,
        },
      ],
    }
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.includes('apicarto.ign.fr')) {
        return jsonResponse({ type: 'FeatureCollection', features: [] })
      }
      if (url.includes('overpass')) {
        return jsonResponse({ elements: [overpassElement] })
      }
      if (url.endsWith('/open-data/index.json')) {
        return jsonResponse(manifest)
      }
      if (url.endsWith('/open-data/test-snapshot-parcels.json')) {
        return jsonResponse(artifactText)
      }
      return new Response('unexpected', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const state = await fetchOpenData(parisBbox, new AbortController().signal)
    expect(state.parcels).toHaveLength(1)
    const p = state.parcels[0]
    expect(p.id).toBe('ign:SNAP1')
    expect(p.__evidence.cacheStatus).toBe('bundled-fallback')
    expect(p.__evidence.sourceRecordId).toBe('ign:SNAP1')
    expect(p.__evidence.attributes).toEqual({ idu: 'SNAP1' })
    expect(state.cacheStatusBySource['ign-cadastre']).toBe('bundled-fallback')

    const snapEvent = state.events.find((e) => e.kind === 'OPEN_DATA_SNAPSHOT_FALLBACK')
    expect(snapEvent).toBeDefined()
    expect(snapEvent?.detail).toContain('SHA-256 verified')
    expect(snapEvent?.count).toBe(1)
    expect(state.events.some((e) => e.kind === 'OPEN_DATA_PARCELS_OBSERVED')).toBe(false)
    expect(state.attributionLines.join(' ')).toContain('bundled-fallback')
  })

  it('uses the static Yaoundé sample when OSM is empty and never fabricates parcels', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.includes('overpass')) return jsonResponse({ elements: [] })
      if (url.endsWith('/open-data/index.json')) {
        return jsonResponse({ schemaVersion: 1, generatedAt: new Date().toISOString(), artifacts: [] })
      }
      return new Response('unexpected', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const state = await fetchOpenData(yaoundeBbox, new AbortController().signal)
    expect(state.parcelSourceCovered).toBe(false)
    expect(state.parcels).toEqual([])
    expect(state.buildings).toHaveLength(15)
    expect(state.buildings.every((b) => b.__source === 'yaounde-sample')).toBe(true)
    expect(state.buildings.every((b) => b.__heightProvenance === 'estimated')).toBe(true)
    expect(state.buildings.every((b) => b.__illustrative === true)).toBe(true)
    expect(state.buildings[0].__evidence.cacheStatus).toBe('bundled-fallback')
    expect(state.buildings[0].__evidence.verificationState).toBe('estimated')
    expect(state.evidence['yaounde-sample'].license).toContain('illustrative sample')
    expect(state.attributionLines.join(' ')).toContain('OpenStreetMap')

    const kinds = state.events.map((e) => e.kind)
    expect(kinds).toContain('OPEN_DATA_NO_PARCEL_SOURCE')
    expect(kinds).toContain('OPEN_DATA_YAOUNDE_FALLBACK')
    const fallback = state.events.find((e) => e.kind === 'OPEN_DATA_YAOUNDE_FALLBACK')!
    expect(fallback.detail).toContain('not cadastral')
    expect(fallback.count).toBe(15)
    // No IGN request is attempted in Cameroon.
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('apicarto.ign.fr'))).toBe(false)
  })

  it('rejects when the caller signal is already aborted without issuing any request', async () => {
    const fetchMock = liveFetchMock()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    controller.abort()
    await expect(fetchOpenData(parisBbox, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('OpenDataFetcher debounce, cancellation and stale-request isolation', () => {
  beforeEach(() => {
    clearCache()
    resetSnapshotCache()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    clearCache()
  })

  it('drops earlier debounced requests and only reports the latest viewport', async () => {
    const fetchMock = liveFetchMock()
    vi.stubGlobal('fetch', fetchMock)
    const results: string[] = []
    const events: OpenDataStoryEvent[] = []
    const fetcher = new OpenDataFetcher(
      (state) => results.push(state.events.find((e) => e.kind === 'OPEN_DATA_SPATIAL_JOIN')?.ref ?? 'none'),
      (ev) => events.push(ev),
      20,
    )

    fetcher.request({ minx: 2.35, miny: 48.85, maxx: 2.36, maxy: 48.86 })
    fetcher.request({ minx: 2.351, miny: 48.851, maxx: 2.361, maxy: 48.861 })
    await vi.waitFor(() => expect(results).toHaveLength(1), { timeout: 3000 })
    expect(results).toEqual(['2.3510,48.8510,2.3610,48.8610'])
    expect(events.length).toBeGreaterThan(0)
    expect(
      events.every((e) => e.ref === '2.3510,48.8510,2.3610,48.8610'),
    ).toBe(true)
  })

  it('cancels pending timers and in-flight requests without reporting results', async () => {
    const fetchMock = liveFetchMock()
    vi.stubGlobal('fetch', fetchMock)
    const onResult = vi.fn()
    const onEvent = vi.fn()
    const fetcher = new OpenDataFetcher(onResult, onEvent, 30)
    fetcher.request(parisBbox)
    fetcher.cancel()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(onResult).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
  })
})
