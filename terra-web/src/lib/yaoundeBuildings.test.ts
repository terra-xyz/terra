import { describe, expect, it } from 'vitest'
import {
  YAOUNDE_BUILDINGS,
  YAOUNDE_BUILDINGS_ATTRIBUTION,
} from './yaoundeBuildings'

describe('Q-032 Yaoundé pilot building fallback', () => {
  it('ships a small clipped building sample with ODbL attribution', () => {
    expect(YAOUNDE_BUILDINGS).toHaveLength(15)
    expect(YAOUNDE_BUILDINGS_ATTRIBUTION).toContain('OpenStreetMap')
    expect(YAOUNDE_BUILDINGS_ATTRIBUTION).toContain('ODbL')
    expect(YAOUNDE_BUILDINGS_ATTRIBUTION.toLowerCase()).toContain('not cadastral')
    expect(new Set(YAOUNDE_BUILDINGS.map((building) => building.osm_id)).size).toBe(15)
    expect(YAOUNDE_BUILDINGS.some((building) => building.name === 'Soa Clinic')).toBe(true)
    expect(YAOUNDE_BUILDINGS.some((building) => building.name === null)).toBe(true)
  })

  it('keeps every footprint a closed polygon near the Soa pilot focus', () => {
    for (const building of YAOUNDE_BUILDINGS) {
      expect(building.building).toBe('yes')
      expect(building.height_m).toBeGreaterThan(0)
      expect(building.levels).toBeGreaterThan(0)
      expect(building.colour).toMatch(/^#[0-9a-f]{6}$/i)
      expect(['flat', 'gabled', 'hipped', 'pyramidal']).toContain(building.roof_shape)
      expect(building.geometry.type).toBe('Polygon')
      const ring = building.geometry.coordinates[0]
      expect(ring.length).toBeGreaterThanOrEqual(5)
      expect(ring[0]).toEqual(ring[ring.length - 1])
      for (const [lon, lat] of ring) {
        expect(lon).toBeGreaterThan(11.499)
        expect(lon).toBeLessThan(11.504)
        expect(lat).toBeGreaterThan(3.845)
        expect(lat).toBeLessThan(3.849)
      }
    }
  })
})
