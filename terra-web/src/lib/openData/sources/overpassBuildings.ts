// OpenStreetMap Overpass buildings adapter.
// Real building footprints and mapped tags. Bounded viewport queries only;
// degrades gracefully when the shared community service is unreachable.

import type { BboxQuery, OsmBuildingFootprint } from '../../api'
import type { OpenDataSource, OpenDataSourceResult } from '../types'
import { digestPayload } from '../provenance'
import { cacheKey, getCached, setCached } from '../cache'

const BASE = 'https://overpass-api.de/api/interpreter'
const ADAPTER_VERSION = 'overpass-buildings-v1'

function ql(bbox: BboxQuery): string {
  const { miny, minx, maxy, maxx } = bbox
  return `[out:json][timeout:25];way["building"](${miny},${minx},${maxy},${maxx});out geom;`
}

function toFootprint(
  el: Record<string, unknown>,
): OsmBuildingFootprint | null {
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
  const height_m =
    tags.height != null ? Number(tags.height) : null
  const levels = tags['building:levels'] != null ? Number(tags['building:levels']) : null
  return {
    osm_id,
    name: tags.name ?? null,
    building: tags.building ?? 'yes',
    building_part: tags['building:part'] ?? null,
    height_m: Number.isFinite(height_m!) ? height_m : null,
    levels: Number.isFinite(levels!) ? levels : null,
    roof_shape: tags['roof:shape'] ?? null,
    roof_height_m: tags['roof:height'] != null ? Number(tags['roof:height']) : null,
    material: tags.material ?? null,
    colour: tags.colour ?? null,
    roof_material: tags['roof:material'] ?? null,
    roof_colour: tags['roof:colour'] ?? null,
    geometry: { type: 'Polygon', coordinates: [ring] },
  }
}

async function fetchOverpassBuildings(
  bbox: BboxQuery,
  signal: AbortSignal,
): Promise<OpenDataSourceResult<OsmBuildingFootprint>> {
  const key = cacheKey('overpass', 'buildings', bbox, ADAPTER_VERSION)
  const cached = getCached<OpenDataSourceResult<OsmBuildingFootprint>>(key)
  if (cached) return cached

  const controller = new AbortController()
  const sig = signal ?? controller.signal
  setTimeout(() => controller.abort(), 25000)
  try {
    const res = await fetch(BASE, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(ql(bbox))}`,
      signal: sig,
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = JSON.parse(text) as { elements: unknown[] }
    const sha = await digestPayload(text)
    const features: OsmBuildingFootprint[] = []
    for (const el of data.elements ?? []) {
      const f = toFootprint(el as Record<string, unknown>)
      if (f) features.push(f)
    }
    const result: OpenDataSourceResult<OsmBuildingFootprint> = {
      features,
      retrievedAt: new Date().toISOString(),
      sourceId: 'overpass',
      license: 'OpenStreetMap (ODbL)',
      attribution: '© OpenStreetMap contributors',
      rawPayloadSha256: sha,
      cacheStatus: 'live',
    }
    setCached(key, result, 'live')
    return result
  } finally {
    // timeout fires on its own; no explicit clear needed for a one-shot fetch
  }
}

export const overpassBuildings: OpenDataSource = {
  id: 'overpass',
  displayName: 'OpenStreetMap — Building footprints',
  license: 'OpenStreetMap (ODbL)',
  attribution: '© OpenStreetMap contributors',
  covers() {
    return true // worldwide
  },
  fetchBuildings: fetchOverpassBuildings,
}
