// Shared geography/domain helpers for the interactive /network map.
// Spatial records are loaded from static public JSON assets so the JS bundle
// stays light; these types describe their shape.

export type JurisdictionProtocolStatus = 'signed' | 'unsigned'

export interface DemoCase {
  id: string
  title: string
  kind: string
  status: string
  quorum: string
  rule: string
}

export interface JurisdictionProfile {
  validationNoticeDays?: number
  approvalsRequired?: number
  requiredSignatories?: string[]
  tenureType?: string
  maxLeaseYears?: number | null
  freeholdAllowed?: boolean
  taxRequired?: boolean
  taxCadence?: string
  requiredDocuments?: string[]
  illegalWithoutDocuments?: boolean
  note?: string
  illustrative?: boolean
}

export interface DemoJurisdiction {
  code: string
  name: string
  region: string
  capital: string
  cities: Array<{ name: string; lon: number; lat: number }>
  /** [minLon, minLat, maxLon, maxLat] */
  bounds: [number, number, number, number]
  /** Simplified illustrative territory rings (lon, lat). */
  rings: Array<Array<[number, number]>>
  status: JurisdictionProtocolStatus
  authorityOrg: string
  registryMode: 'peer-consensus' | 'bootstrap' | 'external'
  legalFramework: string
  rules: string[]
  restrictions: string[]
  cases: DemoCase[]
  /** Structured illustrative rule profile (hierarchy inherited by children). */
  profile?: JurisdictionProfile
}

export interface SubJurisdictionProperties {
  code: string
  countryCode: string
  name: string
  /** Source administrative type, e.g. "State", "Province", "Community". */
  type: string
  /** Nesting level: "state" (admin-1) or "community" (nested under a state). */
  level: string
  /** Parent code: the country code for states, a state code for communities. */
  parentCode: string
  /** [lon, lat] representative point inside the sub-jurisdiction. */
  centroid: [number, number]
  /** [minLon, minLat, maxLon, maxLat]. */
  bounds: [number, number, number, number]
  cities: Array<{ name: string; lon: number; lat: number }>
  /** True for illustrative demo entries without authoritative boundaries. */
  illustrative?: boolean
  /** Illustrative overrides merged over the parent's jurisdiction profile. */
  profileOverride?: JurisdictionProfile
  /** Boundary source when the layer was replaced by live high-detail data. */
  source?: string
}

export interface SubJurisdictionFeature {
  type: 'Feature'
  properties: SubJurisdictionProperties
  geometry: { type: string; coordinates: unknown } | null
}

export interface SubJurisdictionsCollection {
  type: 'FeatureCollection'
  features: SubJurisdictionFeature[]
}

export interface CountryFeature {
  type: 'Feature'
  properties: { code: string; name: string; continent?: string; iso3?: string }
  geometry: { type: string; coordinates: unknown }
}

export interface CountriesCollection {
  type: 'FeatureCollection'
  features: CountryFeature[]
}

export interface DemoTaskRecord {
  tasks: unknown[]
  bindings: Array<{ from: string; to: string; status: 'ACTIVE' }>
}

export const JURISDICTION_STATUS_LABEL: Record<JurisdictionProtocolStatus, string> = {
  signed: 'Signed into protocol',
  unsigned: 'Not signed',
}

export const ACTIVITY_KINDS = [
  { id: 'survey', label: 'Survey / observation', color: '#0ea5e9' },
  { id: 'evidence', label: 'Evidence manifest', color: '#8b5cf6' },
  { id: 'review', label: 'Validator review', color: '#3b82f6' },
  { id: 'attestation', label: 'Attestation', color: '#14b8a6' },
  { id: 'transfer', label: 'Rights transfer', color: '#f59e0b' },
] as const

export type ValidatorHealthKey = 'good' | 'busy' | 'probation' | 'offline' | 'suspended'

export const VALIDATOR_HEALTH_META: Array<{
  key: ValidatorHealthKey
  label: string
  color: string
}> = [
  { key: 'good', label: 'Good standing', color: '#10b981' },
  { key: 'busy', label: 'Busy / under agreement', color: '#f59e0b' },
  { key: 'probation', label: 'Probationary', color: '#8b5cf6' },
  { key: 'offline', label: 'Offline', color: '#94a3b8' },
  { key: 'suspended', label: 'Suspended', color: '#ef4444' },
]

export function validatorHealth(availability: number, tier: number): ValidatorHealthKey {
  if (availability === 5) return 'suspended'
  if (availability === 3) return 'offline'
  if (availability === 2 || availability === 4) return 'busy'
  if (tier <= 1) return 'probation'
  return 'good'
}

export function activityForValidator(tasksCompleted: number, accuracyBps: number) {
  const quality = Math.max(0.6, Math.min(1.15, accuracyBps / 10_000))
  return {
    survey: Math.max(3, Math.round(tasksCompleted * 0.3 * quality)),
    evidence: Math.max(2, Math.round(tasksCompleted * 0.23 * quality)),
    review: Math.max(1, Math.round(tasksCompleted * 0.14 * quality)),
    attestation: Math.max(1, Math.round(tasksCompleted * 0.19 * quality)),
    transfer: Math.max(1, Math.round(tasksCompleted * 0.1 * quality)),
  }
}

/** Compute [minLon, minLat, maxLon, maxLat] for a GeoJSON geometry/feature. */
export function featureBounds(
  feature:
    | { geometry?: { type?: string; coordinates: unknown } | null }
    | undefined
    | null,
): [number, number, number, number] | null {
  const geometry = feature?.geometry
  if (!geometry) return null
  let minLon = 180
  let minLat = 90
  let maxLon = -180
  let maxLat = -90
  const walk = (value: unknown) => {
    if (!Array.isArray(value)) return
    if (typeof value[0] === 'number' && typeof value[1] === 'number') {
      minLon = Math.min(minLon, value[0])
      maxLon = Math.max(maxLon, value[0])
      minLat = Math.min(minLat, value[1])
      maxLat = Math.max(maxLat, value[1])
      return
    }
    for (const item of value) walk(item)
  }
  walk(geometry.coordinates)
  if (!Number.isFinite(minLon) || minLon > maxLon) return null
  return [minLon, minLat, maxLon, maxLat]
}

/** @deprecated use featureBounds */
export function countryFeatureBounds(
  feature: CountryFeature | undefined,
): [number, number, number, number] | null {
  return featureBounds(feature)
}

export function boundsLabel(bounds: [number, number, number, number]) {
  const [minLon, minLat, maxLon, maxLat] = bounds
  const lat = (n: number) => `${Math.abs(n).toFixed(1)}°${n >= 0 ? 'N' : 'S'}`
  const lon = (n: number) => `${Math.abs(n).toFixed(1)}°${n >= 0 ? 'E' : 'W'}`
  return `${lat(minLat)}–${lat(maxLat)}, ${lon(minLon)}–${lon(maxLon)}`
}

type GeometryLike = { type?: string; coordinates: unknown } | null | undefined

function polygonsOf(geometry: GeometryLike): Array<Array<Array<[number, number]>>> {
  if (!geometry) return []
  if (geometry.type === 'Polygon') return [geometry.coordinates as never]
  if (geometry.type === 'MultiPolygon') return geometry.coordinates as never
  return []
}

/** Ray-casting point-in-polygon over Polygon/MultiPolygon coordinates (lon, lat). */
export function pointInGeometry(lon: number, lat: number, geometry: GeometryLike): boolean {
  for (const polygon of polygonsOf(geometry)) {
    const outer = polygon[0]
    if (!outer || !pointInRing(lon, lat, outer)) continue
    let inHole = false
    for (let i = 1; i < polygon.length; i++) {
      if (pointInRing(lon, lat, polygon[i])) {
        inHole = true
        break
      }
    }
    if (!inHole) return true
  }
  return false
}

function pointInRing(lon: number, lat: number, ring: Array<[number, number]>): boolean {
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

function ringAreaDeg2(ring: Array<[number, number]>): number {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  }
  return Math.abs(sum) / 2
}

function ringCentroid(ring: Array<[number, number]>): [number, number] {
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

/** Approximate centroid of the largest outer ring of a geometry ([lon, lat]). */
export function geometryCentroid(geometry: GeometryLike): [number, number] | null {
  let best: Array<[number, number]> | null = null
  let bestArea = -1
  for (const polygon of polygonsOf(geometry)) {
    const outer = polygon[0]
    if (!outer || outer.length < 3) continue
    const area = ringAreaDeg2(outer)
    if (area > bestArea) {
      bestArea = area
      best = outer
    }
  }
  if (!best) return null
  const [lon, lat] = ringCentroid(best)
  return [Math.round(lon * 10000) / 10000, Math.round(lat * 10000) / 10000]
}

const EARTH_RADIUS_KM = 6371.0088

function ringAreaKm2(ring: Array<[number, number]>): number {
  if (ring.length < 4) return 0
  const rad = Math.PI / 180
  let total = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const lon1 = ring[j][0] * rad
    const lon2 = ring[i][0] * rad
    const lat1 = ring[j][1] * rad
    const lat2 = ring[i][1] * rad
    total += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2))
  }
  return Math.abs((total * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2)
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180
  const dLat = (b[1] - a[1]) * rad
  const dLon = (b[0] - a[0]) * rad
  const lat1 = a[1] * rad
  const lat2 = b[1] * rad
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Approximate geodesic polygon area in km² (outer rings minus holes). */
export function geometryAreaKm2(geometry: GeometryLike): number | null {
  const polygons = polygonsOf(geometry)
  if (polygons.length === 0) return null
  let total = 0
  for (const polygon of polygons) {
    for (let i = 0; i < polygon.length; i++) {
      const area = ringAreaKm2(polygon[i])
      total += i === 0 ? area : -area
    }
  }
  return Math.abs(total)
}

/** Approximate geodesic perimeter in km over every ring of a geometry. */
export function geometryPerimeterKm(geometry: GeometryLike): number | null {
  const polygons = polygonsOf(geometry)
  if (polygons.length === 0) return null
  let total = 0
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        total += haversineKm(ring[i - 1], ring[i])
      }
    }
  }
  return total
}

/** Format an area value (km²) into a compact human label. */
export function formatAreaKm2(area: number | null): string {
  if (area === null || !Number.isFinite(area)) return '—'
  if (area >= 1000) return `${Math.round(area).toLocaleString('en-US')} km²`
  if (area >= 1) return `${area.toFixed(1)} km²`
  return `${Math.round(area * 1e6).toLocaleString('en-US')} m²`
}

/** Format a distance value (km) into a compact human label. */
export function formatDistanceKm(distance: number | null): string {
  if (distance === null || !Number.isFinite(distance)) return '—'
  if (distance >= 100) return `${Math.round(distance).toLocaleString('en-US')} km`
  if (distance >= 1) return `${distance.toFixed(1)} km`
  return `${Math.round(distance * 1000)} m`
}

function normalizePlaceName(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Normalize a geoBoundaries ADM1 GeoJSON (gbOpen) response into our
 * sub-jurisdiction schema, transferring stable codes/cities/profile overrides
 * from the bundled Natural Earth fallback by name or ISO code, and keeping
 * illustrative community entries.
 */
export function normalizeGeoBoundariesAdm1(
  raw: unknown,
  countryCode: string,
  localFeatures: SubJurisdictionFeature[],
): SubJurisdictionsCollection | null {
  const candidate = raw as { features?: Array<{ properties?: Record<string, unknown>; geometry?: GeometryLike }> }
  if (!candidate || !Array.isArray(candidate.features)) return null
  const localStates = localFeatures.filter((f) => f.properties.level === 'state')
  const localCommunities = localFeatures.filter((f) => f.properties.level !== 'state')
  const byName = new Map(localStates.map((f) => [normalizePlaceName(f.properties.name), f]))
  const byCode = new Map(localStates.map((f) => [f.properties.code, f]))
  const usedCodes = new Set<string>()
  const features: SubJurisdictionFeature[] = []
  let index = 0
  for (const feature of candidate.features) {
    const props = feature.properties ?? {}
    const geometry = feature.geometry ?? null
    if (!geometry) continue
    index += 1
    const name = String(props.shapeName ?? props.name ?? `Region ${index}`)
    const shapeISO = typeof props.shapeISO === 'string' ? props.shapeISO : ''
    const local = byName.get(normalizePlaceName(name)) ?? (shapeISO ? byCode.get(shapeISO) : undefined)
    let code = local?.properties.code ?? (shapeISO || `${countryCode}-${index}`)
    if (usedCodes.has(code)) code = `${countryCode}-${index}`
    usedCodes.add(code)
    const centroid = geometryCentroid(geometry) ?? local?.properties.centroid ?? [0, 0]
    const bounds = featureBounds({ geometry }) ?? local?.properties.bounds ?? [0, 0, 0, 0]
    const rawType =
      typeof props.shapeType === 'string' && props.shapeType && props.shapeType !== 'ADM1'
        ? props.shapeType
        : undefined
    features.push({
      type: 'Feature',
      properties: {
        code,
        countryCode,
        name,
        type: rawType ?? local?.properties.type ?? 'State / Province',
        level: 'state',
        parentCode: countryCode,
        centroid,
        bounds,
        cities: local?.properties.cities ?? [],
        illustrative: false,
        profileOverride: local?.properties.profileOverride,
        source: 'geoBoundaries ADM1 (ODbL)',
      },
      geometry: { type: String(geometry.type ?? ''), coordinates: geometry.coordinates },
    })
  }
  if (features.length === 0) return null
  return { type: 'FeatureCollection', features: [...features, ...localCommunities] }
}
