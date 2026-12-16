import { describe, it, expect } from 'vitest'
import {
  LOD_LEVELS,
  MAX_ZOOM_HEIGHT,
  MIN_ZOOM_HEIGHT,
  clampZoomHeight,
  heightFromLeafletZoom,
  lodFromHeight,
  lodFromLeafletZoom,
  leafletZoomFromHeight,
  zoomHeightByFactor,
} from './lod'

describe('lodash — LOD level derivation', () => {
  it('exposes the full ordered LOD level table', () => {
    expect(LOD_LEVELS).toHaveLength(9)
    expect(LOD_LEVELS.map((l) => l.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('derives LOD level from height (strictly greater than the break)', () => {
    // HEIGHT_BREAKS_M = [5_000_000, 800_000, 150_000, 30_000, 3_000, 500, 80]
    expect(lodFromHeight(10_000_000)).toBe(0)
    expect(lodFromHeight(1_000_000)).toBe(1)
    expect(lodFromHeight(100_000)).toBe(3)
    expect(lodFromHeight(10_000)).toBe(4)
    expect(lodFromHeight(1_000)).toBe(5)
    expect(lodFromHeight(40)).toBe(7)
    expect(lodFromHeight(1)).toBe(8)
    expect(lodFromHeight(0.01)).toBe(8)
  })

  it('returns the finest level when height exceeds every break', () => {
    expect(lodFromHeight(Number.MAX_SAFE_INTEGER)).toBe(0)
  })

  it('derives LOD from leaflet zoom with clamping', () => {
    // ZOOM_TO_LOD covers zoom 0..26 (centimeter-level zoom 8).
    expect(lodFromLeafletZoom(0)).toBe(0)
    expect(lodFromLeafletZoom(2)).toBe(1)
    expect(lodFromLeafletZoom(5)).toBe(2)
    expect(lodFromLeafletZoom(10)).toBe(4)
    expect(lodFromLeafletZoom(20)).toBe(7)
    expect(lodFromLeafletZoom(26)).toBe(8)
    expect(lodFromLeafletZoom(99)).toBe(8) // clamped to max
    expect(lodFromLeafletZoom(-3)).toBe(0) // clamped to min
  })

  it('maps camera heights to Leaflet zoom down to centimeter precision', () => {
    expect(leafletZoomFromHeight(60)).toBe(20)
    expect(leafletZoomFromHeight(40)).toBeCloseTo(20.58, 2)
    expect(leafletZoomFromHeight(0.01)).toBe(26)
    expect(leafletZoomFromHeight(0)).toBe(26)
  })

  it('clamps zoom height deterministically to exactly 1 cm at max precision', () => {
    expect(MIN_ZOOM_HEIGHT).toBe(0.01)
    expect(MAX_ZOOM_HEIGHT).toBe(50_000_000)
    expect(clampZoomHeight(0)).toBe(0.01)
    expect(clampZoomHeight(-5)).toBe(0.01)
    expect(clampZoomHeight(0.009999)).toBe(0.01)
    expect(clampZoomHeight(0.01)).toBe(0.01)
    expect(clampZoomHeight(123.456)).toBe(123.456)
    expect(clampZoomHeight(Number.MAX_SAFE_INTEGER)).toBe(50_000_000)
    expect(zoomHeightByFactor(0.02, 0.5)).toBe(0.01)
    expect(zoomHeightByFactor(30_000_000, 2)).toBe(50_000_000)
    expect(zoomHeightByFactor(10_000, 1e-6)).toBe(0.01)
    expect(zoomHeightByFactor(500, 1e-5)).toBe(0.01)
    expect(zoomHeightByFactor(3, 1e-3)).toBe(0.01)
    expect(zoomHeightByFactor(0.2, 0.01)).toBe(0.01)
    expect(zoomHeightByFactor(0.011, 0.5)).toBe(0.01)
  })

  it('maps Leaflet zoom back to an approximate camera height', () => {
    expect(heightFromLeafletZoom(20)).toBeCloseTo(60, 6)
    expect(heightFromLeafletZoom(26)).toBeCloseTo(0.9375, 6)
    expect(heightFromLeafletZoom(-1)).toBe(50_000_000)
  })
})
