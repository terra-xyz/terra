import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DEMO_ANCHORED_VERSIONS,
  DEMO_PARCELS,
  DEMO_PILOT_PARCEL_ID,
} from './demoData'
import { geometryVersionHash, polygonAreaM2, sanitizeRing, type LonLat } from './geo'

const manifestPath = fileURLToPath(
  new URL('../../public/pilot/odm/manifest.json', import.meta.url),
)
const geojsonPath = fileURLToPath(
  new URL('../../public/pilot/odm/parcel-odm.geojson', import.meta.url),
)

function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

describe('OpenDroneMap pilot fixture', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
    version: number
    demo_fixture: boolean
    pilot_parcel_id: string
    claim_address: string
    name: string
    short_name: string
    region: string
    source: string
    attribution: string
    license: string
    pipeline: {
      tool: string
      export: string
      fixture: boolean
      source_geojson_sha256: string
    }
    files: { geojson: string; geojson_sha256: string }
    geometry: {
      type: string
      vertices: number
      geometry_version: number
      geometry_version_hash: string
      geometry_sha256: string
      area_m2: number
      bounds: { west: number; south: number; east: number; north: number }
      center: [number, number]
      ring: LonLat[]
    }
    anchored_at: string
  }
  const geojsonText = readFileSync(geojsonPath, 'utf-8')
  const geojson = JSON.parse(geojsonText) as {
    type: string
    features: Array<{
      type: string
      properties: Record<string, unknown>
      geometry: { type: string; coordinates: number[][][] }
    }>
  }

  it('binds the pilot parcel claim and ODM provenance', () => {
    expect(manifest.version).toBe(1)
    expect(manifest.demo_fixture).toBe(true)
    expect(manifest.pilot_parcel_id).toBe('a11e0001d50c0a9f6b2e4c7d8f3a5b1c0d2e3f4a5b6c7d8e9f0a1b2c3d4e5f60')
    expect(manifest.pilot_parcel_id).toBe(DEMO_PILOT_PARCEL_ID)
    expect(DEMO_PARCELS[0]?.id).toBe(DEMO_PILOT_PARCEL_ID)
    expect(manifest.claim_address).toBe('5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK')
    expect(manifest.source).toBe('opendronemap')
    expect(manifest.name).toContain('OpenDroneMap')
    expect(manifest.attribution).toContain('OpenDroneMap (ODM)')
    expect(manifest.attribution).toContain('OpenStreetMap contributors (ODbL)')
    expect(manifest.license).toContain('ODbL-1.0')
    expect(manifest.pipeline.tool).toBe('OpenDroneMap (ODM)')
    expect(manifest.pipeline.fixture).toBe(true)
    expect(manifest.pipeline.export).toContain('ogr2ogr')
    expect(manifest.anchored_at).toBe('2026-09-14T10:30:00Z')
  })

  it('ships a closed GeoJSON polygon matching the manifest and demo v1 anchor', () => {
    expect(geojson.type).toBe('FeatureCollection')
    expect(geojson.features).toHaveLength(1)
    const feature = geojson.features[0]
    expect(feature.geometry.type).toBe('Polygon')
    const closed = feature.geometry.coordinates[0]
    expect(closed.length).toBe(5)
    expect(closed[0]).toEqual(closed[closed.length - 1])
    expect(feature.properties).toMatchObject({
      pilot_parcel_id: manifest.pilot_parcel_id,
      claim_address: manifest.claim_address,
      source: 'opendronemap',
      demo_fixture: true,
    })
    expect(String(feature.properties.attribution)).toContain('ODbL')

    const ring = sanitizeRing(closed)
    expect(ring).toHaveLength(manifest.geometry.vertices)
    expect(ring).toHaveLength(4)
    expect(ring).toEqual(manifest.geometry.ring)
    expect(manifest.geometry.type).toBe('Polygon')
    expect(manifest.geometry.geometry_version).toBe(1)
  })

  it('hashes the ring as the FNV geometry-version key used for styling', () => {
    const ring = manifest.geometry.ring
    const hash = geometryVersionHash(ring)
    expect(hash).toBe(manifest.geometry.geometry_version_hash)
    expect(hash).toBe('348d7b9a')
    expect(DEMO_ANCHORED_VERSIONS[1]?.geometryHash).toBe(hash)
    expect(DEMO_ANCHORED_VERSIONS[1]?.source).toBe('opendronemap')
    expect(DEMO_ANCHORED_VERSIONS[1]?.provenance).toContain('OpenDroneMap')
    expect(DEMO_ANCHORED_VERSIONS[1]?.provenance).toContain('not a cadastral survey')
    expect(sanitizeRing(DEMO_ANCHORED_VERSIONS[1]?.ring)).toEqual(ring)
    expect(DEMO_ANCHORED_VERSIONS[0]?.source).toBe('survey')
    expect(DEMO_ANCHORED_VERSIONS[0]?.geometryHash).toMatch(/^[0-9a-f]{8}$/)
    expect(DEMO_ANCHORED_VERSIONS[0]?.geometryHash).not.toBe(hash)
  })

  it('matches measured area, bounds and center', () => {
    const ring = manifest.geometry.ring
    expect(manifest.geometry.area_m2).toBeCloseTo(polygonAreaM2(ring), 2)
    const lons = ring.map(([lon]) => lon)
    const lats = ring.map(([, lat]) => lat)
    expect(manifest.geometry.bounds).toEqual({
      west: Number(Math.min(...lons).toFixed(9)),
      south: Number(Math.min(...lats).toFixed(9)),
      east: Number(Math.max(...lons).toFixed(9)),
      north: Number(Math.max(...lats).toFixed(9)),
    })
    expect(manifest.geometry.center).toEqual([
      Number(((Math.min(...lons) + Math.max(...lons)) / 2).toFixed(9)),
      Number(((Math.min(...lats) + Math.max(...lats)) / 2).toFixed(9)),
    ])
  })

  it('pins the fixture file SHA-256 hashes for provenance checks', () => {
    expect(manifest.files.geojson).toBe('parcel-odm.geojson')
    expect(manifest.files.geojson_sha256).toBe(sha256Hex(geojsonText))
    expect(manifest.pipeline.source_geojson_sha256).toBe(manifest.files.geojson_sha256)
    expect(manifest.files.geojson_sha256).toBe(
      'd03563cdd8de7ddee5ef92a1db943b553e3096d8d9c551fb07e2db570f1e81dd',
    )
    expect(manifest.geometry.geometry_sha256).toBe(
      sha256Hex(JSON.stringify(manifest.geometry.ring)),
    )
    expect(manifest.geometry.geometry_sha256).toMatch(/^[0-9a-f]{64}$/)
  })
})
