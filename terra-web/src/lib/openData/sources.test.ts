import { describe, expect, it } from 'vitest'
import { ignCadastre, overpassBuildings } from './sources'
import type { BboxQuery } from '../api'

describe('open data sources', () => {
  const franceBbox: BboxQuery = { minx: 2.2, miny: 48.8, maxx: 2.4, maxy: 48.9 }
  const cameroonBbox: BboxQuery = { minx: 11.5, miny: 3.8, maxx: 11.6, maxy: 3.9 }

  it('IGN cadastre claims coverage in France only', () => {
    expect(ignCadastre.covers(franceBbox)).toBe(true)
    expect(ignCadastre.covers(cameroonBbox)).toBe(false)
  })

  it('Overpass claims worldwide coverage', () => {
    expect(overpassBuildings.covers(franceBbox)).toBe(true)
    expect(overpassBuildings.covers(cameroonBbox)).toBe(true)
  })

  it('source ids and licenses are declared', () => {
    expect(ignCadastre.id).toBe('ign-cadastre')
    expect(ignCadastre.license).toContain('IGN')
    expect(overpassBuildings.id).toBe('overpass')
    expect(overpassBuildings.license).toContain('OpenStreetMap')
  })
})
