// Composable catalog of free, realtime worldwide 3D building data sources.
// Built-in sources require no API key; optional global 3D Tiles providers are
// enabled only when the user supplies their own free token/key.

import { BAG_ATTRIBUTION, BAG_COVERAGE_BBOX, BAG_LICENSE, BAG_TILESET_URL } from '../openData/bagTiles'
import { OVERPASS_ENDPOINTS } from '../openData/sources/overpassBuildings'
import type { WorldBbox, WorldCatalogEntry, WorldTilesetLayer } from './types'

export const DEFAULT_WORLD_BBOX: WorldBbox = {
  minx: 2.345,
  miny: 48.853,
  maxx: 2.36,
  maxy: 48.86,
}

export const BUILTIN_SOURCES: WorldCatalogEntry[] = [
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
    id: 'bag-3dtiles',
    displayName: '3DBAG LoD 2.2 — 3D Tiles (Netherlands)',
    kind: 'tileset',
    coverage: BAG_COVERAGE_BBOX,
    priority: 40,
    license: BAG_LICENSE,
    attribution: BAG_ATTRIBUTION,
    auth: 'none',
    heightQuality: 'mesh',
    features: ['lod2.2-mesh', 'roof'],
    enabledByDefault: true,
    tilesetUrl: BAG_TILESET_URL,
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

export function bboxCovers(coverage: 'worldwide' | WorldBbox, bbox: WorldBbox): boolean {
  if (coverage === 'worldwide') return true
  return (
    bbox.maxx >= coverage.minx &&
    bbox.minx <= coverage.maxx &&
    bbox.maxy >= coverage.miny &&
    bbox.miny <= coverage.maxy
  )
}

export function bboxCenter(bbox: WorldBbox): [number, number] {
  return [(bbox.minx + bbox.maxx) / 2, (bbox.miny + bbox.maxy) / 2]
}

export function bboxIntersects(a: WorldBbox, b: WorldBbox): boolean {
  return a.maxx >= b.minx && a.minx <= b.maxx && a.maxy >= b.miny && a.miny <= b.maxy
}

export function bboxKey(bbox: WorldBbox, decimals = 4): string {
  return [bbox.minx, bbox.miny, bbox.maxx, bbox.maxy]
    .map((n) => n.toFixed(decimals))
    .join(',')
}

export function heightQualityRank(q: string): number {
  if (q === 'mesh') return 4
  if (q === 'mapped') return 3
  if (q === 'levels') return 2
  return 1
}

/** Free user-supplied credentials for optional global 3D Tiles providers. */
export function getWorldAuthTokens() {
  let ionToken = ''
  let googleKey = ''
  if (typeof localStorage !== 'undefined') {
    ionToken = localStorage.getItem('terra-ion-token') ?? ''
    googleKey = localStorage.getItem('terra-google-3d-key') ?? ''
  }
  const envKey = (import.meta.env.VITE_GOOGLE_3D_TILES_KEY as string | undefined) ?? ''
  if (!googleKey && envKey) googleKey = envKey
  return { ionToken, googleKey }
}

/** Resolve a catalog entry's auth requirement into a usable token, if any. */
export function sourceAuthValue(entry: WorldCatalogEntry): string {
  const tokens = getWorldAuthTokens()
  if (entry.auth === 'cesium-ion-token') return tokens.ionToken
  if (entry.auth === 'google-maps-key') return tokens.googleKey
  return ''
}

export function isSourceUsable(entry: WorldCatalogEntry): boolean {
  if (entry.auth === 'none') return true
  return Boolean(sourceAuthValue(entry))
}

/** Resolve the final URL for a tileset entry, appending its free credential. */
export function tilesetUrlForEntry(entry: WorldCatalogEntry): string | null {
  if (!entry.tilesetUrl || !isSourceUsable(entry)) return null
  if (entry.auth === 'cesium-ion-token') {
    return `${entry.tilesetUrl}?v=${encodeURIComponent(sourceAuthValue(entry))}`
  }
  if (entry.auth === 'google-maps-key') {
    return `${entry.tilesetUrl}?key=${encodeURIComponent(sourceAuthValue(entry))}`
  }
  return entry.tilesetUrl
}

export function resolveTilesets(
  entries: WorldCatalogEntry[],
  bbox: WorldBbox,
): WorldTilesetLayer[] {
  return entries
    .filter((e) => e.kind === 'tileset' && e.enabledByDefault && bboxCovers(e.coverage, bbox))
    .map((e) => {
      const url = tilesetUrlForEntry(e)
      return url
        ? {
            id: e.id,
            displayName: e.displayName,
            tilesetUrl: url,
            license: e.license,
            attribution: e.attribution,
            priority: e.priority,
            coverage: e.coverage,
          }
        : null
    })
    .filter((x): x is WorldTilesetLayer => x !== null)
    .sort((a, b) => b.priority - a.priority)
}
