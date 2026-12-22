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
  properties: { code: string; name: string; continent?: string }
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
