import { describe, expect, it } from 'vitest'
import type { OsmBuildingFootprint } from '../api'
import type { ObservedBuilding } from '../openData/types'
import {
  assetsInBbox,
  buildingCanonicalId,
  footprintBbox,
  footprintCentroid,
  mergeWorldAssets,
  toWorldBuildingAsset,
} from './normalize'
import { BUILTIN_SOURCES, bboxCovers, resolveTilesets } from './sources'
import { DEFAULT_WORLD_BBOX } from './sources'

const SAMPLE: OsmBuildingFootprint = {
  osm_id: 4242,
  name: 'Sample House',
  building: 'house',
  building_part: null,
  height_m: 8,
  levels: 2,
  roof_shape: 'gabled',
  roof_height_m: 2,
  material: 'brick',
  colour: null,
  roof_material: 'tile',
  roof_colour: null,
  geometry: {
    type: 'Polygon',
    coordinates: [[[2.35, 48.855], [2.351, 48.855], [2.351, 48.856], [2.35, 48.856], [2.35, 48.855]]],
  },
}

describe('world asset normalization', () => {
  it('computes footprint bbox and centroid', () => {
    expect(footprintBbox(SAMPLE)).toEqual({
      minx: 2.35,
      miny: 48.855,
      maxx: 2.351,
      maxy: 48.856,
    })
    const [lon, lat] = footprintCentroid(SAMPLE)
    expect(lon).toBeCloseTo(2.3505, 6)
    expect(lat).toBeCloseTo(48.8555, 6)
  })

  it('preserves observed height provenance and source evidence', () => {
    const observed: ObservedBuilding = {
      ...SAMPLE,
      height_m: null,
      levels: 3,
      __source: 'overpass',
      __geometryOrigin: 'external-observation',
      __verificationState: 'observed',
      __illustrative: false,
      __heightProvenance: 'levels',
      __evidence: {
        sourceId: 'overpass',
        sourceRecordId: 'osm:way/4242',
        sourceUrl: 'https://overpass-api.de/api/interpreter',
        license: 'ODbL',
        retrievedAt: '2026-12-31T00:00:00Z',
        adapterVersion: 'overpass-v3',
        cacheStatus: 'live',
        verificationState: 'observed',
        illustrative: false,
      },
    }
    const asset = toWorldBuildingAsset(observed)
    expect(asset.id).toBe(buildingCanonicalId(observed))
    expect(asset.kind).toBe('house')
    expect(asset.heightQuality).toBe('levels')
    expect(asset.sources).toEqual(['overpass'])
    expect(asset.__evidence?.sourceRecordId).toBe('osm:way/4242')
  })

  it('merges by canonical id, upgrading height provenance and unioning sources', () => {
    const estimated = toWorldBuildingAsset({ ...SAMPLE, height_m: null, levels: null } as ObservedBuilding)
    const mapped = toWorldBuildingAsset({ ...SAMPLE, __source: 'backend' } as ObservedBuilding)
    const merged = mergeWorldAssets([estimated], [mapped])
    expect(merged).toHaveLength(1)
    expect(merged[0].heightQuality).toBe('mapped')
    expect(merged[0].sources).toEqual(['overpass', 'backend'])
  })

  it('filters assets by viewport bbox', () => {
    const asset = toWorldBuildingAsset(SAMPLE)
    expect(assetsInBbox([asset], DEFAULT_WORLD_BBOX)).toHaveLength(1)
    expect(
      assetsInBbox([asset], { minx: 4, miny: 52, maxx: 5, maxy: 53 }),
    ).toHaveLength(0)
  })
})

describe('world source catalog resolution', () => {
  it('covers the world with Overpass and restricts 3DBAG to NL', () => {
    expect(bboxCovers('worldwide', DEFAULT_WORLD_BBOX)).toBe(true)
    expect(bboxCovers(BUILTIN_SOURCES.find((s) => s.id === 'bag-3dtiles')!.coverage, DEFAULT_WORLD_BBOX)).toBe(false)
    const nl = { minx: 4.8, miny: 52.3, maxx: 4.9, maxy: 52.4 }
    expect(bboxCovers(BUILTIN_SOURCES.find((s) => s.id === 'bag-3dtiles')!.coverage, nl)).toBe(true)
  })

  it('resolves only keyless default tilesets by default', () => {
    const paris = resolveTilesets(BUILTIN_SOURCES, DEFAULT_WORLD_BBOX)
    expect(paris).toHaveLength(0)
    const amsterdam = resolveTilesets(
      BUILTIN_SOURCES,
      { minx: 4.8, miny: 52.3, maxx: 4.9, maxy: 52.4 },
    )
    expect(amsterdam.map((t) => t.id)).toEqual(['bag-3dtiles'])
  })
})
