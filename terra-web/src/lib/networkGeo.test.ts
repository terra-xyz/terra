import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  boundsLabel,
  countryFeatureBounds,
  featureBounds,
  type CountriesCollection,
  type SubJurisdictionsCollection,
} from './networkGeo'
import type { DemoValidator } from './validatorDemo'

function readPublic<T>(file: string): T {
  const url = new URL(`../../public/${file}`, import.meta.url)
  return JSON.parse(readFileSync(url, 'utf8')) as T
}

describe('networkGeo bounds helpers', () => {
  it('computes bounds for a Polygon feature', () => {
    const bounds = featureBounds({
      geometry: {
        type: 'Polygon',
        coordinates: [[[2.8, 6], [4.3, 13.2], [8.6, 13.7], [5.2, 4.4], [2.8, 6]]],
      },
    })
    expect(bounds).toEqual([2.8, 4.4, 8.6, 13.7])
  })

  it('computes bounds across every polygon of a MultiPolygon', () => {
    const bounds = countryFeatureBounds({
      type: 'Feature',
      properties: { code: 'ID', name: 'Indonesia' },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[[95, -11], [141, -11], [141, 6], [95, 6]]],
          [[[120, 0], [125, 0], [125, 5], [120, 5]]],
        ],
      },
    })
    expect(bounds).toEqual([95, -11, 141, 6])
    expect(featureBounds(null)).toBeNull()
  })

  it('formats a readable bounds label', () => {
    expect(boundsLabel([2.7, 4.2, 14.7, 13.9])).toBe('4.2°N–13.9°N, 2.7°E–14.7°E')
  })
})

describe('generated /network geography data', () => {
  const countries = readPublic<CountriesCollection>('countries.geojson')
  const subs = readPublic<SubJurisdictionsCollection>('network-subjurisdictions.json')
  const validators = readPublic<DemoValidator[]>('network-validators.json')
  const jurisdictions = readPublic<Array<{ code: string }>>('network-jurisdictions.json')

  it('ships detailed country boundaries with unique ISO codes', () => {
    const codes = countries.features.map((feature) => feature.properties.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toContain('NG')
    // 1:50m Natural Earth has far more points than the old 1:110m set (~10k).
    let points = 0
    const walk = (value: unknown) => {
      if (!Array.isArray(value)) return
      if (typeof value[0] === 'number') {
        points += 1
        return
      }
      for (const item of value) walk(item)
    }
    countries.features.forEach((feature) => walk(feature.geometry.coordinates))
    expect(points).toBeGreaterThan(30_000)
  })

  it('registers admin-1 sub-jurisdictions for every demo country plus nested communities', () => {
    const registered = new Set(jurisdictions.map((item) => item.code))
    const states = subs.features.filter((feature) => feature.properties.level === 'state')
    const communities = subs.features.filter((feature) => feature.properties.level === 'community')
    expect(states.length).toBeGreaterThan(100)
    expect(communities.length).toBeGreaterThan(0)
    for (const state of states) {
      expect(registered.has(state.properties.countryCode)).toBe(true)
      expect(state.properties.parentCode).toBe(state.properties.countryCode)
      expect(state.geometry).not.toBeNull()
      expect(state.properties.centroid).toHaveLength(2)
      expect(state.properties.bounds).toHaveLength(4)
    }
    const stateCodes = new Set(states.map((state) => state.properties.code))
    for (const community of communities) {
      expect(community.properties.illustrative).toBe(true)
      expect(stateCodes.has(community.properties.parentCode)).toBe(true)
      expect(community.geometry).toBeNull()
    }
  })

  it('assigns every demo validator to a real admin-1 sub-jurisdiction', () => {
    const byCode = new Map(subs.features.map((feature) => [feature.properties.code, feature]))
    for (const validator of validators) {
      expect(validator.subJurisdictionCode).toBeTruthy()
      const sub = byCode.get(validator.subJurisdictionCode as string)
      expect(sub?.properties.countryCode).toBe(validator.country)
      expect(validator.subJurisdictionName).toBe(sub?.properties.name)
    }
  })
})
