// Backend client for the World Sources catalog and cached federated proxy.
// Everything here is optional: if the backend route is unavailable the engine
// falls back to direct free upstream queries from the browser.

import { API_BASE, DEPLOYMENT_CONTEXT } from '../constants'
import type { OsmBuildingFootprint } from '../api'
import type { WorldBbox, WorldCatalogEntry, WorldCatalogResponse, WorldTilesetLayer } from './types'
import { bboxKey } from './sources'

const WORLD_SOURCES_BASE = DEPLOYMENT_CONTEXT.isVercel
  ? '/api/world-sources'
  : `${API_BASE}/world-sources`

let catalogCache: { at: number; entries: WorldCatalogEntry[] } | null = null
const CATALOG_TTL_MS = 5 * 60 * 1000

export async function fetchWorldCatalog(signal?: AbortSignal): Promise<WorldCatalogEntry[]> {
  const now = Date.now()
  if (catalogCache && now - catalogCache.at < CATALOG_TTL_MS) return catalogCache.entries
  const res = await fetch(WORLD_SOURCES_BASE, {
    signal,
    headers: { Accept: 'application/json' },
    referrerPolicy: 'no-referrer',
  })
  if (!res.ok) throw new Error(`World catalog unavailable (${res.status})`)
  const data = (await res.json()) as WorldCatalogResponse
  if (!Array.isArray(data.sources)) throw new Error('Invalid world catalog response')
  catalogCache = { at: now, entries: data.sources }
  return data.sources
}

export interface BackendBuildingsResult {
  features: OsmBuildingFootprint[]
  sourceId: string
  sourceUrl: string
  license: string
  attribution: string
  cacheStatus: 'live' | 'cached'
  retrievedAt: string
  rawPayloadSha256: string
  adapterVersion: string
}

export async function fetchWorldBuildingsFromBackend(
  bbox: WorldBbox,
  signal: AbortSignal,
): Promise<BackendBuildingsResult> {
  const url = `${WORLD_SOURCES_BASE}/buildings?bbox=${encodeURIComponent(bboxKey(bbox, 5))}`
  const res = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
    referrerPolicy: 'no-referrer',
  })
  if (!res.ok) throw new Error(`World buildings proxy failed (${res.status})`)
  const data = (await res.json()) as BackendBuildingsResult
  if (!Array.isArray(data.features)) throw new Error('Invalid world buildings response')
  return data
}

export async function fetchWorldTilesetsFromBackend(
  bbox: WorldBbox,
  signal: AbortSignal,
): Promise<WorldTilesetLayer[]> {
  const url = `${WORLD_SOURCES_BASE}/tilesets?bbox=${encodeURIComponent(bboxKey(bbox, 5))}`
  const res = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
    referrerPolicy: 'no-referrer',
  })
  if (!res.ok) throw new Error(`World tilesets proxy failed (${res.status})`)
  const data = (await res.json()) as { tilesets?: WorldTilesetLayer[] }
  return Array.isArray(data.tilesets) ? data.tilesets : []
}
