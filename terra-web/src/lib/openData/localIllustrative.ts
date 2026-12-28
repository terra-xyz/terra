// Local-only illustrative parcels for demo-open mode.
//
// These are drawn by the visitor on their own device. They are never sent to
// the API, database, mirror or chain, and must always be labelled as
// illustrative — not official cadastre, not Terra-verified, not ownership.

import type { OffChainParcel } from '../api'
import {
  polygonAreaM2,
  polygonCentroid,
  sha256Hex,
  type LonLat,
} from '../geo'
import type { CacheStatus, OpenDataSourceEvidence, OpenDataProvenance } from './types'

export const ILLUSTRATIVE_PARCEL_LABEL = 'ILLUSTRATIVE PARCEL — NOT OFFICIAL CADASTRE'
export const ILLUSTRATIVE_HOLDER = 'illustrative:local'

export type IllustrativeParcel = OffChainParcel & {
  __evidence: OpenDataSourceEvidence
  __source: string
  __geometryOrigin: 'external-observation'
  __verificationState: OpenDataProvenance
  __illustrative: true
  __attributes?: Record<string, string>
}

/** Build a local-only illustrative parcel from a closed or open drawn ring. */
export async function buildIllustrativeParcel(
  vertices: { lon: number; lat: number }[],
  name: string,
): Promise<IllustrativeParcel> {
  const ring = vertices.map((v) => [v.lon, v.lat] as LonLat)
  if (ring.length < 3) throw new Error('At least 3 vertices are required')
  if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
    ring.push([ring[0][0], ring[0][1]])
  }
  const geometry = { type: 'Polygon', coordinates: [ring] }
  const geometryJson = JSON.stringify(geometry)
  const id = await sha256Hex(geometryJson)
  const geometryHash = await sha256Hex(JSON.stringify(ring))
  const area = polygonAreaM2(ring)
  const centroid = polygonCentroid(ring)
  const now = new Date().toISOString()
  const evidence: OpenDataSourceEvidence = {
    sourceId: 'local-illustrative',
    sourceRecordId: `local:${id.slice(0, 16)}`,
    sourceUrl: 'local://device-drawing',
    license: 'Local illustrative drawing — not official cadastre, no survey control',
    attribution: ILLUSTRATIVE_PARCEL_LABEL,
    retrievedAt: now,
    adapterVersion: 'local-illustrative-v1',
    featurePayloadSha256: geometryHash,
    attributes: {
      status: 'local-only',
      cadastral: 'not-official',
      accuracy: 'uncontrolled-drawing',
      centroid: `${centroid[1].toFixed(6)},${centroid[0].toFixed(6)}`,
    },
    cacheStatus: 'local' as CacheStatus,
    verificationState: 'estimated',
    illustrative: true,
  }
  return {
    id,
    name: name.trim() || 'Illustrative parcel',
    holder: ILLUSTRATIVE_HOLDER,
    status: 'illustrative',
    geometry: geometryJson,
    area_m2: area,
    created_at: now,
    updated_at: now,
    __evidence: evidence,
    __source: 'local-illustrative',
    __geometryOrigin: 'external-observation',
    __verificationState: 'estimated',
    __illustrative: true,
    __attributes: evidence.attributes,
  }
}

export function isIllustrativeParcel(parcel: OffChainParcel): boolean {
  const p = parcel as Partial<IllustrativeParcel>
  return Boolean(
    p.__illustrative ||
      p.holder === ILLUSTRATIVE_HOLDER ||
      Boolean(p.holder?.startsWith('illustrative:')) ||
      p.__evidence?.illustrative,
  )
}

export function illustrativeParcelEvidence(
  parcel: OffChainParcel,
): OpenDataSourceEvidence | undefined {
  return (parcel as Partial<IllustrativeParcel>).__evidence
}
