import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  boundsLabel,
  countryFeatureBounds,
  featureBounds,
  formatAreaKm2,
  formatDistanceKm,
  geometryAreaKm2,
  geometryCentroid,
  geometryPerimeterKm,
  normalizeGeoBoundariesAdm1,
  pointInGeometry,
  type CountriesCollection,
  type SubJurisdictionsCollection,
} from './networkGeo'
import type { DemoValidator } from './validatorDemo'

function readPublic<T>(file: string): T {
  const url = new URL(`../../public/${file}`, import.meta.url)
  return JSON.parse(readFileSync(url, 'utf8')) as T
}

function listPublic(dir: string): string[] {
  return readdirSync(new URL(`../../public/${dir}/`, import.meta.url))
}

describe('networkGeo geometry helpers', () => {
  const square = {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ],
    ],
  }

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

  it('does point-in-polygon, centroid, area and perimeter on a 1° square', () => {
    expect(pointInGeometry(0.5, 0.5, square)).toBe(true)
    expect(pointInGeometry(2, 2, square)).toBe(false)
    expect(geometryCentroid(square)).toEqual([0.5, 0.5])
    const area = geometryAreaKm2(square)
    expect(area).toBeGreaterThan(11_000)
    expect(area).toBeLessThan(13_000)
    const perimeter = geometryPerimeterKm(square)
    expect(perimeter).toBeGreaterThan(390)
    expect(perimeter).toBeLessThan(450)
    expect(formatAreaKm2(area)).toMatch(/km²/)
    expect(formatDistanceKm(perimeter)).toMatch(/km/)
  })

  it('normalizes a geoBoundaries ADM1 collection while preserving local codes and communities', () => {
    const local: SubJurisdictionsCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            code: 'XX-AAA',
            countryCode: 'XX',
            name: 'Alpha',
            type: 'State',
            level: 'state',
            parentCode: 'XX',
            centroid: [1, 1],
            bounds: [0, 0, 2, 2],
            cities: [{ name: 'City A', lon: 1, lat: 1 }],
          },
          geometry: { type: 'Polygon', coordinates: square.coordinates },
        },
        {
          type: 'Feature',
          properties: {
            code: 'XX-AAA-COM',
            countryCode: 'XX',
            name: 'Alpha Community',
            type: 'Community',
            level: 'community',
            parentCode: 'XX-AAA',
            centroid: [1, 1],
            bounds: [1, 1, 1, 1],
            cities: [],
            illustrative: true,
          },
          geometry: null,
        },
      ],
    }
    const raw = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { shapeName: 'Alpha', shapeISO: '', shapeType: 'Region' },
          geometry: square,
        },
        {
          type: 'Feature',
          properties: { shapeName: 'Beta', shapeType: 'Region' },
          geometry: square,
        },
      ],
    }
    const normalized = normalizeGeoBoundariesAdm1(raw, 'XX', local.features)
    expect(normalized).not.toBeNull()
    const states = normalized!.features.filter((feature) => feature.properties.level === 'state')
    const communities = normalized!.features.filter((feature) => feature.properties.level === 'community')
    expect(states).toHaveLength(2)
    expect(states[0].properties.code).toBe('XX-AAA')
    expect(states[0].properties.cities).toHaveLength(1)
    expect(states[0].properties.source).toContain('geoBoundaries')
    expect(communities).toHaveLength(1)
    expect(states[1].properties.code).toBe('XX-2')
    expect(normalizeGeoBoundariesAdm1({ features: [] }, 'XX', [])).toBeNull()
  })
})

describe('generated /network geography data', () => {
  const countries = readPublic<CountriesCollection>('countries.geojson')
  const ng = readPublic<SubJurisdictionsCollection>('network-subjurisdictions/NG.json')
  const mn = readPublic<SubJurisdictionsCollection>('network-subjurisdictions/MN.json')
  const validators = readPublic<DemoValidator[]>('network-validators.json')
  const jurisdictions = readPublic<
    Array<{ code: string; profile?: { validationNoticeDays?: number } }>
  >('network-jurisdictions.json')

  it('ships detailed country boundaries with unique ISO codes and iso3', () => {
    const codes = countries.features.map((feature) => feature.properties.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toContain('NG')
    expect(codes).toContain('MN')
    expect(countries.features.find((feature) => feature.properties.code === 'MN')?.properties.iso3).toBe('MNG')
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

  it('ships lazy admin-1 sub-jurisdictions for every country (including Mongolia) plus nested communities', () => {
    const files = listPublic('network-subjurisdictions')
    expect(files.length).toBeGreaterThan(200)
    expect(files).toContain('MN.json')
    expect(files).toContain('NG.json')
    expect(listPublic('network-countries-hr').length).toBeGreaterThan(200)
    const mnStates = mn.features.filter((feature) => feature.properties.level === 'state')
    expect(mnStates).toHaveLength(22)
    for (const state of mnStates) {
      expect(state.geometry).not.toBeNull()
      expect(state.properties.centroid).toHaveLength(2)
      expect(state.properties.bounds).toHaveLength(4)
    }
    const ngStates = ng.features.filter((feature) => feature.properties.level === 'state')
    const ngCommunities = ng.features.filter((feature) => feature.properties.level === 'community')
    expect(ngStates).toHaveLength(37)
    expect(ngCommunities.length).toBeGreaterThan(0)
    for (const community of ngCommunities) {
      expect(community.properties.illustrative).toBe(true)
      expect(community.geometry).toBeNull()
      expect(ngStates.some((state) => state.properties.code === community.properties.parentCode)).toBe(true)
    }
    expect(ng.features.find((feature) => feature.properties.code === 'NG-LA')?.properties.profileOverride).toBeTruthy()
  })

  it('assigns every demo validator to a real admin-1 sub-jurisdiction', () => {
    const byCode = new Map<string, (typeof ng.features)[number]>()
    for (const code of new Set(validators.map((validator) => validator.country))) {
      for (const feature of readPublic<SubJurisdictionsCollection>(`network-subjurisdictions/${code}.json`).features) {
        byCode.set(feature.properties.code, feature)
      }
    }
    for (const validator of validators) {
      expect(validator.subJurisdictionCode).toBeTruthy()
      expect(validator.subJurisdictionCentroid).toHaveLength(2)
      const sub = byCode.get(validator.subJurisdictionCode as string)
      expect(sub?.properties.countryCode).toBe(validator.country)
      expect(validator.subJurisdictionName).toBe(sub?.properties.name)
    }
  })

  it('ships structured illustrative profiles for every demo country', () => {
    for (const jurisdiction of jurisdictions) {
      expect(jurisdiction.profile).toBeTruthy()
      expect(jurisdiction.profile?.validationNoticeDays).toBeGreaterThan(0)
    }
  })
})
