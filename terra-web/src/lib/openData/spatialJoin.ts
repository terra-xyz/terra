// Client-side parcel↔building spatial association (demo-open only).
// Computed association is NOT proof of legal attachment or ownership.

import type { LonLat } from '../geo'
import type { BuildingParcelLink, ObservedBuilding, ObservedParcel } from './types'

function pointInRing(p: LonLat, ring: LonLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    const intersect =
      yi > p[1] !== yj > p[1] &&
      p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function ringCentroid(ring: LonLat[]): LonLat {
  let area2 = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[(i + 1) % ring.length]
    const cross = x1 * y2 - x2 * y1
    area2 += cross
    cx += (x1 + x2) * cross
    cy += (y1 + y2) * cross
  }
  const factor = area2 === 0 ? 0 : 1 / (3 * area2)
  return [cx * factor, cy * factor]
}

function buildingPoint(b: ObservedBuilding): LonLat | null {
  const ring = b.geometry?.coordinates?.[0]
  if (!ring || ring.length < 4) return null
  return ringCentroid(ring as LonLat[])
}

function parcelRing(p: ObservedParcel): LonLat[] | null {
  try {
    const gj = JSON.parse(p.geometry ?? 'null') as { coordinates?: unknown } | null
    const raw = gj?.coordinates
    const coords = (Array.isArray(raw) ? (raw[0] as unknown) : undefined) as LonLat[] | undefined
    if (!coords || coords.length < 4) return null
    return coords as LonLat[]
  } catch {
    return null
  }
}

/**
 * Associate each building with a parcel by point-in-polygon of the building
 * centroid. Returns one link per building:
 * - high: exactly one parcel contains the point
 * - ambiguous: multiple parcels contain the point (boundary-spanning / overlap)
 * - unassigned: no parcel contains the point
 */
export function linkBuildingsToParcels(
  buildings: ObservedBuilding[],
  parcels: ObservedParcel[],
): BuildingParcelLink[] {
  const links: BuildingParcelLink[] = []
  for (const b of buildings) {
    const pt = buildingPoint(b)
    if (!pt) {
      links.push({ buildingId: b.osm_id, parcelId: '', method: 'centroid-containment', confidence: 'unassigned' })
      continue
    }
    const matches = parcels.filter((p) => {
      const ring = parcelRing(p)
      return ring ? pointInRing(pt, ring) : false
    })
    if (matches.length === 0) {
      links.push({ buildingId: b.osm_id, parcelId: '', method: 'centroid-containment', confidence: 'unassigned' })
    } else if (matches.length === 1) {
      links.push({
        buildingId: b.osm_id,
        parcelId: matches[0].id,
        method: 'centroid-containment',
        confidence: 'high',
      })
    } else {
      links.push({
        buildingId: b.osm_id,
        parcelId: matches[0].id,
        method: 'centroid-containment',
        confidence: 'ambiguous',
      })
    }
  }
  return links
}

export function buildingsForParcel(
  parcelId: string,
  buildings: ObservedBuilding[],
  links: BuildingParcelLink[],
): ObservedBuilding[] {
  const linked = new Set(
    links
      .filter((l) => l.parcelId === parcelId && l.confidence !== 'unassigned')
      .map((l) => String(l.buildingId)),
  )
  return buildings.filter((b) => linked.has(String(b.osm_id)))
}

export { pointInRing, ringCentroid }
