// Terra Atlas — Open Data Demo (demo-open source mode).
// Read-only external geospatial data normalized into existing Terra DTOs.
// All geometry and provenance are labelled as external observation; no
// protocol writes, no chain transactions, no claim of Terra verification.

import type { BboxQuery, OffChainParcel, OsmBuildingFootprint } from '../api'

/** Cache status, visibly distinguished in the UI. */
export type CacheStatus = 'live' | 'cached' | 'bundled-fallback' | 'local'

/** Provenance classification reused from existing Terra verification tiers. */
export type OpenDataProvenance = 'observed' | 'estimated'

/** Height provenance tiers matching the existing buildingHeightSource contract. */
export type HeightProvenance = 'mapped' | 'levels' | 'estimated'

export interface OpenDataSourceEvidence {
  sourceId: string
  sourceRecordId: string
  sourceUrl: string
  license: string
  attribution?: string
  retrievedAt: string
  adapterVersion: string
  /** SHA-256 of the exact collection response text (payload integrity only). */
  rawPayloadSha256?: string
  /** SHA-256 of this feature's normalised/raw record (payload integrity only). */
  featurePayloadSha256?: string
  /** Provider attributes/tags preserved as a sidecar, never invented. */
  attributes?: Record<string, string>
  cacheStatus: CacheStatus
  verificationState: OpenDataProvenance
  illustrative: boolean
}

/** Optional per-feature metadata used to build per-feature evidence records. */
export interface OpenDataFeatureMeta {
  recordId: string
  featurePayloadSha256?: string
  attributes?: Record<string, string>
  heightProvenance?: HeightProvenance
  illustrative?: boolean
}

/** Adapter contract. Adapted to existing BboxQuery and DTO types. */
export interface OpenDataSource {
  id: string
  displayName: string
  license: string
  attribution: string
  covers(bbox: BboxQuery): boolean
  fetchParcels?: (
    bbox: BboxQuery,
    signal: AbortSignal,
  ) => Promise<OpenDataSourceResult<OffChainParcel>>
  fetchBuildings?: (
    bbox: BboxQuery,
    signal: AbortSignal,
  ) => Promise<OpenDataSourceResult<OsmBuildingFootprint>>
}

export interface OpenDataSourceResult<T> {
  features: T[]
  retrievedAt: string
  sourceId: string
  license: string
  attribution: string
  rawPayloadSha256?: string
  cacheStatus: CacheStatus
  /** Optional original source URL (or snapshot artifact reference). */
  sourceUrl?: string
  adapterVersion?: string
  /** Keyed by String(feature.id) for parcels / String(feature.osm_id) for buildings. */
  featureMeta?: Record<string, OpenDataFeatureMeta>
  negativeCacheHit?: boolean
  staleWhileRevalidate?: boolean
  /** Snapshot metadata when this result came from a bundled AOI snapshot. */
  snapshot?: OpenDataSnapshotMeta
}

/** Normalised feature with evidence metadata attached. */
export interface ObservedParcel extends OffChainParcel {
  __evidence: OpenDataSourceEvidence
  __source: string
  __geometryOrigin: 'external-observation'
  __verificationState: OpenDataProvenance
  __illustrative: boolean
  __attributes?: Record<string, string>
}

export interface ObservedBuilding extends OsmBuildingFootprint {
  __evidence: OpenDataSourceEvidence
  __source: string
  __geometryOrigin: 'external-observation'
  __verificationState: OpenDataProvenance
  __illustrative: boolean
  __heightProvenance?: HeightProvenance
  __attributes?: Record<string, string>
}

/** Illustrative synthetic legal data, never presented as real ownership. */
export interface IllustrativeRight {
  id: string
  parcelId: string
  type: 'ownership' | 'lease' | 'mortgage' | 'easement'
  partyId: string
  shareBps: number
  illustrative: true
  simulationLabel: string
}

export interface IllustrativeParty {
  id: string
  name: string
  role: 'owner' | 'co-owner' | 'manager' | 'beneficiary'
  illustrative: true
  simulationLabel: string
}

/** A client-side computed spatial association between a building and a parcel. */
export interface BuildingParcelLink {
  buildingId: string | number
  parcelId: string
  method: 'centroid-containment'
  confidence: 'high' | 'ambiguous' | 'unassigned'
}

/** Structured open-data pipeline event, shape-compatible with DemoScenarioEvent. */
export interface OpenDataStoryEvent {
  seq: number
  t_offset_ms: number
  kind: string
  detail: string
  ref: string
  /** Real external fetch/observation event vs locally simulated illustrative data. */
  source: 'open-data' | 'simulated'
  /** Per-query run id so duplicate viewport fetches remain distinct events. */
  runId?: string
  duration_ms?: number
  count?: number
  stage?: string
}

/** Manifest describing committed bundled AOI snapshots under public/open-data/. */
export interface OpenDataSnapshotManifest {
  schemaVersion: 1
  generatedAt: string
  artifacts: OpenDataSnapshotEntry[]
}

export interface OpenDataSnapshotEntry {
  id: string
  provider: string
  kind: 'parcels' | 'buildings'
  path: string
  bbox: BboxQuery
  retrievedAt: string
  license: string
  attribution: string
  adapterVersion: string
  sha256: string
  featureCount: number
}

export interface OpenDataSnapshotMeta {
  manifestArtifactId: string
  manifestSha256: string
  artifactSha256: string
  verified: boolean
  path: string
}

/** Content shape stored in a snapshot artifact (normalised source payload). */
export interface OpenDataSnapshotArtifact<T> {
  schemaVersion: 1
  artifactId: string
  provider: string
  kind: 'parcels' | 'buildings'
  bbox: BboxQuery
  retrievedAt: string
  license: string
  attribution: string
  sourceUrl: string
  adapterVersion: string
  rawPayloadSha256?: string
  features: T[]
  featureMeta?: Record<string, OpenDataFeatureMeta>
}

/** Engine state returned to the UI. */
export interface OpenDataEngineState {
  parcels: ObservedParcel[]
  buildings: ObservedBuilding[]
  links: BuildingParcelLink[]
  rights: IllustrativeRight[]
  parties: IllustrativeParty[]
  evidence: Record<string, OpenDataSourceEvidence> // keyed by source id
  attributionLines: string[]
  loading: boolean
  error: string | null
  cacheStatusBySource: Record<string, CacheStatus>
  /** True when a parcel source (IGN cadastre) covers the requested viewport. */
  parcelSourceCovered?: boolean
  events: OpenDataStoryEvent[]
}
