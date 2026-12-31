// World Sources catalog + cached federated proxy (Vercel Function).
// Self-contained so Vercel's per-function bundler can trace it cleanly;
// the local Express preview re-exports the same implementation.
// Read-only: no protocol writes, no chain transactions.

import { createHash } from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/functions'

export interface Bbox {
  minx: number
  miny: number
  maxx: number
  maxy: number
}

export interface WorldSourceCatalogEntry {
  id: string
  displayName: string
  kind: 'footprints' | 'tileset' | 'parcels'
  coverage: 'worldwide' | Bbox
  priority: number
  license: string
  attribution: string
  auth: 'none' | 'cesium-ion-token' | 'google-maps-key'
  heightQuality: 'mapped' | 'levels' | 'estimated' | 'mesh'
  features: string[]
  enabledByDefault: boolean
  endpoint?: string
  tilesetUrl?: string
  /** Upstream proxy protocol supported by /api/world-sources/buildings. */
  proxyKind?: 'overpass' | 'geojson'
}

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
]

export const BAG_TILESET_URL =
  'https://data.3dbag.nl/v20261215/cesium3dtiles/lod22/tileset.json'

export const BAG_COVERAGE_BBOX: Bbox = {
  minx: 3.2,
  miny: 50.7,
  maxx: 7.3,
  maxy: 53.6,
}

export const IGN_BASE = 'https://apicarto.ign.fr/api/cadastre/parcelle'

export const BUILTIN_WORLD_SOURCES: WorldSourceCatalogEntry[] = [
  {
    id: 'overpass-buildings',
    displayName: 'OpenStreetMap — Building footprints (worldwide)',
    kind: 'footprints',
    coverage: 'worldwide',
    priority: 10,
    license: 'OpenStreetMap (ODbL) © OpenStreetMap contributors',
    attribution: '© OpenStreetMap contributors',
    auth: 'none',
    heightQuality: 'mapped',
    features: ['footprint', 'height', 'building:levels', 'roof:shape', 'material', 'colour'],
    enabledByDefault: true,
    endpoint: OVERPASS_ENDPOINTS[0],
    proxyKind: 'overpass',
  },
  {
    id: 'ign-cadastre',
    displayName: 'IGN Apicarto — Cadastre (France)',
    kind: 'parcels',
    coverage: { minx: -5, miny: 41, maxx: 10, maxy: 51.5 },
    priority: 20,
    license: 'Licence Ouverte / Open Licence (Etalab)',
    attribution: '© IGN — Apicarto',
    auth: 'none',
    heightQuality: 'estimated',
    features: ['cadastral-parcel', 'area_m2'],
    enabledByDefault: true,
    endpoint: IGN_BASE,
  },
  {
    id: 'bag-3dtiles',
    displayName: '3DBAG LoD 2.2 — 3D Tiles (Netherlands)',
    kind: 'tileset',
    coverage: BAG_COVERAGE_BBOX,
    priority: 40,
    license: 'CC BY 4.0',
    attribution: '3DBAG © 3D geoinformation TU Delft / 3DGI',
    auth: 'none',
    heightQuality: 'mesh',
    features: ['lod2.2-mesh', 'roof'],
    enabledByDefault: true,
    tilesetUrl: BAG_TILESET_URL,
  },
  {
    id: 'cesium-osm-buildings',
    displayName: 'Cesium OSM Buildings — global 3D Tiles',
    kind: 'tileset',
    coverage: 'worldwide',
    priority: 30,
    license: 'OpenStreetMap (ODbL) via Cesium ion',
    attribution: '© OpenStreetMap contributors · Cesium ion',
    auth: 'cesium-ion-token',
    heightQuality: 'mesh',
    features: ['global-3d-mesh'],
    enabledByDefault: false,
    tilesetUrl: 'https://assets.cesium.com/96188/tileset.json',
  },
  {
    id: 'google-photoreal-3d-tiles',
    displayName: 'Google Photorealistic 3D Tiles — global mesh',
    kind: 'tileset',
    coverage: 'worldwide',
    priority: 50,
    license: 'Google Maps Platform Terms of Service',
    attribution: '© Google · © OpenStreetMap contributors',
    auth: 'google-maps-key',
    heightQuality: 'mesh',
    features: ['photogrammetry', 'global-3d-mesh'],
    enabledByDefault: false,
    tilesetUrl: 'https://tile.googleapis.com/v1/3dtiles/root.json',
  },
]

/** Built-in catalog plus optional JSON override/extension from WORLD_SOURCES_JSON. */
export function getWorldSourceCatalog(): WorldSourceCatalogEntry[] {
  const base = BUILTIN_WORLD_SOURCES.map((s) => ({ ...s }))
  const raw = process.env.WORLD_SOURCES_JSON
  if (!raw) return base
  try {
    const extra = JSON.parse(raw) as unknown
    const entries = Array.isArray(extra)
      ? extra
      : extra && typeof extra === 'object' && Array.isArray((extra as { sources?: unknown }).sources)
        ? (extra as { sources: unknown[] }).sources
        : []
    const byId = new Map(base.map((s) => [s.id, s]))
    for (const item of entries) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Partial<WorldSourceCatalogEntry>
      if (typeof entry.id !== 'string' || !entry.id) continue
      byId.set(entry.id, { ...(byId.get(entry.id) ?? {}), ...entry } as WorldSourceCatalogEntry)
    }
    return [...byId.values()].sort((a, b) => a.priority - b.priority)
  } catch {
    return base
  }
}

export function bboxCovers(coverage: 'worldwide' | Bbox, bbox: Bbox): boolean {
  if (coverage === 'worldwide') return true
  return (
    bbox.maxx >= coverage.minx &&
    bbox.minx <= coverage.maxx &&
    bbox.maxy >= coverage.miny &&
    bbox.miny <= coverage.maxy
  )
}

export function parseBbox(raw: string | string[] | undefined): Bbox | null {
  const text = Array.isArray(raw) ? raw[0] : raw
  if (!text) return null
  const parts = text.split(',').map((n) => Number(n.trim()))
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null
  const [minx, miny, maxx, maxy] = parts
  if (minx >= maxx || miny >= maxy) return null
  // Bound viewport queries to keep public Overpass instances healthy.
  if (maxx - minx > 0.25 || maxy - miny > 0.25) return null
  return { minx, miny, maxx, maxy }
}

export interface WorldBuildingFeature {
  osm_id: number
  name: string | null
  building: string
  building_part: string | null
  height_m: number | null
  levels: number | null
  roof_shape: string | null
  roof_height_m: number | null
  material: string | null
  colour: string | null
  roof_material: string | null
  roof_colour: string | null
  geometry: { type: 'Polygon'; coordinates: number[][][] }
}

export interface WorldBuildingsResponse {
  features: WorldBuildingFeature[]
  sourceId: string
  sourceUrl: string
  license: string
  attribution: string
  cacheStatus: 'live' | 'cached'
  retrievedAt: string
  rawPayloadSha256: string
  adapterVersion: string
}

const POSITIVE_TTL_MS = 5 * 60 * 1000
const STALE_TTL_MS = 30 * 60 * 1000
const responseCache = new Map<string, { value: WorldBuildingsResponse; at: number }>()

function cacheKey(bbox: Bbox): string {
  return [bbox.minx, bbox.miny, bbox.maxx, bbox.maxy]
    .map((n) => n.toFixed(5))
    .join(',')
}

function parseNumeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const m = value.replace(',', '.').match(/[-+]?\d*\.?\d+/)
  if (!m) return null
  const n = Number(m[0])
  return Number.isFinite(n) ? n : null
}

function overpassQl(bbox: Bbox): string {
  const { miny, minx, maxy, maxx } = bbox
  return (
    `[out:json][timeout:25];` +
    `(way["building"](${miny},${minx},${maxy},${maxx});` +
    `way["building:part"](${miny},${minx},${maxy},${maxx});` +
    `);out geom;`
  )
}

function toFeature(el: Record<string, unknown>): WorldBuildingFeature | null {
  const osm_id = Number(el.id)
  const geometry = el.geometry as { lat: number; lon: number }[] | undefined
  if (!osm_id || !geometry || geometry.length < 4) return null
  const tags = (el.tags ?? {}) as Record<string, string>
  const ring = geometry.map((p) => [p.lon, p.lat] as number[])
  const first = ring[0]
  const last = ring[ring.length - 1]
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]])
  return {
    osm_id,
    name: tags.name ?? null,
    building: tags.building ?? 'yes',
    building_part: tags['building:part'] ?? null,
    height_m: parseNumeric(tags.height),
    levels: parseNumeric(tags['building:levels']),
    roof_shape: tags['roof:shape'] ?? null,
    roof_height_m: parseNumeric(tags['roof:height']),
    material: tags.material ?? null,
    colour: tags.colour ?? null,
    roof_material: tags['roof:material'] ?? null,
    roof_colour: tags['roof:colour'] ?? null,
    geometry: { type: 'Polygon', coordinates: [ring] },
  }
}

async function fetchOverpass(
  bbox: Bbox,
  signal: AbortSignal,
): Promise<WorldBuildingsResponse> {
  const key = cacheKey(bbox)
  const hit = responseCache.get(key)
  const now = Date.now()
  if (hit && now - hit.at < POSITIVE_TTL_MS) {
    return { ...hit.value, cacheStatus: 'cached' }
  }

  const body = `data=${encodeURIComponent(overpassQl(bbox))}`
  let lastError: unknown = null
  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 20000)
    const onAbort = () => controller.abort()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'TerraWorldSources/1.0',
        },
        body,
      })
      if (!res.ok) throw new Error(`Overpass ${res.status} at ${endpoint}`)
      const text = await res.text()
      const parsed = JSON.parse(text) as { elements?: unknown[] }
      const features: WorldBuildingFeature[] = []
      const seen = new Set<number>()
      for (const raw of parsed.elements ?? []) {
        const f = toFeature(raw as Record<string, unknown>)
        if (!f || seen.has(f.osm_id)) continue
        seen.add(f.osm_id)
        features.push(f)
      }
      const value: WorldBuildingsResponse = {
        features,
        sourceId: 'overpass-buildings',
        sourceUrl: endpoint,
        license: 'OpenStreetMap (ODbL) © OpenStreetMap contributors',
        attribution: '© OpenStreetMap contributors',
        cacheStatus: 'live',
        retrievedAt: new Date().toISOString(),
        rawPayloadSha256: createHash('sha256').update(text).digest('hex'),
        adapterVersion: 'world-sources-overpass-v1',
      }
      responseCache.set(key, { value, at: now })
      if (responseCache.size > 120) {
        const oldest = responseCache.keys().next().value
        if (oldest !== undefined) responseCache.delete(oldest)
      }
      return value
    } catch (err) {
      lastError = err
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', onAbort)
    }
  }
  if (hit && now - hit.at < STALE_TTL_MS) {
    return { ...hit.value, cacheStatus: 'cached' }
  }
  throw lastError instanceof Error ? lastError : new Error('All Overpass upstreams failed')
}

/**
 * Federated server-side fetch for a viewport. Uses the catalog's proxyKind so
 * additional free databases can be registered via WORLD_SOURCES_JSON.
 */
export async function fetchWorldBuildings(
  bbox: Bbox,
  signal: AbortSignal,
): Promise<WorldBuildingsResponse> {
  const sources = getWorldSourceCatalog().filter(
    (s) => s.proxyKind && s.enabledByDefault && bboxCovers(s.coverage, bbox),
  )
  let lastError: unknown = null
  for (const source of sources) {
    try {
      if (source.proxyKind === 'overpass') return await fetchOverpass(bbox, signal)
      if (source.proxyKind === 'geojson' && source.endpoint) {
        const url = new URL(source.endpoint)
        url.searchParams.set('bbox', `${bbox.minx},${bbox.miny},${bbox.maxx},${bbox.maxy}`)
        const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
        if (!res.ok) throw new Error(`${source.id} returned ${res.status}`)
        const text = await res.text()
        const parsed = JSON.parse(text) as { features?: WorldBuildingFeature[] }
        return {
          features: Array.isArray(parsed.features) ? parsed.features : [],
          sourceId: source.id,
          sourceUrl: url.toString(),
          license: source.license,
          attribution: source.attribution,
          cacheStatus: 'live',
          retrievedAt: new Date().toISOString(),
          rawPayloadSha256: createHash('sha256').update(text).digest('hex'),
          adapterVersion: `world-sources-${source.id}-v1`,
        }
      }
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error('No world building source available')
}

function setCors(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
}

function activeTilesets(catalog: WorldSourceCatalogEntry[], bbox: Bbox) {
  return catalog
    .filter((s) => s.kind === 'tileset' && s.enabledByDefault && bboxCovers(s.coverage, bbox))
    .map((s) => ({
      id: s.id,
      displayName: s.displayName,
      tilesetUrl: s.tilesetUrl,
      license: s.license,
      attribution: s.attribution,
      priority: s.priority,
    }))
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setCors(res)
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'method not allowed' })
    return
  }

  const q = req.query ?? {}
  // Vercel rewrites do not consistently populate req.query._path, so parse the
  // original pathname first and fall back to _path (same as api/assets.ts).
  const pathname = (req.url || '').split('?')[0]
  const match = pathname.match(/\/world-sources(?:\/(.*))?$/)
  let path = match && match[1] ? match[1].replace(/\/+$/, '') : ''
  if (!path) {
    path = typeof q._path === 'string' ? q._path : Array.isArray(q._path) ? q._path.join('/') : ''
  }
  const catalog = getWorldSourceCatalog()

  if (!path || path === 'catalog') {
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
    res.status(200).json({
      schemaVersion: 1,
      sources: catalog,
      atlasDefaultBbox: { minx: 2.345, miny: 48.853, maxx: 2.36, maxy: 48.86 },
      endpoints: {
        buildings: '/api/world-sources/buildings?bbox=minx,miny,maxx,maxy',
        tilesets: '/api/world-sources/tilesets?bbox=minx,miny,maxx,maxy',
      },
    })
    return
  }

  if (path === 'tilesets') {
    const bbox = parseBbox(q.bbox)
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
    res.status(200).json({ tilesets: bbox ? activeTilesets(catalog, bbox) : [] })
    return
  }

  if (path === 'buildings') {
    const bbox = parseBbox(q.bbox)
    if (!bbox) {
      res.status(400).json({
        error: 'invalid bbox',
        hint: 'bbox=minx,miny,maxx,maxy with span <= 0.25 degrees',
      })
      return
    }
    const controller = new AbortController()
    const onClose = () => controller.abort()
    res.on('close', onClose)
    try {
      const result = await fetchWorldBuildings(bbox, controller.signal)
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=1800')
      res.setHeader('X-World-Sources-Cache', result.cacheStatus)
      res.setHeader('X-World-Sources-Attribution', result.attribution)
      res.status(200).json(result)
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'world building source failed',
      })
    } finally {
      res.off?.('close', onClose)
    }
    return
  }

  res.status(404).json({ error: `Unknown world-sources path: ${path}` })
}
