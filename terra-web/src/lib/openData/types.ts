// Terra Atlas — Open Data Demo (demo-open source mode).
// Read-only external geospatial data normalized into existing Terra DTOs.
// All geometry and provenance are labelled as external observation; no
// protocol writes, no chain transactions, no claim of Terra verification.

import type { BboxQuery, OffChainParcel, OsmBuildingFootprint } from '../api'

/** Cache status, visibly distinguished in the UI. */
export type CacheStatus = 'live' | 'cached' | 'bundled-fallback'

/** Provenance classification reused from existing Terra verification tiers. */
export type OpenDataProvenance = 'observed' | 'estimated'

export interface OpenDataSourceEvidence {
  sourceId: string
  sourceRecordId: string
  sourceUrl: string
  license: string
  retrievedAt: string
  adapterVersion: string
  rawPayloadSha256?: string
  cacheStatus: CacheStatus
  verificationState: OpenDataProvenance
  illustrative: boolean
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
}

/** Normalised feature with evidence metadata attached. */
export interface ObservedParcel extends OffChainParcel {
  __evidence: OpenDataSourceEvidence
  __source: string
  __geometryOrigin: 'external-observation'
  __verificationState: OpenDataProvenance
  __illustrative: boolean
}

export interface ObservedBuilding extends OsmBuildingFootprint {
  __evidence: OpenDataSourceEvidence
  __source: string
  __geometryOrigin: 'external-observation'
  __verificationState: OpenDataProvenance
  __illustrative: boolean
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
}
