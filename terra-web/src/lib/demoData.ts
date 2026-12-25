// Bundled sample dataset for the demo layer. Used whenever the off-chain API
// is unreachable or its database is empty, so the globe always has something
// to show on any device, fully offline. Shapes sit in the pilot region around
// DEFAULT_FOCUS (Soa / Yaoundé, Cameroon).

import type { OffChainParcel, OsmBuildingFootprint, RoadRow, PoiRow, GeoStats, FusionStats } from './api'
import type { LonLat } from './geo'
import { geometryVersionHash, sanitizeRing, polygonAreaM2, lineLengthM } from './geo'

function parcel(
  id: string,
  name: string,
  status: string,
  ring: LonLat[],
): OffChainParcel {
  return {
    id,
    name,
    holder: 'demo1111111111111111111111111111111',
    status,
    geometry: JSON.stringify({ type: 'Polygon', coordinates: [ring] }),
    area_m2: polygonAreaM2(ring),
    created_at: '2026-09-01T08:00:00Z',
    updated_at: '2026-09-01T08:00:00Z',
  }
}

// Compact illustrative lot envelopes for offline UI. Not OSM features or
// cadastral boundaries; the live demo prefers actual mapped OSM footprints.
// Generate demo parcels dynamically across multiple world cities so the demo
// mode always has varied, geo-distributed content with real coordinates.
const CITIES: { name: string; lon: number; lat: number }[] = [
  { name: 'Soa', lon: 11.501, lat: 3.847 },
  { name: 'Paris', lon: 2.3522, lat: 48.8566 },
  { name: 'Tokyo', lon: 139.6917, lat: 35.6895 },
  { name: 'New York', lon: -74.006, lat: 40.7128 },
  { name: 'London', lon: -0.1276, lat: 51.5074 },
  { name: 'Sydney', lon: 151.2093, lat: -33.8688 },
  { name: 'Rio', lon: -43.1729, lat: -22.9068 },
  { name: 'Cairo', lon: 31.2357, lat: 30.0444 },
]

function seededRand(seed: number) {
  const x = Math.sin(seed) * 10000
  return x - Math.floor(x)
}

const DEMO_LOT_SEEDS: { id: string; name: string; dx: number; dy: number; w: number; h: number }[] = []
let counter = 0
for (const city of CITIES) {
  for (let i = 0; i < 4; i++) {
    // Keep the first Soa lot pinned to the OpenDroneMap pilot fixture ring
    // (see public/pilot/odm/manifest.json); later lots are generated.
    const isPilot = counter === 0
    const r = seededRand(counter + 1)
    const r2 = seededRand(counter + 2)
    const w = isPilot ? 0.00026 : 0.00018 + r * 0.00012
    const h = isPilot ? 0.00031 : 0.0002 + r2 * 0.00012
    const dx = isPilot ? 0 : (r - 0.5) * 0.002
    const dy = isPilot ? 0 : (r2 - 0.5) * 0.002
    DEMO_LOT_SEEDS.push({
      id: `a11e${String(counter + 1).padStart(4, '0')}d50c0a9f6b2e4c7d8f3a5b1c0d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6${counter}`,
      name: `${city.name} Sample Lot ${String(i + 1).padStart(2, '0')}`,
      dx: city.lon - 11.501 + dx,
      dy: city.lat - 3.847 + dy,
      w,
      h,
    })
    counter++
  }
}

export const DEMO_PARCELS: OffChainParcel[] = DEMO_LOT_SEEDS.map((lot, index) => {
  const west = 11.501 + lot.dx
  const south = 3.847 + lot.dy
  const ring: LonLat[] = [
    [west, south],
    [west + lot.w, south + lot.h * 0.08],
    [west + lot.w * 0.92, south + lot.h],
    [west + lot.w * 0.08, south + lot.h * 0.94],
    [west, south],
  ]
  return parcel(lot.id, lot.name, ['registered', 'verified', 'pending'][index % 3], ring)
})

// Guaranteed 3D map content for presentations and offline demos. These are
// derived from the sample parcel envelopes, not cadastral or OSM claims.
export const DEMO_BUILDINGS: OsmBuildingFootprint[] = DEMO_PARCELS.map((lot, index) => {
  const geometry = JSON.parse(lot.geometry ?? '{}') as { coordinates?: LonLat[][] }
  const ring = geometry.coordinates?.[0] ?? []
  const west = ring[0][0]
  const south = ring[0][1]
  const east = Math.max(...ring.map(([lon]) => lon))
  const north = Math.max(...ring.map(([, lat]) => lat))
  const insetX = (east - west) * 0.18
  const insetY = (north - south) * 0.18

  return {
    osm_id: -1000 - index,
    name: `${lot.name.replace('Sample Lot', 'Presentation Building')}`,
    building: ['apartments', 'office', 'commercial'][index % 3],
    height_m: 8 + ((index * 7) % 38),
    levels: 2 + (index % 6),
    roof_shape: ['gabled', 'hipped', 'flat', 'pyramidal'][index % 4],
    roof_height_m: index % 4 === 2 ? 0 : 2 + (index % 2),
    material: ['plaster', 'concrete', 'brick', 'glass'][index % 4],
    colour: ['#d8cfc0', '#b9b3a7', '#b98a72', '#8ea6b1'][index % 4],
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [west + insetX, south + insetY],
        [east - insetX, south + insetY],
        [east - insetX, north - insetY],
        [west + insetX, north - insetY],
        [west + insetX, south + insetY],
      ]],
    },
  }
})

function road(
  id: number,
  name: string,
  highway: string,
  oneway: boolean,
  coords: LonLat[],
): RoadRow {
  return {
    id,
    name,
    highway,
    oneway,
    length_m: lineLengthM(coords),
    geometry: JSON.stringify({ type: 'LineString', coordinates: coords }),
    ingested_at: '2026-09-01T00:00:00Z',
  }
}

export const DEMO_ROADS: RoadRow[] = [
  road(1, 'RN1 Soa Link', 'primary', false, [
    [11.478, 3.836],
    [11.495, 3.844],
    [11.507, 3.85],
    [11.522, 3.857],
  ]),
  road(2, 'Campus Road', 'secondary', false, [
    [11.496, 3.852],
    [11.501, 3.856],
    [11.505, 3.861],
  ]),
  road(3, 'Mvog-Betsi St', 'residential', true, [
    [11.49, 3.846],
    [11.496, 3.844],
    [11.502, 3.843],
  ]),
  road(4, 'Market Access Rd', 'unclassified', false, [
    [11.504, 3.847],
    [11.509, 3.844],
    [11.513, 3.84],
  ]),
  road(5, 'Ekoa Link', 'tertiary', false, [
    [11.507, 3.845],
    [11.512, 3.848],
    [11.517, 3.851],
  ]),
]

function poi(
  id: number,
  name: string,
  category: string,
  lon: number,
  lat: number,
): PoiRow {
  return {
    id,
    name,
    category,
    kind: 'node',
    tags: { demo: true },
    geometry: JSON.stringify({ type: 'Point', coordinates: [lon, lat] }),
    ingested_at: '2026-09-01T00:00:00Z',
  }
}

export const DEMO_POIS: PoiRow[] = [
  poi(101, 'Soa Market', 'market', 11.507, 3.846),
  poi(102, 'IRIC Campus', 'university', 11.501, 3.855),
  poi(103, 'Soa Health Centre', 'clinic', 11.494, 3.85),
  poi(104, 'Banks Junction', 'crossing', 11.497, 3.843),
  poi(105, 'Ekoa Bridge', 'bridge', 11.513, 3.849),
  poi(106, "Tiku's Store", 'shop', 11.489, 3.847),
  poi(107, 'Mbankomo Depot', 'depot', 11.486, 3.857),
  poi(108, 'Water Point 3', 'water_tap', 11.493, 3.839),
]

export const DEMO_GEO_STATS: GeoStats = {
  nodes: 128400,
  roads: 942,
  road_length_km: 318.6,
  pois: 1287,
  loaded: true,
}

export const DEMO_FUSION_STATS: FusionStats = {
  roads: 942,
  pois: 1287,
  pilot_zones: 6,
  photogrammetry_assets: 3,
}

// ---------------------------------------------------------------------------
// Demo anchored GeometryVersion fixture (demo-only, clearly labelled).
//
// Two append-only anchored versions for the pilot parcel: v0 is a historical
// (superseded, dashed) envelope and v1 is the current anchored envelope. The
// 4D timeline snaps to these exact rings only — nothing is interpolated.
// ---------------------------------------------------------------------------
function demoRing(parcel: OffChainParcel): LonLat[] {
  try {
    const parsed = JSON.parse(parcel.geometry ?? '{}') as {
      coordinates?: number[][][]
    }
    return (parsed.coordinates?.[0] ?? []).map(([lon, lat]) => [lon, lat] as LonLat)
  } catch {
    return []
  }
}

export const DEMO_PILOT_PARCEL_ID = DEMO_PARCELS[0]?.id ?? ''

const pilotV0Ring = demoRing(DEMO_PARCELS[6] ?? DEMO_PARCELS[0])
const pilotV1Ring = demoRing(DEMO_PARCELS[0])

export const DEMO_ANCHORED_VERSIONS = [
  {
    version: 0,
    anchoredAt: '2026-09-01T08:00:00Z',
    geometryHash: geometryVersionHash(sanitizeRing(pilotV0Ring)),
    source: 'survey',
    storageReference: null,
    verified: true,
    ring: pilotV0Ring,
    provenance: 'demo fixture · anchored v0 (historical)',
  },
  {
    version: 1,
    anchoredAt: '2026-09-14T10:30:00Z',
    geometryHash: geometryVersionHash(sanitizeRing(pilotV1Ring)),
    source: 'opendronemap',
    storageReference: null,
    verified: true,
    ring: pilotV1Ring,
    provenance: 'OpenDroneMap pilot fixture · anchored v1 (current) · not a cadastral survey',
  },
]
