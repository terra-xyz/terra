#!/usr/bin/env node
// Build the /network map geography and sub-jurisdiction registry from Natural
// Earth open data (public domain).
//
// Sources
//   ne_50m_admin_0_countries.geojson        1:50m country boundaries (world view)
//   ne_10m_admin_0_countries.geojson        1:10m country boundaries (high-res overlay)
//   ne_10m_admin_1_states_provinces.geojson 1:10m state/province boundaries (all countries)
//
// Outputs (committed, served as static assets)
//   public/countries.geojson                  country polygons (code/name/continent/iso3)
//   public/network-countries-hr/<code>.json   optional 1:10m country outlines (lazy per country)
//   public/network-subjurisdictions/<code>.json
//                                             admin-1 sub-jurisdictions for every country
//                                             present in Natural Earth, plus illustrative
//                                             community-level demo entries for the demo countries
//   public/network-validators.json            adds subJurisdictionCode/name/centroid to
//                                             each demo validator (from presence point-in-polygon)
//
// The frontend also offers optional live high-detail geoBoundaries ADM1 loading
// per selected country (CORS-enabled, ODbL 1.0); these bundled Natural Earth
// files are the offline fallback and the world-view layer.
//
// Boundaries are generalized for display only. They are map context, not survey
// or legal-delimitation evidence (see docs/geospatial-data.md).
//
// Usage: node scripts/build-network-geo.mjs
// Downloads are cached under node_modules/.cache/terra-network-geo/ (gitignored).

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const WEB = join(HERE, '..')
const PUBLIC = join(WEB, 'public')
const CACHE = join(WEB, 'node_modules', '.cache', 'terra-network-geo')
const SUB_DIR = join(PUBLIC, 'network-subjurisdictions')
const HR_DIR = join(PUBLIC, 'network-countries-hr')

const SOURCES = {
  countries50: {
    file: 'ne_50m_admin_0_countries.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson',
  },
  countries10: {
    file: 'ne_10m_admin_0_countries.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson',
  },
  admin1: {
    file: 'ne_10m_admin_1_states_provinces.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson',
  },
}

// Douglas-Peucker tolerances in degrees. Country world outlines stay light;
// per-country high-res outlines and admin-1 files are lazy-loaded on demand.
const COUNTRY_SIMPLIFY_DEG = 0.02
const COUNTRY_HR_SIMPLIFY_DEG = 0.001
const SUB_SIMPLIFY_DEG = 0.005
const COORD_DECIMALS = 4

async function loadSource(key) {
  const { file, url } = SOURCES[key]
  mkdirSync(CACHE, { recursive: true })
  const path = join(CACHE, file)
  if (!existsSync(path)) {
    process.stderr.write(`downloading ${url}\n`)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`failed to download ${url}: ${res.status}`)
    writeFileSync(path, Buffer.from(await res.arrayBuffer()))
  }
  return JSON.parse(readFileSync(path, 'utf8'))
}

function sqSegDist(p, a, b) {
  let x = a[0]
  let y = a[1]
  let dx = b[0] - x
  let dy = b[1] - y
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy)
    if (t > 1) {
      x = b[0]
      y = b[1]
    } else if (t > 0) {
      x += dx * t
      y += dy * t
    }
  }
  dx = p[0] - x
  dy = p[1] - y
  return dx * dx + dy * dy
}

function simplifyOpen(points, tol) {
  const n = points.length
  if (n <= 2) return points
  const sqTol = tol * tol
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const stack = [[0, n - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()
    let maxDist = 0
    let index = -1
    for (let i = first + 1; i < last; i++) {
      const d = sqSegDist(points[i], points[first], points[last])
      if (d > maxDist) {
        maxDist = d
        index = i
      }
    }
    if (maxDist > sqTol && index !== -1) {
      keep[index] = 1
      stack.push([first, index], [index, last])
    }
  }
  const out = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i])
  return out
}

function roundCoord(value) {
  const factor = 10 ** COORD_DECIMALS
  return Math.round(value * factor) / factor
}

function simplifyRing(ring, tol) {
  if (!ring.length) return ring
  const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
  const pts = closed ? ring.slice(0, -1) : ring.slice()
  const unique = []
  for (const p of pts) {
    const rounded = [roundCoord(p[0]), roundCoord(p[1])]
    const prev = unique[unique.length - 1]
    if (!prev || prev[0] !== rounded[0] || prev[1] !== rounded[1]) unique.push(rounded)
  }
  if (unique.length < 3) return ring.map((p) => [roundCoord(p[0]), roundCoord(p[1])])
  const simplified = simplifyOpen(unique, tol)
  if (simplified.length < 3) return unique.concat([unique[0]])
  simplified.push(simplified[0])
  return simplified
}

function simplifyGeometry(geometry, tol) {
  if (!geometry) return geometry
  if (geometry.type === 'Polygon') {
    return { type: 'Polygon', coordinates: geometry.coordinates.map((ring) => simplifyRing(ring, tol)) }
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((poly) => poly.map((ring) => simplifyRing(ring, tol))),
    }
  }
  return geometry
}

function geometryBounds(geometry) {
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  const walk = (value) => {
    if (!Array.isArray(value)) return
    if (typeof value[0] === 'number') {
      if (value[0] < minLon) minLon = value[0]
      if (value[0] > maxLon) maxLon = value[0]
      if (value[1] < minLat) minLat = value[1]
      if (value[1] > maxLat) maxLat = value[1]
      return
    }
    for (const item of value) walk(item)
  }
  walk(geometry.coordinates)
  return [roundCoord(minLon), roundCoord(minLat), roundCoord(maxLon), roundCoord(maxLat)]
}

function ringArea(ring) {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  }
  return sum / 2
}

function ringCentroid(ring) {
  let area = 0
  let cx = 0
  let cy = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const cross = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
    area += cross
    cx += (ring[j][0] + ring[i][0]) * cross
    cy += (ring[j][1] + ring[i][1]) * cross
  }
  if (Math.abs(area) < 1e-12) {
    let sx = 0
    let sy = 0
    for (const p of ring) {
      sx += p[0]
      sy += p[1]
    }
    return [sx / ring.length, sy / ring.length]
  }
  return [cx / (3 * area), cy / (3 * area)]
}

function geometryCentroid(geometry) {
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : []
  let best = null
  let bestArea = -1
  for (const poly of polygons) {
    const outer = poly[0]
    if (!outer || outer.length < 3) continue
    const area = Math.abs(ringArea(outer))
    if (area > bestArea) {
      bestArea = area
      best = outer
    }
  }
  const [lon, lat] = best ? ringCentroid(best) : [0, 0]
  return [Math.round(lon * 10000) / 10000, Math.round(lat * 10000) / 10000]
}

function pointInRing(lon, lat, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    if (intersects) inside = !inside
  }
  return inside
}

function pointInGeometry(lon, lat, geometry) {
  if (!geometry) return false
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : []
  for (const poly of polygons) {
    if (!poly[0] || !pointInRing(lon, lat, poly[0])) continue
    let inHole = false
    for (let i = 1; i < poly.length; i++) {
      if (pointInRing(lon, lat, poly[i])) {
        inHole = true
        break
      }
    }
    if (!inHole) return true
  }
  return false
}

function uniqueCountryCode(feature, seen, fallbackIndex) {
  const p = feature.properties
  const isoA2 = p.ISO_A2 && p.ISO_A2 !== '-99' ? p.ISO_A2 : null
  const isoA2Eh = p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : null
  let code = isoA2Eh || isoA2 || p.ADM0_A3
  if (!code || code === '-99') code = p.ADM0_A3
  if (seen.has(code)) code = p.ADM0_A3
  if (seen.has(code)) code = `${code}-${fallbackIndex}`
  seen.add(code)
  return code
}

function buildCountries(raw) {
  const out = []
  const seen = new Set()
  for (let i = 0; i < raw.features.length; i++) {
    const feature = raw.features[i]
    const p = feature.properties
    const code = uniqueCountryCode(feature, seen, i)
    out.push({
      type: 'Feature',
      properties: {
        code,
        name: p.NAME_EN || p.NAME || p.ADMIN,
        continent: p.CONTINENT,
        iso3: p.ADM0_A3,
      },
      geometry: simplifyGeometry(feature.geometry, COUNTRY_SIMPLIFY_DEG),
    })
  }
  return { type: 'FeatureCollection', features: out }
}

/**
 * High-resolution (1:10m) country outlines, keyed by our 2/3-letter country
 * code, served lazily when a country is selected.
 */
function buildHighResCountries(raw10, countries) {
  const iso3ToCode = new Map()
  for (const feature of countries.features) {
    const iso3 = feature.properties.iso3
    if (iso3 && !iso3ToCode.has(iso3)) iso3ToCode.set(iso3, feature.properties.code)
  }
  const byCode = new Map()
  for (const feature of raw10.features) {
    const p = feature.properties
    const code = iso3ToCode.get(p.ADM0_A3)
    if (!code) continue
    byCode.set(code, {
      type: 'Feature',
      properties: {
        code,
        name: p.NAME_EN || p.NAME || p.ADMIN,
        continent: p.CONTINENT,
        iso3: p.ADM0_A3,
      },
      geometry: simplifyGeometry(feature.geometry, COUNTRY_HR_SIMPLIFY_DEG),
    })
  }
  return byCode
}

// Illustrative community-level demo entries. Deliberately NO-geometry point
// records: they prove arbitrary nesting for community-level jurisdictions
// without inventing administrative boundaries. Clearly marked
// `illustrative: true`; replace with registered community polygons when the
// protocol has that data.
const DEMO_COMMUNITIES = [
  {
    code: 'NG-LA-LEKKI',
    parentName: 'Lagos',
    name: 'Lekki Peninsula Community',
    type: 'Community',
    centroid: [3.48, 6.44],
  },
  {
    code: 'NG-LA-IKEJA',
    parentName: 'Lagos',
    name: 'Ikeja Community',
    type: 'Community',
    centroid: [3.342, 6.601],
  },
  {
    code: 'KE-110-KIBERA',
    parentName: 'Nairobi',
    name: 'Kibera Community',
    type: 'Community',
    centroid: [36.79, -1.313],
  },
]

// Illustrative sub-jurisdiction profile overrides (demo records, not legal
// advice). Countries carry their base profile in network-jurisdictions.json.
const DEMO_PROFILE_OVERRIDES = {
  'NG-LA': {
    validationNoticeDays: 7,
    requiredSignatories: ['Lagos State Governor', 'Lagos State Surveyor-General'],
    taxCadence: 'annual state land charge',
  },
  'NG-FC': {
    validationNoticeDays: 10,
    requiredSignatories: ['FCT Minister', 'FCDA Survey Department'],
  },
  'KE-110': {
    validationNoticeDays: 14,
    requiredSignatories: ['Nairobi County Governor', 'County Director of Physical Planning'],
  },
  'NG-LA-LEKKI': {
    taxCadence: 'community development levy',
    requiredDocuments: ['Community attestation', 'Registered survey plan', 'Certificate of Occupancy'],
  },
  'NG-LA-IKEJA': {
    validationNoticeDays: 5,
  },
}

function buildAllSubJurisdictions(rawAdmin1, jurisdictions) {
  const jurisdictionByCode = new Map(jurisdictions.map((j) => [j.code, j]))
  const byCountry = new Map()
  const seenCodes = new Map()
  const subFeatureByCode = new Map()
  const originalByCode = new Map()

  for (const feature of rawAdmin1.features) {
    const p = feature.properties
    const countryCode = p.iso_a2
    if (!countryCode || countryCode === '-99') continue
    const used = seenCodes.get(countryCode) ?? new Set()
    let code = p.iso_3166_2 || `${countryCode}-${p.adm1_code}`
    if (!code) code = `${countryCode}-${used.size + 1}`
    if (used.has(code)) code = `${code}-${used.size + 1}`
    used.add(code)
    seenCodes.set(countryCode, used)

    const simplified = simplifyGeometry(feature.geometry, SUB_SIMPLIFY_DEG)
    const centroid = geometryCentroid(feature.geometry)
    const sub = {
      type: 'Feature',
      properties: {
        code,
        countryCode,
        name: p.name || p.name_en || code,
        type: p.type_en || p.type || 'State',
        level: 'state',
        parentCode: countryCode,
        centroid,
        bounds: geometryBounds(simplified),
        cities: [],
        illustrative: false,
      },
      geometry: simplified,
    }
    const override = DEMO_PROFILE_OVERRIDES[code]
    if (override) sub.properties.profileOverride = override
    const list = byCountry.get(countryCode) ?? []
    list.push(sub)
    byCountry.set(countryCode, list)
    subFeatureByCode.set(code, sub)
    originalByCode.set(code, { countryCode, geometry: feature.geometry })
  }

  // Match each jurisdiction's demo cities to a real admin-1 polygon.
  for (const jurisdiction of jurisdictions) {
    const list = byCountry.get(jurisdiction.code) ?? []
    for (const city of jurisdiction.cities ?? []) {
      const hit = list.find(
        (feature) =>
          feature.geometry &&
          originalByCode.has(feature.properties.code) &&
          pointInGeometry(city.lon, city.lat, originalByCode.get(feature.properties.code).geometry),
      )
      if (hit) hit.properties.cities.push({ name: city.name, lon: city.lon, lat: city.lat })
    }
  }

  // Add illustrative community-level entries under their parent state.
  for (const community of DEMO_COMMUNITIES) {
    const parent = [...subFeatureByCode.values()].find(
      (f) =>
        f.properties.level === 'state' &&
        f.properties.name.toLowerCase() === community.parentName.toLowerCase() &&
        (byCountry.get(community.code.slice(0, 2)) ?? []).includes(f),
    )
    const parentCountry = [...byCountry.entries()].find(([, list]) => list.includes(parent ?? {}))?.[0]
    if (!parent) continue
    const countryCode = parentCountry ?? parent.properties.countryCode
    if (!byCountry.has(countryCode)) continue
    if (subFeatureByCode.has(community.code)) continue
    const entry = {
      type: 'Feature',
      properties: {
        code: community.code,
        countryCode,
        name: community.name,
        type: community.type,
        level: 'community',
        parentCode: parent.properties.code,
        centroid: community.centroid,
        bounds: [
          community.centroid[0],
          community.centroid[1],
          community.centroid[0],
          community.centroid[1],
        ],
        cities: [],
        illustrative: true,
      },
      geometry: null,
    }
    const override = DEMO_PROFILE_OVERRIDES[community.code]
    if (override) entry.properties.profileOverride = override
    byCountry.get(countryCode).push(entry)
    subFeatureByCode.set(community.code, entry)
  }

  return { byCountry, subFeatureByCode, originalByCode, jurisdictionByCode }
}

function nearestSubForPoint(countryCode, lon, lat, features) {
  let nearest = null
  let nearestDist = Infinity
  for (const feature of features) {
    if (feature.properties.countryCode !== countryCode) continue
    if (feature.properties.level !== 'state') continue
    const [clon, clat] = feature.properties.centroid
    const d = (clon - lon) ** 2 + (clat - lat) ** 2
    if (d < nearestDist) {
      nearestDist = d
      nearest = feature
    }
  }
  return nearest
}

function assignValidators(validators, originalByCode, subFeatureByCode) {
  const original = [...originalByCode.entries()].map(([code, item]) => ({
    code,
    ...item,
  }))
  return validators.map((validator) => {
    const next = { ...validator }
    if (!validator.presence) return next
    const lat = validator.presence.latE7 / 1e7
    const lon = validator.presence.lonE7 / 1e7
    const match = original.find(
      (item) => item.countryCode === validator.country && pointInGeometry(lon, lat, item.geometry),
    )
    let sub = match ? subFeatureByCode.get(match.code) : undefined
    if (!sub) {
      const candidates = [...subFeatureByCode.values()]
      sub = nearestSubForPoint(validator.country, lon, lat, candidates)
    }
    if (sub) {
      next.subJurisdictionCode = sub.properties.code
      next.subJurisdictionName = sub.properties.name
      next.subJurisdictionCentroid = sub.properties.centroid
    }
    return next
  })
}

function cleanJsonDir(dir) {
  mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.json')) unlinkSync(join(dir, name))
  }
}

async function main() {
  const rawCountries50 = await loadSource('countries50')
  const rawCountries10 = await loadSource('countries10')
  const rawAdmin1 = await loadSource('admin1')
  const jurisdictions = JSON.parse(readFileSync(join(PUBLIC, 'network-jurisdictions.json'), 'utf8'))
  const validators = JSON.parse(readFileSync(join(PUBLIC, 'network-validators.json'), 'utf8'))

  const countries = buildCountries(rawCountries50)
  const highRes = buildHighResCountries(rawCountries10, countries)
  const { byCountry, originalByCode, subFeatureByCode } = buildAllSubJurisdictions(
    rawAdmin1,
    jurisdictions,
  )
  const updatedValidators = assignValidators(validators, originalByCode, subFeatureByCode)

  writeFileSync(join(PUBLIC, 'countries.geojson'), JSON.stringify(countries))

  cleanJsonDir(HR_DIR)
  let hrBytes = 0
  for (const [code, feature] of highRes) {
    const json = JSON.stringify({ type: 'FeatureCollection', features: [feature] })
    hrBytes += json.length
    writeFileSync(join(HR_DIR, `${code}.json`), json)
  }

  cleanJsonDir(SUB_DIR)
  let subBytes = 0
  let subFiles = 0
  let stateCount = 0
  let communityCount = 0
  for (const [countryCode, features] of [...byCountry.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const json = JSON.stringify({ type: 'FeatureCollection', features })
    subBytes += json.length
    subFiles += 1
    for (const feature of features) {
      if (feature.properties.level === 'state') stateCount += 1
      else communityCount += 1
    }
    writeFileSync(join(SUB_DIR, `${countryCode}.json`), json)
  }

  writeFileSync(join(PUBLIC, 'network-validators.json'), JSON.stringify(updatedValidators))

  console.log(
    `countries: ${countries.features.length} features, ${(JSON.stringify(countries).length / 1024).toFixed(0)} KB`,
  )
  console.log(
    `high-res countries: ${highRes.size} files, ${(hrBytes / 1024).toFixed(0)} KB total (lazy per country)`,
  )
  console.log(
    `sub-jurisdictions: ${subFiles} country files, ${stateCount} admin-1 states + ${communityCount} illustrative communities, ${(subBytes / 1024).toFixed(0)} KB total (lazy per country)`,
  )
  for (const validator of updatedValidators) {
    console.log(
      `  ${validator.id.padEnd(12)} ${validator.country} → ${validator.subJurisdictionName ?? 'unassigned'} (${validator.subJurisdictionCode ?? '—'})`,
    )
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
