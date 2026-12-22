#!/usr/bin/env node
// Build the /network map geography and sub-jurisdiction registry from Natural
// Earth open data (public domain).
//
// Sources
//   ne_50m_admin_0_countries.geojson        1:50m country boundaries
//   ne_10m_admin_1_states_provinces.geojson 1:10m state/province boundaries
//
// Outputs (committed, served as static assets)
//   public/countries.geojson                  country polygons (code/name/continent)
//   public/network-subjurisdictions.json      nested sub-jurisdictions for every
//                                             country registered in
//                                             network-jurisdictions.json, plus a
//                                             few illustrative community-level demo
//                                             entries (level: "community")
//   public/network-validators.json            adds subJurisdictionCode / name to
//                                             each demo validator (assigned by
//                                             point-in-polygon over its presence)
//
// Boundaries are generalized for display only. They are map context, not survey
// or legal-delimitation evidence (see docs/geospatial-data.md).
//
// Usage: node scripts/build-network-geo.mjs
// Downloads are cached under node_modules/.cache/terra-network-geo/ (gitignored).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const WEB = join(HERE, '..')
const PUBLIC = join(WEB, 'public')
const CACHE = join(WEB, 'node_modules', '.cache', 'terra-network-geo')

const SOURCES = {
  countries: {
    file: 'ne_50m_admin_0_countries.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson',
  },
  admin1: {
    file: 'ne_10m_admin_1_states_provinces.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson',
  },
}

// Douglas-Peucker tolerance in degrees. 0.02° ≈ 2.2 km at the equator. Country
// and admin-1 outlines are generalized independently so detail is kept where it
// matters while the page stays light.
const COUNTRY_SIMPLIFY_DEG = 0.02
const SUB_SIMPLIFY_DEG = 0.02
const COORD_DECIMALS = 3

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

/** Walk any GeoJSON geometry coordinate tree. */
function forEachPoint(coordinates, fn) {
  if (!Array.isArray(coordinates)) return
  if (typeof coordinates[0] === 'number') {
    fn(coordinates)
    return
  }
  for (const item of coordinates) forEachPoint(item, fn)
}

function geometryBounds(geometry) {
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  forEachPoint(geometry.coordinates, ([lon, lat]) => {
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
  })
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

/** Centroid of the largest polygon ring (outer rings only). */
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

function buildCountries(raw) {
  const out = []
  const seen = new Set()
  for (const feature of raw.features) {
    const p = feature.properties
    const isoA2 = p.ISO_A2 && p.ISO_A2 !== '-99' ? p.ISO_A2 : null
    const isoA2Eh = p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : null
    let code = isoA2Eh || isoA2 || p.ADM0_A3
    if (!code || code === '-99') code = p.ADM0_A3
    if (seen.has(code)) code = p.ADM0_A3
    if (seen.has(code)) code = `${code}-${out.length}`
    seen.add(code)
    out.push({
      type: 'Feature',
      properties: {
        code,
        name: p.NAME_EN || p.NAME || p.ADMIN,
        continent: p.CONTINENT,
      },
      geometry: simplifyGeometry(feature.geometry, COUNTRY_SIMPLIFY_DEG),
    })
  }
  return { type: 'FeatureCollection', features: out }
}

// Illustrative community-level demo entries. These are deliberately NO-geometry
// point records: they prove arbitrary lookups/nesting for community-level
// jurisdictions without inventing administrative boundaries. Clearly marked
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

function buildSubJurisdictions(rawAdmin1, jurisdictionCodes, rawJurisdictions) {
  const wanted = new Set(jurisdictionCodes)
  const features = []
  const usedCodes = new Set()

  for (const feature of rawAdmin1.features) {
    const p = feature.properties
    const countryCode = p.iso_a2
    if (!wanted.has(countryCode)) continue
    const code = p.iso_3166_2 || `${countryCode}-${p.adm1_code}`
    if (usedCodes.has(code)) continue
    usedCodes.add(code)
    const centroid = geometryCentroid(feature.geometry)
    features.push({
      type: 'Feature',
      properties: {
        code,
        countryCode,
        name: p.name || p.name_en || code,
        type: p.type_en || p.type || 'State',
        level: 'state',
        parentCode: countryCode,
        centroid,
        bounds: geometryBounds(feature.geometry),
        cities: [],
        illustrative: false,
      },
      geometry: simplifyGeometry(feature.geometry, SUB_SIMPLIFY_DEG),
    })
  }

  // Match each jurisdiction's demo cities to a sub-jurisdiction polygon.
  for (const jurisdiction of rawJurisdictions) {
    for (const city of jurisdiction.cities ?? []) {
      const hit = features.find(
        (f) =>
          f.properties.countryCode === jurisdiction.code &&
          f.properties.level === 'state' &&
          pointInGeometry(city.lon, city.lat, f.geometry),
      )
      if (hit) hit.properties.cities.push({ name: city.name, lon: city.lon, lat: city.lat })
    }
  }

  // Add illustrative community-level entries under their parent state.
  for (const community of DEMO_COMMUNITIES) {
    const parent = features.find(
      (f) =>
        f.properties.level === 'state' &&
        f.properties.name.toLowerCase() === community.parentName.toLowerCase(),
    )
    if (!parent) continue
    if (usedCodes.has(community.code)) continue
    usedCodes.add(community.code)
    features.push({
      type: 'Feature',
      properties: {
        code: community.code,
        countryCode: parent.properties.countryCode,
        name: community.name,
        type: community.type,
        level: 'community',
        parentCode: parent.properties.code,
        centroid: community.centroid,
        bounds: [community.centroid[0], community.centroid[1], community.centroid[0], community.centroid[1]],
        cities: [],
        illustrative: true,
      },
      geometry: null,
    })
  }

  return { type: 'FeatureCollection', features }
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

function assignValidators(validators, rawAdmin1, subFeatureByCode) {
  // Use the original, unsimplified admin-1 geometry for membership tests.
  const original = rawAdmin1.features.map((feature) => ({
    code: feature.properties.iso_3166_2 || `${feature.properties.iso_a2}-${feature.properties.adm1_code}`,
    countryCode: feature.properties.iso_a2,
    geometry: feature.geometry,
  }))
  return validators.map((validator) => {
    const next = { ...validator }
    if (!validator.presence) return next
    const lat = validator.presence.latE7 / 1e7
    const lon = validator.presence.lonE7 / 1e7
    let match = original.find(
      (item) =>
        item.countryCode === validator.country && pointInGeometry(lon, lat, item.geometry),
    )
    let sub = match ? subFeatureByCode.get(match.code) : undefined
    if (!sub) {
      const candidates = [...subFeatureByCode.values()]
      sub = nearestSubForPoint(validator.country, lon, lat, candidates)
    }
    if (sub) {
      next.subJurisdictionCode = sub.properties.code
      next.subJurisdictionName = sub.properties.name
    }
    return next
  })
}

async function main() {
  const rawCountries = await loadSource('countries')
  const rawAdmin1 = await loadSource('admin1')
  const jurisdictions = JSON.parse(readFileSync(join(PUBLIC, 'network-jurisdictions.json'), 'utf8'))
  const validators = JSON.parse(readFileSync(join(PUBLIC, 'network-validators.json'), 'utf8'))

  const countries = buildCountries(rawCountries)
  const jurisdictionCodes = jurisdictions.map((j) => j.code)
  const subJurisdictions = buildSubJurisdictions(rawAdmin1, jurisdictionCodes, jurisdictions)
  const subFeatureByCode = new Map(
    subJurisdictions.features.map((feature) => [feature.properties.code, feature]),
  )
  const updatedValidators = assignValidators(validators, rawAdmin1, subFeatureByCode)

  writeFileSync(join(PUBLIC, 'countries.geojson'), JSON.stringify(countries))
  writeFileSync(join(PUBLIC, 'network-subjurisdictions.json'), JSON.stringify(subJurisdictions))
  writeFileSync(join(PUBLIC, 'network-validators.json'), JSON.stringify(updatedValidators))

  const states = subJurisdictions.features.filter((f) => f.properties.level === 'state').length
  const communities = subJurisdictions.features.filter((f) => f.properties.level === 'community').length
  console.log(
    `countries: ${countries.features.length} features, ` +
      `${(JSON.stringify(countries).length / 1024).toFixed(0)} KB`,
  )
  console.log(
    `sub-jurisdictions: ${states} state/province features + ${communities} illustrative communities, ` +
      `${(JSON.stringify(subJurisdictions).length / 1024).toFixed(0)} KB`,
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
