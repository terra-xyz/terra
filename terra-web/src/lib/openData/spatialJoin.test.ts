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

  it('associates buildings inside any MultiPolygon part', () => {
    const multi = parcelWithGeometry('multi', {
      type: 'MultiPolygon',
      coordinates: [
        [[[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]],
        [[[20, 0], [20, 10], [30, 10], [30, 0], [20, 0]]],
      ],
    })
    const inFirst = building(1, [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]])
    const inSecond = building(2, [[22, 2], [22, 4], [24, 4], [24, 2], [22, 2]])
    const links = linkBuildingsToParcels([inFirst, inSecond], [multi])
    expect(links.every((l) => l.parcelId === 'multi' && l.confidence === 'high')).toBe(true)
  })

  it('treats a building centroid inside a parcel hole as unassigned', () => {
    const donut = parcelWithGeometry('donut', {
      type: 'Polygon',
      coordinates: [
        [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]],
        [[3, 3], [7, 3], [7, 7], [3, 7], [3, 3]],
      ],
    })
    const inHole = building(1, [[4, 4], [4, 6], [6, 6], [6, 4], [4, 4]])
    const inRing = building(2, [[1, 1], [1, 2], [2, 2], [2, 1], [1, 1]])
    const links = linkBuildingsToParcels([inHole, inRing], [donut])
    expect(links[0].confidence).toBe('unassigned')
    expect(links[1].confidence).toBe('high')
  })

  it('marks overlapping parcels as ambiguous rather than picking one silently', () => {
    const p1 = parcel('p1', [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]])
    const p2 = parcel('p2', [[5, 0], [5, 10], [15, 10], [15, 0], [5, 0]])
    const b = building(1, [[6, 4], [6, 6], [8, 6], [8, 4], [6, 4]])
    const links = linkBuildingsToParcels([b], [p1, p2])
    expect(links[0].confidence).toBe('ambiguous')
  })
})

function parcelWithGeometry(
  id: string,
  geometry: { type: string; coordinates: unknown },
): ObservedParcel {
  return {
    ...parcel(id, [[0, 0], [0, 1], [1, 1], [0, 0]]),
    geometry: JSON.stringify(geometry),
  }
}
