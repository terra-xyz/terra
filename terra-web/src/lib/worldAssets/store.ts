// Mode-scoped shared World Assets store and app-level viewport bridge.
// Mount useWorldAssetsBridge() once in App.tsx: every route then contributes
// its viewport and consumes the exact same 3D building assets.

import { useEffect } from 'react'
import { create } from 'zustand'
import type { DataMode } from '../dataMode'
import { mergeParcels } from '../dataMode'
import { parseCamera } from '../urlState'
import { useAppStore } from '../../store/appStore'
import { saveOpenDataSessionSnapshot } from '../openData/sessionAssets'
import { WorldAssetsEngine } from './engine'
import { mergeWorldAssets } from './normalize'
import { DEFAULT_WORLD_BBOX, bboxCenter } from './sources'
import type {
  WorldAssetsFetchResult,
  WorldBbox,
  WorldBuildingAsset,
  WorldCatalogEntry,
  WorldTilesetLayer,
  WorldViewportChangedDetail,
} from './types'

export const WORLD_VIEWPORT_EVENT = 'terra:world-viewport'

const MAX_CACHED_ASSETS = 1200

export interface WorldAssetsState {
  /** Data mode that owns the currently active world asset layer. */
  activeMode: DataMode
  /** User toggle for showing world assets in demo mode as well as demo-open. */
  enableInDemo: boolean
  /** Accumulated assets across all viewports visited in this session. */
  assets: WorldBuildingAsset[]
  tilesets: WorldTilesetLayer[]
  catalog: WorldCatalogEntry[]
  sourceStatuses: WorldAssetsFetchResult['sourceStatuses']
  attribution: string[]
  viewport: WorldBbox
  loading: boolean
  error: string | null
  lastUpdated: string | null
  viaBackend: boolean
  setActiveMode: (mode: DataMode) => void
  setEnableInDemo: (enabled: boolean) => void
  setCatalog: (catalog: WorldCatalogEntry[]) => void
  setViewport: (bbox: WorldBbox) => void
  setLoading: (loading: boolean) => void
  setError: (error: string | null) => void
  ingest: (result: WorldAssetsFetchResult) => void
  selectByBbox: (bbox: WorldBbox) => WorldBuildingAsset[]
  getByOsmId: (osmId: number) => WorldBuildingAsset | undefined
  getById: (id: string) => WorldBuildingAsset | undefined
  clear: () => void
}

export const useWorldAssetsStore = create<WorldAssetsState>((set, get) => ({
  activeMode: 'live',
  enableInDemo: false,
  assets: [],
  tilesets: [],
  catalog: [],
  sourceStatuses: [],
  attribution: [],
  viewport: DEFAULT_WORLD_BBOX,
  loading: false,
  error: null,
  lastUpdated: null,
  viaBackend: false,

  setActiveMode: (mode) => set({ activeMode: mode, ...(mode === 'live' ? { tilesets: [] } : {}) }),
  setEnableInDemo: (enableInDemo) => set({ enableInDemo }),
  setCatalog: (catalog) => set({ catalog }),
  setViewport: (viewport) => set({ viewport }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),

  ingest: (result) => {
    const state = get()
    const merged = mergeWorldAssets(state.assets, result.buildings, MAX_CACHED_ASSETS)
    const attribution = [...new Set([...state.attribution, ...result.attribution])]
    set({
      assets: merged,
      tilesets: result.tilesets,
      sourceStatuses: result.sourceStatuses,
      attribution,
      viewport: result.bbox,
      loading: false,
      error: result.error,
      lastUpdated: result.fetchedAt,
      viaBackend: result.viaBackend,
    })

    // Mirror into the legacy appStore open-data fields so every existing route
    // (/buildings, /assets, /building/:id, /parcel/:address, /claims, ...)
    // sees the exact same assets without per-route refetching.
    const app = useAppStore.getState()
    const parcels = result.parcels.length
      ? mergeParcels(app.localParcels, result.parcels)
      : app.openDataParcels
    app.setOpenData({
      openDataBuildings: merged,
      openDataParcels: parcels,
      openDataLinks: result.links.length ? result.links : app.openDataLinks,
      openDataRights: result.rights.length ? result.rights : app.openDataRights,
      openDataParties: result.parties.length ? result.parties : app.openDataParties,
      ...(Object.keys(result.evidence).length ? { openDataEvidence: result.evidence } : {}),
      openDataAttribution: attribution,
      openDataLoading: false,
      openDataError: result.error,
      openDataParcelSourceCovered: parcels.length > 0,
    })
    if (merged.length > 0 || parcels.length > 0) {
      saveOpenDataSessionSnapshot({
        buildings: merged.slice(0, 400),
        parcels: parcels.slice(0, 250),
        attribution,
        parcelSourceCovered: parcels.length > 0,
      })
    }
  },

  selectByBbox: (bbox) =>
    get().assets.filter(
      (a) =>
        a.bbox.maxx >= bbox.minx &&
        a.bbox.minx <= bbox.maxx &&
        a.bbox.maxy >= bbox.miny &&
        a.bbox.miny <= bbox.maxy,
    ),
  getByOsmId: (osmId) => get().assets.find((a) => a.osm_id === osmId),
  getById: (id) => get().assets.find((a) => a.id === id),
  clear: () =>
    set({
      assets: [],
      tilesets: [],
      sourceStatuses: [],
      attribution: [],
      loading: false,
      error: null,
      lastUpdated: null,
    }),
}))

/**
 * Publish a viewport from any route/map. The app-level bridge listens and
 * updates the shared world asset layer in realtime as the user navigates.
 */
export function setWorldViewport(bbox: WorldBbox, route?: string): void {
  useWorldAssetsStore.getState().setViewport(bbox)
  if (typeof window === 'undefined') return
  const detail: WorldViewportChangedDetail = { bbox, route }
  window.dispatchEvent(new CustomEvent<WorldViewportChangedDetail>(WORLD_VIEWPORT_EVENT, { detail }))
}

/** Derive a bounded viewport from any camera-like object (lon/lat/height). */
export function worldViewportFromCamera(cam: {
  longitude: number
  latitude: number
  height: number
  groundHeight?: number
}): WorldBbox {
  const aglHeight = Math.max(1, cam.height - (cam.groundHeight ?? 0))
  const halfLat = Math.min(0.006, Math.max(0.0015, (aglHeight * 0.3) / 111320))
  const cosLat = Math.max(0.15, Math.cos((cam.latitude * Math.PI) / 180))
  const halfLon = Math.min(0.009, Math.max(0.0015, halfLat / cosLat))
  return {
    minx: cam.longitude - halfLon,
    miny: cam.latitude - halfLat,
    maxx: cam.longitude + halfLon,
    maxy: cam.latitude + halfLat,
  }
}

/** Initial showcase viewport from URL camera (?c=) or default Paris AOI. */
export function initialWorldViewport(): WorldBbox {
  if (typeof window === 'undefined') return DEFAULT_WORLD_BBOX
  const cam = parseCamera(new URLSearchParams(window.location.search).get('c'))
  if (cam && cam[2] < 50000) {
    return worldViewportFromCamera({ longitude: cam[0], latitude: cam[1], height: cam[2] })
  }
  return DEFAULT_WORLD_BBOX
}

/** App-level hook: owns the single WorldAssetsEngine for the whole SPA. */
export function useWorldAssetsBridge(): void {
  const dataMode = useAppStore((s) => s.dataMode)
  const enableInDemo = useWorldAssetsStore((s) => s.enableInDemo)

  useEffect(() => {
    const store = useWorldAssetsStore.getState()
    store.setActiveMode(dataMode)
    const shouldRun = dataMode === 'demo-open' || (dataMode === 'demo' && enableInDemo)
    if (!shouldRun) {
      store.setLoading(false)
      return
    }

    const engine = new WorldAssetsEngine(
      (result) => useWorldAssetsStore.getState().ingest(result),
      450,
    )
    const onViewport = (ev: Event) => {
      const detail = (ev as CustomEvent<WorldViewportChangedDetail>).detail
      if (!detail?.bbox) return
      engine.request(detail.bbox)
    }
    window.addEventListener(WORLD_VIEWPORT_EVENT, onViewport)

    // Seed from the store/session snapshot first so other routes have immediate
    // assets even before the first network response resolves.
    const initial = initialWorldViewport()
    useWorldAssetsStore.getState().setViewport(initial)
    useWorldAssetsStore.getState().setLoading(true)
    engine.request(initial)

    return () => {
      window.removeEventListener(WORLD_VIEWPORT_EVENT, onViewport)
      engine.cancel()
      useWorldAssetsStore.getState().setLoading(false)
    }
  }, [dataMode, enableInDemo])

  // When the user opts into demo mode support, kick the engine by cycling the
  // viewport event without duplicating the engine instance.
  useEffect(() => {
    if (dataMode === 'demo' && enableInDemo) {
      setWorldViewport(useWorldAssetsStore.getState().viewport, 'demo-opt-in')
    }
  }, [dataMode, enableInDemo])
}

export function worldAssetsSummary() {
  const s = useWorldAssetsStore.getState()
  const center = bboxCenter(s.viewport)
  return {
    count: s.assets.length,
    tilesets: s.tilesets.length,
    loading: s.loading,
    error: s.error,
    center,
    attribution: s.attribution,
    lastUpdated: s.lastUpdated,
  }
}
