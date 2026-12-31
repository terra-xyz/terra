// Pure normalization and merge helpers for World Building Assets.

import type { OsmBuildingFootprint } from '../api'
import type { ObservedBuilding } from '../openData/types'
import { classifyOsmBuildingKind } from '../openData/sessionAssets'
import { heightQualityRank } from './sources'
import type { WorldBbox, WorldBuildingAsset, WorldHeightQuality } from './types'

function ringOf(b: OsmBuildingFootprint): number[][] {
  const coords = b.geometry?.coordinates
  return Array.isArray(coords) && Array.isArray(coords[0]) ? coords[0] : []
}

export function footprintBbox(b: OsmBuildingFootprint): WorldBbox {
  const ring = ringOf(b)
  let minx = Infinity
  let miny = Infinity
  let maxx = -Infinity
  let maxy = -Infinity
  for (const p of ring) {
    const lon = Number(p[0])
    const lat = Number(p[1])
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    if (lon < minx) minx = lon
    if (lat < miny) miny = lat
    if (lon > maxx) maxx = lon
    if (lat > maxy) maxy = lat
  }
  if (!Number.isFinite(minx)) return { minx: 0, miny: 0, maxx: 0, maxy: 0 }
  return { minx, miny, maxx, maxy }
}

export function footprintCentroid(b: OsmBuildingFootprint): [number, number] {
  const ring = ringOf(b)
  // Shoelace centroid of the outer ring; fall back to bounds center for
  // degenerate or non-simple rings.
  let area2 = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i]
    const [x1, y1] = ring[i + 1]
    const cross = x0 * y1 - x1 * y0
    area2 += cross
    cx += (x0 + x1) * cross
    cy += (y0 + y1) * cross
  }
  if (Math.abs(area2) > 1e-12) {
    return [cx / (3 * area2), cy / (3 * area2)]
  }
  const bounds = footprintBbox(b)
  return [(bounds.minx + bounds.maxx) / 2, (bounds.miny + bounds.maxy) / 2]
}

export function buildingCanonicalId(b: OsmBuildingFootprint): string {
  // Canonical identity is the physical OSM way, independent of which free
  // database supplied it; provenance lives in sources[] and __evidence.
  return `osm:way/${b.osm_id}`
}

function heightQualityOf(b: OsmBuildingFootprint): WorldHeightQuality {
  const observed = b as ObservedBuilding
  if (observed.__heightProvenance) return observed.__heightProvenance
  if (typeof b.height_m === 'number' && b.height_m > 0) return 'mapped'
  if (typeof b.levels === 'number' && b.levels > 0) return 'levels'
  return 'estimated'
}

export function toWorldBuildingAsset(b: OsmBuildingFootprint): WorldBuildingAsset {
  const observed = b as Partial<ObservedBuilding>
  const source = observed.__source ?? 'overpass'
  return {
    ...b,
    id: buildingCanonicalId(b),
    kind: classifyOsmBuildingKind(b.building_part || b.building),
    centroid: footprintCentroid(b),
    bbox: footprintBbox(b),
    sources: [source],
    heightQuality: heightQualityOf(b),
    ...(observed.__evidence ? { __evidence: observed.__evidence } : {}),
    ...(observed.__heightProvenance ? { __heightProvenance: observed.__heightProvenance } : {}),
    ...(observed.__verificationState
      ? { __verificationState: observed.__verificationState }
      : {}),
  } as WorldBuildingAsset
}

/**
 * Merge newly fetched assets into the accumulating session registry.
 * Same canonical id wins by height provenance, then by richer evidence;
 * sources are unioned so provenance is never silently discarded.
 */
export function mergeWorldAssets(
  existing: WorldBuildingAsset[],
  incoming: WorldBuildingAsset[],
  maxAssets = 1200,
): WorldBuildingAsset[] {
  const byId = new Map<string, WorldBuildingAsset>()
  for (const item of existing) byId.set(item.id, item)
  for (const item of incoming) {
    const prev = byId.get(item.id)
    if (!prev) {
      byId.set(item.id, item)
      continue
    }
    const better =
      heightQualityRank(item.heightQuality) > heightQualityRank(prev.heightQuality) ||
      (heightQualityRank(item.heightQuality) === heightQualityRank(prev.heightQuality) &&
        Boolean(item.__evidence) &&
        !prev.__evidence)
    const sources = [...new Set([...prev.sources, ...item.sources])]
    byId.set(item.id, {
      ...(better ? item : prev),
      sources,
      ...(prev.modelUrl && !item.modelUrl ? { modelUrl: prev.modelUrl } : {}),
      ...(prev.tilesetUrl && !item.tilesetUrl ? { tilesetUrl: prev.tilesetUrl } : {}),
    })
  }
  if (byId.size <= maxAssets) return [...byId.values()]
  // Bounded registry: trim oldest entries first (Map preserves insertion order).
  const all = [...byId.values()]
  const keep = all.slice(all.length - maxAssets)
  return keep
}

export function assetsInBbox(assets: WorldBuildingAsset[], bbox: WorldBbox): WorldBuildingAsset[] {
  return assets.filter(
    (a) =>
      a.bbox.maxx >= bbox.minx &&
      a.bbox.minx <= bbox.maxx &&
      a.bbox.maxy >= bbox.miny &&
      a.bbox.miny <= bbox.maxy,
  )
}
