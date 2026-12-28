// Shareable URL state for the atlas and demo routes.
//
// /atlas accepts camera (?c=lon,lat,height), parcel (?parcel=), LOD (?lod=0..8),
// data mode (?mode=live|demo|demo-open) and lite flag (?lite=1). /demo accepts
// ?scenario=&seed=&stage=N. Parsing is pure and defensive so malformed or
// legacy links never throw; unknown params are preserved on writes.

export type UrlDataMode = 'live' | 'demo' | 'demo-open'

export interface AtlasUrlState {
  camera?: [number, number, number]
  parcel?: string
  lod?: number
  mode?: UrlDataMode
  lite?: boolean
}

export function parseCamera(value: string | null): [number, number, number] | null {
  if (!value) return null
  const parts = value.split(',').map(Number)
  if (parts.length < 2 || !parts.every(Number.isFinite)) return null
  const [lon, lat, h] = parts
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const height = h !== undefined && h > 0 ? Math.max(0.01, h) : 0
  return [lon, lat, height]
}

export function formatCamera(lon: number, lat: number, height: number): string {
  const digits = height < 1 ? 7 : height < 10 ? 6 : height < 100 ? 5 : 4
  const h = height < 100 ? height.toFixed(3) : Math.round(height).toString()
  return `${lon.toFixed(digits)},${lat.toFixed(digits)},${h}`
}

export function parseAtlasUrl(search: string): AtlasUrlState {
  const params = new URLSearchParams(search)
  const out: AtlasUrlState = {}
  const camera = parseCamera(params.get('c'))
  if (camera) out.camera = camera
  const parcel = params.get('parcel')
  if (parcel) out.parcel = parcel
  const lodRaw = params.get('lod')
  if (lodRaw !== null) {
    const lod = Number(lodRaw)
    if (Number.isInteger(lod) && lod >= 0 && lod <= 8) out.lod = lod
  }
  const mode = params.get('mode') ?? params.get('dataMode')
  if (mode === 'live' || mode === 'demo' || mode === 'demo-open') out.mode = mode
  if (params.get('lite') === '1' || params.get('lite') === 'true') out.lite = true
  return out
}

export interface AtlasUrlPatch {
  camera?: [number, number, number] | null
  parcel?: string | null
  lod?: number | null
  mode?: UrlDataMode | null
  lite?: boolean | null
}

/** Patch the current atlas query without dropping unrelated params. */
export function patchAtlasSearch(search: string, patch: AtlasUrlPatch): string {
  const params = new URLSearchParams(search)
  if ('camera' in patch) {
    if (patch.camera) {
      params.set('c', formatCamera(patch.camera[0], patch.camera[1], patch.camera[2]))
    } else params.delete('c')
  }
  if ('parcel' in patch) {
    if (patch.parcel) params.set('parcel', patch.parcel)
    else params.delete('parcel')
  }
  if ('lod' in patch) {
    if (patch.lod !== undefined && patch.lod !== null) params.set('lod', String(patch.lod))
    else params.delete('lod')
  }
  if ('mode' in patch) {
    if (patch.mode) params.set('mode', patch.mode)
    else params.delete('mode')
  }
  if ('lite' in patch) {
    if (patch.lite) params.set('lite', '1')
    else params.delete('lite')
  }
  return params.toString()
}

export function buildAtlasShareUrl(
  origin: string,
  baseUrl: string,
  state: { parcel?: string; camera?: string } = {},
): string {
  const base = `${origin}${baseUrl.replace(/\/?$/, '/')}atlas`
  const params = new URLSearchParams()
  if (state.parcel) params.set('parcel', state.parcel)
  else if (state.camera) params.set('c', state.camera)
  const qs = params.toString()
  return qs ? `${base}?${qs}` : base
}

export interface DemoUrlState {
  scenario?: string
  seed?: string
  stage?: number
}

export function parseDemoUrl(search: string): DemoUrlState {
  const params = new URLSearchParams(search)
  const out: DemoUrlState = {}
  const scenario = params.get('scenario')
  if (scenario) out.scenario = scenario
  const seed = params.get('seed')
  if (seed) out.seed = seed
  const stageRaw = params.get('stage')
  if (stageRaw !== null) {
    const stage = Number(stageRaw)
    if (Number.isInteger(stage) && stage >= 0) out.stage = stage
  }
  return out
}

export function demoPermalink(
  origin: string,
  baseUrl: string,
  state: { scenario: string; seed?: string; stage?: number },
): string {
  const params = new URLSearchParams()
  params.set('scenario', state.scenario)
  if (state.seed && state.seed !== 'default') params.set('seed', state.seed)
  if (state.stage !== undefined && state.stage >= 0) params.set('stage', String(state.stage))
  const base = `${origin}${baseUrl.replace(/\/?$/, '/')}demo`
  return `${base}?${params.toString()}`
}

/** Canonical public share URL for a claim/parcel record. */
export function parcelShareUrl(origin: string, baseUrl: string, address: string): string {
  const base = `${origin}${baseUrl.replace(/\/?$/, '/')}`
  return `${base}parcel/${encodeURIComponent(address)}`
}
