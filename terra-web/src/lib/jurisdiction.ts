// Coordinate → jurisdiction resolution for public (OSM) building footprints.
//
// Uses the same bundled jurisdiction boundary data as the Network directory
// (public/network-jurisdictions.json + public/network-subjurisdictions/*.json,
// fetched lazily). Resolution is a frontend presentation helper: it labels
// which jurisdiction/area a footprint falls inside and never changes any
// record or ownership state.
import { pointInGeometry } from './networkGeo'

export interface ResolvedJurisdiction {
  /** e.g. CM-CE (admin-1 code) or country code when admin-1 is unknown. */
  scopeId: string
  countryCode: string
  countryName: string
  admin1Code: string | null
  admin1Name: string | null
  locality: string | null
  /** Short human label, e.g. "Centre · Yaoundé (CM-CE)". */
  label: string
}

interface PlaceCity {
  name: string
  lon: number
  lat: number
}

interface RawJurisdiction {
  code: string
  name: string
  region?: string
  bounds: [number, number, number, number]
  rings: Array<Array<[number, number]>>
  cities?: PlaceCity[]
}

interface RawSubFeature {
  properties: {
    code: string
    name: string
    countryCode?: string
    centroid?: [number, number]
    cities?: PlaceCity[]
  }
  geometry: { type: string; coordinates: unknown }
}

interface RawSubCollection {
  features?: RawSubFeature[]
}

const PILOT_FALLBACK: ResolvedJurisdiction = {
  scopeId: 'CM-CE',
  countryCode: 'CM',
  countryName: 'Cameroon',
  admin1Code: 'CM-CE',
  admin1Name: 'Centre',
  locality: 'Yaoundé',
  label: 'Centre · Yaoundé (CM-CE)',
}

function inBounds(bounds: [number, number, number, number], lon: number, lat: number): boolean {
  return lon >= bounds[0] && lon <= bounds[2] && lat >= bounds[1] && lat <= bounds[3]
}

function kmBetween(aLon: number, aLat: number, bLon: number, bLat: number): number {
  const toRad = Math.PI / 180
  const dLat = (bLat - aLat) * toRad
  const dLon = (bLon - aLon) * toRad
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)))
}

function nearestCity(cities: PlaceCity[] | undefined, lon: number, lat: number): PlaceCity | null {
  if (!cities || cities.length === 0) return null
  let best: PlaceCity | null = null
  let bestKm = Infinity
  for (const city of cities) {
    const km = kmBetween(lon, lat, city.lon, city.lat)
    if (km < bestKm) {
      bestKm = km
      best = city
    }
  }
  // Only label a locality when the footprint is reasonably near the city.
  return best && bestKm <= 150 ? best : null
}

export interface JurisdictionResolver {
  resolve(lon: number, lat: number): ResolvedJurisdiction
}

let cached: Promise<JurisdictionResolver> | null = null

async function buildResolver(): Promise<JurisdictionResolver> {
  const base = import.meta.env.BASE_URL
  const jurisdictions: RawJurisdiction[] = await fetch(`${base}network-jurisdictions.json?v=4`)
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => [])

  const subsByCountry = new Map<string, RawSubFeature[]>()
  await Promise.all(
    (Array.isArray(jurisdictions) ? jurisdictions : []).map(async (j) => {
      try {
        const collection: RawSubCollection = await fetch(
          `${base}network-subjurisdictions/${encodeURIComponent(j.code)}.json?v=2`,
        ).then((r) => (r.ok ? r.json() : { features: [] }))
        if (collection?.features?.length) subsByCountry.set(j.code, collection.features)
      } catch {
        /* optional sub-jurisdiction data */
      }
    }),
  )

  const resolve = (lon: number, lat: number): ResolvedJurisdiction => {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      return { ...PILOT_FALLBACK, scopeId: 'UNKNOWN', label: 'Unknown jurisdiction' }
    }
    const list = Array.isArray(jurisdictions) ? jurisdictions : []
    const containing = list.find((j) => {
      if (!inBounds(j.bounds, lon, lat)) return false
      return pointInGeometry(lon, lat, { type: 'Polygon', coordinates: [j.rings] })
    })
    const country =
      containing ??
      list.find((j) => inBounds(j.bounds, lon, lat)) ??
      (kmBetween(lon, lat, 11.517, 3.867) <= 60
        ? list.find((j) => j.code === 'CM')
        : undefined)

    if (!country) {
      // No boundary match: fall back to the pilot area when near Soa/Yaoundé.
      if (kmBetween(lon, lat, 11.517, 3.867) <= 60) return PILOT_FALLBACK
      return {
        scopeId: 'UNKNOWN',
        countryCode: 'UN',
        countryName: 'Unknown',
        admin1Code: null,
        admin1Name: null,
        locality: null,
        label: 'Unknown jurisdiction',
      }
    }

    const subs = subsByCountry.get(country.code) ?? []
    const sub = subs.find((f) => pointInGeometry(lon, lat, f.geometry))
    const admin1Code = sub?.properties.code ?? null
    const admin1Name = sub?.properties.name ?? country.region ?? null
    const city =
      nearestCity(sub?.properties.cities, lon, lat) ??
      nearestCity(country.cities, lon, lat)
    const locality = city?.name ?? null

    const scopeId = admin1Code ?? country.code
    const labelParts = [admin1Name, locality ? locality : null].filter(Boolean)
    const label = `${labelParts.join(' · ') || country.name} (${scopeId})`

    return {
      scopeId,
      countryCode: country.code,
      countryName: country.name,
      admin1Code,
      admin1Name,
      locality,
      label,
    }
  }

  return { resolve }
}

export function getJurisdictionResolver(): Promise<JurisdictionResolver> {
  if (!cached) cached = buildResolver()
  return cached
}

/** Scope key for the area (locality) level, e.g. "area:CM-CE:Yaoundé". */
export function areaScopeKey(j: ResolvedJurisdiction): string {
  return `area:${j.scopeId}:${j.locality ?? j.admin1Name ?? 'unknown'}`
}
