#!/usr/bin/env node
// OpenDroneMap (ODM) pilot parcel fixture builder.
//
// Terra's one-pilot-parcel pipeline is: OpenDroneMap photogrammetry output
// (orthophoto / textured model / georeferenced bounds) -> georeferenced
// bounds GeoJSON -> canonical parcel ring + content hashes -> static fixture.
// The checked-in fixture under `public/pilot/odm/` is a deterministic demo
// sample (not a cadastral survey and not an on-chain assertion). When a real
// ODM project is available, export its bounds without any extra dependency:
//
//   ogr2ogr -f GeoJSON parcel-odm.geojson \
//     odm_georeferencing/odm_georeferenced_model.bounds.gpkg
//   node scripts/build-odm-pilot.mjs --from parcel-odm.geojson
//
// Or point at an ODM project directory whose bounds GeoJSON has already been
// exported next to the ODM outputs:
//
//   node scripts/build-odm-pilot.mjs --odm-dir /path/to/odm_project
//
// Default (no arguments) regenerates the deterministic pilot fixture from the
// Soa pilot parcel ring (matching DEMO_PARCELS[0] in `src/lib/demoData.ts`).
// Zero npm dependencies: Node built-ins only.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const PILOT_PARCEL_ID =
  'a11e0001d50c0a9f6b2e4c7d8f3a5b1c0d2e3f4a5b6c7d8e9f0a1b2c3d4e5f60'
export const PILOT_CLAIM_ADDRESS =
  '5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK'

export const ODM_ATTRIBUTION =
  'OpenDroneMap (ODM) photogrammetry · base context © OpenStreetMap contributors (ODbL)'
export const ODM_LICENSE =
  'ODbL-1.0 for OpenStreetMap base context; ODM output retains its input data terms'

const EARTH_R = 6371008.8
const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const DEFAULT_OUT_DIR = join(ROOT, 'public', 'pilot', 'odm')

const PILOT_LOT = { west: 11.501, south: 3.847, w: 0.00026, h: 0.00031 }

/** Deterministic pilot ring matching `DEMO_PARCELS[0]` (closed GeoJSON ring). */
export function defaultPilotRing() {
  const { west, south, w, h } = PILOT_LOT
  return [
    [west, south],
    [west + w, south + h * 0.08],
    [west + w * 0.92, south + h],
    [west + w * 0.08, south + h * 0.94],
    [west, south],
  ]
}

/** Drop invalid/duplicate/closing points (same rules as `sanitizeRing`). */
export function sanitizeRing(points) {
  if (!Array.isArray(points)) return []
  const out = []
  for (const point of points) {
    if (!Array.isArray(point) || point.length < 2) continue
    const lon = Number(point[0])
    const lat = Number(point[1])
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue
    const prev = out[out.length - 1]
    if (
      prev &&
      Math.abs(prev[0] - lon) < 1e-12 &&
      Math.abs(prev[1] - lat) < 1e-12
    ) {
      continue
    }
    out.push([lon, lat])
  }
  if (out.length > 1) {
    const first = out[0]
    const last = out[out.length - 1]
    if (
      Math.abs(first[0] - last[0]) < 1e-12 &&
      Math.abs(first[1] - last[1]) < 1e-12
    ) {
      out.pop()
    }
  }
  return out.length >= 3 ? out : []
}

function closeRing(openRing) {
  return [...openRing, [openRing[0][0], openRing[0][1]]]
}

/** Spherical shoelace area in m² (same model as `polygonAreaM2`). */
export function polygonAreaM2(ring) {
  const points = sanitizeRing(ring)
  const n = points.length
  if (n < 3) return 0
  const toRad = Math.PI / 180
  let sum = 0
  let lon1 = points[n - 1][0] * toRad
  let sin1 = Math.sin(points[n - 1][1] * toRad)
  for (let i = 0; i < n; i += 1) {
    const lon2 = points[i][0] * toRad
    const sin2 = Math.sin(points[i][1] * toRad)
    let dLon = lon2 - lon1
    if (dLon > Math.PI) dLon -= 2 * Math.PI
    else if (dLon < -Math.PI) dLon += 2 * Math.PI
    sum += dLon * (sin2 + sin1)
    lon1 = lon2
    sin1 = sin2
  }
  return (Math.abs(sum) * EARTH_R * EARTH_R) / 2
}

/** FNV-1a geometry-version key matching `geometryVersionHash` in `geo.ts`. */
export function geometryVersionHash(openRing) {
  let h = 0x811c9dc5 >>> 0
  const text = JSON.stringify(openRing)
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

function round(value, digits = 9) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** Build the GeoJSON fixture document for a parcel ring. */
export function buildOdmGeoJson(ring, opts = {}) {
  const openRing = sanitizeRing(ring)
  if (openRing.length < 3) throw new Error('ODM pilot ring needs at least 3 valid vertices')
  return {
    type: 'FeatureCollection',
    name: 'terra-pilot-odm-parcel',
    features: [
      {
        type: 'Feature',
        properties: {
          pilot_parcel_id: opts.parcelId ?? PILOT_PARCEL_ID,
          claim_address: opts.claimAddress ?? PILOT_CLAIM_ADDRESS,
          name: opts.name ?? 'Soa Pilot Parcel (OpenDroneMap reconstruction)',
          short_name: opts.shortName ?? 'Soa Pilot Parcel',
          region: opts.region ?? 'Soa / Yaoundé, Cameroon',
          source: 'opendronemap',
          source_detail:
            opts.sourceDetail ??
            'OpenDroneMap (ODM) photogrammetry bounds — static demo fixture',
          attribution: ODM_ATTRIBUTION,
          license: ODM_LICENSE,
          demo_fixture: true,
          note: 'Illustrative pilot footprint; not cadastral or survey-grade. No chain state is asserted.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [closeRing(openRing)],
        },
      },
    ],
  }
}

/** Build the sidecar manifest for a GeoJSON fixture document. */
export function buildOdmManifest(geojson, opts = {}) {
  const feature = geojson?.features?.find((entry) => entry?.geometry?.type === 'Polygon')
  if (!feature) throw new Error('GeoJSON must contain a Polygon feature')
  const openRing = sanitizeRing(feature.geometry.coordinates?.[0])
  if (openRing.length < 3) throw new Error('Polygon has no valid ring')
  const lons = openRing.map(([lon]) => lon)
  const lats = openRing.map(([, lat]) => lat)
  const east = Math.max(...lons)
  const west = Math.min(...lons)
  const north = Math.max(...lats)
  const south = Math.min(...lats)
  const geojsonText = `${JSON.stringify(geojson, null, 2)}\n`
  const props = feature.properties ?? {}
  return {
    version: 1,
    demo_fixture: true,
    pilot_parcel_id: props.pilot_parcel_id ?? PILOT_PARCEL_ID,
    claim_address: props.claim_address ?? PILOT_CLAIM_ADDRESS,
    name: props.name ?? 'Soa Pilot Parcel (OpenDroneMap reconstruction)',
    short_name: props.short_name ?? 'Soa Pilot Parcel',
    region: props.region ?? 'Soa / Yaoundé, Cameroon',
    source: 'opendronemap',
    attribution: ODM_ATTRIBUTION,
    license: ODM_LICENSE,
    pipeline: {
      tool: 'OpenDroneMap (ODM)',
      stage: 'photogrammetry → georeferenced bounds → canonical parcel ring',
      outputs: [
        'odm_orthophoto/odm_orthophoto.tif',
        'odm_texturing/odm_textured_model_geo.obj',
        'odm_georeferencing/odm_georeferenced_model.bounds.gpkg',
      ],
      export:
        'ogr2ogr -f GeoJSON parcel-odm.geojson odm_georeferencing/odm_georeferenced_model.bounds.gpkg',
      fixture: opts.fixture ?? true,
      source_geojson_sha256:
        opts.sourceGeojsonSha256 ?? sha256Hex(geojsonText),
    },
    files: {
      geojson: 'parcel-odm.geojson',
      geojson_sha256: sha256Hex(geojsonText),
    },
    geometry: {
      type: 'Polygon',
      vertices: openRing.length,
      geometry_version: 1,
      geometry_version_hash: geometryVersionHash(openRing),
      geometry_sha256: sha256Hex(JSON.stringify(openRing)),
      area_m2: round(polygonAreaM2(openRing), 3),
      bounds: {
        west: round(west),
        south: round(south),
        east: round(east),
        north: round(north),
      },
      center: [
        round((west + east) / 2),
        round((south + north) / 2),
      ],
      ring: openRing,
    },
    anchored_at: '2026-09-14T10:30:00Z',
    note: 'Demo-only OpenDroneMap pilot fixture. Not a cadastral survey; Live mode reads authoritative GeometryVersion mirrors.',
  }
}

export function writeOdmFixture(ring, outDir = DEFAULT_OUT_DIR, opts = {}) {
  mkdirSync(outDir, { recursive: true })
  const geojson = buildOdmGeoJson(ring, opts)
  const geojsonText = `${JSON.stringify(geojson, null, 2)}\n`
  const manifest = buildOdmManifest(geojson, opts)
  writeFileSync(join(outDir, 'parcel-odm.geojson'), geojsonText)
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return { geojsonPath: join(outDir, 'parcel-odm.geojson'), manifestPath: join(outDir, 'manifest.json'), manifest }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

function argValue(argv, flag) {
  const index = argv.indexOf(flag)
  return index >= 0 ? argv[index + 1] : null
}

function main(argv = process.argv.slice(2)) {
  let outDir = DEFAULT_OUT_DIR
  const outArg = argValue(argv, '--out')
  if (outArg) outDir = resolve(outArg)

  const fromPath = argValue(argv, '--from')
  const odmDir = argValue(argv, '--odm-dir')
  let geojson = null
  let sourcePath = null
  let sourceSha = null

  if (fromPath) {
    sourcePath = resolve(fromPath)
    geojson = readJson(sourcePath)
    sourceSha = sha256Hex(readFileSync(sourcePath))
  } else if (odmDir) {
    const dir = resolve(odmDir)
    const exported = join(dir, 'odm_georeferencing', 'odm_georeferenced_model.bounds.geojson')
    const gpkg = join(dir, 'odm_georeferencing', 'odm_georeferenced_model.bounds.gpkg')
    if (existsSync(exported)) {
      sourcePath = exported
      geojson = readJson(exported)
      sourceSha = sha256Hex(readFileSync(exported))
    } else if (existsSync(gpkg)) {
      throw new Error(
        'Found ODM bounds GeoPackage; export a GeoJSON first (no runtime deps):\n' +
          `  ogr2ogr -f GeoJSON parcel-odm.geojson "${gpkg}"\n` +
          '  node scripts/build-odm-pilot.mjs --from parcel-odm.geojson',
      )
    } else {
      throw new Error(`No ODM bounds GeoJSON or GeoPackage found under ${dir}`)
    }
  }

  if (geojson) {
    const feature = geojson?.features?.find((entry) => entry?.geometry?.type === 'Polygon')
    const ring = sanitizeRing(feature?.geometry?.coordinates?.[0])
    if (ring.length < 3) throw new Error(`No valid Polygon ring in ${sourcePath}`)
    const result = writeOdmFixture(ring, outDir, {
      sourceGeojsonSha256: sourceSha,
      fixture: false,
      sourceDetail: `OpenDroneMap (ODM) bounds export from ${sourcePath}`,
    })
    console.log(
      `ODM pilot fixture written: ${result.manifestPath} (hash ${result.manifest.geometry.geometry_version_hash}, ${result.manifest.geometry.vertices} vertices)`,
    )
    return result
  }

  const result = writeOdmFixture(defaultPilotRing(), outDir)
  console.log(
    `ODM pilot fixture written: ${result.manifestPath} (hash ${result.manifest.geometry.geometry_version_hash}, ${result.manifest.geometry.vertices} vertices)`,
  )
  return result
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main()
}
