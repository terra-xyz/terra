// Shared session hydration, classification, and asset-view helpers for demo-open mode.
// Ensures 3D buildings and parcels queried on /atlas (or any open-data route) are
// available across all routes (/buildings, /building/:id, /assets, /asset/:id, /parcel/:id, etc.).

import type { BboxQuery, OffChainParcel, OsmBuildingFootprint } from '../api'
import { mergeParcels } from '../dataMode'
import { useActivityStore } from '../activityStore'
import { useAppStore } from '../../store/appStore'
import { fetchOpenData } from './engine'
import { fetchOverpassBuildingById } from './sources/overpassBuildings'
import type {
  BuildingParcelLink,
  IllustrativeRight,
  OpenDataStoryEvent,
} from './types'

export const DEFAULT_OPEN_DATA_BBOX: BboxQuery = {
  minx: 2.345,
  miny: 48.853,
  maxx: 2.36,
  maxy: 48.86,
}

export type OpenAssetKind = 'building' | 'house' | 'structure' | 'infrastructure' | 'other' | 'land'

export interface OpenAssetItem {
  key: string
  name: string
  kind: OpenAssetKind
  status: string
  owner: string
  height_m?: number
  osm_id?: number
  parcel_id?: string | null
  to: string
}

const SESSION_CACHE_KEY = 'terra.openData.session.v1'
const MAX_SESSION_BUILDINGS = 400
const MAX_SESSION_PARCELS = 250

interface SessionOpenDataSnapshot {
  buildings: OsmBuildingFootprint[]
  parcels: OffChainParcel[]
  attribution: string[]
  parcelSourceCovered: boolean
}

export function saveOpenDataSessionSnapshot(snapshot: SessionOpenDataSnapshot): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    const payload: SessionOpenDataSnapshot = {
      buildings: snapshot.buildings.slice(0, MAX_SESSION_BUILDINGS),
      parcels: snapshot.parcels.slice(0, MAX_SESSION_PARCELS),
      attribution: snapshot.attribution,
      parcelSourceCovered: snapshot.parcelSourceCovered,
    }
    sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(payload))
  } catch {
    /* ignore storage quota errors */
  }
}

export function restoreOpenDataSessionSnapshot(): boolean {
  if (typeof sessionStorage === 'undefined') return false
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw) as Partial<SessionOpenDataSnapshot>
    const buildings = Array.isArray(parsed.buildings) ? parsed.buildings : []
    const parcels = Array.isArray(parsed.parcels) ? parsed.parcels : []
    if (buildings.length === 0 && parcels.length === 0) return false
    const store = useAppStore.getState()
    store.setOpenData({
      openDataBuildings: buildings,
      openDataParcels: mergeParcels(store.localParcels, parcels),
      openDataAttribution: Array.isArray(parsed.attribution) ? parsed.attribution : [],
      openDataParcelSourceCovered: Boolean(parsed.parcelSourceCovered),
    })
    return true
  } catch {
    return false
  }
}

let inflightLoad: Promise<void> | null = null

export function pushOpenDataEvent(ev: OpenDataStoryEvent): void {
  useAppStore.getState().addOpenDataEvent(ev)
  useActivityStore.getState().push({
    id: `${ev.runId ?? 'od'}:${ev.seq}`,
    at: Date.now(),
    kind: ev.kind,
    summary: ev.detail,
    source: ev.source === 'simulated' ? 'open-data-sim' : 'open-data',
  })
}

/**
 * Ensure open-data buildings and parcels are populated in the store when in
 * demo-open mode. Reuses already-loaded /atlas viewport buildings or session
 * cache first; only fetches the default showcase bbox if the store is empty.
 */
export async function ensureOpenDataLoaded(
  signal?: AbortSignal,
  forceRefresh = false,
): Promise<void> {
  const store = useAppStore.getState()
  if (!forceRefresh) {
    if (store.openDataBuildings.length > 0 || store.openDataParcels.length > 0) {
      return
    }
    if (restoreOpenDataSessionSnapshot()) {
      return
    }
  }
  if (inflightLoad && !forceRefresh) {
    return inflightLoad
  }

  const run = (async () => {
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    if (signal) {
      if (signal.aborted) controller.abort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    useAppStore.getState().setOpenData({ openDataLoading: true, openDataError: null })
    try {
      const state = await fetchOpenData(DEFAULT_OPEN_DATA_BBOX, controller.signal, pushOpenDataEvent)
      const latest = useAppStore.getState()
      const mergedParcels = mergeParcels(latest.localParcels, state.parcels)
      latest.setOpenData({
        openDataParcels: mergedParcels,
        openDataBuildings: state.buildings,
        openDataLinks: state.links,
        openDataRights: state.rights,
        openDataParties: state.parties,
        openDataEvidence: state.evidence,
        openDataAttribution: state.attributionLines,
        openDataLoading: false,
        openDataError: state.error,
        openDataParcelSourceCovered: state.parcelSourceCovered ?? false,
      })
      saveOpenDataSessionSnapshot({
        buildings: state.buildings,
        parcels: mergedParcels,
        attribution: state.attributionLines,
        parcelSourceCovered: state.parcelSourceCovered ?? false,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load open data'
      useAppStore.getState().setOpenData({ openDataLoading: false, openDataError: message })
      throw err
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort)
    }
  })()

  inflightLoad = run
  try {
    await run
  } finally {
    if (inflightLoad === run) inflightLoad = null
  }
}

/**
 * Look up an OSM building by id in the open-data store, or fetch it directly
 * from Overpass when opened via a standalone /building/:id?mode=demo-open link.
 */
export async function ensureOpenDataBuildingById(
  osmId: number,
  signal?: AbortSignal,
): Promise<OsmBuildingFootprint | null> {
  if (!Number.isFinite(osmId) || osmId <= 0) return null
  const existing = useAppStore
    .getState()
    .openDataBuildings.find((b) => b.osm_id === osmId)
  if (existing) return existing

  if (restoreOpenDataSessionSnapshot()) {
    const restored = useAppStore
      .getState()
      .openDataBuildings.find((b) => b.osm_id === osmId)
    if (restored) return restored
  }

  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const fetched = await fetchOverpassBuildingById(osmId, controller.signal)
    if (fetched) {
      const latest = useAppStore.getState()
      const next = [fetched, ...latest.openDataBuildings.filter((b) => b.osm_id !== osmId)]
      latest.setOpenData({ openDataBuildings: next })
      saveOpenDataSessionSnapshot({
        buildings: next,
        parcels: latest.openDataParcels,
        attribution: latest.openDataAttribution,
        parcelSourceCovered: latest.openDataParcelSourceCovered,
      })
      return fetched
    }
  } catch {
    /* fall through to default bbox load */
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort)
  }

  await ensureOpenDataLoaded(signal)
  return (
    useAppStore
      .getState()
      .openDataBuildings.find((b) => b.osm_id === osmId) ?? null
  )
}

const HOUSE_TAGS = new Set([
  'house',
  'detached',
  'residential',
  'apartments',
  'bungalow',
  'villa',
  'cabin',
  'terrace',
  'semidetached_house',
  'farm',
])

const INFRASTRUCTURE_TAGS = new Set([
  'bridge',
  'tower',
  'power',
  'transformer_tower',
  'water_tower',
  'substation',
  'transportation',
  'train_station',
])

const STRUCTURE_TAGS = new Set([
  'roof',
  'shed',
  'garage',
  'garages',
  'carport',
  'kiosk',
  'greenhouse',
  'tent',
  'hut',
  'ruins',
])

/** Map an OSM building tag to Terra's asset kind classification. */
export function classifyOsmBuildingKind(tag: string | null | undefined): OpenAssetKind {
  const norm = (tag ?? '').trim().toLowerCase()
  if (HOUSE_TAGS.has(norm)) return 'house'
  if (INFRASTRUCTURE_TAGS.has(norm)) return 'infrastructure'
  if (STRUCTURE_TAGS.has(norm)) return 'structure'
  return 'building'
}

/** Convert open-data buildings and parcels into unified AssetItem records for /assets. */
export function openDataToAssetItems(
  buildings: OsmBuildingFootprint[],
  parcels: OffChainParcel[],
  links: BuildingParcelLink[] = [],
  rights: IllustrativeRight[] = [],
): OpenAssetItem[] {
  const linkByBuilding = new Map<string, BuildingParcelLink>()
  for (const l of links) linkByBuilding.set(String(l.buildingId), l)
  const rightByParcel = new Map<string, IllustrativeRight>()
  for (const r of rights) rightByParcel.set(r.parcelId, r)

  const buildingItems: OpenAssetItem[] = buildings.map((b) => {
    const link = linkByBuilding.get(String(b.osm_id))
    const parcelId = link && link.confidence !== 'unassigned' ? link.parcelId : null
    const right = parcelId ? rightByParcel.get(parcelId) : undefined
    const kind = classifyOsmBuildingKind(b.building_part || b.building)
    return {
      key: `osm-${b.osm_id}`,
      name: b.name ?? `${kind === 'house' ? 'House' : 'Building'} #${b.osm_id}`,
      kind,
      status: 'observed',
      owner: right?.partyId ?? 'open-data:osm',
      height_m: b.height_m ?? undefined,
      osm_id: b.osm_id,
      parcel_id: parcelId,
      to: `/building/${b.osm_id}`,
    }
  })

  const parcelItems: OpenAssetItem[] = parcels.map((p) => ({
    key: `parcel-${p.id}`,
    name: p.name,
    kind: 'land',
    status: p.status,
    owner: p.holder,
    parcel_id: p.id,
    to: `/parcel/${encodeURIComponent(p.id)}`,
  }))

  return [...buildingItems, ...parcelItems]
}
