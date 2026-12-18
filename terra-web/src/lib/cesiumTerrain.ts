import * as Cesium from 'cesium'
import { TIER_SETTINGS, type GraphicsTier } from './perfTier'
import { assetUrl } from './assets'
import {
  TERRAIN_METADATA,
  boundsIntersect,
  decodePilotGrid,
  pilotTileIntersects,
  samplePilotTile,
  terrainAttemptOrder,
  type PilotManifest,
  type PilotTile,
  type TerrainMetadata,
  type TerrainMode,
  type TerrainSource,
} from './terrainProviders'

export type {
  TerrainMetadata,
  TerrainMode,
  TerrainSource,
  TerrainStatus,
} from './terrainProviders'

const KEYLESS_TERRAIN_URL = 'https://terrain.reearth.land/cesium-mesh/ellipsoid'
const RETRY_STATUSES = [429, 502, 503, 504]
const RETRY_ATTEMPTS = 3
const RETRY_BASE_MS = 750
const RETRY_MAX_MS = 15_000
const RETRY_SPREAD_MS = 1_500

const ION_TOKEN_KEY = 'terra-ion-token'

const PILOT_MANIFEST_URL = assetUrl('terrain/pilot/index.json')
const PILOT_GRID_WIDTH = 33
const PILOT_GRID_HEIGHT = 33
const PILOT_MAX_LEVEL = 12

export interface TerrainResolution {
  provider: Cesium.TerrainProvider
  source: TerrainSource
  metadata: TerrainMetadata
}

export function loadIonToken(): string {
  try {
    return localStorage.getItem(ION_TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveIonToken(token: string): void {
  try {
    localStorage.setItem(ION_TOKEN_KEY, token.trim())
  } catch {
    /* private mode */
  }
}

export function clearIonToken(): void {
  try {
    localStorage.removeItem(ION_TOKEN_KEY)
  } catch {
    /* private mode */
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function headerValue(headers: unknown, name: string): string | null {
  if (!headers || typeof headers !== 'object') return null
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === name.toLowerCase()) return String(value)
  }
  return null
}

function parseRetryAfter(value: string | null, nowMs: number): number | null {
  if (value == null) return null
  const text = value.trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return Number(text) * 1000
  const at = Date.parse(text)
  if (!Number.isFinite(at)) return null
  return Math.max(0, at - nowMs)
}

const REQUEST_CANCELLED = 4

function requestCancelled(resource: Cesium.Resource | undefined): boolean {
  const request = resource?.request as
    | { cancelled?: boolean; state?: number }
    | undefined
  return request?.cancelled === true || request?.state === REQUEST_CANCELLED
}

// Shared-cooldown retry policy for the keyless quantized-mesh tiles.
// Re:Earth answers zoom-out bursts with 429; Cesium marks throttled tiles
// FAILED and upsamples the parent mesh, so the terrain stays coarse. The
// retryCallback is copied by Cesium onto every derived tile fetch.
function createRetryPolicy(): {
  retryCallback: Cesium.Resource.RetryCallback
  retryAttempts: number
} {
  const attemptsByResource = new WeakMap<Cesium.Resource, number>()
  let cooldownUntil = 0

  const retryCallback: Cesium.Resource.RetryCallback = async (resource, error) => {
    const statusCode = (error as Cesium.RequestErrorEvent | undefined)?.statusCode
    if (statusCode === undefined || !RETRY_STATUSES.includes(statusCode)) return false
    if (!resource || requestCancelled(resource)) return false

    const attempt = attemptsByResource.get(resource) ?? 0
    attemptsByResource.set(resource, attempt + 1)

    const started = Date.now()
    const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt)
    const retryAfter = parseRetryAfter(
      headerValue(
        (error as Cesium.RequestErrorEvent | undefined)?.responseHeaders,
        'retry-after',
      ),
      started,
    )
    const delay = Math.min(RETRY_MAX_MS, Math.max(backoff, retryAfter ?? 0))
    if (cooldownUntil <= started) cooldownUntil = started + delay
    else if (started + delay > cooldownUntil) cooldownUntil = started + delay

    const jitter = Math.random() * RETRY_SPREAD_MS
    const deadline = started + RETRY_MAX_MS + RETRY_SPREAD_MS
    for (let i = 0; i < 32; i += 1) {
      const remaining = Math.min(cooldownUntil + jitter, deadline) - Date.now()
      if (remaining <= 0) break
      await sleep(remaining)
      if (requestCancelled(resource)) return false
    }
    return !requestCancelled(resource)
  }

  return { retryCallback, retryAttempts: RETRY_ATTEMPTS }
}

async function createIonTerrain(token: string): Promise<TerrainResolution> {
  const resource = await Cesium.IonResource.fromAssetId(1, { accessToken: token })
  const provider = await Cesium.CesiumTerrainProvider.fromUrl(resource, {
    requestVertexNormals: true,
    requestWaterMask: false,
    requestMetadata: false,
    ellipsoid: Cesium.Ellipsoid.WGS84,
    credit: TERRAIN_METADATA.ion.attribution,
  })
  return { provider, source: 'ion', metadata: TERRAIN_METADATA.ion }
}

async function createKeylessTerrain(): Promise<TerrainResolution> {
  const policy = createRetryPolicy()
  const resource = new Cesium.Resource({
    url: KEYLESS_TERRAIN_URL,
    retryCallback: policy.retryCallback,
    retryAttempts: policy.retryAttempts,
  })
  const provider = await Cesium.CesiumTerrainProvider.fromUrl(resource, {
    requestVertexNormals: true,
    requestWaterMask: false,
    requestMetadata: false,
    ellipsoid: Cesium.Ellipsoid.WGS84,
    credit: TERRAIN_METADATA.keyless.attribution,
  })
  return { provider, source: 'keyless', metadata: TERRAIN_METADATA.keyless }
}

interface PilotState {
  manifest: PilotManifest
  grids: Map<string, Promise<Int16Array>>
}

let pilotStatePromise: Promise<PilotState> | null = null

function loadPilotState(): Promise<PilotState> {
  if (pilotStatePromise) return pilotStatePromise
  pilotStatePromise = fetch(PILOT_MANIFEST_URL)
    .then(async (response) => {
      if (!response.ok) throw new Error(`pilot terrain manifest ${response.status}`)
      const manifest = (await response.json()) as PilotManifest
      if (!manifest || !Array.isArray(manifest.tiles) || manifest.tiles.length === 0) {
        throw new Error('invalid pilot terrain manifest')
      }
      return { manifest, grids: new Map<string, Promise<Int16Array>>() }
    })
    .catch((error) => {
      // Allow a later attempt after a transient offline failure.
      pilotStatePromise = null
      throw error
    })
  return pilotStatePromise
}

function loadPilotGrid(state: PilotState, tile: PilotTile): Promise<Int16Array> {
  let pending = state.grids.get(tile.id)
  if (!pending) {
    pending = fetch(assetUrl(`terrain/pilot/${tile.file}`))
      .then(async (response) => {
        if (!response.ok) throw new Error(`pilot terrain tile ${response.status}`)
        return decodePilotGrid(await response.arrayBuffer())
      })
      .catch((error) => {
        state.grids.delete(tile.id)
        throw error
      })
    state.grids.set(tile.id, pending)
  }
  return pending
}

function tileBounds(
  tilingScheme: Cesium.GeographicTilingScheme,
  x: number,
  y: number,
  level: number,
): [number, number, number, number] {
  const rect = tilingScheme.tileXYToRectangle(x, y, level)
  return [
    Cesium.Math.toDegrees(rect.west),
    Cesium.Math.toDegrees(rect.south),
    Cesium.Math.toDegrees(rect.east),
    Cesium.Math.toDegrees(rect.north),
  ]
}

class PilotHeightmapTerrainProvider extends Cesium.CustomHeightmapTerrainProvider {
  private pilotTiles: PilotTile[]

  constructor(options: {
    callback: Cesium.CustomHeightmapTerrainProvider.GeometryCallback
    tiles: PilotTile[]
    credit: string
  }) {
    super({
      callback: options.callback,
      width: PILOT_GRID_WIDTH,
      height: PILOT_GRID_HEIGHT,
      credit: options.credit,
    })
    this.pilotTiles = options.tiles
  }

  override getTileDataAvailable(x: number, y: number, level: number): boolean | undefined {
    // Keep root tiles for the flat world, refine only pilot tiles up to the
    // source grid's useful detail. This avoids endless empty tile requests.
    if (level === 0) return true
    if (level > PILOT_MAX_LEVEL) return false
    const bounds = tileBounds(this.tilingScheme as Cesium.GeographicTilingScheme, x, y, level)
    return pilotTileIntersects(this.pilotTiles, bounds)
  }
}

async function createPilotTerrain(): Promise<TerrainResolution> {
  const state = await loadPilotState()
  const tiles = state.manifest.tiles
  const tilingScheme = new Cesium.GeographicTilingScheme()
  const provider = new PilotHeightmapTerrainProvider({
    tiles,
    credit: TERRAIN_METADATA.pilot.attribution,
    callback: async (x, y, level) => {
      const bounds = tileBounds(tilingScheme, x, y, level)
      const width = PILOT_GRID_WIDTH
      const height = PILOT_GRID_HEIGHT
      // Level 0–1 tiles span hemispheres and would fetch both pilot grids for
      // a distant view. Keep them flat and load a city grid only once the
      // camera's tile actually narrows toward one pilot area.
      if (level < 2 || !pilotTileIntersects(tiles, bounds)) {
        return new Float32Array(width * height)
      }
      const intersecting = tiles.filter((tile) => boundsIntersect(tile.bounds, bounds))
      try {
        const loaded = await Promise.all(
          intersecting.map(async (tile) => ({
            tile,
            grid: await loadPilotGrid(state, tile),
          })),
        )
        return samplePilotTile(loaded, bounds, width, height)
      } catch {
        // Missing/corrupt pilot bytes degrade to flat tiles; the rest of the
        // globe and all non-elevation layers keep working.
        return new Float32Array(width * height)
      }
    },
  })
  return { provider, source: 'pilot', metadata: TERRAIN_METADATA.pilot }
}

/**
 * Resolve a terrain provider for a graphics tier and user terrain mode.
 * Returns null when the flat ellipsoid should be used. Every relief failure
 * path lands on a null/flat fallback rather than rejecting the globe.
 */
export async function resolveTerrain(
  tier: GraphicsTier,
  mode: TerrainMode = 'auto',
): Promise<TerrainResolution | null> {
  const ionToken = loadIonToken().trim()
  const attempts = terrainAttemptOrder(mode, {
    hasIonToken: ionToken.length > 0,
    tierTerrain: TIER_SETTINGS[tier].terrain,
  })
  for (const source of attempts) {
    try {
      if (source === 'ion' && ionToken) return await createIonTerrain(ionToken)
      if (source === 'keyless') return await createKeylessTerrain()
      if (source === 'pilot') return await createPilotTerrain()
    } catch {
      // Transient provider failure: keep the user's token, try the next
      // provider in the chain, and finally fall back to the flat ellipsoid.
    }
  }
  return null
}
