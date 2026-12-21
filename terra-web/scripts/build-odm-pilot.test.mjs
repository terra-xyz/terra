import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_OUT_DIR,
  ODM_ATTRIBUTION,
  ODM_LICENSE,
  PILOT_CLAIM_ADDRESS,
  PILOT_PARCEL_ID,
  buildOdmGeoJson,
  buildOdmManifest,
  defaultPilotRing,
  geometryVersionHash,
  polygonAreaM2,
  sanitizeRing,
  sha256Hex,
  writeOdmFixture,
} from './build-odm-pilot.mjs'

const scriptPath = fileURLToPath(new URL('./build-odm-pilot.mjs', import.meta.url))

describe('build-odm-pilot helpers', () => {
  it('generates the deterministic pilot ring with a closed GeoJSON shape', () => {
    const ring = defaultPilotRing()
    expect(ring).toHaveLength(5)
    expect(ring[0]).toEqual(ring[ring.length - 1])
    const open = sanitizeRing(ring)
    expect(open).toHaveLength(4)
    expect(geometryVersionHash(open)).toBe('348d7b9a')
    expect(polygonAreaM2(open)).toBeGreaterThan(800)
    expect(polygonAreaM2(open)).toBeLessThan(900)
  })

  it('drops duplicate, invalid and closing points like sanitizeRing', () => {
    expect(
      sanitizeRing([
        [0, 0],
        [0, 0],
        [1, 0],
        [1, Number.NaN],
        [2, 95],
        [1, 1],
        [0, 0],
      ]),
    ).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ])
    expect(sanitizeRing(null)).toEqual([])
    expect(sanitizeRing([[0, 0], [1, 1]])).toEqual([])
    expect(() => buildOdmGeoJson([[0, 0], [1, 1]])).toThrow(/at least 3 valid vertices/)
  })

  it('builds GeoJSON with ODM attribution and ODbL license metadata', () => {
    const geojson = buildOdmGeoJson(defaultPilotRing(), {
      parcelId: 'parcel-test',
      claimAddress: 'claim-test',
      name: 'Test Parcel',
      shortName: 'Test',
      region: 'Test Region',
    })
    expect(geojson.type).toBe('FeatureCollection')
    const feature = geojson.features[0]
    expect(feature.properties).toMatchObject({
      pilot_parcel_id: 'parcel-test',
      claim_address: 'claim-test',
      name: 'Test Parcel',
      short_name: 'Test',
      region: 'Test Region',
      source: 'opendronemap',
      attribution: ODM_ATTRIBUTION,
      license: ODM_LICENSE,
      demo_fixture: true,
    })
    expect(ODM_ATTRIBUTION).toContain('OpenDroneMap (ODM)')
    expect(ODM_ATTRIBUTION).toContain('OpenStreetMap contributors (ODbL)')
    expect(ODM_LICENSE).toContain('ODbL-1.0')
    const ring = feature.geometry.coordinates[0]
    expect(ring).toHaveLength(5)
    expect(ring[0]).toEqual(ring[ring.length - 1])
  })

  it('builds manifest hashes, bounds and area from the GeoJSON ring', () => {
    const geojson = buildOdmGeoJson(defaultPilotRing())
    const manifest = buildOdmManifest(geojson)
    const ring = manifest.geometry.ring
    const geojsonText = `${JSON.stringify(geojson, null, 2)}\n`
    expect(manifest.version).toBe(1)
    expect(manifest.demo_fixture).toBe(true)
    expect(manifest.source).toBe('opendronemap')
    expect(manifest.files.geojson).toBe('parcel-odm.geojson')
    expect(manifest.files.geojson_sha256).toBe(sha256Hex(geojsonText))
    expect(manifest.pipeline.source_geojson_sha256).toBe(manifest.files.geojson_sha256)
    expect(manifest.geometry.geometry_version_hash).toBe(geometryVersionHash(ring))
    expect(manifest.geometry.geometry_sha256).toBe(sha256Hex(JSON.stringify(ring)))
    expect(manifest.geometry.vertices).toBe(4)
    expect(manifest.geometry.area_m2).toBe(Number(polygonAreaM2(ring).toFixed(3)))
    expect(manifest.claim_address).toBe(PILOT_CLAIM_ADDRESS)
    expect(manifest.pilot_parcel_id).toBe(PILOT_PARCEL_ID)

    const exported = buildOdmManifest(geojson, {
      fixture: false,
      sourceGeojsonSha256: 'deadbeef',
    })
    expect(exported.pipeline.fixture).toBe(false)
    expect(exported.pipeline.source_geojson_sha256).toBe('deadbeef')
    expect(exported.files.geojson_sha256).toBe(manifest.files.geojson_sha256)
    expect(() => buildOdmManifest({ features: [] })).toThrow(/Polygon feature/)
  })

  it('writes the checked-in deterministic fixture byte-for-byte', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'terra-odm-'))
    const result = writeOdmFixture(defaultPilotRing(), outDir)
    expect(readFileSync(result.manifestPath, 'utf-8')).toBe(
      readFileSync(join(DEFAULT_OUT_DIR, 'manifest.json'), 'utf-8'),
    )
    expect(readFileSync(join(outDir, 'parcel-odm.geojson'), 'utf-8')).toBe(
      readFileSync(join(DEFAULT_OUT_DIR, 'parcel-odm.geojson'), 'utf-8'),
    )
  })

  it('imports a supplied ODM GeoJSON bounds export through --from', () => {
    const work = mkdtempSync(join(tmpdir(), 'terra-odm-from-'))
    const inputPath = join(work, 'bounds.geojson')
    const outDir = join(work, 'out')
    const inputRing = [
      [11.51, 3.85],
      [11.5103, 3.8501],
      [11.51025, 3.8504],
      [11.51002, 3.8503],
      [11.51, 3.85],
    ]
    writeFileSync(
      inputPath,
      `${JSON.stringify(
        {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { note: 'exported ODM bounds' },
              geometry: { type: 'Polygon', coordinates: [inputRing] },
            },
          ],
        },
        null,
        2,
      )}\n`,
    )
    const stdout = execFileSync(
      process.execPath,
      [scriptPath, '--out', outDir, '--from', inputPath],
      { encoding: 'utf-8' },
    )
    expect(stdout).toMatch(/ODM pilot fixture written/)
    const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf-8'))
    const geojson = JSON.parse(readFileSync(join(outDir, 'parcel-odm.geojson'), 'utf-8'))
    const openRing = sanitizeRing(geojson.features[0].geometry.coordinates[0])
    expect(openRing).toEqual(sanitizeRing(inputRing))
    expect(manifest.geometry.ring).toEqual(openRing)
    expect(manifest.geometry.geometry_version_hash).toBe(geometryVersionHash(openRing))
    expect(manifest.demo_fixture).toBe(true)
    expect(manifest.pipeline.fixture).toBe(false)
    expect(manifest.pipeline.source_geojson_sha256).toBe(
      sha256Hex(readFileSync(inputPath)),
    )
    expect(manifest.files.geojson_sha256).not.toBe(
      manifest.pipeline.source_geojson_sha256,
    )
  })
})
