import { describe, expect, it } from 'vitest'
import type { LonLat } from '../geo'
import { linkBuildingsToParcels, buildingsForParcel, pointInRing } from './spatialJoin'
import type { ObservedBuilding, ObservedParcel } from './types'

function parcel(id: string, ring: [number, number][]): ObservedParcel {
  return {
    id,
    name: id,
    holder: 'demo',
    status: 'registered',
    geometry: JSON.stringify({ type: 'Polygon', coordinates: [ring] }),
    area_m2: 1000,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    __evidence: {
      sourceId: 't',
      sourceRecordId: 'r',
      sourceUrl: 't',
      license: 'x',
      retrievedAt: '2026-01-01T00:00:00Z',
      adapterVersion: 'v',
      cacheStatus: 'live',
      verificationState: 'observed',
      illustrative: false,
    },
    __source: 't',
    __geometryOrigin: 'external-observation',
    __verificationState: 'observed',
    __illustrative: false,
  } as unknown as ObservedParcel
}

function building(osm_id: number, ring: [number, number][]): ObservedBuilding {
  return {
    osm_id,
    name: `b${osm_id}`,
    building: 'yes',
    height_m: null,
    levels: null,
    roof_shape: null,
    roof_height_m: null,
    material: null,
    colour: null,
    roof_material: null,
    roof_colour: null,
    geometry: { type: 'Polygon', coordinates: [ring] },
    __evidence: {
      sourceId: 't',
      sourceRecordId: 'r',
      sourceUrl: 't',
      license: 'x',
      retrievedAt: '2026-01-01T00:00:00Z',
      adapterVersion: 'v',
      cacheStatus: 'live',
      verificationState: 'observed',
      illustrative: false,
    },
    __source: 't',
    __geometryOrigin: 'external-observation',
    __verificationState: 'observed',
    __illustrative: false,
  } as unknown as ObservedBuilding
}

describe('spatialJoin', () => {
  it('associates a building inside a parcel (high confidence)', () => {
    const p = parcel('p1', [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]])
    const b = building(1, [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]])
    const links = linkBuildingsToParcels([b], [p])
    expect(links[0].confidence).toBe('high')
    expect(links[0].parcelId).toBe('p1')
  })

  it('marks a building outside any parcel as unassigned', () => {
    const p = parcel('p1', [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]])
    const b = building(1, [[20, 20], [20, 22], [22, 22], [22, 20], [20, 20]])
    const links = linkBuildingsToParcels([b], [p])
    expect(links[0].confidence).toBe('unassigned')
    expect(links[0].parcelId).toBe('')
  })

  it('buildingsForParcel returns only linked buildings', () => {
    const p1 = parcel('p1', [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]])
    const p2 = parcel('p2', [[20, 20], [20, 30], [30, 30], [30, 20], [20, 20]])
    const b1 = building(1, [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]])
    const b2 = building(2, [[22, 22], [22, 24], [24, 24], [24, 22], [22, 22]])
    const links = linkBuildingsToParcels([b1, b2], [p1, p2])
    expect(buildingsForParcel('p1', [b1, b2], links)).toHaveLength(1)
    expect(buildingsForParcel('p1', [b1, b2], links)[0].osm_id).toBe(1)
  })

  it('pointInRing rejects points outside the ring', () => {
    const ring: LonLat[] = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]
    expect(pointInRing([5, 5] as [number, number], ring)).toBe(true)
    expect(pointInRing([15, 5] as [number, number], ring)).toBe(false)
  })
})
