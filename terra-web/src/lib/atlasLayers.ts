/** Persisted visibility of the atlas overlays (Google Maps style "Map details"). */
import type { OsmBuildingFootprint } from './api'
import type { LonLat } from './geo'

export interface AtlasLayers {
  parcels: boolean
  roads: boolean
  buildings: boolean
  pois: boolean
  labels: boolean
  /** Independent 3DBAG 3D Tiles layer (demo-open showcase; default off). */
  tiles3d: boolean
}

export type AtlasLayerKey = keyof AtlasLayers

export const DEFAULT_ATLAS_LAYERS: AtlasLayers = {
  parcels: true,
  roads: false,
  buildings: true,
  pois: false,
  labels: true,
  tiles3d: false,
}

const LAYERS_KEY = 'terra-atlas-layers'
const PLANNED_ROADS_KEY = 'terra-atlas-planned-roads'

export function loadAtlasLayers(): AtlasLayers {
  try {
    const raw = localStorage.getItem(LAYERS_KEY)
    if (!raw) return { ...DEFAULT_ATLAS_LAYERS }
    const parsed = JSON.parse(raw) as Partial<AtlasLayers>
    return { ...DEFAULT_ATLAS_LAYERS, ...parsed }
  } catch {
    return { ...DEFAULT_ATLAS_LAYERS }
  }
}

export function saveAtlasLayers(layers: AtlasLayers): void {
  localStorage.setItem(LAYERS_KEY, JSON.stringify(layers))
}

/** A road alignment sketched on the atlas (open polyline, not a closed ring). */
export interface PlannedRoad {
  id: string
  name: string
  vertices: { lon: number; lat: number }[]
  lengthM: number
}

export function loadPlannedRoads(): PlannedRoad[] {
  try {
    const raw = localStorage.getItem(PLANNED_ROADS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (road): road is PlannedRoad =>
        road != null &&
        typeof road === 'object' &&
        typeof (road as PlannedRoad).id === 'string' &&
        Array.isArray((road as PlannedRoad).vertices) &&
        (road as PlannedRoad).vertices.length >= 2,
    )
  } catch {
    return []
  }
}

export function savePlannedRoads(roads: PlannedRoad[]): void {
  localStorage.setItem(PLANNED_ROADS_KEY, JSON.stringify(roads))
}

/** Google-style road palette: motorways orange, primaries yellow, rest pale. */
export function roadStyle(highway: string): { color: string; width: number } {
  const cls = highway.endsWith('_link') ? highway.slice(0, -5) : highway
  if (cls === 'motorway' || cls === 'trunk') return { color: '#f8a25c', width: 3.5 }
  if (cls === 'primary') return { color: '#f7d774', width: 3 }
  if (cls === 'secondary' || cls === 'tertiary') return { color: '#ffffff', width: 2.4 }
  return { color: '#e8e4da', width: 1.6 }
}

/** Outer ring of a building footprint, or null when the geometry is unusable */
export function buildingRing(footprint: OsmBuildingFootprint): LonLat[] | null {
  const ring = footprint.geometry?.coordinates?.[0]
  if (!ring || ring.length < 4) return null
  return ring.map(([lon, lat]) => [lon, lat] as LonLat)
}

/** Per-kind fallback heights (metres) when OSM mapped neither height nor levels. */
const KIND_HEIGHT_M: Record<string, number> = {
  house: 6,
  detached: 6,
  hut: 4,
  shed: 4,
  garage: 3.5,
  residential: 8,
  apartments: 14,
  dormitory: 14,
  commercial: 12,
  retail: 8,
  shop: 8,
  office: 16,
  industrial: 10,
  warehouse: 10,
  hotel: 18,
  hospital: 16,
  school: 10,
  university: 14,
  church: 15,
  chapel: 10,
  cathedral: 20,
  civic: 12,
  public: 12,
  government: 12,
  train_station: 12,
}

const DEFAULT_HEIGHT_M = 7
const METRES_PER_LEVEL = 3.2

export type BuildingHeightSource = 'mapped' | 'levels' | 'estimated'
export type BuildingRoofShape = 'flat' | 'gabled' | 'hipped' | 'pyramidal'

export interface BuildingVisual {
  /** Total visual height in metres (mapped, levels-derived or estimated). */
  heightM: number
  wallHeightM: number
  roofHeightM: number
  heightSource: BuildingHeightSource
  roofShape: BuildingRoofShape
  /** True when roof:shape came from OSM (not an inferred default). */
  roofShapeMapped: boolean
  material: string | null
  wallColour: string
  roofColour: string
}

/**
 * Best-effort extrusion height: mapped height > levels×3.2 > kind fallback.
 * OSM coverage in pilot zones is mostly untagged, so the fallback does the work.
 */
export function buildingHeightM(footprint: OsmBuildingFootprint): number {
  return buildingVisual(footprint).heightM
}

export function buildingHeightSource(footprint: OsmBuildingFootprint): BuildingHeightSource {
  if (footprint.height_m != null && footprint.height_m > 0) return 'mapped'
  if (footprint.levels != null && footprint.levels > 0) return 'levels'
  return 'estimated'
}

const NAMED_COLOURS: Record<string, string> = {
  white: '#dedbd2',
  black: '#2f3134',
  grey: '#999a96',
  gray: '#999a96',
  silver: '#b9bdbf',
  red: '#a65a4f',
  brown: '#8a6a50',
  beige: '#d3c5a8',
  cream: '#e0d6bd',
  tan: '#c7b08c',
  sand: '#d6c39d',
  terracotta: '#b56f57',
  orange: '#c78756',
  yellow: '#d4bd76',
  green: '#778d6e',
  blue: '#66849a',
  pink: '#c8a2a0',
  maroon: '#7d4a48',
  brick: '#a56c57',
  concrete: '#aaa9a2',
  stone: '#b3ad9f',
  wood: '#9b7958',
  plaster: '#d2cabd',
  glass: '#8ba7b5',
  metal: '#9aa5aa',
  slate: '#626870',
  metal_sheet: '#949da0',
  thatch: '#ab9866',
  // Common OSM colour names used for facades/roofs.
  'lightgrey': '#c5c5c0',
  'darkgrey': '#696b6d',
  'lightgray': '#c5c5c0',
  'darkgray': '#696b6d',
  'darkbrown': '#67503c',
  'lightbrown': '#b39a7d',
  'darkred': '#7f433d',
  'lightblue': '#9ab6c5',
  'darkblue': '#4f667a',
}

function normalizeColour(raw: string | null | undefined): string | null {
  if (!raw) return null
  const value = raw.trim().toLowerCase().replace(/\s+/g, '')
  if (/^#[0-9a-f]{6}$/.test(value)) return value
  if (/^#[0-9a-f]{3}$/.test(value)) {
    return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`
  }
  const hex = value.replace(/^#/, '')
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`
  return NAMED_COLOURS[value] ?? null
}

function darkenHex(hex: string, factor: number): string {
  const n = Number.parseInt(hex.slice(1), 16)
  const channel = (shift: number) => {
    const v = Math.round(((n >> shift) & 0xff) * factor)
    return Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')
  }
  return `#${channel(16)}${channel(8)}${channel(0)}`
}

const MATERIAL_COLOURS: Record<string, string> = {
  brick: '#a8715d',
  concrete: '#aaa9a2',
  reinforced_concrete: '#a2a3a1',
  glass: '#8aa9b8',
  metal: '#99a4aa',
  steel: '#9da8ad',
  aluminium: '#aeb6b9',
  wood: '#a17d59',
  timber: '#a17d59',
  plaster: '#d3ccbf',
  stucco: '#d3ccbf',
  stone: '#b4ae9f',
  sandstone: '#c3b291',
  limestone: '#c6c0b1',
  mud: '#ab8769',
  adobe: '#b08c72',
  cement: '#b3b1a7',
  tile: '#b16f5b',
  thatch: '#ad9a68',
  grass: '#9c9b70',
  asphalt: '#60656a',
  fabric: '#c5bcae',
  copper: '#8f9b8d',
  zinc: '#a4acb0',
}

const FALLBACK_WALL_COLOURS = ['#c9c1b2', '#b9b2a5', '#aab2b4', '#c2b6a3', '#b7a695', '#a9b0a7']

function fallbackColour(footprint: OsmBuildingFootprint): string {
  const material = footprint.material?.toLowerCase().trim() ?? ''
  if (material && MATERIAL_COLOURS[material]) return MATERIAL_COLOURS[material]
  for (const [key, colour] of Object.entries(MATERIAL_COLOURS)) {
    if (material.includes(key)) return colour
  }
  const seed = Math.abs(Math.trunc(footprint.osm_id)) % FALLBACK_WALL_COLOURS.length
  return FALLBACK_WALL_COLOURS[seed]
}

function normalizeRoofShape(raw: string | null | undefined): BuildingRoofShape | null {
  if (!raw) return null
  const value = raw.trim().toLowerCase().replace(/\s+/g, '_')
  if (value === 'flat' || value === 'roof:flat') return 'flat'
  if (value === 'gabled' || value === 'gable' || value === 'gambrel' || value === 'saltbox') {
    return 'gabled'
  }
  if (value === 'hipped' || value === 'hip' || value === 'mansard' || value === 'half-hipped') {
    return 'hipped'
  }
  if (value === 'pyramidal' || value === 'pyramid' || value === 'dome' || value === 'onion' || value === 'round') {
    return 'pyramidal'
  }
  if (value === 'skillion' || value === 'lean_to' || value === 'sawtooth') return 'flat'
  return null
}

const GABLED_KINDS = new Set([
  'house',
  'detached',
  'semidetached_house',
  'terrace',
  'bungalow',
  'cabin',
  'hut',
  'chapel',
  'church',
  'cathedral',
  'farmhouse',
  'shed',
])

function roofShapeFor(footprint: OsmBuildingFootprint): { shape: BuildingRoofShape; mapped: boolean } {
  const mapped = normalizeRoofShape(footprint.roof_shape)
  if (mapped) return { shape: mapped, mapped: true }
  // Missing roof:shape: keep the common flat cap for generic urban blocks,
  // and use a clearly approximate gable only for small house-like types.
  if (GABLED_KINDS.has((footprint.building || '').toLowerCase())) {
    return { shape: 'gabled', mapped: false }
  }
  return { shape: 'flat', mapped: false }
}

export function buildingVisual(footprint: OsmBuildingFootprint): BuildingVisual {
  const heightSource = buildingHeightSource(footprint)
  let heightM: number
  if (heightSource === 'mapped') heightM = footprint.height_m as number
  else if (heightSource === 'levels') heightM = (footprint.levels as number) * METRES_PER_LEVEL + 1.5
  else heightM = KIND_HEIGHT_M[footprint.building] ?? DEFAULT_HEIGHT_M
  heightM = Math.max(2.5, Math.min(300, heightM))

  const { shape: roofShape, mapped: roofShapeMapped } = roofShapeFor(footprint)
  let roofHeightM = 0
  if (roofShape !== 'flat') {
    const mappedRoof = footprint.roof_height_m
    roofHeightM =
      mappedRoof != null && mappedRoof > 0
        ? Math.min(heightM * 0.55, Math.max(0.6, mappedRoof))
        : Math.min(4, Math.max(1.2, heightM * 0.16))
  }
  const wallHeightM = Math.max(2.2, heightM - roofHeightM)

  const mappedWall = normalizeColour(footprint.colour)
  const mappedRoof = normalizeColour(footprint.roof_colour)
  const material = footprint.material?.trim() || null
  const roofMaterial = footprint.roof_material?.trim() || null
  const wallColour = mappedWall ?? fallbackColour(footprint)
  let roofColour = mappedRoof
  if (!roofColour) {
    const key = (roofMaterial ?? '').toLowerCase()
    roofColour =
      (key && MATERIAL_COLOURS[key]) || darkenHex(wallColour, roofMaterial ? 0.78 : 0.68)
  }
  return {
    heightM,
    wallHeightM,
    roofHeightM,
    heightSource,
    roofShape,
    roofShapeMapped,
    material,
    wallColour,
    roofColour,
  }
}

export interface RoofFacePoint {
  lon: number
  lat: number
  /** Height above the building base in metres. */
  heightM: number
}

/**
 * Build approximate roof faces for gabled / hipped / pyramidal buildings from
 * a footprint ring. This is an explicitly approximate reconstruction from a
 * 2D footprint plus optional roof:shape/roof:height tags — not a measured roof.
 * Returns [] for flat roofs or unusable rings.
 */
export function buildingRoofFaces(
  ring: LonLat[],
  visual: BuildingVisual,
): RoofFacePoint[][] {
  if (visual.roofShape === 'flat' || visual.roofHeightM <= 0) return []
  const points = ring.slice()
  if (
    points.length > 3 &&
    points[0][0] === points[points.length - 1][0] &&
    points[0][1] === points[points.length - 1][1]
  ) {
    points.pop()
  }
  if (points.length < 3) return []

  const lat0 = points.reduce((sum, [, lat]) => sum + lat, 0) / points.length
  const mPerLat = 110_540
  const mPerLon = Math.max(1, 111_320 * Math.cos((lat0 * Math.PI) / 180))
  const cxLon = points.reduce((sum, [lon]) => sum + lon, 0) / points.length
  const cyLat = points.reduce((sum, [, lat]) => sum + lat, 0) / points.length
  const local = points.map(([lon, lat]) => ({
    lon,
    lat,
    x: (lon - cxLon) * mPerLon,
    y: (lat - cyLat) * mPerLat,
  }))
  // Principal axis of the footprint (longest direction) for a sensible ridge.
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of local) {
    sxx += p.x * p.x
    syy += p.y * p.y
    sxy += p.x * p.y
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  const vx = -uy
  const vy = ux
  const us = local.map((p) => p.x * ux + p.y * uy)
  const vs = local.map((p) => p.x * vx + p.y * vy)
  const minU = Math.min(...us)
  const maxU = Math.max(...us)
  const minV = Math.min(...vs)
  const maxV = Math.max(...vs)
  const centerU = (minU + maxU) / 2
  const centerV = (minV + maxV) / 2
  const halfU = Math.max(0.1, (maxU - minU) / 2)
  const halfV = Math.max(0.1, (maxV - minV) / 2)
  const pyramid = visual.roofShape === 'pyramidal'
  const inset = pyramid ? halfU : visual.roofShape === 'hipped' ? Math.min(halfU * 0.45, halfV * 0.9) : 0
  const aU = pyramid ? centerU : centerU - (halfU - inset)
  const bU = pyramid ? centerU : centerU + (halfU - inset)
  const topHeight = visual.wallHeightM + visual.roofHeightM
  const wallHeight = visual.wallHeightM

  const world = (u: number, v: number, heightM: number): RoofFacePoint => {
    const x = u * ux + v * vx
    const y = u * uy + v * vy
    return {
      lon: cxLon + x / mPerLon,
      lat: cyLat + y / mPerLat,
      heightM,
    }
  }
  const ridgeA = world(aU, centerV, topHeight)
  const ridgeB = world(bU, centerV, topHeight)
  const wallPts = local.map((_, i) => ({ ...world(us[i], vs[i], wallHeight), t: us[i] }))
  const split = (aU + bU) / 2
  const faces: RoofFacePoint[][] = []
  for (let i = 0; i < wallPts.length; i += 1) {
    const p = wallPts[i]
    const q = wallPts[(i + 1) % wallPts.length]
    if (pyramid) {
      faces.push([p, q, ridgeA])
      continue
    }
    const pA = p.t <= split
    const qA = q.t <= split
    if (pA && qA) {
      faces.push([p, q, ridgeA])
    } else if (!pA && !qA) {
      faces.push([p, q, ridgeB])
    } else if (pA) {
      faces.push([p, q, ridgeB], [p, ridgeB, ridgeA])
    } else {
      faces.push([p, q, ridgeA], [p, ridgeA, ridgeB])
    }
  }
  return faces.map((face) =>
    face.map((point) => ({
      lon: point.lon,
      lat: point.lat,
      heightM: point.heightM,
    })),
  )
}

/** Approximate footprint area in m² (shoelace on a local equirect projection). */
export function ringAreaM2(ring: LonLat[]): number {
  if (ring.length < 4) return 0
  const lat0 = ring.reduce((sum, [, lat]) => sum + lat, 0) / ring.length
  const mPerLat = 110_540
  const mPerLon = Math.max(1, 111_320 * Math.cos((lat0 * Math.PI) / 180))
  let area = 0
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[i + 1]
    area += (x1 * mPerLon) * (y2 * mPerLat) - (x2 * mPerLon) * (y1 * mPerLat)
  }
  return Math.abs(area) / 2
}

/**
 * Tier-aware building selection: largest footprints survive the cap, and
 * medium tier drops sheds/garages so the budget goes to real structures.
 */
export function selectBuildingsForTier(
  footprints: OsmBuildingFootprint[],
  cap: number,
  tier: 'low' | 'medium' | 'high' | 'ultra',
): OsmBuildingFootprint[] {
  if (cap <= 0 || footprints.length === 0) return []
  const scored = footprints
    .map((footprint) => {
      const ring = buildingRing(footprint)
      return { footprint, area: ring ? ringAreaM2(ring) : 0 }
    })
    .filter(({ footprint, area }) => {
      if (tier !== 'medium') return true
      return !['garage', 'hut', 'shed', 'roof'].includes(footprint.building) && area >= 12
    })
  scored.sort((a, b) => b.area - a.area)
  return scored.slice(0, cap).map(({ footprint }) => footprint)
}
