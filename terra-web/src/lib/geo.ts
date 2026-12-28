// Pure geometry helpers used by the demo layer and the Terra Lab experiments.
// Single spherical model (mean Earth radius): haversine for distances and the
// Chamberlain–Duquette shoelace in (λ, sin φ) for areas — so perimeter and
// area agree for any vertex count, at any latitude. Equirect helpers are only
// used for local snap tolerances.

import type { TranslationKey } from './locale'

export type LonLat = [number, number] // [lon, lat]

const EARTH_R = 6371008.8 // mean Earth radius (m)
const DEG_LAT_M = 110540 // metres per degree latitude
const DEG_LON_M_EQ = 111320 // metres per degree longitude at the equator

/** SHA-256 raw bytes of a UTF-8 string (WebCrypto, works offline). */
export async function sha256Bytes(input: string): Promise<Uint8Array> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return new Uint8Array(bytes)
}

/** SHA-256 hex digest of a UTF-8 string (WebCrypto, works offline). */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = await sha256Bytes(input)
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Closed ring [lon, lat] GeoJSON-style string, matching RegisterParcelPanel. */
export function ringToGeometryJson(ring: LonLat[]): string {
  return JSON.stringify({ type: 'Polygon', coordinates: [ring] })
}

export function polygonBbox(ring: LonLat[]): {
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
} {
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon
    if (lat < minLat) minLat = lat
    if (lon > maxLon) maxLon = lon
    if (lat > maxLat) maxLat = lat
  }
  return { minLon, minLat, maxLon, maxLat }
}

/**
 * Polygon area in m² — exact shoelace on the sphere by integrating over
 * (λ, sin φ), where dA = R² dλ d(sin φ). Closed or open rings, any vertex
 * count; Δλ is wrapped so a ring crossing the antimeridian stays small.
 */
export function polygonAreaM2(ring: LonLat[]): number {
  const n = ring.length
  if (n < 3) return 0
  const toRad = Math.PI / 180
  let sum = 0
  let lon1 = ring[n - 1][0] * toRad
  let sin1 = Math.sin(ring[n - 1][1] * toRad)
  for (let i = 0; i < n; i++) {
    const lon2 = ring[i][0] * toRad
    const sin2 = Math.sin(ring[i][1] * toRad)
    let dLon = lon2 - lon1
    if (dLon > Math.PI) dLon -= 2 * Math.PI
    else if (dLon < -Math.PI) dLon += 2 * Math.PI
    sum += dLon * (sin2 + sin1)
    lon1 = lon2
    sin1 = sin2
  }
  return (Math.abs(sum) * EARTH_R * EARTH_R) / 2
}

/** Area-weighted polygon centroid in (λ, sin φ) space (same sphere as area
 *  and perimeter); falls back to vertex average when degenerate. */
export function polygonCentroid(ring: LonLat[]): LonLat {
  const n = ring.length
  if (n === 0) return [0, 0]
  const avg = (): LonLat => [
    ring.reduce((s, p) => s + p[0], 0) / n,
    ring.reduce((s, p) => s + p[1], 0) / n,
  ]
  if (n < 3) return avg()
  const toRad = Math.PI / 180
  let a = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const x1 = ring[i][0] * toRad
    const y1 = Math.sin(ring[i][1] * toRad)
    const x2 = ring[j][0] * toRad
    const y2 = Math.sin(ring[j][1] * toRad)
    const cross = x1 * y2 - x2 * y1
    a += cross
    cx += (x1 + x2) * cross
    cy += (y1 + y2) * cross
  }
  if (Math.abs(a) < 1e-15) return avg()
  const cxr = cx / (3 * a)
  const cyr = cy / (3 * a)
  return [
    (cxr * 180) / Math.PI,
    (Math.asin(Math.max(-1, Math.min(1, cyr))) * 180) / Math.PI,
  ]
}

function haversineM(a: LonLat, b: LonLat): number {
  const toRad = Math.PI / 180
  const dLat = (b[1] - a[1]) * toRad
  const dLon = (b[0] - a[0]) * toRad
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Polygon perimeter in m (haversine over the ring edges). */
export function polygonPerimeterM(ring: LonLat[]): number {
  let total = 0
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length
    total += haversineM(ring[i], ring[j])
  }
  return total
}

/** LineString length in m (haversine). */
export function lineLengthM(coords: LonLat[]): number {
  let total = 0
  for (let i = 1; i < coords.length; i++) total += haversineM(coords[i - 1], coords[i])
  return total
}

/**
 * Canonical geometry digest: SHA-256 over JSON.stringify(ring) — byte-identical
 * to what RegisterParcelPanel anchors on-chain.
 */
export function ringDigest(ring: LonLat[]): Promise<string> {
  return sha256Hex(JSON.stringify(ring))
}

function fnv1aHex(text: string): string {
  let h = 0x811c9dc5 >>> 0
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/**
 * Synchronous geometry version hash: FNV-1a over the geometry ring JSON.
 * Used as the lookup key for verification-state styling so parcels are
 * keyed by geometry content (GeometryVersion hash) rather than parcel id.
 */
export function geometryVersionHash(ring: LonLat[]): string {
  return fnv1aHex(JSON.stringify(ring))
}

/** One Polygon part of a GeoJSON Polygon/MultiPolygon area geometry. */
export interface AreaPart {
  outer: LonLat[]
  holes: LonLat[][]
}

/** Parse a GeoJSON Polygon or MultiPolygon value into sanitized parts.
 *  Every polygon part and interior ring is preserved (never silently dropped). */
export function areaPartsFromGeometry(geometry: unknown): AreaPart[] {
  if (!geometry || typeof geometry !== 'object') return []
  const g = geometry as { type?: unknown; coordinates?: unknown }
  const buildPart = (rings: unknown): AreaPart | null => {
    if (!Array.isArray(rings) || rings.length === 0) return null
    const outer = sanitizeRing(rings[0])
    if (outer.length < 3) return null
    const holes: LonLat[][] = []
    for (const rawHole of rings.slice(1)) {
      const hole = sanitizeRing(rawHole)
      if (hole.length >= 3) holes.push(hole)
    }
    return { outer, holes }
  }
  if (g.type === 'Polygon') {
    const part = buildPart(g.coordinates)
    return part ? [part] : []
  }
  if (g.type === 'MultiPolygon') {
    if (!Array.isArray(g.coordinates)) return []
    const parts: AreaPart[] = []
    for (const polygon of g.coordinates) {
      const part = buildPart(polygon)
      if (part) parts.push(part)
    }
    return parts
  }
  return []
}

/** Parse a GeoJSON geometry JSON string into Polygon/MultiPolygon parts. */
export function parseAreaParts(geometryJson: string | null | undefined): AreaPart[] {
  if (!geometryJson) return []
  try {
    return areaPartsFromGeometry(JSON.parse(geometryJson))
  } catch {
    return []
  }
}

/** Combined bounding box of all outer rings. */
export function areaPartsBbox(parts: AreaPart[]): {
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
} | null {
  if (parts.length === 0) return null
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  for (const part of parts) {
    const box = polygonBbox(part.outer)
    minLon = Math.min(minLon, box.minLon)
    minLat = Math.min(minLat, box.minLat)
    maxLon = Math.max(maxLon, box.maxLon)
    maxLat = Math.max(maxLat, box.maxLat)
  }
  return { minLon, minLat, maxLon, maxLat }
}

/** Total area of all parts in m² (interior rings subtracted). */
export function areaPartsAreaM2(parts: AreaPart[]): number {
  let total = 0
  for (const part of parts) {
    let area = polygonAreaM2(part.outer)
    for (const hole of part.holes) area -= polygonAreaM2(hole)
    total += Math.max(0, area)
  }
  return total
}

/** Total perimeter of all outer and interior rings in m. */
export function areaPartsPerimeterM(parts: AreaPart[]): number {
  let total = 0
  for (const part of parts) {
    total += polygonPerimeterM(part.outer)
    for (const hole of part.holes) total += polygonPerimeterM(hole)
  }
  return total
}

function ringCentroidWeighted(ring: LonLat[]): { centroid: LonLat; area: number } {
  return { centroid: polygonCentroid(ring), area: polygonAreaM2(ring) }
}

/** Net area-weighted centroid of one part (interior rings subtracted). */
function partCentroid(part: AreaPart): { centroid: LonLat; area: number } {
  const outer = ringCentroidWeighted(part.outer)
  if (part.holes.length === 0) return outer
  let area = outer.area
  let lon = outer.centroid[0] * outer.area
  let lat = outer.centroid[1] * outer.area
  for (const hole of part.holes) {
    const h = ringCentroidWeighted(hole)
    area -= h.area
    lon -= h.centroid[0] * h.area
    lat -= h.centroid[1] * h.area
  }
  if (area > 0) return { centroid: [lon / area, lat / area], area }
  return outer
}

/** Area-weighted centroid across all parts, or null for empty geometry. */
export function areaPartsCentroid(parts: AreaPart[]): LonLat | null {
  if (parts.length === 0) return null
  if (parts.length === 1) return partCentroid(parts[0]).centroid
  let totalWeight = 0
  let lon = 0
  let lat = 0
  for (const part of parts) {
    const { centroid, area } = partCentroid(part)
    const weight = Math.max(0, area)
    if (weight <= 0) continue
    lon += centroid[0] * weight
    lat += centroid[1] * weight
    totalWeight += weight
  }
  if (totalWeight > 0) return [lon / totalWeight, lat / totalWeight]
  return polygonCentroid(parts[0].outer)
}

/** Largest part by outer-ring area (for single-ring views like 3D previews). */
export function largestAreaPart(parts: AreaPart[]): AreaPart | null {
  let best: AreaPart | null = null
  let bestArea = -1
  for (const part of parts) {
    const area = polygonAreaM2(part.outer)
    if (area > bestArea) {
      best = part
      bestArea = area
    }
  }
  return best
}

/**
 * Geometry-version hash for Polygon/MultiPolygon parts. Single-part Polygons
 * keep the exact historical ring hash; MultiPolygons hash all parts so no part
 * is ignored.
 */
export function geometryPartsHash(parts: AreaPart[]): string | null {
  if (parts.length === 0) return null
  if (parts.length === 1 && parts[0].holes.length === 0) {
    return geometryVersionHash(parts[0].outer)
  }
  return fnv1aHex(JSON.stringify(parts))
}

/** Count vertices across all outer and interior rings (closed rings count once). */
export function areaPartsVertexCount(parts: AreaPart[]): number {
  let count = 0
  for (const part of parts) {
    for (const ring of [part.outer, ...part.holes]) {
      const closed =
        ring.length > 1 &&
        ring[0][0] === ring[ring.length - 1][0] &&
        ring[0][1] === ring[ring.length - 1][1]
      count += closed ? ring.length - 1 : ring.length
    }
  }
  return count
}

/** Deterministic SHA-256 digest over all geometry parts. */
export function areaPartsDigest(parts: AreaPart[]): Promise<string> {
  if (parts.length === 1 && parts[0].holes.length === 0) return ringDigest(parts[0].outer)
  return sha256Hex(JSON.stringify(parts))
}

// ---- parcel drawing: precision, snapping, validation ----------------------

/** Round a raw pick to 1e-7° (~1 cm) to kill float noise from screen rays. */
export function quantizeLonLat(lon: number, lat: number): LonLat {
  return [Math.round(lon * 1e7) / 1e7, Math.round(lat * 1e7) / 1e7]
}

/** Planar metres between two lon/lat points (local equirectangular scale). */
function metresBetween(a: LonLat, b: LonLat): number {
  const lat0 = ((a[1] + b[1]) / 2) * (Math.PI / 180)
  const dx = (b[0] - a[0]) * DEG_LON_M_EQ * Math.cos(lat0)
  const dy = (b[1] - a[1]) * DEG_LAT_M
  return Math.hypot(dx, dy)
}

/** Point on segment ab closest to p (same local planar approximation). */
function closestOnSegment(p: LonLat, a: LonLat, b: LonLat): LonLat {
  const kx = Math.cos(p[1] * (Math.PI / 180)) * DEG_LON_M_EQ
  const ky = DEG_LAT_M
  const ax = a[0] * kx
  const ay = a[1] * ky
  const dx = b[0] * kx - ax
  const dy = b[1] * ky - ay
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return a
  let t = ((p[0] * kx - ax) * dx + (p[1] * ky - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
}

export interface SnapOptions {
  /** Own vertices under edit — always snapped (dedupe + close-on-first-corner). */
  own?: LonLat[]
  /** Candidate rings (parcel boundaries) to snap corners and edges onto. */
  rings?: LonLat[][]
  /** Fall back to a 1e-6° grid when nothing is within tolerance. */
  grid?: boolean
}

/**
 * Snap a raw pick to the nearest own vertex (3 m), boundary vertex (2 m) or
 * boundary edge (1.5 m); otherwise quantize to 1e-7° (or the 1e-6° grid).
 */
export function snapPoint(p: LonLat, opts: SnapOptions): LonLat {
  let best: LonLat = p
  let bestD = Infinity
  let found = false
  for (const v of opts.own ?? []) {
    const d = metresBetween(p, v)
    if (d <= 3 && d < bestD) {
      best = v
      bestD = d
      found = true
    }
  }
  for (const ring of opts.rings ?? []) {
    const n = ring.length
    for (let i = 0; i < n; i++) {
      const v = ring[i]
      const dv = metresBetween(p, v)
      if (dv <= 2 && dv < bestD) {
        best = v
        bestD = dv
        found = true
      }
      const q = closestOnSegment(p, v, ring[(i + 1) % n])
      const ds = metresBetween(p, q)
      if (ds <= 1.5 && ds < bestD) {
        best = q
        bestD = ds
        found = true
      }
    }
  }
  if (found) return quantizeLonLat(best[0], best[1])
  if (opts.grid) return [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6]
  return quantizeLonLat(p[0], p[1])
}

export type RingValidation = { ok: true } | { ok: false; error: TranslationKey }

/** Orientation sign of the turn a→b→c (2D cross product in lon/lat). */
function orientation(a: LonLat, b: LonLat, c: LonLat): number {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  return v > 0 ? 1 : v < 0 ? -1 : 0
}

function withinBox(a: LonLat, b: LonLat, c: LonLat): boolean {
  return (
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1])
  )
}

/** True when segments ab and cd cross or touch (including collinear overlap). */
function segmentsTouch(a: LonLat, b: LonLat, c: LonLat, d: LonLat): boolean {
  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)
  if (o1 !== o2 && o3 !== o4) return true
  if (o1 === 0 && withinBox(a, b, c)) return true
  if (o2 === 0 && withinBox(a, b, d)) return true
  if (o3 === 0 && withinBox(c, d, a)) return true
  if (o4 === 0 && withinBox(c, d, b)) return true
  return false
}

/** Validate drawn vertices: ≥3 points, finite coords, no self-touch, ≥1 m². */
export function validateRing(vertices: LonLat[]): RingValidation {
  const n = vertices.length
  if (n < 3) return { ok: false, error: 'validationNeed3' }
  for (const [lon, lat] of vertices) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      return { ok: false, error: 'validationBadCoords' }
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue // adjacent corners
      if (segmentsTouch(vertices[i], vertices[(i + 1) % n], vertices[j], vertices[(j + 1) % n])) {
        return { ok: false, error: 'validationSelfTouch' }
      }
    }
  }
  if (polygonAreaM2(vertices) < 1) return { ok: false, error: 'validationTinyArea' }
  return { ok: true }
}

/** Filter invalid/duplicate points and drop the closing point so Cesium/Leaflet
 *  always receive a clean open ring with at least three distinct vertices. */
export function sanitizeRing(points: unknown): LonLat[] {
  if (!Array.isArray(points)) return []
  const out: LonLat[] = []
  for (const point of points) {
    if (!Array.isArray(point) || point.length < 2) continue
    const lon = Number(point[0])
    const lat = Number(point[1])
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue
    const prev = out[out.length - 1]
    if (prev && Math.abs(prev[0] - lon) < 1e-12 && Math.abs(prev[1] - lat) < 1e-12) continue
    out.push([lon, lat])
  }
  if (out.length > 1) {
    const first = out[0]
    const last = out[out.length - 1]
    if (Math.abs(first[0] - last[0]) < 1e-12 && Math.abs(first[1] - last[1]) < 1e-12) out.pop()
  }
  return out.length >= 3 ? out : []
}
