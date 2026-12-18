// Pure terrain provider metadata, selection policy and static pilot sampling.
// No Cesium/DOM imports so the logic is unit-testable in Node and safe to reuse
// from the Cesium terrain adapter without pulling Cesium into the main chunk.

export type TerrainMode = 'auto' | 'global' | 'pilot' | 'flat'
export type TerrainSource = 'keyless' | 'pilot' | 'ion'
export type TerrainStatus = 'flat' | 'loading' | TerrainSource
export type TerrainModelType = 'DSM' | 'mixed' | 'none'

export interface TerrainMetadata {
  id: TerrainSource | 'flat'
  label: string
  modelType: TerrainModelType
  resolutionM: number | null
  source: string
  licence: string
  attribution: string
  notes: string
}

export const TERRAIN_MODES: { id: TerrainMode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'global', label: 'Global keyless' },
  { id: 'pilot', label: 'Copernicus pilot' },
  { id: 'flat', label: 'Flat (fast)' },
]

const TERRAIN_MODE_KEY = 'terra-terrain-mode'

export function loadTerrainMode(): TerrainMode {
  try {
    const saved = localStorage.getItem(TERRAIN_MODE_KEY)
    if (saved === 'auto' || saved === 'global' || saved === 'pilot' || saved === 'flat') {
      return saved
    }
  } catch {
    /* private mode */
  }
  return 'auto'
}

export function saveTerrainMode(mode: TerrainMode): void {
  try {
    localStorage.setItem(TERRAIN_MODE_KEY, mode)
  } catch {
    /* private mode */
  }
}

export const TERRAIN_METADATA: Record<TerrainMetadata['id'], TerrainMetadata> = {
  keyless: {
    id: 'keyless',
    label: 'Global relief (keyless quantized mesh)',
    modelType: 'mixed',
    resolutionM: null,
    source: 'Re:Earth Terrain / Mapterhorn global DEM blended with EGM2008',
    licence: 'Open-data sources aggregated by Mapterhorn; attribution required',
    attribution:
      'Re:Earth Terrain, Mapterhorn, EGM2008 (NGA), Protomaps, © OpenStreetMap contributors',
    notes:
      'Community endpoint, no SLA; max zoom 14; 429s are retried with cooldown and may fall back to parent tiles or the static pilot.',
  },
  pilot: {
    id: 'pilot',
    label: 'Copernicus GLO-30 pilot (Yaoundé + Zurich)',
    modelType: 'DSM',
    resolutionM: 30,
    source: 'Copernicus DEM GLO-30 Public (2021 release), downsampled static pilot grids',
    licence: 'Copernicus DEM Licence — free use with attribution',
    attribution:
      'Copernicus DEM GLO-30 Public © DLR e.V. and © Airbus Defence and Space GmbH, provided under COPERNICUS by the EU and ESA',
    notes:
      'Digital Surface Model including buildings/vegetation; ~30 m source downsampled for preview, not survey or centimetre-accurate data. Flat outside the two pilot tiles.',
  },
  ion: {
    id: 'ion',
    label: 'Cesium ion world terrain (optional user token)',
    modelType: 'mixed',
    resolutionM: null,
    source: 'Cesium ion asset 1 using a token stored only in this browser',
    licence: 'Subject to the token owner’s Cesium ion terms (not required; never bundled)',
    attribution: 'Cesium ion',
    notes:
      'Optional explicit upgrade. Terra never ships a token or requires a subscription; blank token means this path is never called.',
  },
  flat: {
    id: 'flat',
    label: 'Flat ellipsoid fallback',
    modelType: 'none',
    resolutionM: null,
    source: 'WGS84 ellipsoid',
    licence: 'n/a',
    attribution: '',
    notes: 'No elevation data is loaded; safe fallback for low-end devices or network failure.',
  },
}

/**
 * Ordered provider attempts for a mode/tier. Ion is considered only when the
 * user explicitly stored a token; the pilot is always the last relief fallback
 * so missing tiles/networks degrade to flat ellipsoid rather than breaking.
 */
export function terrainAttemptOrder(
  mode: TerrainMode,
  opts: { hasIonToken: boolean; tierTerrain: boolean },
): TerrainSource[] {
  if (mode === 'flat') return []
  if (mode === 'pilot') return ['pilot']
  if (mode === 'auto' && !opts.tierTerrain) return []
  const relief: TerrainSource[] = opts.hasIonToken ? ['ion'] : []
  relief.push('keyless', 'pilot')
  return relief
}

export interface PilotTile {
  id: string
  name: string
  file: string
  width: number
  height: number
  /** [west, south, east, north] in degrees. */
  bounds: [number, number, number, number]
  center?: [number, number]
  centerHeightM?: number
  minHeightM?: number
  maxHeightM?: number
  meanHeightM?: number
  source?: string
  sha256?: string
  bytes?: number
}

export interface PilotManifest {
  schema: number
  modelType: string
  source: string
  licence: string
  attribution: string
  resolutionNote: string
  grid: number
  encoding: string
  tiles: PilotTile[]
}

/** Heightmap grids are row-major north→south, west→east (Cesium convention). */
export function sampleHeightmap(
  grid: ArrayLike<number>,
  width: number,
  height: number,
  bounds: [number, number, number, number],
  longitude: number,
  latitude: number,
): number | null {
  const [west, south, east, north] = bounds
  if (
    width < 2 ||
    height < 2 ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    longitude < west ||
    longitude > east ||
    latitude < south ||
    latitude > north
  ) {
    return null
  }
  const x = ((longitude - west) / (east - west)) * (width - 1)
  const y = ((north - latitude) / (north - south)) * (height - 1)
  const x0 = Math.max(0, Math.min(width - 2, Math.floor(x)))
  const y0 = Math.max(0, Math.min(height - 2, Math.floor(y)))
  const fx = Math.max(0, Math.min(1, x - x0))
  const fy = Math.max(0, Math.min(1, y - y0))
  const i00 = y0 * width + x0
  const i10 = i00 + 1
  const i01 = i00 + width
  const i11 = i01 + 1
  const top = grid[i00] * (1 - fx) + grid[i10] * fx
  const bottom = grid[i01] * (1 - fx) + grid[i11] * fx
  return top * (1 - fy) + bottom * fy
}

export function boundsIntersect(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3])
}

export function pilotTileIntersects(
  tiles: Pick<PilotTile, 'bounds'>[],
  bounds: [number, number, number, number],
): boolean {
  return tiles.some((tile) => boundsIntersect(tile.bounds, bounds))
}

/**
 * Sample all pilot tiles into one Cesium heightmap array for the requested
 * tile rectangle. Points outside pilot tiles are zero (flat ellipsoid).
 */
export function samplePilotTile(
  loaded: { tile: PilotTile; grid: ArrayLike<number> }[],
  bounds: [number, number, number, number],
  width: number,
  height: number,
): Float32Array {
  const out = new Float32Array(width * height)
  if (!pilotTileIntersects(loaded.map(({ tile }) => tile), bounds)) return out
  const [west, south, east, north] = bounds
  for (let row = 0; row < height; row += 1) {
    const lat = north - ((north - south) * row) / Math.max(1, height - 1)
    for (let col = 0; col < width; col += 1) {
      const lon = west + ((east - west) * col) / Math.max(1, width - 1)
      let found: number | null = null
      for (const { tile, grid } of loaded) {
        if (
          lon < tile.bounds[0] ||
          lon > tile.bounds[2] ||
          lat < tile.bounds[1] ||
          lat > tile.bounds[3]
        ) {
          continue
        }
        const sample = sampleHeightmap(grid, tile.width, tile.height, tile.bounds, lon, lat)
        if (sample !== null) {
          found = sample
          break
        }
      }
      if (found !== null) out[row * width + col] = found
    }
  }
  return out
}

/** Decode a little-endian int16 heightmap response from the static pilot. */
export function decodePilotGrid(buffer: ArrayBuffer): Int16Array {
  return new Int16Array(buffer.slice(0))
}
