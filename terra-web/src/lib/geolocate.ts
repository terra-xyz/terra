// Approximate visitor location for the initial map view.
// Uses keyless, CORS-enabled IP geolocation endpoints; any failure returns
// null so the caller can fall back to the neutral whole-globe overview.
// Coordinates are city-level approximations, never precise device location.

export interface ApproxLocation {
  longitude: number
  latitude: number
  label?: string
}

const IP_CACHE_KEY = 'terra-ip-focus-v1'
const CACHE_MS = 60 * 60 * 1000

function toFinite(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''))
  return Number.isFinite(n) ? n : null
}

export function parseIpLocation(data: unknown): ApproxLocation | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (record.success === false) return null
  const lon = toFinite(record.longitude)
  const lat = toFinite(record.latitude)
  if (lon === null || lat === null) return null
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null
  const city = typeof record.city === 'string' ? record.city : ''
  const country = typeof record.country === 'string' ? record.country : ''
  const label = [city, country].filter(Boolean).join(', ')
  return { longitude: lon, latitude: lat, ...(label ? { label } : {}) }
}

function readCachedLocation(): ApproxLocation | null {
  try {
    const raw = sessionStorage.getItem(IP_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: number; location?: ApproxLocation }
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > CACHE_MS) return null
    return parsed.location ?? null
  } catch {
    return null
  }
}

function writeCachedLocation(location: ApproxLocation): void {
  try {
    sessionStorage.setItem(IP_CACHE_KEY, JSON.stringify({ at: Date.now(), location }))
  } catch {
    /* private mode */
  }
}

const ENDPOINTS: { url: string; parse: (data: unknown) => unknown }[] = [
  { url: 'https://get.geojs.io/v1/ip/geo.json', parse: (data) => data },
  { url: 'https://ipwho.is/', parse: (data) => data },
]

async function fetchOne(
  endpoint: (typeof ENDPOINTS)[number],
  timeoutMs: number,
): Promise<ApproxLocation | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(endpoint.url, { signal: controller.signal, credentials: 'omit' })
    if (!res.ok) return null
    const json = await res.json()
    return parseIpLocation(endpoint.parse(json))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Best-effort approximate visitor location from IP. Resolves null when offline,
 * blocked, or unreachable; never throws and never prompts for device location.
 */
export async function fetchIpLocation(timeoutMs = 3000): Promise<ApproxLocation | null> {
  const cached = readCachedLocation()
  if (cached) return cached
  if (typeof fetch !== 'function') return null
  for (const endpoint of ENDPOINTS) {
    const location = await fetchOne(endpoint, timeoutMs)
    if (location) {
      writeCachedLocation(location)
      return location
    }
  }
  return null
}
