import { describe, expect, it } from 'vitest'
import type { OsmBuildingFootprint } from './api'
import {
  DEFAULT_ATLAS_LAYERS,
  buildingHeightM,
  buildingRoofFaces,
  buildingVisual,
  selectBuildingsForTier,
} from './atlasLayers'

function footprint(overrides: Partial<OsmBuildingFootprint> = {}): OsmBuildingFootprint {
  return {
    osm_id: 1,
    name: 'Test',
    building: 'yes',
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [11.5, 3.84],
        [11.5002, 3.84],
        [11.5002, 3.8402],
        [11.5, 3.8402],
        [11.5, 3.84],
      ]],
    },
    ...overrides,
  }
}

describe('building visual provenance and attributes', () => {
  it('distinguishes mapped, levels-derived and estimated heights', () => {
    const mapped = buildingVisual(footprint({ height_m: 18.5 }))
    expect(mapped.heightSource).toBe('mapped')
    expect(mapped.heightM).toBe(18.5)

    const levels = buildingVisual(footprint({ levels: 4 }))
    expect(levels.heightSource).toBe('levels')
    expect(levels.heightM).toBeCloseTo(4 * 3.2 + 1.5)

    const estimated = buildingVisual(footprint({ building: 'office' }))
    expect(estimated.heightSource).toBe('estimated')
    expect(estimated.heightM).toBe(16)
    expect(buildingHeightM(footprint({ building: 'office' }))).toBe(16)
  })

  it('uses mapped roof shape/material/colour and approximates missing roof shapes', () => {
    const mapped = buildingVisual(
      footprint({
        height_m: 12,
        roof_shape: 'gabled',
        roof_height_m: 3,
        material: 'brick',
        colour: '#aa8866',
        roof_colour: 'darkgrey',
      }),
    )
    expect(mapped.roofShape).toBe('gabled')
    expect(mapped.roofShapeMapped).toBe(true)
    expect(mapped.roofHeightM).toBe(3)
    expect(mapped.wallHeightM).toBe(9)
    expect(mapped.wallColour).toBe('#aa8866')
    expect(mapped.roofColour).toBe('#696b6d')

    const inferred = buildingVisual(footprint({ building: 'house', height_m: 8 }))
    expect(inferred.roofShape).toBe('gabled')
    expect(inferred.roofShapeMapped).toBe(false)
    expect(inferred.roofHeightM).toBeGreaterThan(0)

    const flat = buildingVisual(footprint({ roof_shape: 'flat', height_m: 10 }))
    expect(flat.roofShape).toBe('flat')
    expect(flat.roofHeightM).toBe(0)
  })

  it('resolves material and colour fallbacks deterministically', () => {
    const brick = buildingVisual(footprint({ material: 'brick' }))
    expect(brick.wallColour).toBe('#a8715d')
    const a = buildingVisual(footprint({ osm_id: 42 }))
    const b = buildingVisual(footprint({ osm_id: 42 }))
    expect(a.wallColour).toBe(b.wallColour)
    expect(a.wallColour).toMatch(/^#[0-9a-f]{6}$/)
    // Unknown/invalid CSS values are never returned raw.
    const unsafe = buildingVisual(footprint({ colour: 'url(javascript:alert(1))' }))
    expect(unsafe.wallColour).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('approximate roof faces', () => {
  const ring = footprint().geometry.coordinates[0].map(
    ([lon, lat]) => [lon, lat] as [number, number],
  )

  it('returns no faces for flat roofs and triangular faces for shaped roofs', () => {
    expect(buildingRoofFaces(ring, buildingVisual(footprint({ roof_shape: 'flat' })))).toEqual([])
    const gabled = buildingRoofFaces(
      ring,
      buildingVisual(footprint({ height_m: 10, roof_shape: 'gabled', roof_height_m: 2 })),
    )
    expect(gabled.length).toBeGreaterThanOrEqual(2)
    for (const face of gabled) {
      expect(face.length).toBeGreaterThanOrEqual(3)
      const maxHeight = Math.max(...face.map((point) => point.heightM))
      expect(maxHeight).toBeGreaterThan(8)
      expect(maxHeight).toBeLessThanOrEqual(10)
    }
    const pyramid = buildingRoofFaces(
      ring,
      buildingVisual(footprint({ height_m: 10, roof_shape: 'pyramidal' })),
    )
    expect(pyramid.length).toBeGreaterThanOrEqual(4)
  })

  it('still uses the largest-footprint tier selection', () => {
    const small = footprint({ osm_id: 1 })
    const large = footprint({
      osm_id: 2,
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [11.5, 3.84],
          [11.501, 3.84],
          [11.501, 3.841],
          [11.5, 3.841],
          [11.5, 3.84],
        ]],
      },
    })
    expect(selectBuildingsForTier([small, large], 1, 'high').map((b) => b.osm_id)).toEqual([2])
  })
})

describe('default atlas layer toggles', () => {
  it('keeps 3D Tiles off by default and independent from parcel/building layers', () => {
    expect(DEFAULT_ATLAS_LAYERS.tiles3d).toBe(false)
    expect(DEFAULT_ATLAS_LAYERS.parcels).toBe(true)
    expect(DEFAULT_ATLAS_LAYERS.buildings).toBe(true)
    expect(DEFAULT_ATLAS_LAYERS.labels).toBe(true)
    // Each layer is an independent key on the shared layer map.
    expect(new Set(Object.keys(DEFAULT_ATLAS_LAYERS)).size).toBe(
      Object.keys(DEFAULT_ATLAS_LAYERS).length,
    )
  })
})
