// Terra World Assets — mode-scoped, cross-route registry of real-world 3D buildings.
// Every asset carries source provenance, height provenance and cache status so
// any route can render or export the exact same objects in demo-open mode.

import type { BboxQuery, OffChainParcel } from '../api'
import type {
  BuildingParcelLink,
  IllustrativeParty,
  IllustrativeRight,
  ObservedBuilding,
  OpenDataSourceEvidence,
} from '../openData/types'
import type { OpenAssetKind } from '../openData/sessionAssets'

export type WorldBbox = BboxQuery
export type WorldHeightQuality = 'mapped' | 'levels' | 'estimated' | 'mesh'
export type WorldSourceAuth = 'none' | 'cesium-ion-token' | 'google-maps-key'
export type WorldSourceKind = 'footprints' | 'tileset' | 'parcels'
export type WorldSourceStatusValue = 'idle' | 'loading' | 'ok' | 'error' | 'unavailable'

/** A normalized building asset shared by every route in the active world mode. */
export interface WorldBuildingAsset extends ObservedBuilding {
  /** Stable canonical key: `osm:way/<osm_id>` or `<source>:<id>`. */
  id: string
  /** Asset classification used by /assets, /buildings, /building/:id. */
  kind: OpenAssetKind
  /** Footprint centroid [lon, lat], precomputed for spatial selectors. */
  centroid: [number, number]
  /** Footprint bounds, precomputed for viewport culling. */
  bbox: WorldBbox
  /** Source ids that contributed evidence for this exact asset. */
  sources: string[]
  /** Highest quality height source available for this asset. */
  heightQuality: WorldHeightQuality
  /** Optional direct 3D mesh/tileset reference for this asset. */
  modelUrl?: string
  tilesetUrl?: string
}

export interface WorldCatalogEntry {
  id: string
  displayName: string
  kind: WorldSourceKind
  coverage: 'worldwide' | WorldBbox
  priority: number
  license: string
  attribution: string
  auth: WorldSourceAuth
  heightQuality: WorldHeightQuality
  features: string[]
  enabledByDefault: boolean
  endpoint?: string
  tilesetUrl?: string
  proxyKind?: 'overpass' | 'geojson'
}

export interface WorldCatalogResponse {
  schemaVersion: 1
  sources: WorldCatalogEntry[]
  endpoints?: {
    buildings?: string
    tilesets?: string
  }
}

export interface WorldTilesetLayer {
  id: string
  displayName: string
  tilesetUrl: string
  license: string
  attribution: string
  priority: number
  coverage: 'worldwide' | WorldBbox
}

export interface WorldSourceStatus {
  id: string
  displayName: string
  status: WorldSourceStatusValue
  count: number
  latencyMs: number
  attribution: string
  license: string
  error?: string
}

export interface WorldViewportChangedDetail {
  bbox: WorldBbox
  /** Route that produced the viewport, useful for demo telemetry. */
  route?: string
}

/** Result of one federated viewport fetch. */
export interface WorldAssetsFetchResult {
  buildings: WorldBuildingAsset[]
  /** Observed parcels (from direct open-data adapters), mirrored into appStore. */
  parcels: OffChainParcel[]
  links: BuildingParcelLink[]
  rights: IllustrativeRight[]
  parties: IllustrativeParty[]
  evidence: Record<string, OpenDataSourceEvidence>
  tilesets: WorldTilesetLayer[]
  sourceStatuses: WorldSourceStatus[]
  attribution: string[]
  cacheStatusBySource: Record<string, string>
  error: string | null
  bbox: WorldBbox
  fetchedAt: string
  /** True when the response came from the backend proxy rather than direct upstreams. */
  viaBackend: boolean
}
