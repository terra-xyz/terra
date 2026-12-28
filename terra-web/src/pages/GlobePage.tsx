import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NavLink, useSearchParams } from 'react-router-dom'
import type { DrawVertex, FocusTarget, ViewCommand } from '../components/map/TerraGlobe'
import AtlasControlsPanel from '../components/panels/AtlasControlsPanel'
import Sidenav, { type SidenavMode } from '../components/layout/Sidenav'
import { lodFromHeight, lodFromLeafletZoom, LOD_TARGET_HEIGHT } from '../lib/lod'
import { YAOUNDE_BUILDINGS, YAOUNDE_BUILDINGS_ATTRIBUTION } from '../lib/yaoundeBuildings'
import RegisterParcelPanel from '../components/panels/RegisterParcelPanel'
import ParcelListPanel from '../components/panels/ParcelListPanel'
import MediaPanel from '../components/panels/MediaPanel'
import ParcelPanel from '../components/panels/ParcelPanel'
import OffChainParcelPanel from '../components/panels/OffChainParcelPanel'
import OpenDataParcelPanel from '../components/panels/OpenDataParcelPanel'
import BuildingPanel from '../components/panels/BuildingPanel'
import RepresentationPanel from '../components/panels/RepresentationPanel'
import PlanRoadPanel from '../components/panels/PlanRoadPanel'
import { useAppStore, type OnChainParcelItem } from '../store/appStore'
import type { OpenDataFetcher } from '../lib/openData/engine'
import { useActivityStore } from '../lib/activityStore'
import { mergeParcels } from '../lib/dataMode'
import {
  BAG_TILESET_URL,
  BAG_SHOWCASE_FOCUS,
  bagAttributionLine,
  bagTilesCoverage,
  type TilesetPickResult,
} from '../lib/openData/bagTiles'
import { DEMO_BUILDINGS } from '../lib/demoData'
import {
  api,
  type OffChainParcel,
  type OsmBuildingFootprint,
  type RoadRow,
  type PoiRow,
} from '../lib/api'
import {
  resolveSceneAtLod,
  fetchComponentAsset,
  getCachedAsset,
  createManifest,
  listManifests,
  getQuadCover,
  type SceneWithNodes,
  type SceneNodeRow,
  type ManifestRow,
  type QuadCoverRow,
  type FetchedAsset,
  runtimeLodFromHeight,
} from '../lib/runtime'
import {
  cameraViewBounds,
  selectVisible,
  type Bounds,
  type Camera,
  type Viewport,
} from '../lib/viewport'
import { listModels, type ThreeDModel } from '../lib/reconstruction'
import SpatialHistoryPanel from '../components/panels/SpatialHistoryPanel'
import { listSpatialModels } from '../lib/spatial'
import { type SearchResult } from '../lib/search'
import { DEMO_ROADS, DEMO_POIS } from '../lib/demoData'
import {
  buildingRing,
  loadAtlasLayers,
  saveAtlasLayers,
  loadPlannedRoads,
  savePlannedRoads,
  selectBuildingsForTier,
  type AtlasLayerKey,
  type AtlasLayers,
  type PlannedRoad,
} from '../lib/atlasLayers'
import {
  areaPartsCentroid,
  largestAreaPart,
  lineLengthM,
  parseAreaParts,
  polygonAreaM2,
  polygonCentroid,
  snapPoint,
  validateRing,
  type LonLat,
} from '../lib/geo'
import { useVerificationStates } from '../lib/useVerificationStates'
import {
  deriveVerificationState,
  makeSummary,
  type ParcelVerificationSummary,
} from '../lib/verificationState'
import Timeline4D from '../components/verification/Timeline4D'
import VerificationSummaryCard from '../components/verification/VerificationSummaryCard'
import EvidenceDrawer from '../components/verification/EvidenceDrawer'
import type { TerraGlobeHandle, TimeGeometryOverlay } from '../components/map/TerraGlobe'
import {
  buildProofCardModel,
  downloadBlob,
  proofCardBlob,
  proofCardFilename,
  proofCardText,
  shareProofCard,
} from '../lib/proofSnapshot'
import { parseAtlasUrl, patchAtlasSearch } from '../lib/urlState'
import { listAssetsByParcel, listGeometryVersions } from '../lib/spatial'
import {
  anchoredVersionFromMirror,
  geometryAtStop,
  timelineStops,
  type AnchoredVersion,
  type TimelineStop,
} from '../lib/timeline4d'
import { DEMO_ANCHORED_VERSIONS, DEMO_PILOT_PARCEL_ID } from '../lib/demoData'
import { fetchIpLocation } from '../lib/geolocate'
import type { ViewPreset } from '../lib/navigation'
import {
  BookOpen,
  Box,
  Camera as CameraIcon,
  Clock,
  Compass,
  Eye,
  Layers,
  LocateFixed,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Mountain,
  Move3d,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Pentagon,
  PictureInPicture2,
  Plus,
  RefreshCw,
  Ruler,
  Satellite,
  Share2,
} from 'lucide-react'
import { DEFAULT_FOCUS } from '../lib/constants'
import { useLocale, type TranslationKey } from '../lib/locale'
import {
  detectHardwareCap,
  loadTierPreference,
  saveTierPreference,
  stepDownTier,
  TIER_SETTINGS,
  type GraphicsTier,
  type TierPreference,
} from '../lib/perfTier'
import {
  TERRAIN_METADATA,
  loadTerrainMode,
  saveTerrainMode,
  type TerrainMode,
  type TerrainStatus,
} from '../lib/terrainProviders'

function parcelFocus(parcel: OffChainParcel | null): FocusTarget | null {
  if (!parcel) return null
  const centroid = areaPartsCentroid(parseAreaParts(parcel.geometry))
  if (!centroid) return null
  const [longitude, latitude] = centroid
  return { longitude, latitude, height: 1800 }
}

// The Cesium bundle is by far the heaviest chunk; load the globe lazily so
// the atlas shell paints immediately and a lightweight Leaflet preview can
// stand in while Cesium downloads/parses.
const AtlasMap = lazy(() => import('../components/map/AtlasMap'))
const LeafletMapPreview = lazy(() => import('../components/map/LeafletMap'))

const TIER_LABEL: Record<GraphicsTier, TranslationKey> = {
  low: 'tierLow',
  medium: 'tierMedium',
  high: 'tierHigh',
  ultra: 'tierUltra',
}

function parseCameraParam(c: string | null): FocusTarget | null {
  if (!c) return null
  const [lon, lat, h] = c.split(',').map(Number)
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  const cameraHeight =
    Number.isFinite(h) && h > 0 ? Math.max(0.01, h) : DEFAULT_FOCUS.height
  return { longitude: lon, latitude: lat, height: cameraHeight, duration: 0 }
}

function formatHeight(height: number): string {
  if (!Number.isFinite(height)) return '—'
  if (height < 1) return `${(height * 100).toFixed(2)} cm`
  if (height < 1000) return `${height.toFixed(height < 10 ? 2 : 1)} m`
  return `${(height / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} km`
}

function coordPrecision(height: number): number {
  if (height < 1) return 7
  if (height < 10) return 6
  if (height < 100) return 5
  return 4
}

function formatCameraParam(cam: { longitude: number; latitude: number; height: number }): string {
  const digits = coordPrecision(cam.height)
  const height = cam.height < 100 ? cam.height.toFixed(3) : Math.round(cam.height).toString()
  return `${cam.longitude.toFixed(digits)},${cam.latitude.toFixed(digits)},${height}`
}

/**
 * Viewport-bounded open-data bbox from the camera. Keeps Overpass/IGN queries
 * small enough for client rendering (a fixed 0.04° box over central Paris
 * returns tens of thousands of buildings).
 */
function openDataBboxForCamera(cam: {
  longitude: number
  latitude: number
  height: number
  groundHeight?: number
}) {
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

function initialFocus(): FocusTarget {
  const fromUrl = parseCameraParam(new URLSearchParams(window.location.search).get('c'))
  if (fromUrl) return fromUrl
  return parcelFocus(useAppStore.getState().selectedOffChain) ?? { ...DEFAULT_FOCUS }
}

export default function GlobePage() {
  const { t } = useLocale()
  const offChainParcels = useAppStore((s) => s.offChainParcels)
  const onChainParcels = useAppStore((s) => s.parcels)
  const refreshOffChain = useAppStore((s) => s.refreshOffChain)
  const loadStats = useAppStore((s) => s.loadStats)
  const selectedParcel = useAppStore((s) => s.selectedParcel)
  const selectParcel = useAppStore((s) => s.selectParcel)
  const selectedOffChain = useAppStore((s) => s.selectedOffChain)
  const selectOffChain = useAppStore((s) => s.selectOffChain)
  const dataMode = useAppStore((s) => s.dataMode)
  const demoMode = dataMode === 'demo'
  const demoOpenMode = dataMode === 'demo-open'
  const setDataMode = useAppStore((s) => s.setDataMode)
  const openDataParcels = useAppStore((s) => s.openDataParcels)
  const openDataBuildings = useAppStore((s) => s.openDataBuildings)
  const openDataRights = useAppStore((s) => s.openDataRights)
  const openDataParties = useAppStore((s) => s.openDataParties)
  const openDataLoading = useAppStore((s) => s.openDataLoading)
  const openDataError = useAppStore((s) => s.openDataError)
  const openDataAttribution = useAppStore((s) => s.openDataAttribution)
  const openDataEvents = useAppStore((s) => s.openDataEvents)
  const openDataLinks = useAppStore((s) => s.openDataLinks)
  const openDataParcelSourceCovered = useAppStore((s) => s.openDataParcelSourceCovered)
  const addOpenDataEvent = useAppStore((s) => s.addOpenDataEvent)
  const setOpenData = useAppStore((s) => s.setOpenData)
  const modeParcels = demoOpenMode ? openDataParcels : offChainParcels
  const initialUrlState = useMemo(() => parseAtlasUrl(window.location.search), [])
  // URL ?mode= is applied synchronously before paint; effects that touch the
  // live API stay gated until the store mode matches the requested URL mode.
  const [modeReady, setModeReady] = useState(
    () => !initialUrlState.mode || initialUrlState.mode === useAppStore.getState().dataMode,
  )
  const [lite, setLite] = useState(() => initialUrlState.lite === true)
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const globeSnapshotRef = useRef<TerraGlobeHandle | null>(null)
  const [snapshotBusy, setSnapshotBusy] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [evidenceOpen, setEvidenceOpen] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [timelineIndex, setTimelineIndex] = useState(0)
  const [liveAnchoredVersions, setLiveAnchoredVersions] = useState<AnchoredVersion[]>([])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReducedMotion(mq.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // Apply ?mode=live|demo|demo-open once on arrival (shareable state URL).
  const urlModeAppliedRef = useRef(false)
  useLayoutEffect(() => {
    if (urlModeAppliedRef.current) return
    urlModeAppliedRef.current = true
    if (initialUrlState.mode && initialUrlState.mode !== useAppStore.getState().dataMode) {
      setDataMode(initialUrlState.mode)
    }
    setModeReady(true)
  }, [initialUrlState.mode, setDataMode])

  // Immersive atlas chrome: the global header floats over the globe and the
  // document itself stops scrolling (Google-Earth-style full-viewport map).
  useEffect(() => {
    document.body.classList.add('atlas-immersive')
    return () => document.body.classList.remove('atlas-immersive')
  }, [])

  const [drawing, setDrawing] = useState(false)
  // One-shot camera commands (reset / north-up / tilt / front / street).
  const [viewCommand, setViewCommand] = useState<ViewCommand | null>(null)
  const [drawKind, setDrawKind] = useState<'parcel' | 'road' | 'measure'>('parcel')
  const [webglStatus, setWebglStatus] = useState<string | null>(null)
  const [drawVertices, setDrawVertices] = useState<DrawVertex[]>([])
  const drawValidation = useMemo(
    () =>
      drawVertices.length >= 3
        ? validateRing(drawVertices.map((v) => [v.lon, v.lat] as LonLat))
        : null,
    [drawVertices],
  )
  const drawValidity: 'draft' | 'valid' | 'invalid' =
    drawKind !== 'parcel'
      ? 'draft'
      : drawVertices.length < 3
        ? 'draft'
        : drawValidation?.ok
          ? 'valid'
          : 'invalid'
  const drawAreaM2 = useMemo(
    () =>
      drawVertices.length >= 3
        ? polygonAreaM2(drawVertices.map((v) => [v.lon, v.lat] as LonLat))
        : 0,
    [drawVertices],
  )
  const drawCentroid = useMemo(() => {
    if (drawKind !== 'parcel' || drawVertices.length < 3) return null
    const [lon, lat] = polygonCentroid(drawVertices.map((v) => [v.lon, v.lat] as LonLat))
    return { lon, lat }
  }, [drawKind, drawVertices])
  const drawLabel = useMemo(() => {
    if (drawKind === 'parcel' && drawVertices.length >= 3) return `${drawAreaM2.toFixed(2)} m²`
    if (drawKind === 'measure' && drawVertices.length >= 2) {
      const length = lineLengthM(drawVertices.map((v) => [v.lon, v.lat] as LonLat))
      return length >= 1000 ? `${(length / 1000).toFixed(3)} km` : `${length.toFixed(2)} m`
    }
    return null
  }, [drawKind, drawVertices, drawAreaM2])
  const [tab, setTab] = useState<'register' | 'browse' | 'plan' | 'media' | 'scene'>('browse')
  const [layers, setLayers] = useState<AtlasLayers>(loadAtlasLayers)
  const [plannedRoads, setPlannedRoads] = useState<PlannedRoad[]>(loadPlannedRoads)
  const [roads, setRoads] = useState<RoadRow[] | null>(null)
  const [pois, setPois] = useState<PoiRow[] | null>(null)
  const [buildings, setBuildings] = useState<OsmBuildingFootprint[] | null>(null)
  const [buildingsFallback, setBuildingsFallback] = useState(false)
  const [selectedBuilding, setSelectedBuilding] = useState<OsmBuildingFootprint | null>(null)
  const [tiles3dStatus, setTiles3dStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle')
  const [tiles3dDetail, setTiles3dDetail] = useState<string | null>(null)
  const [tilesetPick, setTilesetPick] = useState<TilesetPickResult | null>(null)
  const [repr, setRepr] = useState<{
    title: string
    ring: LonLat[]
    source: 'parcel' | 'building'
  } | null>(null)
  const [snapGeom, setSnapGeom] = useState(true)
  const [snapGrid, setSnapGrid] = useState(false)
  const [viewMode, setViewMode] = useState<'3d' | '2d'>(() => {
    if (parseAtlasUrl(window.location.search).lite) return '2d'
    return localStorage.getItem('terra-map-view') === '2d' ? '2d' : '3d'
  })
  const [navOpen, setNavOpen] = useState(false)
  const [focus, setFocus] = useState<FocusTarget>(initialFocus)
  const [lod, setLod] = useState(
    () => parseAtlasUrl(window.location.search).lod ?? lodFromHeight(initialFocus().height),
  )
  /** Quadtree cover cells for the current camera frustum (Chapter 13 §13.3),
   * derived from camera bounds each time the camera moves. */
  const [coverCells, setCoverCells] = useState<QuadCoverRow | null>(null)
  const [basemap, setBasemap] = useState<'imagery' | 'terrain' | 'osm'>(
    () => {
      const saved = localStorage.getItem('terra-atlas-basemap')
      // Google-Earth-style default: satellite imagery. Streets and terrain
      // remain one click away and an explicit saved choice always wins.
      return saved === 'osm' || saved === 'terrain' ? saved : 'imagery'
    },
  )
  const lastCamRef = useRef<{
    longitude: number
    latitude: number
    height: number
    groundHeight?: number
  }>({ ...focus })
  const openDataFetcherRef = useRef<OpenDataFetcher | null>(null)
  const requestOpenDataForCamera = useCallback(
    (cam: { longitude: number; latitude: number; height: number; groundHeight?: number } = lastCamRef.current) => {
      const fetcher = openDataFetcherRef.current
      if (!fetcher) return
      setOpenData({ openDataLoading: true, openDataError: null })
      fetcher.request(openDataBboxForCamera(cam))
    },
    [setOpenData],
  )
  // Mirror of the camera for render output: refs must not be read during
  // render (React compiler rule), so the status bar reads this state instead.
  const [cameraReadout, setCameraReadout] = useState({ ...focus })
  const hasUserCameraInteractedRef = useRef(false)
  const markUserCameraInteraction = useCallback(() => {
    hasUserCameraInteractedRef.current = true
  }, [])

  useEffect(() => {
    localStorage.setItem('terra-atlas-basemap', basemap)
  }, [basemap])

  const [tierPref, setTierPref] = useState<TierPreference>(() => loadTierPreference())
  const [tierStep, setTierStep] = useState(0)
  const [fps, setFps] = useState<number | null>(null)
  const [terrainStatus, setTerrainStatus] = useState<TerrainStatus>('flat')
  const [terrainMode, setTerrainModeState] = useState<TerrainMode>(loadTerrainMode)

  useEffect(() => {
    saveTerrainMode(terrainMode)
  }, [terrainMode])

  const setTerrainMode = useCallback((mode: TerrainMode) => {
    setTerrainModeState(mode)
  }, [])
  const [hudNotice, setHudNotice] = useState<string | null>(null)
  const hardwareCap = useMemo(() => detectHardwareCap(), [])

  const resolvedTier = useMemo<GraphicsTier>(() => {
    if (lite) return 'low'
    if (tierPref !== 'auto') return tierPref
    let tier = hardwareCap
    for (let i = 0; i < tierStep && tier !== 'low'; i += 1) tier = stepDownTier(tier)
    return tier
  }, [lite, tierPref, tierStep, hardwareCap])

  useEffect(() => {
    saveTierPreference(tierPref)
  }, [tierPref])

  useEffect(() => {
    if (!hudNotice) return
    const timer = window.setTimeout(() => setHudNotice(null), 6000)
    return () => window.clearTimeout(timer)
  }, [hudNotice])

  useEffect(() => {
    if (!exportNote) return
    const timer = window.setTimeout(() => setExportNote(null), 6000)
    return () => window.clearTimeout(timer)
  }, [exportNote])

  const changeTierPref = useCallback((pref: TierPreference) => {
    setTierPref(pref)
    setTierStep(0)
  }, [])

  const onTierCapped = useCallback(() => {
    if (tierPref !== 'auto' || resolvedTier === 'low') return
    const next = stepDownTier(resolvedTier)
    setTierStep((step) => step + 1)
    setHudNotice(t('tierDowngraded', { tier: t(TIER_LABEL[next]) }))
  }, [tierPref, resolvedTier, t])

  useEffect(() => {
    saveAtlasLayers(layers)
  }, [layers])

  useEffect(() => {
    savePlannedRoads(plannedRoads)
  }, [plannedRoads])

  const [sidenavOpen, setSidenavOpen] = useState(() =>
    typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 861px)').matches : true,
  )
  const [sidenavMode, setSidenavMode] = useState<SidenavMode>(
    () => (localStorage.getItem('terra-atlas-sidenav-mode') === 'over' ? 'over' : 'side'),
  )
  const [mapResizeKey, setMapResizeKey] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggleFullscreen = useCallback(() => {
    // iOS browsers may not expose the Fullscreen API at all; optional calls
    // keep the rail button harmless there. Rejections are equally benign.
    const request = document.fullscreenElement
      ? document.exitFullscreen?.()
      : document.documentElement.requestFullscreen?.()
    void request?.catch(() => {
      /* browser denied fullscreen (permissions / non-user gesture) */
    })
  }, [])

  const settleMapResize = useCallback(() => {
    window.setTimeout(() => setMapResizeKey((k) => k + 1), 260)
  }, [])

  const changeSidenavOpen = useCallback(
    (open: boolean) => {
      setSidenavOpen(open)
      settleMapResize()
    },
    [settleMapResize],
  )

  const changeSidenavMode = useCallback(
    (mode: SidenavMode) => {
      setSidenavMode(mode)
      localStorage.setItem('terra-atlas-sidenav-mode', mode)
      settleMapResize()
    },
    [settleMapResize],
  )

  const closeSidenav = useCallback(() => changeSidenavOpen(false), [changeSidenavOpen])

  const camMoveTickRef = useRef(0)
  const [camMoveTick, setCamMoveTick] = useState(0)
  const lastReadoutAtRef = useRef(0)
  const readoutTimerRef = useRef<number | null>(null)

  const flushCameraReadout = useCallback(() => {
    lastReadoutAtRef.current = performance.now()
    setCameraReadout(lastCamRef.current)
    camMoveTickRef.current += 1
    setCamMoveTick(camMoveTickRef.current)
  }, [])

  useEffect(() => () => {
    if (readoutTimerRef.current !== null) {
      window.clearTimeout(readoutTimerRef.current)
      readoutTimerRef.current = null
    }
  }, [])

  // ---- open data demo: viewport-bounded parcels + buildings (demo-open only) ----
  // The open-data engine is lazy-loaded so it stays out of the initial bundle.
  useEffect(() => {
    let mounted = true
    ;(async () => {
      const { OpenDataFetcher } = await import('../lib/openData/engine')
      if (!mounted) return
      if (openDataFetcherRef.current === null) {
        openDataFetcherRef.current = new OpenDataFetcher(
          (state) => {
            const locals = useAppStore.getState().localParcels
            setOpenData({
              openDataParcels: mergeParcels(locals, state.parcels),
              openDataBuildings: state.buildings,
              openDataLinks: state.links,
              openDataRights: state.rights,
              openDataParties: state.parties,
              openDataEvidence: state.evidence,
              openDataAttribution: state.attributionLines,
              openDataLoading: state.loading,
              openDataError: state.error,
              openDataParcelSourceCovered: state.parcelSourceCovered ?? false,
            })
          },
          (ev) => {
            addOpenDataEvent(ev)
            useActivityStore.getState().push({
              id: `${ev.runId ?? 'od'}:${ev.seq}`,
              at: Date.now(),
              kind: ev.kind,
              summary: ev.detail,
              source: ev.source === 'simulated' ? 'open-data-sim' : 'open-data',
            })
          },
        )
      }
      // If the page loaded directly in demo-open mode, the request effect runs
      // before this lazy import resolves; kick off the first viewport request
      // once the fetcher exists.
      if (mounted && openDataFetcherRef.current && useAppStore.getState().dataMode === 'demo-open') {
        requestOpenDataForCamera()
      }
    })()
    return () => {
      mounted = false
    }
  }, [addOpenDataEvent, setOpenData, requestOpenDataForCamera])

  useEffect(() => {
    if (!demoOpenMode) {
      openDataFetcherRef.current?.cancel()
      if (useAppStore.getState().openDataLoading) setOpenData({ openDataLoading: false })
      return
    }
    requestOpenDataForCamera()
  }, [demoOpenMode, camMoveTick, requestOpenDataForCamera, setOpenData])

  const onCameraMoved = useCallback((cam: {
    longitude: number
    latitude: number
    height: number
    groundHeight?: number
  }) => {
    lastCamRef.current = cam
    // LOD is driven by height above local terrain when relief is active so
    // neighbourhood/parcel levels stay reachable on elevated cities.
    const aglHeight = Math.max(0.01, cam.height - (cam.groundHeight ?? 0))
    setLod((prev) => {
      const next = lodFromHeight(aglHeight)
      return next === prev ? prev : next
    })
    const now = performance.now()
    const elapsed = now - lastReadoutAtRef.current
    if (elapsed >= 100) {
      flushCameraReadout()
      return
    }
    if (readoutTimerRef.current === null) {
      readoutTimerRef.current = window.setTimeout(() => {
        readoutTimerRef.current = null
        flushCameraReadout()
      }, 100 - elapsed)
    }
  }, [flushCameraReadout])

  const onMapZoom = useCallback((zoom: number) => {
    setLod((prev) => {
      const next = lodFromLeafletZoom(zoom)
      return next === prev ? prev : next
    })
  }, [])

  const switchViewMode = useCallback((mode: '2d' | '3d') => {
    // TerraGlobe restores the camera across Cesium's 2D/3D morph, so toggling
    // keeps the parcel in view instead of jumping back to the whole planet.
    if (mode === '2d') setNavOpen(false)
    setViewMode(mode)
  }, [])

  const jumpToLod = useCallback((target: number) => {
    hasUserCameraInteractedRef.current = true
    const clamped = Math.max(0, Math.min(target, LOD_TARGET_HEIGHT.length - 1))
    setViewCommand({
      kind: 'zoom',
      height: LOD_TARGET_HEIGHT[clamped],
      nonce: Date.now(),
    })
  }, [])

  const zoomStep = useCallback((factor: number) => {
    hasUserCameraInteractedRef.current = true
    setViewCommand({ kind: 'zoom', factor, nonce: Date.now() })
  }, [])

  // Approximate visitor location from IP (no permission prompt). If blocked or
  // offline, the neutral whole-globe overview remains. Only applies before any
  // user interaction and only when no explicit ?c= / ?parcel= target exists.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('c') || params.get('parcel') || useAppStore.getState().selectedOffChain) return
    let cancelled = false
    void fetchIpLocation().then((location) => {
      if (cancelled || !location || hasUserCameraInteractedRef.current) return
      setFocus({
        longitude: location.longitude,
        latitude: location.latitude,
        height: 25_000,
        duration: 1.4,
      })
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(event.code)) {
        hasUserCameraInteractedRef.current = true
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Initial load of off-chain data + stats (after the URL mode is resolved).
  useEffect(() => {
    if (!modeReady) return
    refreshOffChain()
    loadStats()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modeReady])

  // Progressive disclosure: each dataset only joins the scene once the camera
  // reaches its level (parcels at neighborhood, buildings at parcel level),
  // so a zoomed-out globe never renders a whole collection at once.
  const shownParcels = useMemo(
    () =>
      !modeReady
        ? []
        : layers.parcels && lod >= 4
          ? demoOpenMode
            ? openDataParcels
            : offChainParcels
          : [],
    [modeReady, layers.parcels, lod, offChainParcels, demoOpenMode, openDataParcels],
  )
  // Chain-truth verification states (live: ClaimBundle + ClaimReview derived;
  // demo: deterministic 7-state fixture cycle; demo-open: external observation
  // labelled as such — no live claim calls). Styling is keyed by geometry
  // version hash, never parcel id.
  const {
    verificationStates,
    summaries,
    claimSummaries,
  } = useVerificationStates(shownParcels, demoMode, demoOpenMode)
  const visibleRoads = useMemo(
    () =>
      layers.roads && lod >= 3
        ? demoOpenMode
          ? []
          : demoMode
            ? DEMO_ROADS
            : roads ?? []
        : [],
    [layers.roads, lod, roads, demoMode, demoOpenMode],
  )
  const visiblePois = useMemo(
    () =>
      layers.pois && lod >= 4
        ? demoOpenMode
          ? []
          : demoMode
            ? DEMO_POIS
            : pois ?? []
        : [],
    [layers.pois, lod, pois, demoMode, demoOpenMode],
  )
  const modeBuildings = useMemo(
    () =>
      demoOpenMode
        ? (layers.buildings ? openDataBuildings : [])
        : demoMode
          ? (layers.buildings ? DEMO_BUILDINGS : [])
          : buildings ?? [],
    [demoOpenMode, demoMode, layers.buildings, openDataBuildings, buildings],
  )
  const visibleBuildings = useMemo(() => {
    if (lod < 5 || !layers.buildings) return []
    return selectBuildingsForTier(
      modeBuildings,
      TIER_SETTINGS[resolvedTier].buildingCap,
      resolvedTier,
    )
  }, [lod, layers.buildings, modeBuildings, resolvedTier])
  const showLabels = layers.labels && lod >= TIER_SETTINGS[resolvedTier].labelMinLod

  // 3D reconstruction models for the selected parcel (RFC-013 Ph.C). Only
  // high/ultra load the tileset — weak machines keep the memory headroom.
  const [parcelModels, setParcelModels] = useState<{
    parcelId: string
    rows: ThreeDModel[]
  } | null>(null)
  // Distributed runtime scene graph (REQ-027/REQ-028). Resolved on demand for a
  // manifest id; nodes reference independently stored components that the
  // runtime fetches with provider fallback.
  const [sceneGraph, setSceneGraph] = useState<SceneWithNodes | null>(null)
  const [sceneError, setSceneError] = useState<string | null>(null)
  const [sceneResolving, setSceneResolving] = useState(false)
  const [assetFetching, setAssetFetching] = useState<string | null>(null) // component_id in flight
  const [fetchingAll, setFetchingAll] = useState(false) // batch fetch in flight
  const [fetchedAsset, setFetchedAsset] = useState<{
    componentId: string
    componentVersion: string
    sizeBytes: number
    data: ArrayBuffer
    transform: FetchedAsset['transform']
    crs: string | null
  } | null>(null)
  // All fetched component assets, keyed by component ID, for rendering on the globe.
  const [fetchedAssets, setFetchedAssets] = useState<Map<string, FetchedAsset>>(new Map())
  const [fetchedNodeIds, setFetchedNodeIds] = useState<string[]>([])
  // Scene summary stats for the MVP header bar: total nodes, how many are
  // fetched, and how many are grounded in a signed manifest (content-addressed).
  const sceneSummary = useMemo(() => {
    const nodes = sceneGraph?.nodes ?? []
    const fetchedSet = new Set(fetchedNodeIds)
    const signedCount = nodes.filter((n) => n.content_address).length
    return {
      total: nodes.length,
      fetched: nodes.filter((n) => fetchedSet.has(n.object_id)).length,
      signed: signedCount,
    }
  }, [sceneGraph, fetchedNodeIds])
  // Distributed runtime: current manifest for the camera's region
  const [currentManifest, setCurrentManifest] = useState<ManifestRow | null>(null)
  const [currentRegion, setCurrentRegion] = useState<string | null>(null)
  // Regions the runtime has already tried (and failed) to resolve. Without this
  // the effect retries on every camera tick while the backend is down, which
  // produced a storm of error banners; a region only re-tries when it changes.
  const failedRegionsRef = useRef<Set<string>>(new Set())
  const manifestRev = useRef(0)
  // Explicit "open on globe" from a Phase C model claim (bypasses the tier
  // gate); bound to the parcel it was requested for, so a selection change
  // invalidates it by derivation — no setState-in-effect reset needed.
  const [tilesetOverride, setTilesetOverride] = useState<{ parcelId: string; uri: string } | null>(
    null,
  )
  const modelTokenRef = useRef(0)
  const selectedParcelId = selectedParcel?.address ?? selectedOffChain?.id ?? null
  useEffect(() => {
    if (!modeReady || !selectedParcelId || demoOpenMode) {
      // Invalidate any in-flight lookup; derivation below also ignores stale
      // rows in open-data mode, so no synchronous state reset is needed.
      modelTokenRef.current += 1
      return
    }
    const token = ++modelTokenRef.current
    // Pipeline models (0029) + on-chain model claims mirrored for the parcel
    // PDA (RFC-013 Phases C–E); tileset-shaped rows feed the auto loader.
    const pipeline = listModels(selectedParcelId).catch(() => [] as ThreeDModel[])
    const onchain = selectedParcel
      ? listSpatialModels(selectedParcel.address)
          .then((rows) =>
            rows
              .filter(
                (m) => m.model_format === 3 || m.storage_reference.includes('tileset.json'),
              )
              .map(
                (m): ThreeDModel => ({
                  id: m.pubkey,
                  parcel_id: m.parcel_pubkey,
                  reconstruction_job_id: null,
                  uri: m.storage_reference,
                  format: '3dtiles',
                  content_hash: m.model_hash,
                  created_at: m.chain_submitted_at ?? '',
                }),
              ),
          )
          .catch(() => [] as ThreeDModel[])
      : Promise.resolve([] as ThreeDModel[])
    Promise.all([pipeline, onchain])
      .then(([rows, chainRows]) => {
        if (token === modelTokenRef.current) {
          setParcelModels({ parcelId: selectedParcelId, rows: [...rows, ...chainRows] })
        }
      })
      .catch(() => {
        if (token === modelTokenRef.current) setParcelModels({ parcelId: selectedParcelId, rows: [] })
      })
  }, [modeReady, demoOpenMode, selectedParcelId, selectedParcel])
  const tilesetUrl = useMemo(() => {
    if (demoOpenMode) return null
    if (tilesetOverride && tilesetOverride.parcelId === selectedParcelId) {
      return tilesetOverride.uri
    }
    if (resolvedTier !== 'high' && resolvedTier !== 'ultra') return null
    if (!parcelModels || parcelModels.parcelId !== selectedParcelId) return null
    const model =
      parcelModels.rows.find((m) => m.uri.includes('tileset.json') || m.format === '3dtiles') ??
      parcelModels.rows[0]
    return model?.uri ?? null
  }, [demoOpenMode, parcelModels, selectedParcelId, resolvedTier, tilesetOverride])

  // Independent 3DBAG 3D Tiles showcase (demo-open only, pinned release,
  // Netherlands coverage gate). Never mixed with Terra parcel models.
  const bagCoverage = useMemo(
    () => bagTilesCoverage(openDataBboxForCamera(cameraReadout)),
    [cameraReadout],
  )
  const effectiveTilesetUrl = demoOpenMode
    ? layers.tiles3d && bagCoverage.covered
      ? BAG_TILESET_URL
      : null
    : tilesetUrl
  const attributionText = useMemo(() => {
    const lines = [...openDataAttribution]
    if (demoOpenMode && layers.tiles3d) lines.push(bagAttributionLine())
    return lines.join(' · ')
  }, [demoOpenMode, layers.tiles3d, openDataAttribution])

  // Lazily fetch each dataset the first time its layer is switched on
  // (live mode only; demo mode derives its rows from the bundled dataset).
  useEffect(() => {
    if (!modeReady || demoMode || demoOpenMode) return
    let cancelled = false
    if (layers.roads && roads === null) {
      api
        .roads()
        .then((rows) => {
          if (!cancelled) setRoads(rows)
        })
        .catch(() => {
          if (!cancelled) setRoads([])
        })
    }
    if (layers.pois && pois === null) {
      api
        .poisFusion()
        .then((rows) => {
          if (!cancelled) setPois(rows)
        })
        .catch(() => {
          if (!cancelled) setPois([])
        })
    }
    return () => {
      cancelled = true
    }
  }, [modeReady, demoMode, demoOpenMode, layers.roads, layers.pois, roads, pois])

  // ---- buildings: viewport-bounded, tier-capped (never fetched on Low) -----
  const buildingQueryRef = useRef({ lon: Number.NaN, lat: Number.NaN, tier: '', token: 0 })
  const refreshBuildings = useCallback(
    (
      cam: { longitude: number; latitude: number; height: number; groundHeight?: number },
      tier: GraphicsTier,
      layerOn: boolean,
    ) => {
      if (demoMode || demoOpenMode) return
      const cap = TIER_SETTINGS[tier].buildingCap
      const aglHeight = Math.max(1, cam.height - (cam.groundHeight ?? 0))
      // Buildings become visible at LOD 5 (<=3 km); fetch only once near that
      // scale (with a small head start) so descending from orbit does not pull
      // a city dataset that is still hidden, and reset the query key so the
      // same grid cell re-fetches when we descend again.
      if (!layerOn || cap <= 0 || aglHeight > 8000) {
        buildingQueryRef.current.lon = Number.NaN
        buildingQueryRef.current.lat = Number.NaN
        setBuildings((prev) => (prev && prev.length === 0 ? prev : []))
        setBuildingsFallback(false)
        return
      }
      const span = Math.min(0.04, Math.max(0.015, aglHeight / 9000))
      const grid = 0.008
      const lon = Math.round(cam.longitude / grid) * grid
      const lat = Math.round(cam.latitude / grid) * grid
      const query = buildingQueryRef.current
      if (query.lon === lon && query.lat === lat && query.tier === tier) return
      query.lon = lon
      query.lat = lat
      query.tier = tier
      const token = ++query.token
      api
        .osmBuildingFootprints(cap, 0, {
          minx: lon - span,
          miny: lat - span * 0.7,
          maxx: lon + span,
          maxy: lat + span * 0.7,
        })
        .then((rows) => {
          if (buildingQueryRef.current.token !== token) return
          if (rows.length === 0) {
            // Q-032 lite fallback also covers an empty API result.
            setBuildings(YAOUNDE_BUILDINGS)
            setBuildingsFallback(true)
          } else {
            setBuildings(rows)
            setBuildingsFallback(false)
          }
        })
        .catch(() => {
          if (buildingQueryRef.current.token === token) {
            // Q-032 lite fallback: static clipped Yaoundé building footprints
            // when the OSM /geo/buildings API is unreachable (no PMTiles dep).
            setBuildings(YAOUNDE_BUILDINGS)
            setBuildingsFallback(true)
          }
        })
    },
    [demoMode, demoOpenMode],
  )
  useEffect(() => {
    if (!modeReady || demoMode || demoOpenMode) return
    refreshBuildings(lastCamRef.current, resolvedTier, layers.buildings)
  }, [modeReady, refreshBuildings, resolvedTier, layers.buildings, demoMode, demoOpenMode])

  const viewportRef = useRef<Viewport>({
    widthPx: window.innerWidth,
    heightPx: window.innerHeight,
    fovDeg: 60,
  })

  /** Bounding box of a scene node's spatial_extent polygon (for culling). */
  const nodeBounds = (node: SceneNodeRow): Bounds | null => {
    const extent = node.spatial_extent
    if (!extent || extent.type !== 'Polygon') return null
    const ring = extent.coordinates?.[0]
    if (!ring || ring.length < 4) return null
    let minLon = Infinity
    let minLat = Infinity
    let maxLon = -Infinity
    let maxLat = -Infinity
    for (const [lon, lat] of ring) {
      minLon = Math.min(minLon, lon)
      maxLon = Math.max(maxLon, lon)
      minLat = Math.min(minLat, lat)
      maxLat = Math.max(maxLat, lat)
    }
    return { minLon, minLat, maxLon, maxLat }
  }

  /** Derive quadtree cover cells from the camera frustum (Chapter 13 §13.3). */
  const refreshCoverCellsForCam = useCallback(
    async (cam: { longitude: number; latitude: number; height: number }) => {
      if (demoMode || demoOpenMode) return
      const camBounds = cameraViewBounds(
        {
          lon: cam.longitude,
          lat: cam.latitude,
          heightM: cam.height,
          headingDeg: 0,
          pitchDeg: -45,
          rollDeg: 0,
        },
        viewportRef.current,
      )
      void getQuadCover({
        min_lon: camBounds.minLon,
        min_lat: camBounds.minLat,
        max_lon: camBounds.maxLon,
        max_lat: camBounds.maxLat,
      }).then((cells: QuadCoverRow) => setCoverCells(cells))
    },
    [demoMode, demoOpenMode],
  )

  // Auto-create/resolve manifest when camera enters a new region (grid cell).
  // Resolves scene graph at current LOD whenever manifest or LOD changes.
  useEffect(() => {
    // Demo and open-data modes are read-only/illustrative: never query or
    // auto-create runtime manifests in the live API.
    if (!modeReady || demoMode || demoOpenMode) return
    const cam = lastCamRef.current
    const regionId = `region-${Math.round(cam.longitude)}-${Math.round(cam.latitude)}`
    // Already resolved this region: just ensure the scene graph matches LOD.
    if (currentRegion === regionId && currentManifest) {
      const lod = runtimeLodFromHeight(cam.height)
      if (sceneGraph && sceneGraph.scene.lod_level !== lod) {
        resolveSceneAtLod(currentManifest.id, lod)
          .then((graph) => {
            setSceneGraph(graph)
            void refreshCoverCellsForCam(cam)
          })
          .catch((err) => setSceneError(err instanceof Error ? err.message : String(err)))
      }
      return
    }
    // Backend down (no API): skip silently instead of spamming an error banner
    // on every camera tick. The "Scene" tab still offers a manual retry.
    if (failedRegionsRef.current.has(regionId)) return
    setSceneResolving(true)
    setSceneError(null)
    let cancelled = false
    ;(async () => {
      try {
        const existing = await listManifests(regionId)
        const manifest =
          existing[0] ??
          (await createManifest({
            region_id: regionId,
            region_name: `${cam.latitude.toFixed(2)}°N, ${cam.longitude.toFixed(2)}°E`,
            description: 'Auto-created manifest for camera region',
          }))
        if (cancelled) return
        setCurrentManifest(manifest)
        setCurrentRegion(regionId)
        failedRegionsRef.current.delete(regionId)
        manifestRev.current += 1
        const lod = runtimeLodFromHeight(cam.height)
        const graph = await resolveSceneAtLod(manifest.id, lod)
        if (cancelled) return
        setSceneGraph(graph)
        void refreshCoverCellsForCam(cam)
        setSceneError(null)
      } catch (err) {
        if (cancelled) return
        failedRegionsRef.current.add(regionId)
        setSceneError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled) setSceneResolving(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [modeReady, camMoveTick, currentRegion, currentManifest, sceneGraph, demoMode, demoOpenMode, refreshCoverCellsForCam])

  // Manual trigger: create/resolve manifest for current camera region
  const createManifestForRegion = useCallback(async () => {
    if (demoMode || demoOpenMode) return
    const cam = lastCamRef.current
    const regionId = `region-${Math.round(cam.longitude)}-${Math.round(cam.latitude)}`
    const regionName = `${cam.latitude.toFixed(2)}°N, ${cam.longitude.toFixed(2)}°E`
    failedRegionsRef.current.delete(regionId)
    try {
      const existing = await listManifests(regionId)
      const manifest =
        existing[0] ??
        (await createManifest({
          region_id: regionId,
          region_name: regionName,
          description: 'Manually created manifest for camera region',
        }))
      setCurrentManifest(manifest)
      setCurrentRegion(regionId)
      manifestRev.current += 1
      const lod = runtimeLodFromHeight(cam.height)
      const graph = await resolveSceneAtLod(manifest.id, lod)
      setSceneGraph(graph)
      setSceneError(null)
    } catch (err) {
      setSceneError(err instanceof Error ? err.message : String(err))
    }
  }, [demoMode, demoOpenMode])

  // ---- Distributed runtime scene graph (REQ-027 / REQ-028) ----
  const fetchComponent = useCallback(
    async (node: SceneNodeRow) => {
      setAssetFetching(node.component_version_id)
      try {
      const { data, retrieval } = await fetchComponentAsset(
          node.object_id,
          node.component_version_id,
          node.content_address ?? undefined,
        )
        setFetchedAsset({
          componentId: node.object_id,
          componentVersion: node.component_version_id,
          sizeBytes: data.byteLength,
          data,
          transform: retrieval.global_transform,
          crs: retrieval.crs,
        })
        setFetchedAssets((prev) => {
          const next = new Map(prev)
          next.set(node.object_id, {
            data,
            transform: retrieval.global_transform,
            crs: retrieval.crs,
          })
          return next
        })
        setFetchedNodeIds((prev) => (prev.includes(node.object_id) ? prev : [...prev, node.object_id]))
      } catch (err) {
        setSceneError(
          err instanceof Error
            ? err.message
            : `failed to fetch ${node.object_id}`,
        )
      } finally {
        setAssetFetching(null)
      }
    },
    [],
  )

  // Batch-fetch every unfetched node in the resolved scene, one at a time so
  // the browser never stalls on concurrent large GLB downloads. Each fetch
  // verifies the content address before trusting the bytes.
  const fetchAll = useCallback(async () => {
    const nodes = sceneGraph?.nodes ?? []
    const fetchedSet = new Set(fetchedNodeIds)
    const todo = nodes.filter((n) => !fetchedSet.has(n.object_id))
    if (todo.length === 0) return
    setFetchingAll(true)
    try {
      for (const node of todo) {
        try {
          const { data, retrieval } = await fetchComponentAsset(
            node.object_id,
            node.component_version_id,
            node.content_address ?? undefined,
          )
          setFetchedAssets((prev) => {
            const next = new Map(prev)
            next.set(node.object_id, {
              data,
              transform: retrieval.global_transform,
              crs: retrieval.crs,
            })
            return next
          })
          setFetchedNodeIds((prev) =>
            prev.includes(node.object_id) ? prev : [...prev, node.object_id],
          )
        } catch (err) {
          // One node failing must not abort the whole batch; record and continue.
          console.warn(`Failed to fetch ${node.object_id}:`, err)
        }
      }
      // Surface the last successfully fetched asset in the summary banner.
      const last = todo[todo.length - 1]
      if (last) {
        const cached = getCachedAsset(last.object_id, last.component_version_id)
        if (cached) {
          setFetchedAsset({
            componentId: last.object_id,
            componentVersion: last.component_version_id,
            sizeBytes: cached.byteLength,
            data: cached,
            transform: null,
            crs: null,
          })
        }
      }
    } finally {
      setFetchingAll(false)
    }
  }, [sceneGraph, fetchedNodeIds])
  useEffect(() => {
    if (!modeReady || demoMode || demoOpenMode) return
    // Short debounce: buildings appear promptly after settling while stale
    // viewport requests are ignored by the token + grid-cell dedupe.
    const timer = window.setTimeout(() => {
      refreshBuildings(lastCamRef.current, resolvedTier, layers.buildings)
    }, 550)
    return () => window.clearTimeout(timer)
  }, [modeReady, demoMode, demoOpenMode, camMoveTick, refreshBuildings, resolvedTier, layers.buildings])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      // Shareable state: camera (?c= after interaction), parcel, LOD, data mode
      // and lite flag. Never write the default overview camera before gesture.
      const url = new URL(window.location.href)
      if (hasUserCameraInteractedRef.current) {
        const cam = lastCamRef.current
        url.searchParams.set('c', formatCameraParam(cam))
      }
      if (selectedOffChain) url.searchParams.set('parcel', selectedOffChain.id)
      else if (selectedParcel) url.searchParams.set('parcel', selectedParcel.address)
      url.searchParams.set('lod', String(lod))
      url.searchParams.set('mode', dataMode)
      if (lite) url.searchParams.set('lite', '1')
      else url.searchParams.delete('lite')
      window.history.replaceState(null, '', url)
    }, 1600)
    return () => window.clearTimeout(timer)
  }, [camMoveTick, dataMode, lite, lod, selectedOffChain, selectedParcel])

  useEffect(() => {
    localStorage.setItem('terra-map-view', viewMode)
  }, [viewMode])

  // Parcel boundaries as snap candidates — only while drawing.
  const snapRings = useMemo(() => {
    const rings: LonLat[][] = []
    if (!drawing) return rings
    for (const p of shownParcels) {
      for (const part of parseAreaParts(p.geometry)) {
        rings.push(part.outer)
        for (const hole of part.holes) rings.push(hole)
      }
    }
    return rings
  }, [drawing, shownParcels])

  const finishDrawing = useCallback(() => {
    if (drawKind === 'road') {
      if (drawVertices.length < 2) return
      const vertices = drawVertices.map((v) => ({ lon: v.lon, lat: v.lat }))
      const lengthM = lineLengthM(vertices.map((v) => [v.lon, v.lat] as LonLat))
      setPlannedRoads((prev) => [
        ...prev,
        {
          id: `pr-${Date.now().toString(36)}-${prev.length}`,
          name: `Road ${prev.length + 1}`,
          vertices,
          lengthM,
        },
      ])
      setDrawVertices([])
      setDrawing(false)
      return
    }
    if (drawKind === 'measure') {
      // Keep the measured line on screen; just stop placing points.
      if (drawVertices.length >= 2) setDrawing(false)
      return
    }
    if (drawVertices.length >= 3) setDrawing(false)
  }, [drawKind, drawVertices])

  const onVertexAdd = useCallback(
    (raw: DrawVertex) => {
      const current = drawVertices
      const snapped = snapPoint([raw.lon, raw.lat], {
        own: current.map((v) => [v.lon, v.lat] as LonLat),
        rings: snapGeom ? snapRings : undefined,
        grid: snapGrid,
      })
      const [lon, lat] = snapped
      const dup = current.findIndex((v) => v.lon === lon && v.lat === lat)
      // Clicking the first corner closes the ring (roads finish after 2 points,
      // measurements never close); other repeats are dropped.
      const minClose = drawKind === 'road' ? 2 : drawKind === 'measure' ? Number.POSITIVE_INFINITY : 3
      if (dup === 0 && current.length >= minClose) {
        finishDrawing()
        return
      }
      if (dup >= 0) return
      setDrawVertices([...current, { lon, lat, h: raw.h }])
    },
    [drawKind, drawVertices, finishDrawing, snapGeom, snapGrid, snapRings],
  )

  const onVertexMove = useCallback(
    (index: number, raw: DrawVertex) => {
      setDrawVertices((prev) => {
        if (!prev[index]) return prev
        const own = prev
          .filter((_, i) => i !== index)
          .map((v) => [v.lon, v.lat] as LonLat)
        const [lon, lat] = snapPoint([raw.lon, raw.lat], {
          own,
          rings: snapGeom ? snapRings : undefined,
          grid: snapGrid,
        })
        const next = prev.slice()
        next[index] = { lon, lat, h: raw.h }
        return next
      })
    },
    [snapGeom, snapGrid, snapRings],
  )

  const onVertexInsert = useCallback(
    (index: number, raw: DrawVertex) => {
      setDrawVertices((prev) => {
        if (prev.length < 2) return prev
        const own = prev.map((v) => [v.lon, v.lat] as LonLat)
        const [lon, lat] = snapPoint([raw.lon, raw.lat], {
          own: snapGeom ? own : undefined,
          rings: snapGeom ? snapRings : undefined,
          grid: snapGrid,
        })
        const next = prev.slice()
        next.splice(index, 0, { lon, lat, h: raw.h })
        return next
      })
    },
    [snapGeom, snapGrid, snapRings],
  )

  const onVertexUndo = useCallback(() => setDrawVertices((vs) => vs.slice(0, -1)), [])

  const onVertexRemove = useCallback(
    (index: number) => setDrawVertices((vs) => vs.filter((_, i) => i !== index)),
    [],
  )

  const onToggleSnap = useCallback((key: 'geom' | 'grid') => {
    if (key === 'geom') setSnapGeom((v) => !v)
    else setSnapGrid((v) => !v)
  }, [])

  // ---- sidebar controls: search / camera / goto ----------------------------
  const pickSearch = useCallback((r: SearchResult) => {
    hasUserCameraInteractedRef.current = true
    setFocus({ longitude: r.longitude, latitude: r.latitude, height: r.height, duration: 1.4 })
  }, [])

  const gotoCoordinates = useCallback((longitude: number, latitude: number, height: number) => {
    hasUserCameraInteractedRef.current = true
    setFocus({ longitude, latitude, height, duration: 1.2 })
  }, [])

  const runViewCommand = useCallback((kind: ViewPreset | 'reset' | 'tilt') => {
    if (viewMode === '2d' && (kind === 'tilt' || kind === 'front')) return
    hasUserCameraInteractedRef.current = true
    setViewCommand({ kind, nonce: Date.now() })
  }, [viewMode])

  const toggleLayer = useCallback((key: AtlasLayerKey) => {
    setLayers((l) => ({ ...l, [key]: !l[key] }))
    if (key === 'tiles3d') setTilesetPick(null)
  }, [])
  const showAmsterdam3d = useCallback(() => {
    hasUserCameraInteractedRef.current = true
    setLite(false)
    setViewMode('3d')
    setLayers((l) => ({ ...l, tiles3d: true }))
    setTilesetPick(null)
    setFocus({ ...BAG_SHOWCASE_FOCUS })
  }, [])
  const toggleMeasure = useCallback(() => {
    if (drawKind === 'measure') {
      setDrawing(false)
      setDrawKind('parcel')
    } else {
      setDrawVertices([])
      setDrawKind('measure')
      setDrawing(true)
    }
  }, [drawKind])
  const measureLenM = useMemo(() => {
    if (drawKind !== 'measure' || drawVertices.length < 2) return 0
    return lineLengthM(drawVertices.map((v) => [v.lon, v.lat] as LonLat))
  }, [drawKind, drawVertices])

  const selectedSummary = useMemo(() => {
    if (!selectedParcel) return null
    const off =
      modeParcels.find(
        (p) =>
          (p.onchain_id && p.onchain_id === selectedParcel.address) ||
          (p.holder === selectedParcel.holder && p.name === selectedParcel.account.name),
      ) ?? null
    return { onchain: selectedParcel, off }
  }, [selectedParcel, modeParcels])

  const selectedOffRecord = selectedOffChain ?? selectedSummary?.off ?? null
  // Off-chain geometry linked to the selected on-chain parcel (detail actions).
  const linkedOffParcel = selectedSummary?.off ?? null
  // On-chain record linked to the selected off-chain map parcel, if any.
  const selectedOffChainOnchain = useMemo(() => {
    if (!selectedOffChain || demoOpenMode) return null
    return (
      onChainParcels.find(
        (p) =>
          (selectedOffChain.onchain_id && p.address === selectedOffChain.onchain_id) ||
          (p.holder === selectedOffChain.holder && p.account.name === selectedOffChain.name),
      ) ?? null
    )
  }, [demoOpenMode, selectedOffChain, onChainParcels])
  // Single-ring previews/timelines use the largest polygon part; multi-part
  // geometry still renders every part on the maps and metrics use all parts.
  const selectedOffRing = useMemo(() => {
    if (!selectedOffRecord) return null
    return largestAreaPart(parseAreaParts(selectedOffRecord.geometry))?.outer ?? null
  }, [selectedOffRecord])

  const selectedOffRecordId = selectedOffRecord?.id ?? null

  // Live spatial anchors for the selected on-chain parcel (RFC-013 geometry
  // versions from the indexer mirror). Demo mode uses the labelled fixture.
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (demoMode || demoOpenMode || !selectedParcel) {
        setLiveAnchoredVersions([])
        return
      }
      listAssetsByParcel(selectedParcel.address)
        .then(async (assets) => {
          const first = assets[0]
          if (!first) return [] as AnchoredVersion[]
          const rows = await listGeometryVersions(first.pubkey)
          return rows.map((row) => anchoredVersionFromMirror(row))
        })
        .then((versions) => {
          if (!cancelled) setLiveAnchoredVersions(versions)
        })
        .catch(() => {
          if (!cancelled) setLiveAnchoredVersions([])
        })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [demoMode, demoOpenMode, selectedParcel])

  const selectedVerificationSummary = useMemo<ParcelVerificationSummary | null>(() => {
    if (selectedOffRecord && summaries[selectedOffRecord.id]) {
      return summaries[selectedOffRecord.id]
    }
    if (selectedParcel && claimSummaries[selectedParcel.address]) {
      return claimSummaries[selectedParcel.address]
    }
    if (!selectedOffRecord && !selectedParcel) return null
    // No claim/evidence anchored for this parcel yet: honest estimated state.
    return makeSummary(
      deriveVerificationState({ claim: { submittedBy: '' } }),
      {
        claimAddress: selectedParcel?.address ?? null,
        geometryVersion: null,
      },
    )
  }, [claimSummaries, selectedOffRecord, selectedParcel, summaries])

  // Anchored geometry versions for the 4D slider. Demo mode uses explicit
  // fixture anchors; live mode uses anchored GeometryVersion mirror rows only.
  const selectedRingForTimeline = selectedOffRing
  const timelineVersions = useMemo<AnchoredVersion[]>(() => {
    if (demoOpenMode) return []
    if (demoMode) {
      const first = DEMO_ANCHORED_VERSIONS[0]
      const second = DEMO_ANCHORED_VERSIONS[1]
      const base = selectedOffRecordId === DEMO_PILOT_PARCEL_ID
        ? DEMO_ANCHORED_VERSIONS
        : [
            first,
            {
              ...second,
              ring: selectedRingForTimeline ?? second.ring,
            },
          ]
      return base
    }
    return liveAnchoredVersions
  }, [demoMode, demoOpenMode, liveAnchoredVersions, selectedOffRecordId, selectedRingForTimeline])

  const timelineStopsList = useMemo<TimelineStop[]>(
    () =>
      timelineVersions.length > 0
        ? timelineStops(timelineVersions, {
            currentState: selectedVerificationSummary?.state,
          })
        : [],
    [selectedVerificationSummary?.state, timelineVersions],
  )

  const clampedTimelineIndex = Math.max(
    0,
    Math.min(timelineIndex, timelineStopsList.length - 1),
  )
  const timelineActive = timelineOpen && timelineStopsList.length > 0
  const timeGeometry = useMemo<TimeGeometryOverlay | null>(() => {
    if (!timelineActive) return null
    const stopGeom = geometryAtStop(timelineStopsList, clampedTimelineIndex)
    if (!stopGeom) return null
    return {
      ring: stopGeom.ring,
      state: stopGeom.state,
      label: `Anchored geometry v${stopGeom.version}`,
    }
  }, [clampedTimelineIndex, timelineActive, timelineStopsList])

  const selectedClaimAddress = selectedVerificationSummary?.claimAddress ?? null
  const proofLink = selectedClaimAddress
    ? `${window.location.origin}${import.meta.env.BASE_URL}parcel/${encodeURIComponent(selectedClaimAddress)}`
    : window.location.href

  const captureProofSnapshot = useCallback(async (share = false) => {
    if (!selectedOffRecord && !selectedParcel) return
    const parcelName =
      selectedOffRecord?.name ?? selectedParcel?.account.name ?? 'Unnamed parcel'
    const parcelId = selectedOffRecord?.id ?? selectedParcel?.address ?? 'parcel'
    const state = selectedVerificationSummary?.state ?? 'estimated'
    if (share) setShareBusy(true)
    else setSnapshotBusy(true)
    try {
      const frame = await (globeSnapshotRef.current?.captureFrame() ?? Promise.resolve(null))
      const capturedAt = Math.floor(Date.now() / 1000)
      const model = buildProofCardModel({
        parcelName,
        parcelId,
        state,
        quorum: selectedVerificationSummary
          ? `${selectedVerificationSummary.attestationCount}/${selectedVerificationSummary.requiredApprovals}`
          : '—',
        evidenceCount: selectedVerificationSummary?.evidenceCount ?? 0,
        geometryVersion: selectedVerificationSummary?.geometryVersion,
        accuracyClass: selectedVerificationSummary?.accuracyClass,
        network: demoMode
          ? 'Demo mode · local fixture'
          : demoOpenMode
            ? 'Open-data observation · not Terra-verified'
            : 'Solana devnet',
        capturedAt,
        link: proofLink,
      })
      const blob = await proofCardBlob(model, {
        frame,
        ring: selectedOffRing,
      })
      const filename = proofCardFilename(parcelId, capturedAt)
      if (share) {
        const outcome = await shareProofCard(blob, filename, proofCardText(model), proofLink)
        setExportNote(
          outcome === 'shared'
            ? 'Proof snapshot shared.'
            : outcome === 'cancelled'
              ? 'Share cancelled.'
              : frame
                ? 'Proof snapshot downloaded (live frame).'
                : 'Proof snapshot downloaded (vector fallback).',
        )
      } else {
        downloadBlob(blob, filename)
        setExportNote(
          frame
            ? 'Proof snapshot downloaded (live frame).'
            : 'Proof snapshot downloaded (vector fallback — canvas unavailable or tainted).',
        )
      }
    } catch (error) {
      setExportNote(error instanceof Error ? error.message : String(error))
    } finally {
      setSnapshotBusy(false)
      setShareBusy(false)
    }
  }, [
    demoMode,
    demoOpenMode,
    proofLink,
    selectedOffRecord,
    selectedOffRing,
    selectedParcel,
    selectedVerificationSummary,
  ])

  const navigationTarget = useMemo(() => {
    if (selectedOffRecord) {
      const centroid = areaPartsCentroid(parseAreaParts(selectedOffRecord.geometry))
      if (centroid) return { longitude: centroid[0], latitude: centroid[1] }
    }
    if (selectedOffRing && selectedOffRing.length >= 3) {
      const [longitude, latitude] = polygonCentroid(selectedOffRing)
      return { longitude, latitude }
    }
    if (selectedBuilding) {
      const ring = buildingRing(selectedBuilding)
      if (ring && ring.length >= 3) {
        const [longitude, latitude] = polygonCentroid(ring)
        return { longitude, latitude }
      }
    }
    return null
  }, [selectedOffRecord, selectedOffRing, selectedBuilding])

  const focusParcel = useCallback((parcel: OffChainParcel) => {
    const nextFocus = parcelFocus(parcel)
    if (nextFocus) setFocus(nextFocus)
  }, [])

  const onSelectParcel = useCallback(
    (p: OnChainParcelItem) => {
      selectParcel(p)
      setSelectedBuilding(null)
      setRepr(null)
      changeSidenavOpen(true)
      const offChain = modeParcels.find(
        (parcel) => parcel.holder === p.holder && parcel.name === p.account.name,
      )
      if (offChain) focusParcel(offChain)
    },
    [changeSidenavOpen, focusParcel, modeParcels, selectParcel],
  )

  const onSelectOffChain = useCallback(
    (parcel: OffChainParcel) => {
      selectOffChain(parcel)
      setSelectedBuilding(null)
      setRepr(null)
      setTab('browse')
      changeSidenavOpen(true)
      focusParcel(parcel)
    },
    [changeSidenavOpen, focusParcel, selectOffChain],
  )

  const onParcelClick = useCallback(
    (id: string) => {
      const off = modeParcels.find((p) => p.id === id)
      if (!off) return
      // Link the off-chain geometry record to its on-chain ownership by
      // matching on holder + name (both are written at registration time).
      const onchain = demoOpenMode
        ? undefined
        : useAppStore
            .getState()
            .parcels.find((p) => p.holder === off.holder && p.account.name === off.name)
      if (onchain) selectParcel(onchain)
      else selectOffChain(off)
      setSelectedBuilding(null)
      setRepr(null)
      setTab('browse')
      changeSidenavOpen(true)
      if (!onchain) focusParcel(off)
    },
    [changeSidenavOpen, demoOpenMode, focusParcel, modeParcels, selectParcel, selectOffChain],
  )

  const onBuildingClick = useCallback(
    (osmId: number) => {
      const found = modeBuildings.find((b) => b.osm_id === osmId)
      if (!found) return
      selectParcel(null)
      selectOffChain(null)
      setRepr(null)
      setSelectedBuilding(found)
      setTab('browse')
      changeSidenavOpen(true)
      const ring = buildingRing(found)
      if (ring) {
        const [longitude, latitude] = polygonCentroid(ring)
        const closeUpHeight = found.height_m && found.height_m > 0
          ? Math.max(120, found.height_m * 5)
          : 900
        setFocus({ longitude, latitude, height: closeUpHeight, duration: 0.8 })
      }
    },
    [changeSidenavOpen, modeBuildings, selectOffChain, selectParcel],
  )

  const onOpenAssociatedParcel = useCallback(
    (buildingId: number | string) => {
      const link = useAppStore
        .getState()
        .openDataLinks.find(
          (l) => String(l.buildingId) === String(buildingId) && l.confidence !== 'unassigned',
        )
      const parcel = modeParcels.find((p) => p.id === link?.parcelId)
      if (!parcel) return
      selectOffChain(parcel)
      setSelectedBuilding(null)
      setTab('browse')
      changeSidenavOpen(true)
      focusParcel(parcel)
    },
    [changeSidenavOpen, focusParcel, modeParcels, selectOffChain],
  )

  const openRepresentation = useCallback(
    (title: string, ring: LonLat[], source: 'parcel' | 'building') => {
      if (ring.length < 3) return
      setRepr({ title, ring, source })
      setSelectedBuilding(null)
      setTab('browse')
      changeSidenavOpen(true)
    },
    [changeSidenavOpen],
  )

  const toggleParcelDraw = useCallback(() => {
    if (drawKind === 'parcel' && drawing) {
      setDrawing(false)
      return
    }
    if (drawKind === 'parcel' && drawVertices.length > 0) {
      // Resume placing corners on the existing draft instead of discarding it.
      setDrawing(true)
      return
    }
    setDrawKind('parcel')
    setDrawVertices([])
    setDrawing(true)
  }, [drawing, drawKind, drawVertices.length])

  const toggleRoadDraw = useCallback(() => {
    if (drawing && drawKind === 'road') {
      setDrawing(false)
      return
    }
    setDrawKind('road')
    setDrawVertices([])
    setDrawing(true)
    setTab('plan')
  }, [drawing, drawKind])

  const viewBuilding3D = useCallback(() => {
    if (!selectedBuilding) return
    const ring = buildingRing(selectedBuilding)
    if (!ring) return
    openRepresentation(
      selectedBuilding.name ?? `Building ${selectedBuilding.osm_id}`,
      ring,
      'building',
    )
  }, [openRepresentation, selectedBuilding])

  const viewSelectedOff3D = useCallback(() => {
    if (!selectedOffRecord || !selectedOffRing) return
    openRepresentation(selectedOffRecord.name, selectedOffRing, 'parcel')
  }, [openRepresentation, selectedOffRecord, selectedOffRing])

  // Close observation commands: fly the camera to a frontal or street-level
  // position over the given geometry's centroid (parcels and buildings alike).
  const sendCloseView = useCallback(
    (kind: 'front' | 'street', longitude: number, latitude: number) => {
      setViewMode('3d')
      setViewCommand({ kind, longitude, latitude, nonce: Date.now() })
    },
    [],
  )

  const frontViewOf = useCallback(
    (parcel: OffChainParcel) => {
      const target = parcelFocus(parcel)
      if (target) sendCloseView('front', target.longitude, target.latitude)
    },
    [sendCloseView],
  )

  const streetViewOf = useCallback(
    (parcel: OffChainParcel) => {
      const target = parcelFocus(parcel)
      if (target) sendCloseView('street', target.longitude, target.latitude)
    },
    [sendCloseView],
  )

  // Close frontal / street-level observation of the selected building.
  const viewBuildingClose = useCallback(
    (kind: 'front' | 'street') => {
      if (!selectedBuilding) return
      const ring = buildingRing(selectedBuilding)
      if (!ring) return
      const [longitude, latitude] = polygonCentroid(ring)
      sendCloseView(kind, longitude, latitude)
    },
    [selectedBuilding, sendCloseView],
  )

  // Deep link: /atlas?parcel=<id|name|holder|address> selects and frames the land.
  const [searchParams] = useSearchParams()
  const deepLinkParcel = searchParams.get('parcel')
  const deepLinkDone = useRef(false)
  /* eslint-disable react-hooks/set-state-in-effect -- URL query is an external system; syncing it into view state */
  useEffect(() => {
    if (deepLinkDone.current || !deepLinkParcel || modeParcels.length === 0) return
    deepLinkDone.current = true
    const query = deepLinkParcel.toLowerCase()
    const off = modeParcels.find(
      (p) =>
        p.id === deepLinkParcel ||
        p.name.toLowerCase() === query ||
        p.holder.toLowerCase() === query,
    )
    if (off) {
      selectOffChain(off)
      setTab('browse')
      changeSidenavOpen(
        typeof window.matchMedia === 'function'
          ? window.matchMedia('(min-width: 861px)').matches
          : true,
      )
      const nextFocus = parcelFocus(off)
      if (nextFocus) setFocus(nextFocus)
      return
    }
    const onchain = useAppStore
      .getState()
      .parcels.find(
        (p) =>
          p.address === deepLinkParcel ||
          p.holder.toLowerCase() === query ||
          p.account.name.toLowerCase() === query,
      )
    if (onchain) {
      selectParcel(onchain)
      setTab('browse')
      changeSidenavOpen(true)
      const linked = modeParcels.find(
        (p) => p.holder === onchain.holder && p.name === onchain.account.name,
      )
      const nextFocus = linked ? parcelFocus(linked) : null
      if (nextFocus) setFocus(nextFocus)
    }
  }, [changeSidenavOpen, deepLinkParcel, modeParcels, selectOffChain, selectParcel])
  /* eslint-enable react-hooks/set-state-in-effect */

  const shareTarget = useMemo(() => {
    if (selectedOffChain) return { id: selectedOffChain.id, name: selectedOffChain.name }
    if (selectedSummary?.off) return { id: selectedSummary.off.id, name: selectedSummary.off.name }
    if (selectedParcel) return { id: selectedParcel.address, name: selectedParcel.account.name }
    return null
  }, [selectedOffChain, selectedSummary, selectedParcel])

  const [shareCopied, setShareCopied] = useState(false)
  const shareLand = useCallback(() => {
    const cam = lastCamRef.current
    const base = `${window.location.origin}${import.meta.env.BASE_URL}atlas`
    const baseSearch = window.location.search.replace(/^\?/, '')
    let qs = patchAtlasSearch(baseSearch, {
      mode: dataMode,
      lod,
      ...(shareTarget ? { parcel: shareTarget.id } : { camera: [cam.longitude, cam.latitude, cam.height] }),
      ...(lite ? { lite: true } : {}),
    })
    if (shareTarget) {
      // Shareable links also carry the camera and LOD so the view restores.
      qs = patchAtlasSearch(qs, { camera: [cam.longitude, cam.latitude, cam.height] })
    }
    const url = qs ? `${base}?${qs}` : base
    const confirm = () => {
      setShareCopied(true)
      window.setTimeout(() => setShareCopied(false), 2000)
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(confirm).catch(confirm)
    } else {
      confirm()
    }
  }, [dataMode, lite, lod, shareTarget])

  /** Cull scene-graph nodes to those visible in the current camera frustum
   * (Chapter 13 §13.6: frustum + occlusion + range culling, SSE-based LOD).
   * Computed in an effect so refs are read outside render. */
  const [culledNodes, setCulledNodes] = useState<SceneNodeRow[]>([])
  useEffect(() => {
    const cam = lastCamRef.current
    const camera: Camera = {
      lon: cam.longitude,
      lat: cam.latitude,
      heightM: cam.height,
      headingDeg: 0,
      pitchDeg: -45,
      rollDeg: 0,
      viewportFovDeg: 60,
    }
    const viewport: Viewport = {
      widthPx: window.innerWidth,
      heightPx: window.innerHeight,
      fovDeg: 60,
    }
    const nodes = sceneGraph?.nodes ?? []
    const results = selectVisible(
      nodes
        .map((n) => ({ componentId: n.object_id, bounds: nodeBounds(n) }))
        .filter(
          (n): n is { componentId: string; bounds: Bounds } =>
            n.bounds != null,
        ),
      camera,
      viewport,
    )
    const visibleIds = new Set(results.filter((r) => r.visible).map((r) => r.componentId))
    setCulledNodes(nodes.filter((n) => visibleIds.has(n.object_id)))
  }, [sceneGraph, camMoveTick])

  return (
    <div
      className={`globe-layout${lite ? ' is-lite' : ''}${reducedMotion ? ' is-reduced-motion' : ''}`}
      data-lite={lite ? 'true' : undefined}
      data-reduced-motion={reducedMotion ? 'true' : undefined}
    >
      {/* 3D globe (2D Leaflet fallback without WebGL) */}
      <main className="flex-1 relative flex flex-col">
        {webglStatus && (
          <div className="globe-notice">
            {t('atlasWebglNotice', { status: webglStatus })}
          </div>
        )}
        {dataMode !== 'live' && (
          <div className="dm-mode-badge">
            <span
              className={`dm-mode-badge-dot ${demoOpenMode ? 'bg-emerald-500' : 'bg-indigo-500'}`} aria-hidden="true"
            />
            <span className="dm-mode-badge-label">
              {demoOpenMode
                ? t('atlasModeOpenDataDemo')
                : t('atlasModeDemo')}
            </span>
            {demoOpenMode && openDataLoading && (
              <span className="dm-mode-badge-sub">fetching open data…</span>
            )}
          </div>
        )}
        <div
          className="globe-stage"
          onPointerDown={markUserCameraInteraction}
          onWheel={markUserCameraInteraction}
          onTouchStart={markUserCameraInteraction}
        >
        <Suspense
          fallback={
            <div className="map-boot" aria-busy="true">
              <Suspense fallback={null}>
                <LeafletMapPreview
                  offChainParcels={shownParcels}
                  roads={visibleRoads}
                  pois={visiblePois}
                  buildings={
                    visibleBuildings.length > 0
                      ? visibleBuildings
                      : demoMode
                        ? DEMO_BUILDINGS
                        : []
                  }
                  plannedRoads={plannedRoads}
                  drawing={false}
                  drawKind="parcel"
                  drawVertices={[]}
                  onDrawVertexAdd={() => {}}
                  onDrawFinish={() => {}}
                  onParcelClick={onParcelClick}
                  onBuildingClick={onBuildingClick}
                  focus={focus}
                  basemap={basemap}
                  resizeKey={mapResizeKey}
                  showLabels={showLabels}
                  imageryMaxLevel={TIER_SETTINGS[resolvedTier].imageryMaxLevel}
                />
              </Suspense>

          {buildingsFallback && visibleBuildings.length > 0 && (
            <div className="atlas-attribution">
              {YAOUNDE_BUILDINGS_ATTRIBUTION}
            </div>
          )}
              <div className="map-boot-status" role="status" aria-live="polite">
                <span className="map-boot-stage">Loading 3D map engine…</span>
                <span className="map-boot-sub">Map preview shown · imagery and parcels stream when ready</span>
              </div>
            </div>
          }
        >
          <AtlasMap
            offChainParcels={shownParcels}
            roads={visibleRoads}
            pois={visiblePois}
            buildings={visibleBuildings}
            plannedRoads={plannedRoads}
            viewMode={viewMode}
            enableNavigation
            navOpen={navOpen}
            onNavClose={() => setNavOpen(false)}
            focus={focus}
            drawing={drawing}
            drawKind={drawKind}
            drawVertices={drawVertices}
            drawValidity={drawValidity}
            drawLabel={drawLabel}
            drawCentroid={drawCentroid}
            onDrawVertexAdd={onVertexAdd}
            onDrawVertexMove={onVertexMove}
            onDrawVertexInsert={onVertexInsert}
            onDrawFinish={finishDrawing}
            onParcelClick={onParcelClick}
            onBuildingClick={onBuildingClick}
            highlightParcelId={selectedOffRecord?.id ?? null}
            highlightBuildingId={selectedBuilding?.osm_id ?? null}
            navigationTarget={navigationTarget}
            onCameraMoved={onCameraMoved}
            onMapZoom={onMapZoom}
            showLabels={showLabels}
            basemap={basemap}
            demoMode={demoMode}
            resizeKey={mapResizeKey}
            onWebGLStatus={(status) => {
              setWebglStatus(status)
              if (status) setNavOpen(false)
            }}
            graphicsTier={resolvedTier}
            autoTier={tierPref === 'auto'}
            onFps={setFps}
            onTierCapped={onTierCapped}
            onTerrainStatus={setTerrainStatus}
            terrainMode={terrainMode}
            tilesetUrl={effectiveTilesetUrl}
            onTilesetStatus={(status, detail) => {
              setTiles3dStatus(status)
              setTiles3dDetail(detail ?? null)
            }}
            onTilesetPick={setTilesetPick}
            runtimeNodes={culledNodes}
            coverCells={coverCells}
            fetchedNodeIds={fetchedNodeIds}
            fetchedAssets={fetchedAssets}
            onFetchComponent={fetchComponent}
            viewCommand={viewCommand}
            verificationStates={verificationStates}
            timeGeometry={timeGeometry}
            snapshotRef={globeSnapshotRef}
          />
        </Suspense>


        {buildingsFallback && visibleBuildings.length > 0 && (
          <div className="atlas-attribution" role="note">
            {YAOUNDE_BUILDINGS_ATTRIBUTION}
          </div>
        )}
        {demoOpenMode && attributionText && (
          <div className="atlas-attribution" role="note" title={t('openDataEvidenceFootnote')}>
            {attributionText}
          </div>
        )}
        {demoOpenMode && layers.tiles3d && (
          <div className="open-data-3dtiles-overlay" role="status">
            <div className="font-semibold text-[11px] flex items-center gap-1">
              <Box size={12} /> {t('layerTiles3d')}
            </div>
            <div className="text-[10px] mt-0.5">
              {!bagCoverage.covered
                ? t('openDataTiles3dOutsideNl')
                : tiles3dStatus === 'loading'
                  ? t('openDataTiles3dLoading')
                  : tiles3dStatus === 'loaded'
                    ? t('openDataTiles3dLoaded')
                    : tiles3dStatus === 'error'
                      ? `${t('openDataTiles3dError')}${tiles3dDetail ? `: ${tiles3dDetail}` : ''}`
                      : t('openDataTiles3dIdle')}
            </div>
            {tilesetPick && (
              <div className="mt-1 border-t border-slate-200 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold">{t('openDataTiles3dPickTitle')}</span>
                  <button
                    type="button"
                    className="btn btn-ghost px-1 py-0 text-[10px]"
                    onClick={() => setTilesetPick(null)}
                    aria-label={t('openDataTiles3dClose')}
                  >
                    ✕
                  </button>
                </div>
                <p className="text-[9px] text-amber-800 mt-0.5">{t('openDataTiles3dNoFabrication')}</p>
                {Object.keys(tilesetPick.properties).length === 0 ? (
                  <p className="text-[9px] text-muted">{t('openDataTiles3dPickEmpty')}</p>
                ) : (
                  <dl className="mt-1 max-h-36 overflow-y-auto text-[9px]">
                    {Object.entries(tilesetPick.properties).map(([key, value]) => (
                      <div key={key} className="flex justify-between gap-2 border-b border-slate-100 py-0.5">
                        <dt className="font-mono text-muted break-all">{key}</dt>
                        <dd className="font-mono text-right break-all">{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            )}
            <div className="text-[9px] text-muted mt-1">{bagAttributionLine()}</div>
          </div>
        )}

        {timelineActive && (
          <Timeline4D
            className="atlas-timeline"
            stops={timelineStopsList}
            value={clampedTimelineIndex}
            onChange={setTimelineIndex}
            onExit={() => setTimelineOpen(false)}
            demo={demoMode}
          />
        )}

        {exportNote && (
          <div className="atlas-export-note" role="status">{exportNote}</div>
        )}

        <nav className="atlas-rail" aria-label={t('mapControlsTitle')}>
          <button
            type="button"
            className={sidenavOpen ? 'active' : ''}
            aria-pressed={sidenavOpen}
            onClick={() => changeSidenavOpen(!sidenavOpen)}
            title={t('mapControlsTitle')}
          >
            <Layers size={18} />
            <span>{t('mapControlsTitle')}</span>
          </button>
          {viewMode === '3d' && !webglStatus && (
            <button
              type="button"
              className={navOpen ? 'active' : ''}
              aria-pressed={navOpen}
              aria-label={t('navAriaLabel')}
              onClick={() => setNavOpen((open) => !open)}
              title={navOpen ? t('navHudHide') : t('navHudShow')}
            >
              <Move3d size={17} />
              <span>{navOpen ? t('navHudHide') : t('navHudShow')}</span>
            </button>
          )}
          <NavLink to="/stories" className="atlas-rail-link" title={t('stories')}>
            <BookOpen size={17} />
            <span>{t('stories')}</span>
          </NavLink>
          <button
            type="button"
            className={drawing && drawKind === 'parcel' ? 'active' : ''}
            aria-pressed={drawing && drawKind === 'parcel'}
            onClick={toggleParcelDraw}
            title={t('tabRegister')}
          >
            <Pentagon size={17} />
            <span>{t('tabRegister')}</span>
          </button>
          <button
            type="button"
            className={drawing && drawKind === 'measure' ? 'active' : ''}
            aria-pressed={drawing && drawKind === 'measure'}
            onClick={toggleMeasure}
            title={t('measureAction')}
          >
            <Ruler size={17} />
            <span>{t('measureAction')}</span>
          </button>
          {timelineStopsList.length > 0 && (
            <button
              type="button"
              className={timelineActive ? 'active' : ''}
              aria-pressed={timelineActive}
              onClick={() => {
                setTimelineOpen((open) => !open)
                setTimelineIndex(timelineStopsList.length - 1)
              }}
              title="4D anchored geometry-version timeline"
            >
              <Clock size={17} />
              <span>4D</span>
            </button>
          )}
          {(selectedOffRecord || selectedParcel) && (
            <button
              type="button"
              onClick={() => void captureProofSnapshot(false)}
              disabled={snapshotBusy}
              title="Capture proof snapshot PNG"
            >
              <CameraIcon size={17} />
              <span>{snapshotBusy ? 'Capturing…' : 'Snapshot'}</span>
            </button>
          )}
          <button type="button" onClick={shareLand} title={t('shareThisLand')}>
            <Share2 size={17} />
            <span>{shareCopied ? t('linkCopied') : t('shareThisLand')}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            title={fullscreen ? t('exitFullscreen') : t('enterFullscreen')}
          >
            {fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            <span>{fullscreen ? t('exitFullscreen') : t('enterFullscreen')}</span>
          </button>
        </nav>

        <div className="atlas-basemap-switch" role="group" aria-label={t('basemapSectionTitle')}>
          {([
            ['imagery', 'basemapSatellite', Satellite],
            ['osm', 'basemapStreets', MapIcon],
            ['terrain', 'basemapTerrain', Mountain],
          ] as const).map(([style, labelKey, Icon]) => (
            <button
              key={style}
              type="button"
              className={basemap === style ? 'active' : ''}
              aria-pressed={basemap === style}
              onClick={() => setBasemap(style)}
              title={t(labelKey)}
            >
              <Icon size={14} />
              <span>{t(labelKey)}</span>
            </button>
          ))}
        </div>

        <div className="atlas-statusbar">
          <button
            type="button"
            className={`atlas-lite-toggle${lite ? ' active' : ''}`}
            aria-pressed={lite}
            onClick={() => {
              const next = !lite
              setLite(next)
              if (next) {
                setViewMode('2d')
              }
              const qs = patchAtlasSearch(window.location.search.replace(/^\?/, ''), { lite: next })
              window.history.replaceState(
                null,
                '',
                `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`,
              )
            }}
            title="Lite mode: low graphics tier, 2D map, reduced allocations"
          >
            Lite: {lite ? 'on' : 'off'}
          </button>
          <span>
            {cameraReadout.latitude.toFixed(coordPrecision(cameraReadout.height))}°,{' '}
            {cameraReadout.longitude.toFixed(coordPrecision(cameraReadout.height))}°
          </span>
          <span>{formatHeight(cameraReadout.height)}</span>
          <span>{t('zoomDetail')} {lod}</span>
          {terrainStatus !== 'flat' && (
            <span
              className={`terrain-badge terrain-${terrainStatus}`}
              title={
                terrainStatus === 'loading'
                  ? t('terrainBadgeLoading')
                  : `${TERRAIN_METADATA[terrainStatus].source} · ${TERRAIN_METADATA[terrainStatus].notes}`
              }
            >
              {terrainStatus === 'loading'
                ? t('terrainBadgeLoading')
                : terrainStatus === 'pilot'
                  ? t('terrainBadgePilot')
                  : terrainStatus === 'ion'
                    ? t('terrainBadgeIon')
                    : t('terrainBadgeRelief')}
            </span>
          )}
        </div>

        <div className="explore-heading">
          <span className="explore-kicker"><span className="live-dot" /> {t('atlasKicker')}</span>
          <h1>{t('atlasTitle')}</h1>
          <p>{t('atlasSubtitle')}</p>
        </div>

        {/* Transient measure readout — search, camera commands, layers and the
            zoom ladder all live in the single sidebar (AtlasControlsPanel). */}
        {drawKind === 'measure' && drawVertices.length >= 1 && (
            <div className="measure-bar">
              <Ruler size={12} className="text-muted" />
              <span>
                {t('labelLength')} <b>{measureLenM >= 1000 ? `${(measureLenM / 1000).toFixed(2)} km` : `${measureLenM.toFixed(1)} m`}</b>
                {' · '}
                {t('labelPoints')} <b>{drawVertices.length}</b>
              </span>
              <button
                className="btn btn-ghost px-1.5 py-0.5 text-[11px]"
                onClick={() => setDrawVertices([])}
                disabled={drawVertices.length === 0}
              >
                {t('clearAction')}
              </button>
            </div>
          )}

        {hudNotice && (
          <div className="hud-notice" role="status">
            {hudNotice}
          </div>
        )}

        <div className={`map-controls${sidenavOpen ? ' is-shifted' : ''}${navOpen ? ' is-nav-open' : ''}`}>
          <button
            className="map-icon-button"
            onClick={() => runViewCommand('north')}
            title={t('northUpTitle')}
            aria-label={t('northUpTitle')}
          >
            <Compass size={17} />
          </button>
          {!sidenavOpen && (
            <button
              className="map-icon-button"
              onClick={() => changeSidenavOpen(true)}
              title={t('showLandProperties')}
              aria-label={t('showLandProperties')}
            >
              <PanelRightOpen size={16} />
            </button>
          )}
          <div className="map-zoom-group">
            <button
              className="map-icon-button"
              onClick={() => zoomStep(0.5)}
              title={t('zoomIn')}
              aria-label={t('zoomIn')}
            >
              <Plus size={16} />
            </button>
            <button
              className="map-icon-button"
              onClick={() => zoomStep(2)}
              title={t('zoomOut')}
              aria-label={t('zoomOut')}
            >
              <Minus size={16} />
            </button>
          </div>
          <div className="map-mode-switch" role="group" aria-label={t('mapView')}>
            <button
              className={viewMode === '2d' ? 'active' : ''}
              onClick={() => switchViewMode('2d')}
              aria-pressed={viewMode === '2d'}
            >
              <MapIcon size={14} /> 2D
            </button>
            <button
              className={viewMode === '3d' ? 'active' : ''}
              onClick={() => switchViewMode('3d')}
              aria-pressed={viewMode === '3d'}
              title={webglStatus ? t('threeDGlobeView') + ' (lightweight fallback)' : t('threeDGlobeView')}
            >
              <Box size={14} /> 3D
            </button>
          </div>
          <button
            className="map-icon-button"
            onClick={() => {
              hasUserCameraInteractedRef.current = true
              setFocus({ ...DEFAULT_FOCUS, duration: 0.9 })
            }}
            title={t('returnPilotArea')}
            aria-label={t('returnPilotArea')}
          >
            <LocateFixed size={16} />
          </button>
        </div>
        </div>
      </main>

      {/* Sidebar */}
      <Sidenav
        open={sidenavOpen}
        mode={sidenavMode}
        onClose={closeSidenav}
        label={t('landProperties')}
        className="globe-side"
      >
        <div className="land-panel-heading">
          <div>
            <span className="panel-eyebrow">{t('yourPortfolio')}</span>
            <h2>{t('ownedLandAssets')}</h2>
          </div>
          <div className="sidenav-tools">
            <span className="asset-count">{modeParcels.length}</span>
            <div className="sidenav-mode" role="group" aria-label={t('sidebarMode')}>
              <button
                className={sidenavMode === 'side' ? 'active' : ''}
                onClick={() => changeSidenavMode('side')}
                aria-pressed={sidenavMode === 'side'}
                title={t('dockedSidebar')}
                aria-label={t('dockedSidebar')}
              >
                <PanelRight size={13} />
              </button>
              <button
                className={sidenavMode === 'over' ? 'active' : ''}
                onClick={() => changeSidenavMode('over')}
                aria-pressed={sidenavMode === 'over'}
                title={t('floatingSidebar')}
                aria-label={t('floatingSidebar')}
              >
                <PictureInPicture2 size={13} />
              </button>
            </div>
            <button
              className="sidenav-reduce"
              onClick={closeSidenav}
              title={t('minimizeSidebar')}
              aria-label={t('minimizeSidebar')}
            >
              <PanelRightClose size={15} />
            </button>
          </div>
        </div>
        {shareTarget && (
          <button className="atlas-share" onClick={shareLand} title={t('copyLinkTo', { name: shareTarget.name })}>
            <Share2 size={13} />
            {shareCopied ? t('linkCopied') : t('shareThisLand')}
          </button>
        )}
        <AtlasControlsPanel
          onFlyTo={pickSearch}
          onGotoCoordinates={gotoCoordinates}
          onCommand={runViewCommand}
          onToggleMeasure={toggleMeasure}
          measuring={drawKind === 'measure' && drawing}
          layers={layers}
          onToggleLayer={toggleLayer}
          basemap={basemap}
          onBasemap={setBasemap}
          tierPref={tierPref}
          onTierPref={changeTierPref}
          fps={fps}
          lod={lod}
          onJumpLod={jumpToLod}
          viewMode={viewMode}
          terrainMode={terrainMode}
          onTerrainMode={setTerrainMode}
          tiles3dStatus={tiles3dStatus}
          tiles3dCovered={demoOpenMode && bagCoverage.covered}
          tiles3dDetail={tiles3dStatus === 'error' ? tiles3dDetail : null}
          onShowcase3dTiles={demoOpenMode ? showAmsterdam3d : undefined}
          tiles3dAttribution={layers.tiles3d ? bagAttributionLine() : undefined}
        />
        <div className="flex border-b panel-tabs">
          {(demoOpenMode
            ? (['register', 'browse', 'plan'] as const)
            : (['register', 'browse', 'plan', 'media', 'scene'] as const)
          ).map((tabId) => (
            <button
              key={tabId}
              className={`flex-1 py-2 text-[13px] font-medium capitalize hover:bg-bg ${
                tab === tabId ? 'border-b-2 border-emerald-500' : 'text-muted'
              }`}
              onClick={() => setTab(tabId)}
              aria-pressed={tab === tabId}
            >
              {tabId === 'register'
                ? t('tabRegister')
                : tabId === 'browse'
                  ? t('tabBrowse')
                  : tabId === 'plan'
                    ? t('tabPlan')
                    : tabId === 'scene'
                      ? t('sceneTab')
                      : t('mediaGallery')}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto">
          {tab === 'register' ? (
            <RegisterParcelPanel
              drawing={drawing}
              drawVertices={drawVertices}
              validation={drawValidation}
              areaM2={drawAreaM2}
              centroid={drawCentroid}
              onToggleDrawing={toggleParcelDraw}
              onClearDrawing={() => setDrawVertices([])}
              onUndoVertex={onVertexUndo}
              onRemoveVertex={onVertexRemove}
              onFinishDrawing={finishDrawing}
              snapGeom={snapGeom}
              snapGrid={snapGrid}
              onToggleSnap={onToggleSnap}
            />
          ) : tab === 'plan' ? (
            <PlanRoadPanel
              drawing={drawing}
              drawKind={drawKind}
              drawVertices={drawVertices}
              plannedRoads={plannedRoads}
              onToggleDrawing={toggleRoadDraw}
              onClearDrawing={() => setDrawVertices([])}
              onUndoVertex={onVertexUndo}
              onFinishDrawing={finishDrawing}
              onRemoveRoad={(id) =>
                setPlannedRoads((prev) => prev.filter((road) => road.id !== id))
              }
              snapGeom={snapGeom}
              snapGrid={snapGrid}
              onToggleSnap={onToggleSnap}
            />
          ) : tab === 'media' ? (
            demoOpenMode ? (
              <div className="p-3 text-[12px] text-muted">{t('openDataMediaUnavailable')}</div>
            ) : (
              <MediaPanel
                parcelId={selectedParcel?.address ?? selectedOffChain?.id ?? null}
              />
            )
          ) : tab === 'scene' ? (
            demoOpenMode ? (
              <div className="p-3 text-[12px] text-muted">{t('openDataSceneUnavailable')}</div>
            ) : (
            /* Distributed runtime scene resolver (REQ-027 / REQ-028) */
            <div className="atlas-scene">
              <div className="atlas-scene-head">
                <span className="runtime-label">{t('runtimeSceneLabel')}</span>
                {currentManifest ? (
                  <>
                    <span className="runtime-manifest-badge">
                      {currentManifest.region_name} v{currentManifest.version}
                    </span>
                    <span className="runtime-region">{currentRegion}</span>
                    <div className="runtime-summary">
                      <span className="runtime-summary-chip">
                        {sceneSummary.total} {t('sceneNodesLabelShort', {
                          n: sceneSummary.total,
                        })}
                      </span>
                      <span className="runtime-summary-chip">
                        {sceneSummary.fetched} fetched
                      </span>
                      <span className="runtime-summary-chip runtime-summary-chip-signed">
                        {sceneSummary.signed} signed
                      </span>
                      {sceneSummary.total > 0 &&
                        sceneSummary.fetched < sceneSummary.total && (
                          <button
                            className="btn btn-ghost px-2 py-1 text-[10px]"
                            onClick={fetchAll}
                            disabled={fetchingAll || sceneResolving}
                            title={t('fetchAllTitle')}
                          >
                            {fetchingAll ? '…' : t('fetchAllAction')}
                          </button>
                        )}
                    </div>
                    <button
                      className="btn btn-ghost px-2 py-1 text-[10px]"
                      onClick={() => setCurrentManifest(null)}
                      title={t('clearSceneTitle')}
                    >
                      ✕
                    </button>
                  </>
                ) : (
                  <button
                    className="btn btn-ghost px-2 py-1 text-[10px]"
                    onClick={createManifestForRegion}
                    title={t('createManifestTitle')}
                    disabled={sceneResolving || demoMode || demoOpenMode}
                  >
                    {t('createManifestAction')}
                  </button>
                )}
                {sceneResolving && <span className="runtime-dots">…</span>}
              </div>
              {sceneError && (
                <div className="runtime-error">
                  <span className="runtime-error-icon">⚠</span>
                  {sceneError}
                </div>
              )}
              {sceneGraph ? (
                <div className="runtime-nodes">
                  <span className="runtime-nodes-label">
                    {t('sceneNodesLabel', {
                      n: sceneGraph.nodes.length,
                      lod: sceneGraph.scene.lod_level,
                    })}
                  </span>
                  <div className="runtime-node-list">
                    {sceneGraph.nodes.map((node) => (
                      <div key={node.id} className="runtime-node-row">
                        <span className="runtime-node-id">
                          {node.object_id.slice(0, 12)}…
                        </span>
                        <span className="runtime-node-ver">
                          {node.component_version_id.slice(0, 8)}…
                        </span>
                        <span className={`runtime-node-state runtime-state-${node.loading_state}`}>
                          {node.loading_state}
                        </span>
                        <span
                          className="runtime-node-addr"
                          title={node.content_address ?? t('contentAddressLegacy')}
                        >
                          {node.content_address
                            ? `${t('contentAddressSigned')}: ${node.content_address.slice(0, 16)}…`
                            : t('contentAddressLegacy')}
                        </span>
                        <button
                          className="btn btn-ghost px-1.5 py-0.5 text-[10px]"
                          onClick={() => fetchComponent(node)}
                          disabled={
                            assetFetching === node.component_version_id ||
                            fetchingAll ||
                            node.loading_state !== 'pending'
                          }
                          title={t('fetchAssetTitle')}
                        >
                          {assetFetching === node.component_version_id ||
                          fetchingAll
                            ? '…'
                            : t('fetchAction')}
                        </button>
                      </div>
                    ))}
                  </div>
                  {fetchedAsset && (
                    <div className="runtime-fetched">
                      {t('assetFetchedLabel', {
                        id: fetchedAsset.componentId.slice(0, 12),
                        ver: fetchedAsset.componentVersion.slice(0, 8),
                        size: fetchedAsset.sizeBytes,
                      })}
                    </div>
                  )}
                </div>
              ) : (
                !sceneResolving && <p className="atlas-scene-empty">{t('sceneEmpty')}</p>
              )}
            </div>
            )
          ) : repr ? (
            <RepresentationPanel
              title={repr.title}
              ring={repr.ring}
              source={repr.source}
              onBack={() => setRepr(null)}
            />
          ) : selectedParcel ? (
            <>
              <div className="flex items-center justify-between px-3 pt-2">
                <span className="text-[12px] text-muted">{t('selectedParcel')}</span>
                <button
                  className="btn btn-ghost p-1"
                  onClick={() => {
                    selectParcel(null)
                    setTab('browse')
                  }}
                  title={t('close')}
                >
                  ✕
                </button>
              </div>
              {selectedVerificationSummary && (
                <div className="px-3 pb-2">
                  <VerificationSummaryCard
                    summary={selectedVerificationSummary}
                    parcelName={linkedOffParcel?.name ?? selectedParcel.account.name}
                    demoMode={demoMode}
                    openDataMode={demoOpenMode}
                    compact
                    onOpenEvidence={() => setEvidenceOpen(true)}
                    onSnapshot={() => void captureProofSnapshot(false)}
                    onShare={() => void captureProofSnapshot(true)}
                    snapshotBusy={snapshotBusy}
                    sharing={shareBusy}
                  />
                </div>
              )}
              <ParcelPanel
                address={selectedParcel.address}
                account={selectedParcel.account}
                holder={selectedParcel.holder}
                onView3D={viewSelectedOff3D ?? undefined}
                onFrontView={
                  linkedOffParcel ? () => frontViewOf(linkedOffParcel) : undefined
                }
                onStreetView={
                  linkedOffParcel ? () => streetViewOf(linkedOffParcel) : undefined
                }
              />
              {linkedOffParcel && (
                <div className="border-t">
                  <OffChainParcelPanel parcel={linkedOffParcel} />
                </div>
              )}
              <SpatialHistoryPanel
                parcelPubkey={selectedParcel.address}
                onOpenModel={(uri) =>
                  setTilesetOverride({ parcelId: selectedParcel.address, uri })
                }
              />
              <div className="px-3 pb-3">
                <button
                  type="button"
                  className="btn btn-secondary w-full justify-center"
                  onClick={() => setTab('media')}
                >
                  {t('openVerificationMedia')}
                </button>
              </div>
            </>
          ) : selectedOffChain ? (
            <>
              <div className="flex items-center justify-between px-3 pt-2">
                <span className="text-[12px] text-muted">{t('selectedMapParcel')}</span>
                <button
                  className="btn btn-ghost p-1"
                  onClick={() => selectOffChain(null)}
                  title={t('close')}
                >
                  ✕
                </button>
              </div>
              {selectedVerificationSummary && (
                <div className="px-3 pb-2">
                  <VerificationSummaryCard
                    summary={selectedVerificationSummary}
                    parcelName={selectedOffChain.name}
                    demoMode={demoMode}
                    openDataMode={demoOpenMode}
                    compact
                    onOpenEvidence={() => setEvidenceOpen(true)}
                    onSnapshot={() => void captureProofSnapshot(false)}
                    onShare={() => void captureProofSnapshot(true)}
                    snapshotBusy={snapshotBusy}
                    sharing={shareBusy}
                  />
                </div>
              )}
              {demoOpenMode ? (
                <>
                  <OpenDataParcelPanel
                    parcel={selectedOffChain}
                    onView3D={viewSelectedOff3D ?? undefined}
                    onFrontView={() => frontViewOf(selectedOffChain)}
                    onStreetView={() => streetViewOf(selectedOffChain)}
                    onSelectBuilding={(building) => onBuildingClick(building.osm_id)}
                  />
                  <div className="px-3 pb-3 text-[10px] text-muted">
                    {t('openDataReadOnlyNotice')}
                  </div>
                </>
              ) : (
                <>
                  <OffChainParcelPanel
                    parcel={selectedOffChain}
                    onView3D={viewSelectedOff3D ?? undefined}
                    onFrontView={
                      selectedOffChain ? () => frontViewOf(selectedOffChain) : undefined
                    }
                    onStreetView={
                      selectedOffChain ? () => streetViewOf(selectedOffChain) : undefined
                    }
                  />
                  {selectedOffChainOnchain && (
                    <div className="border-t">
                      <div className="px-3 pt-2 text-[11px] font-semibold text-muted">
                        {t('linkedOnchainRecord')}
                      </div>
                      <ParcelPanel
                        address={selectedOffChainOnchain.address}
                        account={selectedOffChainOnchain.account}
                        holder={selectedOffChainOnchain.holder}
                      />
                      <SpatialHistoryPanel
                        parcelPubkey={selectedOffChainOnchain.address}
                        onOpenModel={(uri) =>
                          setTilesetOverride({
                            parcelId: selectedOffChainOnchain.address,
                            uri,
                          })
                        }
                      />
                    </div>
                  )}
                  <div className="px-3 pb-3">
                    <button
                      type="button"
                      className="btn btn-secondary w-full justify-center"
                      onClick={() => setTab('media')}
                    >
                      {t('openVerificationMedia')}
                    </button>
                  </div>
                </>
              )}
            </>
          ) : selectedBuilding ? (
            <BuildingPanel
              footprint={selectedBuilding}
              onView3D={viewBuilding3D}
              onFrontView={() => viewBuildingClose('front')}
              onStreetView={() => viewBuildingClose('street')}
              onClose={() => setSelectedBuilding(null)}
              association={
                demoOpenMode
                  ? openDataLinks.find(
                      (l) => String(l.buildingId) === String(selectedBuilding.osm_id),
                    ) ?? null
                  : undefined
              }
              parcelName={
                demoOpenMode
                  ? modeParcels.find(
                      (p) =>
                        p.id ===
                        openDataLinks.find(
                          (l) => String(l.buildingId) === String(selectedBuilding.osm_id),
                        )?.parcelId,
                    )?.name ?? null
                  : null
              }
              onOpenParcel={
                demoOpenMode ? () => onOpenAssociatedParcel(selectedBuilding.osm_id) : undefined
              }
            />
          ) : (
            <>
              {demoOpenMode && openDataParcels.length > 0 && (
                <div className="px-3 pt-2 pb-1">
                  <div className="border rounded p-2 text-[11px] space-y-1 bg-amber-50/60 border-amber-200">
                    <div className="font-semibold flex items-center gap-1 text-amber-800">
                      <Eye size={12} /> {t('illustrativeLegalTitle')}
                    </div>
                    <p className="text-[10px] text-amber-700 leading-snug">
                      {t('illustrativeLegalFootnote')}
                    </p>
                    <div className="flex gap-2">
                      <span className="inline-block rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">{openDataRights.length} illustrative right(s)</span>
                      <span className="inline-block rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">{openDataParties.length} party(ies)</span>
                    </div>
                  </div>
                </div>
              )}
              {demoOpenMode && openDataError && (
                <div className="px-3 pt-2">
                  <div
                    className="rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900"
                    role="alert"
                  >
                    <div className="font-semibold mb-1">Open-data source issue</div>
                    <p className="text-[10px] leading-snug break-words mb-1.5">{openDataError}</p>
                    <button
                      type="button"
                      className="btn btn-secondary px-2 py-1 text-[10px]"
                      onClick={() => requestOpenDataForCamera()}
                    >
                      <RefreshCw size={11} /> {t('refresh')}
                    </button>
                  </div>
                </div>
              )}
              {demoOpenMode && (
                <div className="px-3 pt-2 text-[10px] text-muted">
                  {t('openDataReadOnlyNotice')}
                </div>
              )}
              {demoOpenMode && !openDataLoading && !openDataParcelSourceCovered && (
                <div className="px-3 pt-2">
                  <div className="rounded border border-amber-200 bg-amber-50/70 p-2 text-[10px] text-amber-900">
                    {t('openDataNoParcelSourceHint')}
                  </div>
                </div>
              )}
              {demoOpenMode && openDataEvents.length > 0 && (
                <div className="px-3 pt-1 pb-2 border-b border-slate-200">
                  <div className="font-semibold text-[10px] uppercase tracking-wide text-slate-500 mb-1">{t('openDataSourceActivity')}</div>
                  <ul className="space-y-1 text-[10px] text-slate-600">
                    {openDataEvents.slice(0, 6).map((ev) => (
                      <li key={`${ev.runId ?? 'run'}:${ev.seq}`} className="leading-snug">
                        <span className="font-mono text-[9px]">{ev.kind}</span>
                        {ev.source === 'simulated' && (
                          <span className="ml-1 text-amber-700">[{t('openDataActivitySimulated')}]</span>
                        )}
                        <div className="text-muted break-words">{ev.detail}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ParcelListPanel
                onSelect={onSelectParcel}
                onSelectOffChain={onSelectOffChain}
                buildings={modeBuildings}
                onSelectBuilding={(building) => onBuildingClick(building.osm_id)}
                selectedBuildingId={null}
                onRefreshOpenData={() => requestOpenDataForCamera()}
              />
              </>
          )}
        </div>

      </Sidenav>
      <EvidenceDrawer
        open={evidenceOpen}
        onClose={() => setEvidenceOpen(false)}
        claimAddress={
          selectedVerificationSummary?.claimAddress ??
          selectedParcel?.address ??
          null
        }
        demoMode={demoMode}
        openDataMode={demoOpenMode}
        title={
          selectedOffRecord?.name
            ? `Evidence · ${selectedOffRecord.name}`
            : selectedParcel?.account.name
              ? `Evidence · ${selectedParcel.account.name}`
              : undefined
        }
      />
    </div>
  )
}
