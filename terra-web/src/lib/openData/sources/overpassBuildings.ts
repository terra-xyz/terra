// OpenStreetMap Overpass buildings adapter.
// Real building footprints and mapped tags. Bounded viewport queries only;
// degrades gracefully when the shared community service is unreachable.

import type { BboxQuery, OsmBuildingFootprint } from '../../api'
import type {
  HeightProvenance,
  OpenDataSource,
  OpenDataSourceResult,
} from '../types'
import {
  buildFeatureMeta,
  digestPayload,
} from '../provenance'
import {
  cacheKey,
  cachedSourceFetch,
  fetchJson,
  withProviderLimit,
} from '../cache'

// Public Overpass instances. Try the canonical endpoint first, then
// community mirrors so a single instance outage does not blank the layer.
// OSM France's endpoint serves fast for many regions (and fails fast outside
// its coverage); VK Maps is a global fallback with no published request limit.
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
]
export const OVERPASS_ADAPTER_VERSION = 'overpass-buildings-v3'

function ql(bbox: BboxQuery): string {
  const { miny, minx, maxy, maxx } = bbox
  return (
    `[out:json][timeout:25];` +
    `(way["building"](${miny},${minx},${maxy},${maxx});` +
    `way["building:part"](${miny},${minx},${maxy},${maxx});` +
    `);out geom;`
  )
}

function parseNumeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const m = value.replace(',', '.').match(/[-+]?\d*\.?\d+/)
  if (!m) return null
  const n = Number(m[0])
  return Number.isFinite(n) ? n : null
}

function heightProvenance(
  height: number | null,
  levels: number | null,
): HeightProvenance {
  if (height != null && height > 0) return 'mapped'
  if (levels != null && levels > 0) return 'levels'
  return 'estimated'
}

function toFootprint(
  el: Record<string, unknown>,
): { footprint: OsmBuildingFootprint; attributes: Record<string, string>; heightProvenance: HeightProvenance; recordId: string; payload: unknown } | null {
  const osm_id = Number(el.id)
  if (!osm_id) return null
  const tags = (el.tags ?? {}) as Record<string, string>
  const geometry = el.geometry as
    | { lat: number; lon: number }[]
    | undefined
  if (!geometry || geometry.length < 4) return null
  const ring = geometry.map((p) => [p.lon, p.lat] as [number, number])
  // close the ring
  if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
    ring.push([ring[0][0], ring[0][1]])
  }
  const height_m = parseNumeric(tags.height)
  const levels = parseNumeric(tags['building:levels'])
  const roof_height_m = parseNumeric(tags['roof:height'])
  const provenance = heightProvenance(height_m, levels)
  const attributes: Record<string, string> = {}
  for (const [key, value] of Object.entries(tags)) {
    if (value !== null && value !== undefined) attributes[key] = String(value)
  }
  // Preserve OSM element identity alongside raw provider tags.
  attributes.osm_id = String(osm_id)
  attributes.osm_type = typeof el.type === 'string' ? el.type : 'way'
  if (typeof el.timestamp === 'string') attributes.timestamp = el.timestamp
  const footprint: OsmBuildingFootprint = {
    osm_id,
    name: tags.name ?? null,
    building: tags.building ?? 'yes',
    building_part: tags['building:part'] ?? null,
    height_m,
    levels,
    roof_shape: tags['roof:shape'] ?? null,
    roof_height_m,
    material: tags.material ?? null,
    colour: tags.colour ?? null,
    roof_material: tags['roof:material'] ?? null,
    roof_colour: tags['roof:colour'] ?? null,
    geometry: { type: 'Polygon', coordinates: [ring] },
  }
  return {
    footprint,
    attributes,
    heightProvenance: provenance,
    recordId: `osm:${String(el.type ?? 'way')}/${osm_id}`,
    payload: el,
  }
}

async function queryOverpass(
  overpassQl: string,
  signal: AbortSignal,
): Promise<{ elements?: unknown[]; text: string; sourceUrl: string }> {
  const body = `data=${encodeURIComponent(overpassQl)}`
  let data: { elements?: unknown[] } | null = null
  let text = ''
  let sourceUrl = OVERPASS_ENDPOINTS[0]
  let lastError: unknown = null
  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal.aborted) throw new Error('Open-data request was cancelled')
    try {
      const res = await withProviderLimit(
        'overpass',
        () =>
          fetchJson<{ elements?: unknown[] }>(endpoint, {
            signal,
            timeoutMs: 25000,
            retries: 1,
            retryBaseMs: 300,
            init: {
              method: 'POST',
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                Accept: 'application/json',
                'User-Agent': 'TerraOpenDataDemo/1.0',
              },
              body,
            },
          }),
        signal,
      )
      data = res.data
      text = res.text
      sourceUrl = endpoint
      break
    } catch (err) {
      lastError = err
    }
  }
  if (!data) {
    throw lastError instanceof Error ? lastError : new Error('Overpass request failed')
  }
  return { elements: data.elements, text, sourceUrl }
}

async function parseOverpassElements(
  elements: unknown[] | undefined,
  text: string,
  sourceUrl: string,
): Promise<OpenDataSourceResult<OsmBuildingFootprint>> {
  const sha = await digestPayload(text)
  const features: OsmBuildingFootprint[] = []
  const metaEntries: {
    key: string
    recordId: string
    payload: unknown
    attributes?: Record<string, string>
    heightProvenance?: HeightProvenance
  }[] = []
  const seen = new Set<number>()
  for (const el of elements ?? []) {
    const parsed = toFootprint(el as Record<string, unknown>)
    if (!parsed || seen.has(parsed.footprint.osm_id)) continue
    seen.add(parsed.footprint.osm_id)
    features.push(parsed.footprint)
    metaEntries.push({
      key: String(parsed.footprint.osm_id),
      recordId: parsed.recordId,
      payload: parsed.payload,
      attributes: parsed.attributes,
      heightProvenance: parsed.heightProvenance,
    })
  }
  const now = new Date().toISOString()
  return {
    features,
    retrievedAt: now,
    sourceId: 'overpass',
    sourceUrl,
    license: 'OpenStreetMap (ODbL) © OpenStreetMap contributors',
    attribution: '© OpenStreetMap contributors',
    rawPayloadSha256: sha,
    adapterVersion: OVERPASS_ADAPTER_VERSION,
    cacheStatus: 'live',
    featureMeta: await buildFeatureMeta(metaEntries),
  }
}

async function loadOverpassBuildings(
  bbox: BboxQuery,
  signal: AbortSignal,
): Promise<OpenDataSourceResult<OsmBuildingFootprint>> {
  const { elements, text, sourceUrl } = await queryOverpass(ql(bbox), signal)
  return parseOverpassElements(elements, text, sourceUrl)
}

/** Fetch a single OSM building way by id for direct /building/:id?mode=demo-open links. */
export async function fetchOverpassBuildingById(
  osmId: number,
  signal: AbortSignal,
): Promise<OsmBuildingFootprint | null> {
  if (!Number.isFinite(osmId) || osmId <= 0) return null
  const query = `[out:json][timeout:15];way(${Math.trunc(osmId)});out geom;`
  const { elements, text, sourceUrl } = await queryOverpass(query, signal)
  const parsed = await parseOverpassElements(elements, text, sourceUrl)
  const footprint = parsed.features[0]
  if (!footprint) return null
  const meta = parsed.featureMeta?.[String(footprint.osm_id)]
  return {
    ...footprint,
    __source: 'overpass',
    __geometryOrigin: 'external-observation',
    __heightProvenance: meta?.heightProvenance,
    __attributes: meta?.attributes,
  } as OsmBuildingFootprint
}

async function fetchOverpassBuildings(
  bbox: BboxQuery,
  signal: AbortSignal,
): Promise<OpenDataSourceResult<OsmBuildingFootprint>> {
  const key = cacheKey('overpass', 'buildings', bbox, OVERPASS_ADAPTER_VERSION)
  const { result } = await cachedSourceFetch(key, signal, (loadSignal) =>
    loadOverpassBuildings(bbox, loadSignal),
  )
  return result
}

export const overpassBuildings: OpenDataSource = {
  id: 'overpass',
  displayName: 'OpenStreetMap — Building footprints',
  license: 'OpenStreetMap (ODbL) © OpenStreetMap contributors',
  attribution: '© OpenStreetMap contributors',
  covers() {
    return true // worldwide
  },
  fetchBuildings: fetchOverpassBuildings,
  ...({ adapterVersion: OVERPASS_ADAPTER_VERSION } as object),
}
