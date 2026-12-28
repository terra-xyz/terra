// 3DBAG 3D Tiles showcase (Netherlands).
//
// 3DBAG publishes LoD 2.2 building tilesets generated from Dutch BAG/DTM
// open data. We pin a released tileset version so the demo cannot silently
// change underneath the evidence trail. The tiles are an external observation
// showcase, independent from Terra's parcels/buildings layers. Clicking a tile
// returns only its own provider metadata — we never invent a parcel, building,
// owner or Terra verification state from it.

import type { BboxQuery } from '../api'

/** Pinned 3DBAG tileset release. */
export const BAG_TILESET_VERSION = 'v20261215'
export const BAG_TILESET_URL = `https://data.3dbag.nl/${BAG_TILESET_VERSION}/cesium3dtiles/lod22/tileset.json`
export const BAG_TILESET_DOCS_URL = 'https://docs.3dbag.nl/en/viewer/'
export const BAG_LICENSE = 'CC BY 4.0'
export const BAG_ATTRIBUTION =
  '3DBAG © 3D geoinformation TU Delft / 3DGI'
export const BAG_LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/'

/** Conservative Netherlands coverage box for the 3DBAG tileset. */
export const BAG_COVERAGE_BBOX: BboxQuery = {
  minx: 3.2,
  miny: 50.7,
  maxx: 7.3,
  maxy: 53.6,
}

/** Central Amsterdam showcase camera target. */
export const BAG_SHOWCASE_FOCUS = {
  longitude: 4.9041,
  latitude: 52.3676,
  height: 750,
  duration: 1.2,
}

export interface BagTilesCoverage {
  covered: boolean
  reason: 'inside-nl' | 'outside-nl'
}

export function bagTilesCoverage(bbox: BboxQuery): BagTilesCoverage {
  const centerLon = (bbox.minx + bbox.maxx) / 2
  const centerLat = (bbox.miny + bbox.maxy) / 2
  const covered =
    centerLon >= BAG_COVERAGE_BBOX.minx &&
    centerLon <= BAG_COVERAGE_BBOX.maxx &&
    centerLat >= BAG_COVERAGE_BBOX.miny &&
    centerLat <= BAG_COVERAGE_BBOX.maxy
  return { covered, reason: covered ? 'inside-nl' : 'outside-nl' }
}

/** Pinned tileset URL when the viewport is inside NL, otherwise null. */
export function bagTilesetUrlForBbox(bbox: BboxQuery): string | null {
  return bagTilesCoverage(bbox).covered ? BAG_TILESET_URL : null
}

export function bagAttributionLine(): string {
  return `${BAG_ATTRIBUTION} (${BAG_LICENSE})`
}

export interface TilesetPickResult {
  source: '3dbag'
  properties: Record<string, string>
}

interface FeatureLike {
  getPropertyIds?: () => string[]
  getProperty?: (id: string) => unknown
  getPropertyNames?: () => string[]
}

/**
 * Extract provider properties from a picked Cesium 3D Tile feature.
 * Returns null when nothing metadata-like is present; never synthesizes an id.
 */
export function extractTilesetMetadata(picked: unknown): TilesetPickResult | null {
  if (!picked || typeof picked !== 'object') return null
  const feature = picked as FeatureLike
  let ids: string[] = []
  if (typeof feature.getPropertyIds === 'function') {
    try {
      ids = feature.getPropertyIds() ?? []
    } catch {
      ids = []
    }
  }
  if (ids.length === 0 && picked && typeof picked === 'object') {
    // Fallback for pick objects / simple metadata wrappers.
    const record = picked as Record<string, unknown>
    if (record.properties && typeof record.properties === 'object') {
      ids = Object.keys(record.properties as Record<string, unknown>)
    } else if (feature.getProperty) {
      ids = []
    } else {
      ids = Object.keys(record).filter(
        (k) => k !== 'id' && k !== 'primitive' && typeof record[k] !== 'function',
      )
    }
  }
  if (ids.length === 0) return null
  const properties: Record<string, string> = {}
  for (const id of ids.slice(0, 60)) {
    if (!id || id === '__proto__' || id === 'constructor' || id === 'prototype') continue
    let value: unknown
    try {
      if (typeof feature.getProperty === 'function') value = feature.getProperty(id)
      else if ((picked as Record<string, unknown>).properties) {
        value = ((picked as Record<string, unknown>).properties as Record<string, unknown>)[id]
      } else {
        value = (picked as Record<string, unknown>)[id]
      }
    } catch {
      continue
    }
    if (value === null || value === undefined) continue
    let text: string
    if (typeof value === 'string') text = value
    else if (typeof value === 'number' || typeof value === 'boolean') text = String(value)
    else {
      try {
        const serialized = JSON.stringify(value)
        if (typeof serialized !== 'string') continue
        text = serialized
      } catch {
        continue
      }
    }
    properties[id] = text.length > 300 ? `${text.slice(0, 297)}…` : text
  }
  return Object.keys(properties).length ? { source: '3dbag', properties } : null
}
