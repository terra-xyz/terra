import { lazy, Suspense, useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  CallbackProperty,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Cesium3DTileset,
  ClassificationType,
  Color,
  ConstantProperty,
  DistanceDisplayCondition,
  EllipsoidTerrainProvider,
  Entity,
  HeadingPitchRange,
  HeadingPitchRoll,
  HeightReference,
  ImageryLayer,
  Ion,
  Math as CesiumMath,
  Matrix4,
  Model,
  PerspectiveFrustum,
  PolygonHierarchy,
  PolylineDashMaterialProperty,
  SceneMode,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Transforms,
  CesiumWidget,
  defined,
} from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { DEFAULT_FOCUS } from '../../lib/constants'
import {
  parseGeoJSON,
  type OffChainParcel,
  type RoadRow,
  type PoiRow,
  type OsmBuildingFootprint,
  type VerificationState,
  VERIFICATION_STATE_COLORS,
} from '../../lib/api'
import {
  buildingRing,
  buildingRoofFaces,
  buildingVisual,
  roadStyle,
  type PlannedRoad,
} from '../../lib/atlasLayers'
import { geometryPartsHash, parseAreaParts, sanitizeRing, type LonLat } from '../../lib/geo'
import { extractTilesetMetadata } from '../../lib/openData/bagTiles'
import {
  clampPitch,
  frameForMode,
  movementStepMeters,
  normalizeDegrees,
  orbitDeltaFromDrag,
  panMetersFromDrag,
  presetHeadingPitch,
  shortestAngleDelta,
  type AxisId,
  type CameraSnapshot,
  type NavigationMode,
  type OrbitDirection,
  type PanDirection,
  type ViewPreset,
} from '../../lib/navigation'
import NavigationHud from './NavigationHud'
import { clampZoomHeight, zoomHeightByFactor } from '../../lib/lod'
import { FpsWatchdog, TIER_SETTINGS, type GraphicsTier } from '../../lib/perfTier'
import {
  resolveTerrain,
  type TerrainMode,
  type TerrainStatus,
} from '../../lib/cesiumTerrain'
import { polygonCentroid } from '../../lib/geo'
import { type FetchedAsset, type SceneNodeRow } from '../../lib/runtime'
import { type QuadCellRow, type QuadCoverRow } from '../../lib/runtime'
const LeafletMap = lazy(() => import('./LeafletMap'))
const ThreeAtlasFallback = lazy(() => import('./ThreeAtlasFallback'))
import { DEMO_BUILDINGS } from '../../lib/demoData'
import { assetUrl } from '../../lib/assets'
import { useLocale } from '../../lib/locale'
import {
  basemapProvider,
  removeEntitiesByIdPrefix,
  pickedIdOf,
  groundTargetFallback,
  viewCenterTarget,
  screenGroundTarget,
  setCameraHeight,
  enuBasisAt,
  cameraSpaceAxes,
  localPose,
  viewFromWorldAxis,
} from './globeHelpers'

// Ion stays off by default: world terrain and 3D tiles are an explicit,
// per-browser upgrade (the token lives in localStorage, never in this file).
Ion.defaultAccessToken = ''


export interface DrawVertex {
  lon: number
  lat: number
  /** Picked surface height in metres (terrain when available, else 0). */
  h?: number
}

export interface FocusTarget {
  longitude: number
  latitude: number
  height: number
  /** Camera fly duration in seconds (defaults to 1.2). */
  duration?: number
}

type DrawKind = 'parcel' | 'road' | 'measure'

/** One-shot camera commands driven from the page / sidebar / HUD. */
export interface ViewCommand {
  kind: 'reset' | 'tilt' | 'front' | 'street' | ViewPreset | 'zoom'
  longitude?: number
  latitude?: number
  /** Zoom commands: multiply current height by this factor... */
  factor?: number
  /** ...or move to this exact clamped height in metres. */
  height?: number
  /** Bumped per press so repeating the same command re-fires the effect. */
  nonce: number
}

export interface TimeGeometryOverlay {
  ring: LonLat[]
  state: VerificationState
  label?: string | null
}

export interface TerraGlobeHandle {
  /** Capture the current rendered frame synchronously from the Cesium
   *  postRender hook (never requests preserveDrawingBuffer). Resolves null
   *  when WebGL is unavailable, tainted by cross-origin imagery, or times out. */
  captureFrame: () => Promise<HTMLCanvasElement | null>
  getCanvas: () => HTMLCanvasElement | null
}

export interface TerraGlobeProps {
  offChainParcels: OffChainParcel[]
  roads: RoadRow[]
  pois: PoiRow[]
  buildings?: OsmBuildingFootprint[]
  plannedRoads?: PlannedRoad[]
  /** Map layer visibility toggles (from atlas store / LayersPanel). */
  layerParcels?: boolean
  layerRoads?: boolean
  layerPois?: boolean
  layerBuildings?: boolean
  drawing: boolean
  drawKind?: DrawKind
  drawVertices: DrawVertex[]
  onDrawVertexAdd: (v: DrawVertex) => void
  /** Move an existing vertex (drag handle). */
  onDrawVertexMove?: (index: number, v: DrawVertex) => void
  /** Insert a vertex at an edge midpoint. */
  onDrawVertexInsert?: (index: number, v: DrawVertex) => void
  /** Called when the user double-clicks (or clicks the first corner) to close the ring. */
  onDrawFinish: () => void
  /** Live validity of the in-progress polygon. */
  drawValidity?: 'draft' | 'valid' | 'invalid'
  /** Optional area/measurement label shown at the draw centroid. */
  drawLabel?: string | null
  drawCentroid?: { lon: number; lat: number } | null
  onParcelClick: (id: string) => void
  onBuildingClick?: (osmId: number) => void
  /** Fetch an unfetched runtime scene node's component asset. */
  onFetchComponent?: (node: SceneNodeRow) => void
  viewMode: '2d' | '3d'
  /** True only on the main Atlas map; embedded maps never expose 3D navigation. */
  enableNavigation?: boolean
  /** Whether the 3D navigation HUD is currently open from the rail logo. */
  navOpen?: boolean
  /** Called when the user closes the navigation HUD. */
  onNavClose?: () => void
  focus?: FocusTarget | null
  /** Reports WebGL status upward: error message on fallback, null on success. */
  onWebGLStatus?: (msg: string | null) => void
  /** Reports camera position (lon/lat in degrees, ellipsoid height in metres,
   *  plus sampled ground height when terrain is active) as the view moves. */
  onCameraMoved?: (cam: {
    longitude: number
    latitude: number
    height: number
    groundHeight?: number
  }) => void
  /** Reports Leaflet zoom level when the 2D fallback map is active. */
  onMapZoom?: (zoom: number) => void
  /** Parcel/building/POI name labels follow progressive disclosure (hidden until close zoom). */
  showLabels?: boolean
  basemap?: 'imagery' | 'terrain' | 'osm'
  /** Demo mode enables bundled GLB houses / demo fallbacks; live mode never does. */
  demoMode?: boolean
  /** Bumped by the layout when a panel reflows the map container; forces a viewport resize. */
  resizeKey?: number
  /** Resolved graphics tier driving terrain, imagery depth, resolution and render mode. */
  graphicsTier?: GraphicsTier
  /** True while the tier preference is "auto" — only then may the FPS watchdog step down. */
  autoTier?: boolean
  /** Bumped when the ion token changes so terrain is re-resolved. */
  ionTokenRev?: number
  /** Terrain provider mode (auto/global/pilot/flat); persisted by the page. */
  terrainMode?: TerrainMode
  /** Rolling FPS report (null while the scene is idle). */
  onFps?: (fps: number | null) => void
  /** The watchdog sustained <30 fps in auto mode — the page should step the tier down. */
  onTierCapped?: () => void
  onTerrainStatus?: (status: TerrainStatus) => void
  /** Optional 3D Tiles tileset (photogrammetry model, RFC-013 Ph.C, or the
   *  read-only 3DBAG showcase in open-data demo). */
  tilesetUrl?: string | null
  /** Reports 3D Tiles loading state for the layer status UI. */
  onTilesetStatus?: (status: 'idle' | 'loading' | 'loaded' | 'error', detail?: string) => void
  /** Reports provider metadata for a picked 3D Tile feature (never invented). */
  onTilesetPick?: (pick: import('../../lib/openData/bagTiles').TilesetPickResult | null) => void
  /** Quadtree cover cells for the current camera frustum, used to coarsely
   *  cull runtime nodes before rendering (Chapter 13 §13.3). */
  coverCells?: QuadCoverRow | null
  /** Runtime scene graph nodes (REQ-027/REQ-028): independently stored
   *  components fetched with provider fallback. Rendered as clamped
   *  footprint polygons; fetched nodes render as extruded volumes. */
  runtimeNodes?: SceneNodeRow[]
  /** IDs of nodes whose component assets have been fetched (render as volumes). */
  fetchedNodeIds?: string[]
  /** Fetched component asset bytes + transform, keyed by component ID. */
  fetchedAssets?: Map<string, FetchedAsset>
  /** One-shot camera commands (reset view, north-up, tilt). */
  viewCommand?: ViewCommand | null
  /** Off-chain parcel the sidebar has selected — drawn with a brighter fill. */
  highlightParcelId?: string | null
  /** Building the sidebar has selected — drawn with a brighter volume. */
  highlightBuildingId?: number | null
  /** Verification states keyed by geometry version hash. Drives parcel fill/
   *  outline colour across the map. Green only on 2 distinct ClaimReview
   *  approvals (enforced by whoever builds the map). */
  verificationStates?: Record<string, VerificationState>
  /** Selected parcel/building center used by Object inspection mode. */
  navigationTarget?: { longitude: number; latitude: number; height?: number } | null
  /** Anchored geometry version selected on the 4D timeline. Rendered as an
   *  exact overlay; never interpolated with the live parcel geometry. */
  timeGeometry?: TimeGeometryOverlay | null
  /** Receives the imperative snapshot handle when the globe mounts. */
  snapshotRef?: RefObject<TerraGlobeHandle | null>
}


export default function TerraGlobe({
  offChainParcels,
  roads,
  pois,
  buildings = [],
  plannedRoads = [],
  layerParcels = true,
  layerRoads = true,
  layerPois = true,
  layerBuildings = true,
  drawing,
  drawKind = 'parcel',
  drawVertices,
  onDrawVertexAdd,
  onDrawVertexMove,
  onDrawVertexInsert,
  onDrawFinish,
  drawValidity = 'draft',
  drawLabel = null,
  drawCentroid = null,
  onParcelClick,
  onBuildingClick,
  viewMode,
  enableNavigation = false,
  navOpen = false,
  onNavClose,
  focus,
  onWebGLStatus,
  onCameraMoved,
  onMapZoom,
  showLabels = true,
  basemap = 'imagery',
  demoMode = false,
  resizeKey = 0,
  graphicsTier = 'high',
  autoTier = true,
  ionTokenRev = 0,
  terrainMode = 'auto',
  onFps,
  onTierCapped,
  onTerrainStatus,
  tilesetUrl = null,
  onTilesetStatus,
  onTilesetPick,
  coverCells = null,
  runtimeNodes = [],
  fetchedNodeIds = [],
  fetchedAssets = new Map<string, FetchedAsset>(),
  onFetchComponent,
  viewCommand = null,
  highlightParcelId = null,
  highlightBuildingId = null,
  verificationStates = {},
  navigationTarget = null,
  timeGeometry = null,
  snapshotRef,
}: TerraGlobeProps) {
  const { t } = useLocale()
  const [nearGround, setNearGround] = useState(false)
  const [navMode, setNavMode] = useState<NavigationMode>('orbit')
  const [navSpeed, setNavSpeed] = useState(1)
  const shellRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<CesiumWidget | null>(null)
  const pendingCapturesRef = useRef<
    Array<(canvas: HTMLCanvasElement | null) => void>
  >([])
  const drawingRef = useRef(false)
  const appliedBasemapRef = useRef<string | null>(null)
  const terrainActiveRef = useRef(false)
  const navModeRef = useRef<NavigationMode>('orbit')
  const navSpeedRef = useRef(1)
  const orbitTargetRef = useRef<Cartesian3 | null>(null)
  const orbitAnimRef = useRef<{
    target: Cartesian3
    currentHeading: number
    currentPitch: number
    currentRange: number
    desiredHeading: number
    desiredPitch: number
    desiredRange: number
    frame: number | null
  } | null>(null)
  const navMoveDirsRef = useRef<Set<PanDirection>>(new Set())
  const navOrbitHoldRef = useRef<Set<OrbitDirection>>(new Set())
  const navLoopFrameRef = useRef<number | null>(null)
  const navLoopLastRef = useRef(0)
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const touchLastRef = useRef<{ x: number; y: number; dist: number } | null>(null)
  const cameraSubscribersRef = useRef<Set<() => void>>(new Set())
  const cameraSnapshotRef = useRef<CameraSnapshot>({
    longitude: DEFAULT_FOCUS.longitude,
    latitude: DEFAULT_FOCUS.latitude,
    height: DEFAULT_FOCUS.height,
    heading: 0,
    pitch: -90,
    roll: 0,
    mode: 'orbit',
    frame: 'ECEF',
    speed: 1,
    gizmoAxes: [
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
    ],
    target: null,
  })
  // Bumped whenever the terrain provider changes or tiles settle so effects
  // that sample terrain heights (building roofs) can re-run.
  const [terrainRev, setTerrainRev] = useState(0)
  const [webglError, setWebglError] = useState<string | null>(null)
  const getCameraSnapshot = useCallback(() => cameraSnapshotRef.current, [])
  const subscribeCameraSnapshot = useCallback((listener: () => void) => {
    cameraSubscribersRef.current.add(listener)
    return () => {
      cameraSubscribersRef.current.delete(listener)
    }
  }, [])
  const publishCameraSnapshot = useCallback((viewer: CesiumWidget) => {
    if (viewer.isDestroyed()) return
    const cam = viewer.camera
    const carto = cam.positionCartographic
    if (!carto) return
    const mode = navModeRef.current
    const frame = frameForMode(mode)
    const targetCarto = orbitTargetRef.current
      ? Cartographic.fromCartesian(orbitTargetRef.current)
      : null
    const validTarget =
      targetCarto &&
      Number.isFinite(targetCarto.longitude) &&
      Number.isFinite(targetCarto.latitude)
    cameraSnapshotRef.current = {
      longitude: CesiumMath.toDegrees(carto.longitude),
      latitude: CesiumMath.toDegrees(carto.latitude),
      height: carto.height,
      heading: CesiumMath.toDegrees(cam.heading),
      pitch: CesiumMath.toDegrees(cam.pitch),
      roll: normalizeDegrees(CesiumMath.toDegrees(cam.roll)),
      mode,
      frame,
      speed: navSpeedRef.current,
      gizmoAxes: cameraSpaceAxes(viewer, frame),
      target: validTarget
        ? {
            longitude: CesiumMath.toDegrees(targetCarto.longitude),
            latitude: CesiumMath.toDegrees(targetCarto.latitude),
          }
        : null,
    }
    for (const listener of cameraSubscribersRef.current) listener()
  }, [])
  const onWebGLStatusRef = useRef(onWebGLStatus)
  useEffect(() => {
    onWebGLStatusRef.current = onWebGLStatus
  })
  const onCameraMovedRef = useRef(onCameraMoved)
  useEffect(() => {
    onCameraMovedRef.current = onCameraMoved
  })
  const onDrawFinishRef = useRef(onDrawFinish)
  const drawCursorRef = useRef<{ lon: number; lat: number; h?: number } | null>(null)
  const drawVerticesRef = useRef(drawVertices)
  const drawKindRef = useRef(drawKind)
  const onDrawVertexMoveRef = useRef(onDrawVertexMove)
  const onDrawVertexInsertRef = useRef(onDrawVertexInsert)
  const drawDragRef = useRef<{ index: number; moved: boolean } | null>(null)
  useEffect(() => {
    onDrawFinishRef.current = onDrawFinish
  })
  useEffect(() => {
    onDrawVertexMoveRef.current = onDrawVertexMove
  })
  useEffect(() => {
    onDrawVertexInsertRef.current = onDrawVertexInsert
  })
  useEffect(() => {
    drawVerticesRef.current = drawVertices
  }, [drawVertices])
  useEffect(() => {
    drawKindRef.current = drawKind
  }, [drawKind])
  const onFpsRef = useRef(onFps)
  useEffect(() => {
    onFpsRef.current = onFps
  })
  const onTierCappedRef = useRef(onTierCapped)
  useEffect(() => {
    onTierCappedRef.current = onTierCapped
  })
  const onTerrainStatusRef = useRef(onTerrainStatus)
  useEffect(() => {
    onTerrainStatusRef.current = onTerrainStatus
  })
  const onTilesetStatusRef = useRef(onTilesetStatus)
  useEffect(() => {
    onTilesetStatusRef.current = onTilesetStatus
  })
  const onTilesetPickRef = useRef(onTilesetPick)
  useEffect(() => {
    onTilesetPickRef.current = onTilesetPick
  })
  const lastClickRef = useRef<{ t: number; x: number; y: number } | null>(null)
  const suppressPickRef = useRef(0)
  // The dblclick DOM event can be delayed past suppressPickRef by render
  // jank; remember that the *next* double-click belongs to the drawing
  // gesture that just finished and must not reach Cesium's zoomTo.
  const pendingDblSwallowRef = useRef(false)
  const onWebGLContextLost = (event: Event) => {
    event.preventDefault()
    onWebGLStatusRef.current?.('WebGL context lost. Terra is restoring the 3D view.')
  }
  const onWebGLContextRestored = () => {
    onWebGLStatusRef.current?.(null)
    viewerRef.current?.scene.requestRender()
  }

  // ---- init viewer ---------------------------------------------------------
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let viewer: CesiumWidget
    try {
      // CesiumWidget is the engine-only scene host (no Viewer widget chrome),
      // which keeps the lazy map bundle smaller and faster to boot.
      viewer = new CesiumWidget(container, {
        contextOptions: {
          webgl: {
            alpha: false,
            depth: true,
            stencil: false,
            antialias: true,
            premultipliedAlpha: true,
            preserveDrawingBuffer: false,
            powerPreference: 'low-power',
            failIfMajorPerformanceCaveat: false,
          },
        },
        baseLayer: new ImageryLayer(
          basemapProvider(basemap, TIER_SETTINGS[graphicsTier].imageryMaxLevel),
        ),
        // Terrain streams in asynchronously below, gated by the graphics tier:
        // the globe starts on the flat ellipsoid and gains relief when the
        // tier allows it (keyless mesh, or ion world terrain with a token).
      })
      appliedBasemapRef.current = `${basemap}@${TIER_SETTINGS[graphicsTier].imageryMaxLevel}`

      const initialSettings = TIER_SETTINGS[graphicsTier]
      viewer.scene.backgroundColor = Color.fromCssColorString('#050b14')
      viewer.scene.globe.enableLighting = false
      viewer.scene.globe.baseColor = Color.fromCssColorString('#1b3442')
      viewer.scene.globe.showGroundAtmosphere = initialSettings.atmosphere
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = initialSettings.atmosphere
      viewer.scene.fog.enabled = initialSettings.atmosphere
      viewer.scene.fog.density = 0.00018
      const navigation = viewer.scene.screenSpaceCameraController
      // Centimetre-level zoom precision in 3D (1 cm minimum camera distance).
      navigation.minimumZoomDistance = 0.01
      navigation.maximumZoomDistance = 50000000
      navigation.enableCollisionDetection = true
      navigation.inertiaSpin = 0.92
      navigation.inertiaTranslate = 0.85
      navigation.inertiaZoom = 0.88
      navigation.zoomFactor = 2
      try {
        ;(viewer.camera.frustum as PerspectiveFrustum).near = 0.001
      } catch {
        /* orthographic or unsupported frustum */
      }
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(
          DEFAULT_FOCUS.longitude,
          DEFAULT_FOCUS.latitude,
          DEFAULT_FOCUS.height,
        ),
      })
      // The basemap imagery renders the globe; no bundled vector polygons are
      // loaded here (avoids heavy polygon workers and a Cesium rhumb-subdivision crash).
      const canvas = viewer.scene.canvas
      canvas.addEventListener('webglcontextlost', onWebGLContextLost)
      canvas.addEventListener('webglcontextrestored', onWebGLContextRestored)
    } catch (err) {
      // WebGL unavailable (no GPU / acceleration disabled / remote session).
      // Show a fallback panel instead of letting the error kill the app.
      // React reuses this same <div> for the fallback shell (both branches
      // render a div), so purge Cesium's partially-built viewer + error panel
      // — otherwise the dead widget DOM overlays the 2D map.
      containerRef.current?.replaceChildren()
      const msg = err instanceof Error ? err.message : String(err)
      queueMicrotask(() => setWebglError(msg))
      onWebGLStatusRef.current?.(msg)
      return
    }

    viewerRef.current = viewer
    onWebGLStatusRef.current?.(null)

    // Snapshot capture: copy the WebGL frame synchronously inside Cesium's
    // postRender (default preserveDrawingBuffer: false clears the drawing
    // buffer after compositing, so an out-of-band canvas.toBlob would be blank).
    const onPostRender = () => {
      if (pendingCapturesRef.current.length === 0) return
      const pending = pendingCapturesRef.current.splice(0)
      let copy: HTMLCanvasElement | null = null
      try {
        const gl = viewer.scene.canvas
        if (gl && gl.width > 0 && gl.height > 0) {
          copy = document.createElement('canvas')
          copy.width = gl.width
          copy.height = gl.height
          const ctx = copy.getContext('2d')
          if (ctx) {
            ctx.drawImage(gl, 0, 0)
            // Touch a pixel to force the taint check now (cross-origin
            // imagery without CORS throws here, and we fall back to vector).
            ctx.getImageData(0, 0, 1, 1)
          } else copy = null
        }
      } catch {
        copy = null
      }
      for (const resolve of pending) resolve(copy)
    }
    viewer.scene.postRender.addEventListener(onPostRender)
    if (import.meta.env.DEV) {
      // Dev-only handle so headless/CDP debugging can inspect the live scene.
      ;(window as unknown as { __terraViewer?: CesiumWidget }).__terraViewer = viewer
    }

    let lastReported = -1
    let lastLon = Number.NaN
    let lastLat = Number.NaN
    let lastHeading = Number.NaN
    let lastPitch = Number.NaN
    let lastRoll = Number.NaN
    viewer.camera.percentageChanged = 0.02
    const reportCamera = (force: boolean) => {
      // During a 2D/3D morph Cesium moves the camera through intermediate
      // positions that are not meaningful; restore() reports the final view.
      if (viewer.scene.mode === SceneMode.MORPHING) return
      const camera = viewer.camera
      const carto = camera.positionCartographic
      const h = carto?.height ?? 0
      const lon = CesiumMath.toDegrees(carto?.longitude ?? 0)
      const lat = CesiumMath.toDegrees(carto?.latitude ?? 0)
      const heading = CesiumMath.toDegrees(camera.heading)
      const pitch = CesiumMath.toDegrees(camera.pitch)
      const roll = CesiumMath.toDegrees(camera.roll)
      // Progressive content: presentation models only stream in once the
      // camera is within 4 km of the ground (React bails out on no-ops).
      const near = h <= 4000
      nearGroundRef.current = near
      setNearGround((prev) => (prev === near ? prev : near))
      // Tolerance shrinks with the camera height so the coordinate/height
      // readout stays responsive at metre and centimetre zoom levels.
      const heightTol = Math.max(lastReported * 0.06, 0.001)
      const baseHeight = lastReported > 0 ? lastReported : 1e7
      const lonLatTol = Math.min(0.0004, Math.max(1e-9, baseHeight * 1e-8))
      const heightStable =
        !force && lastReported >= 0 && Math.abs(h - lastReported) <= heightTol
      const lonlatStable =
        !Number.isNaN(lastLon) &&
        Math.abs(lon - lastLon) < lonLatTol &&
        Math.abs(lat - lastLat) < lonLatTol
      const orientationStable =
        !force &&
        !Number.isNaN(lastHeading) &&
        Math.abs(heading - lastHeading) < 0.05 &&
        Math.abs(pitch - lastPitch) < 0.05 &&
        Math.abs(roll - lastRoll) < 0.05
      if (heightStable && lonlatStable && orientationStable) return
      const geometryChanged = force || !heightStable || !lonlatStable
      lastReported = h
      lastLon = lon
      lastLat = lat
      lastHeading = heading
      lastPitch = pitch
      lastRoll = roll
      publishCameraSnapshot(viewer)
      if (geometryChanged) {
        let groundHeight: number | undefined
        if (terrainActiveRef.current) {
          const ground = viewer.scene.globe.getHeight(carto)
          if (ground !== undefined && Number.isFinite(ground)) groundHeight = ground
        }
        onCameraMovedRef.current?.({
          longitude: lon,
          latitude: lat,
          height: h,
          ...(groundHeight !== undefined ? { groundHeight } : {}),
        })
      }
    }
    const onCamChange = () => reportCamera(false)
    const onCamMoveEnd = () => {
      if (
        !orbitAnimRef.current &&
        viewer.scene.mode === SceneMode.SCENE3D
      ) {
        orbitTargetRef.current = viewCenterTarget(viewer)
      }
      reportCamera(true)
    }
    reportCamera(true)
    viewer.camera.changed.addEventListener(onCamChange)
    viewer.camera.moveEnd.addEventListener(onCamMoveEnd)

    const shell = shellRef.current
    const onWheel = (event: WheelEvent) => {
      if (!(event.target instanceof HTMLCanvasElement)) return
      if (viewer.scene.mode !== SceneMode.SCENE3D) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      const active = orbitAnimRef.current
      if (active?.frame != null) {
        window.cancelAnimationFrame(active.frame)
        orbitAnimRef.current = null
      }
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
      const delta = Math.max(-500, Math.min(500, event.deltaY * unit))
      const factor = Math.exp(Math.max(-1.5, Math.min(1.5, delta * 0.0018)))
      const currentHeight = viewer.camera.positionCartographic.height
      const desired = zoomHeightByFactor(currentHeight, factor)
      const target =
        screenGroundTarget(viewer, event.clientX, event.clientY) ??
        viewCenterTarget(viewer)
      if (setCameraHeight(viewer, desired, target)) reportCamera(true)
    }
    shell?.addEventListener('wheel', onWheel, { capture: true, passive: false })

    const pendingCaptures = pendingCapturesRef.current
    return () => {
      shell?.removeEventListener('wheel', onWheel, true)
      viewer.camera.changed.removeEventListener(onCamChange)
      viewer.camera.moveEnd.removeEventListener(onCamMoveEnd)
      viewer.scene.postRender.removeEventListener(onPostRender)
      for (const resolve of pendingCaptures.splice(0)) resolve(null)
      if (snapshotRef) snapshotRef.current = null
      viewer.scene.canvas.removeEventListener('webglcontextlost', onWebGLContextLost)
      viewer.scene.canvas.removeEventListener('webglcontextrestored', onWebGLContextRestored)
      viewer.destroy()
      viewerRef.current = null
      appliedBasemapRef.current = null
      if (import.meta.env.DEV) {
        delete (window as unknown as { __terraViewer?: CesiumWidget }).__terraViewer
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- viewer is built once; basemap changes swap imagery below
  }, [])

  // Expose the imperative snapshot handle (proof card capture). Stable across
  // viewer restarts; resolves null when no Cesium canvas exists (Leaflet/Three).
  useEffect(() => {
    if (!snapshotRef) return
    const handle: TerraGlobeHandle = {
      captureFrame: () =>
        new Promise<HTMLCanvasElement | null>((resolve) => {
          const viewer = viewerRef.current
          if (!viewer) {
            resolve(null)
            return
          }
          let settled = false
          const done = (canvas: HTMLCanvasElement | null) => {
            if (settled) return
            settled = true
            window.clearTimeout(timer)
            resolve(canvas)
          }
          const timer = window.setTimeout(() => done(null), 1500)
          pendingCapturesRef.current.push(done)
          try {
            viewer.scene.requestRender()
          } catch {
            done(null)
          }
        }),
      getCanvas: () => {
        try {
          return viewerRef.current?.scene.canvas ?? null
        } catch {
          return null
        }
      },
    }
    snapshotRef.current = handle
    const pendingCaptures = pendingCapturesRef.current
    return () => {
      if (snapshotRef.current === handle) snapshotRef.current = null
      for (const resolve of pendingCaptures.splice(0)) resolve(null)
    }
  }, [snapshotRef])

  // ---- basemap: swap imagery in place (no viewer rebuild, camera persists) --
  // The key also carries the tier's imagery depth, so a tier change re-adds
  // the layer at its new maximumLevel.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const key = `${basemap}@${TIER_SETTINGS[graphicsTier].imageryMaxLevel}`
    if (appliedBasemapRef.current === key) return
    appliedBasemapRef.current = key
    viewer.imageryLayers.removeAll()
    viewer.imageryLayers.addImageryProvider(
      basemapProvider(basemap, TIER_SETTINGS[graphicsTier].imageryMaxLevel),
    )
    viewer.scene.requestRender()
  }, [basemap, graphicsTier])

  // ---- tier settings: resolution, render mode, MSAA, atmosphere -----------
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const settings = TIER_SETTINGS[graphicsTier]
    // Viewer.resolutionScale drives CesiumWidget's render scale (Scene has no
    // public resolutionScale in the TS types even though runtime reads one).
    viewer.resolutionScale = settings.resolutionScale
    viewer.scene.requestRenderMode = settings.requestRenderMode
    // Without this, the advancing Cesium clock requests a render every frame
    // and requestRenderMode never actually sleeps when the camera is idle.
    viewer.scene.maximumRenderTimeChange = settings.requestRenderMode
      ? Number.POSITIVE_INFINITY
      : 0.0
    try {
      viewer.scene.msaaSamples = settings.msaaSamples
    } catch {
      /* WebGL1 has no MSAA render targets */
    }
    viewer.scene.globe.showGroundAtmosphere = settings.atmosphere
    if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = settings.atmosphere
    viewer.scene.fog.enabled = settings.atmosphere
    viewer.scene.fog.density = 0.00018
    viewer.scene.requestRender()
  }, [graphicsTier])

  // ---- terrain: modular providers, flat fallback, DSM provenance -----------
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    let cancelled = false
    let tileSettled = false
    let removeTileListener: (() => void) | undefined
    const applyFlatTerrain = () => {
      viewer.terrainProvider = new EllipsoidTerrainProvider()
      viewer.scene.globe.depthTestAgainstTerrain = false
      viewer.scene.globe.enableLighting = false
      terrainActiveRef.current = false
      onTerrainStatusRef.current?.('flat')
      viewer.camera.moveEnd.raiseEvent()
      viewer.scene.requestRender()
    }
    const tierAllowsTerrain = TIER_SETTINGS[graphicsTier].terrain
    if (terrainMode === 'flat' || (terrainMode === 'auto' && !tierAllowsTerrain)) {
      applyFlatTerrain()
      return
    }
    onTerrainStatusRef.current?.('loading')
    resolveTerrain(graphicsTier, terrainMode).then((resolution) => {
      if (cancelled || viewer.isDestroyed()) return
      if (!resolution) {
        applyFlatTerrain()
        return
      }
      viewer.terrainProvider = resolution.provider
      viewer.scene.globe.depthTestAgainstTerrain = true
      // The keyless mesh/pilot heightmaps have no lighting-friendly normals;
      // ion world terrain has proper normals and keeps day/night shading.
      viewer.scene.globe.enableLighting = resolution.source === 'ion'
      terrainActiveRef.current = true
      onTerrainStatusRef.current?.(resolution.source)
      // Re-place roof geometry once terrain tiles settle so rooflines sit on
      // the loaded surface rather than on a coarse parent tile.
      removeTileListener = viewer.scene.globe.tileLoadProgressEvent.addEventListener(
        (remaining) => {
          if (remaining === 0 && !tileSettled) {
            tileSettled = true
            setTerrainRev((rev) => rev + 1)
            // Refresh AGL-based LOD/readout once terrain samples are available.
            viewer.camera.moveEnd.raiseEvent()
          }
        },
      )
      viewer.camera.moveEnd.raiseEvent()
      viewer.scene.requestRender()
    })
    return () => {
      cancelled = true
      removeTileListener?.()
    }
  }, [graphicsTier, ionTokenRev, terrainMode])

  // ---- FPS watchdog: readout always, auto step-down only in auto mode ------
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const watchdog = new FpsWatchdog({
      allowDowngrade: autoTier,
      onFps: (fps) => onFpsRef.current?.(fps),
      onDowngrade: () => onTierCappedRef.current?.(),
    })
    watchdog.start((cb) => {
      // Capture the scene, not the viewer: this effect's cleanup can run
      // after the viewer is destroyed, and viewer.scene would then throw.
      const scene = viewer.scene
      const handler = () => cb()
      scene.postRender.addEventListener(handler)
      return () => {
        scene.postRender.removeEventListener(handler)
      }
    })
    return () => {
      watchdog.stop()
    }
  }, [autoTier, graphicsTier])

  useEffect(() => {
    viewerRef.current?.resize()
  }, [resizeKey])

  // ---- keep drawing flag in sync -------------------------------------------
  useEffect(() => {
    drawingRef.current = drawing
  }, [drawing])

  // ---- left-click: draw vertex OR edit handle OR select parcel / building --
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return

    const handler = viewer.screenSpaceEventHandler
    const action = (movement: ScreenSpaceEventHandler.PositionedEvent) => {
      const now = performance.now()
      pendingDblSwallowRef.current = false
      if (now < suppressPickRef.current) return
      const picked = viewer.scene.pick(movement.position)
      const pickedId = pickedIdOf(picked)
      // Midpoint handles insert a vertex even after the ring has been closed
      // for editing (the geometry stays open for adjustment until submit).
      const midMatch = pickedId.match(/^draw-mid-(\d+)$/)
      if (midMatch && drawKindRef.current !== 'measure' && drawVerticesRef.current.length >= 2) {
        const edgeIndex = Number(midMatch[1])
        const verts = drawVerticesRef.current
        const a = verts[edgeIndex]
        const b = verts[(edgeIndex + 1) % verts.length]
        if (a && b) {
          onDrawVertexInsertRef.current?.(edgeIndex + 1, {
            lon: (a.lon + b.lon) / 2,
            lat: (a.lat + b.lat) / 2,
            h: terrainActiveRef.current ? undefined : 0,
          })
          suppressPickRef.current = now + 350
        }
        return
      }
      // Clicking the first vertex closes the ring (roads finish at 2 corners,
      // parcels at 3; measurements stay open).
      if (pickedId === 'draw-v-1') {
        const needed = drawKindRef.current === 'road' ? 2 : 3
        if (drawKindRef.current !== 'measure' && drawVerticesRef.current.length >= needed) {
          suppressPickRef.current = now + 400
          onDrawFinishRef.current?.()
          return
        }
      }
      if (drawingRef.current) {
        // Second physical click of a double click: close the ring instead of
        // adding a near-duplicate vertex (pixel tolerance, not metres — picks
        // are only ~cm apart up close but metres apart when zoomed out).
        const prev = lastClickRef.current
        lastClickRef.current = { t: now, x: movement.position.x, y: movement.position.y }
        if (
          prev &&
          now - prev.t < 300 &&
          Math.hypot(movement.position.x - prev.x, movement.position.y - prev.y) < 6
        ) {
          suppressPickRef.current = now + 400
          pendingDblSwallowRef.current = true
          onDrawFinishRef.current?.()
          return
        }
        // With terrain active the ground is the mesh, so globe.pick first —
        // the analytic ellipsoid would land metres below the surface and the
        // vertex would drift at oblique angles. On the flat ellipsoid the
        // order flips: globe.pick can return a far-side hit tens of km along
        // the ray, so only trust it if the ellipsoid misses.
        const ray = viewer.camera.getPickRay(movement.position)
        let cartesian: Cartesian3 | undefined
        if (terrainActiveRef.current) {
          if (ray) cartesian = viewer.scene.globe.pick(ray, viewer.scene)
          if (!cartesian) {
            cartesian = viewer.camera.pickEllipsoid(movement.position, viewer.scene.globe.ellipsoid)
          }
        } else {
          cartesian = viewer.camera.pickEllipsoid(movement.position, viewer.scene.globe.ellipsoid)
          if (!cartesian && ray) cartesian = viewer.scene.globe.pick(ray, viewer.scene)
        }
        if (!cartesian) return
        const carto = Cartographic.fromCartesian(cartesian)
        onDrawVertexAdd({
          lon: CesiumMath.toDegrees(carto.longitude),
          lat: CesiumMath.toDegrees(carto.latitude),
          h: carto.height,
        })
      } else {
        const demoModelMatch = pickedId.match(/^demo-house-(-?\d+)$/)
        if (demoModelMatch) {
          onBuildingClick?.(Number(demoModelMatch[1]))
          return
        }
        const entity: Entity | undefined =
          picked && defined(picked.id) ? (picked.id as Entity) : undefined
        const props = entity?.properties
        const parcelId: string | undefined = props?.terId?.getValue(undefined)
        if (parcelId) {
          onParcelClick(parcelId)
          return
        }
        const bldId: number | undefined = props?.bldId?.getValue(undefined)
        if (bldId !== undefined && bldId !== null) onBuildingClick?.(Number(bldId))
        const rtNodeId: string | undefined = props?.rtNodeId?.getValue(undefined)
        if (rtNodeId !== undefined) {
          const node = runtimeNodes.find((n) => n.id === rtNodeId)
          if (node) onFetchComponent?.(node)
          return
        }
        // 3D Tile feature pick: pass through provider metadata only. Cesium
        // tile features expose getPropertyIds/getProperty and have no entity
        // id (`pickedIdOf` is empty), so they never masquerade as parcels.
        if (picked && typeof picked === 'object' && pickedId === '') {
          const meta = extractTilesetMetadata(picked)
          if (meta) {
            onTilesetPickRef.current?.(meta)
            return
          }
        }
        onTilesetPickRef.current?.(null)
      }
    }

    handler.setInputAction(action, ScreenSpaceEventType.LEFT_CLICK)
    return () => {
      handler.removeInputAction(ScreenSpaceEventType.LEFT_CLICK)
    }
  }, [onDrawVertexAdd, onParcelClick, onBuildingClick, runtimeNodes, onFetchComponent])

  // ---- geometry editor: vertex drag + live cursor rubber band --------------
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const handler = viewer.screenSpaceEventHandler
    const groundAt = (position: Cartesian2) => {
      const ray = viewer.camera.getPickRay(position)
      let cartesian: Cartesian3 | undefined
      if (terrainActiveRef.current) {
        if (ray) cartesian = viewer.scene.globe.pick(ray, viewer.scene)
        if (!cartesian) {
          cartesian = viewer.camera.pickEllipsoid(position, viewer.scene.globe.ellipsoid)
        }
      } else {
        cartesian = viewer.camera.pickEllipsoid(position, viewer.scene.globe.ellipsoid)
        if (!cartesian && ray) cartesian = viewer.scene.globe.pick(ray, viewer.scene)
      }
      if (!cartesian) return null
      const carto = Cartographic.fromCartesian(cartesian)
      return {
        lon: CesiumMath.toDegrees(carto.longitude),
        lat: CesiumMath.toDegrees(carto.latitude),
        h: carto.height,
      }
    }
    const controller = viewer.scene.screenSpaceCameraController
    const setCameraDrag = (enabled: boolean) => {
      controller.enableRotate = enabled
      controller.enableTranslate = enabled
      controller.enableTilt = enabled
    }
    const onMouseMove = (movement: ScreenSpaceEventHandler.MotionEvent) => {
      const drag = drawDragRef.current
      if (!drawingRef.current && !drag) {
        drawCursorRef.current = null
        return
      }
      const ground = groundAt(movement.endPosition)
      if (drawingRef.current) drawCursorRef.current = ground
      if (drag && ground) {
        drag.moved = true
        onDrawVertexMoveRef.current?.(drag.index, ground)
        suppressPickRef.current = performance.now() + 400
      }
      viewer.scene.requestRender()
    }
    const onLeftDown = (movement: ScreenSpaceEventHandler.PositionedEvent) => {
      if (drawVerticesRef.current.length === 0) return
      const picked = viewer.scene.pick(movement.position)
      const id = pickedIdOf(picked)
      const vertexMatch = id.match(/^draw-v-(\d+)$/)
      if (vertexMatch) {
        drawDragRef.current = { index: Number(vertexMatch[1]) - 1, moved: false }
        // Do not let Cesium's camera orbit/pan while dragging a vertex handle.
        setCameraDrag(false)
      }
    }
    const onLeftUp = () => {
      const drag = drawDragRef.current
      drawDragRef.current = null
      if (drag) setCameraDrag(true)
      if (drag?.moved) suppressPickRef.current = performance.now() + 400
    }
    handler.setInputAction(onMouseMove, ScreenSpaceEventType.MOUSE_MOVE)
    handler.setInputAction(onLeftDown, ScreenSpaceEventType.LEFT_DOWN)
    handler.setInputAction(onLeftUp, ScreenSpaceEventType.LEFT_UP)
    return () => {
      handler.removeInputAction(ScreenSpaceEventType.MOUSE_MOVE)
      handler.removeInputAction(ScreenSpaceEventType.LEFT_DOWN)
      handler.removeInputAction(ScreenSpaceEventType.LEFT_UP)
      if (!viewer.isDestroyed()) setCameraDrag(true)
      drawDragRef.current = null
      drawCursorRef.current = null
    }
  }, [])

  // ---- double-click: finish the ring while drawing (keep Cesium default) ---
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const handler = viewer.screenSpaceEventHandler
    const prev =
      handler.getInputAction(ScreenSpaceEventType.LEFT_DOUBLE_CLICK) as
        | ScreenSpaceEventHandler.PositionedEventCallback
        | undefined
    handler.setInputAction((movement: ScreenSpaceEventHandler.PositionedEvent) => {
      if (drawingRef.current) {
        pendingDblSwallowRef.current = false
        onDrawFinishRef.current?.()
        return
      }
      if (pendingDblSwallowRef.current || performance.now() < suppressPickRef.current) {
        pendingDblSwallowRef.current = false
        return
      }
      prev?.(movement)
    }, ScreenSpaceEventType.LEFT_DOUBLE_CLICK)
    return () => {
      if (prev) handler.setInputAction(prev, ScreenSpaceEventType.LEFT_DOUBLE_CLICK)
      else handler.removeInputAction(ScreenSpaceEventType.LEFT_DOUBLE_CLICK)
    }
  }, [])

  // ---- data layers: parcels, roads, POIs, planned roads -------------------
  // (split from the draw overlay so adding a vertex never rebuilds the world;
  //  buildings live in their own effect below — they sample terrain heights)
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    removeEntitiesByIdPrefix(viewer, ['ter-', 'road-', 'poi-', 'plan-'])

    // off-chain parcels -> footprints coloured by verification state
    // (estimated/grey, observed/amber, evidence-backed/blue,
    //  validator-verified/green, disputed/red, frozen/slate).
    // Keyed by geometry version hash, not parcel id — the same geometry on
    // any parcel shares one state. Green only on 2 distinct ClaimReview
    // approvals (enforced by whoever builds verificationStates).
    for (const parcel of offChainParcels) {
      if (!layerParcels) continue
      const parts = parseAreaParts(parcel.geometry)
      if (parts.length === 0) continue
      const selected = parcel.id === highlightParcelId
      const gvHash = geometryPartsHash(parts)
      const state = gvHash ? verificationStates[gvHash] : undefined
      const style = state ? VERIFICATION_STATE_COLORS[state] : VERIFICATION_STATE_COLORS.estimated
      const superseded = state === 'superseded'
      const fillAlpha = superseded ? (selected ? 0.12 : 0.025) : selected ? 0.22 : 0.06
      const outlineAlpha = selected ? 0.98 : superseded ? 0.72 : 0.62
      parts.forEach((part, partIndex) => {
        const hierarchy = part.outer.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat))
        const holes = part.holes.map(
          (hole) =>
            new PolygonHierarchy(
              hole.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat)),
            ),
        )
        const entityId = partIndex === 0 ? `ter-${parcel.id}` : `ter-${parcel.id}-${partIndex}`
        const parcelEntity = viewer.entities.add({
          id: entityId,
          name: parcel.name,
          polygon: {
            hierarchy: new PolygonHierarchy(hierarchy, holes),
            heightReference: HeightReference.CLAMP_TO_GROUND,
            material: Color.fromCssColorString(style.fill).withAlpha(fillAlpha),
            outline: true,
            outlineColor: Color.fromCssColorString(style.outline).withAlpha(outlineAlpha),
            classificationType: ClassificationType.TERRAIN,
          },
          properties: {
            terId: parcel.id,
            terName: parcel.name,
            terStatus: parcel.status,
            terHolder: parcel.holder,
            terVerification: state ?? 'estimated',
          },
          label:
            partIndex === 0
              ? {
                  show: showLabels,
                  text: parcel.name,
                  font: '12px sans-serif',
                  fillColor: Color.WHITE,
                  pixelOffset: new Cartesian2(0, -18),
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                  eyeOffset: new Cartesian3(0, 0, -50),
                  distanceDisplayCondition: new DistanceDisplayCondition(0, 4000),
                }
              : undefined,
        })
        if (parcelEntity.polygon) {
          parcelEntity.polygon.distanceDisplayCondition = new ConstantProperty(
            new DistanceDisplayCondition(0, 9000),
          )
        }
        if (superseded) {
          // Dashed outline marks historical/superseded anchored geometry.
          const closed = [...hierarchy, hierarchy[0]]
          viewer.entities.add({
            id: `ter-sup-${parcel.id}-${partIndex}`,
            polyline: {
              positions: closed,
              width: selected ? 4 : 2.5,
              material: new PolylineDashMaterialProperty({
                color: Color.fromCssColorString(style.outline).withAlpha(0.9),
                dashLength: 14,
              }),
              clampToGround: true,
              distanceDisplayCondition: new DistanceDisplayCondition(0, 9000),
            },
            properties: { terId: parcel.id, terVerification: 'superseded' },
          })
        }
      })
    }

    // building footprints are extruded in their own effect (terrain-aware)

    // roads -> class-coloured clamped polylines (city level and closer)
    if (layerRoads) {
      for (const road of roads) {
        const poly = parseGeoJSON<{ type: string; coordinates: number[][] }>(road.geometry)
        if (!poly || poly.type !== 'LineString' || poly.coordinates.length < 2) continue
        const style = roadStyle(road.highway)
        viewer.entities.add({
          id: `road-${road.id}`,
          polyline: {
            positions: poly.coordinates.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat)),
            width: style.width,
            material: Color.fromCssColorString(style.color).withAlpha(0.95),
            clampToGround: true,
            distanceDisplayCondition: new DistanceDisplayCondition(0, 150_000),
          },
        })
      }
    }

    // POIs -> point markers with optional labels (region level and closer)
    if (layerPois) {
      for (const poi of pois) {
        const poly = parseGeoJSON<{ type: string; coordinates: number[] }>(poi.geometry)
        if (!poly || poly.type !== 'Point') continue
        const [lon, lat] = poly.coordinates
        if (lon == null || lat == null) continue
        viewer.entities.add({
          id: `poi-${poi.id}`,
          position: Cartesian3.fromDegrees(lon, lat),
          point: {
            pixelSize: 7,
            color: Color.fromCssColorString('#4285f4'),
            outlineColor: Color.WHITE,
            outlineWidth: 2,
            heightReference: HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            distanceDisplayCondition: new DistanceDisplayCondition(0, 60_000),
          },
          label:
            showLabels && poi.name
              ? {
                  text: poi.name,
                  font: '11px sans-serif',
                  fillColor: Color.WHITE,
                  showBackground: true,
                  backgroundColor: Color.BLACK.withAlpha(0.45),
                  pixelOffset: new Cartesian2(0, -14),
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                  distanceDisplayCondition: new DistanceDisplayCondition(0, 12_000),
                }
              : undefined,
        })
      }
    }

    // planned road alignments -> teal open polylines
    if (layerRoads) {
      for (const planned of plannedRoads) {
        if (planned.vertices.length < 2) continue
        viewer.entities.add({
          id: `plan-${planned.id}`,
          polyline: {
            positions: planned.vertices.map((v) => Cartesian3.fromDegrees(v.lon, v.lat)),
            width: 4,
            material: Color.fromCssColorString('#2dd4bf').withAlpha(0.95),
            clampToGround: true,
          },
        })
      }
    }
  }, [offChainParcels, roads, pois, plannedRoads, showLabels, highlightParcelId, verificationStates, layerParcels, layerRoads, layerPois])

  useEffect(() => {
    viewerRef.current?.scene.requestRender()
  }, [
    offChainParcels,
    roads,
    pois,
    plannedRoads,
    showLabels,
    drawVertices,
    drawKind,
    drawValidity,
    drawLabel,
    drawCentroid,
    drawing,
    highlightParcelId,
    highlightBuildingId,
    verificationStates,
    timeGeometry,
  ])

  // ---- 4D timeline overlay: exact anchored geometry version --------------
  // Shows one anchored GeometryVersion ring at a time (no interpolation).
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    removeEntitiesByIdPrefix(viewer, ['timeline-'])
    if (timeGeometry && timeGeometry.ring.length >= 3) {
      const style = VERIFICATION_STATE_COLORS[timeGeometry.state]
      const ring = sanitizeRing(timeGeometry.ring)
      if (ring.length >= 3) {
        const hierarchy = ring.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat))
        viewer.entities.add({
          id: 'timeline-geometry',
          name: timeGeometry.label ?? 'Anchored geometry version',
          polygon: {
            hierarchy: new PolygonHierarchy(hierarchy),
            heightReference: HeightReference.CLAMP_TO_GROUND,
            material: Color.fromCssColorString(style.fill).withAlpha(0.28),
            outline: true,
            outlineColor: Color.fromCssColorString(style.outline).withAlpha(0.95),
            classificationType: ClassificationType.TERRAIN,
          },
          properties: { terVerification: timeGeometry.state },
        })
        const closed = [...hierarchy, hierarchy[0]]
        viewer.entities.add({
          id: 'timeline-geometry-outline',
          polyline: {
            positions: closed,
            width: 3,
            clampToGround: true,
            material:
              timeGeometry.state === 'superseded'
                ? new PolylineDashMaterialProperty({
                    color: Color.fromCssColorString(style.outline).withAlpha(0.95),
                    dashLength: 16,
                  })
                : Color.fromCssColorString(style.outline).withAlpha(0.95),
          },
        })
      }
    }
    viewer.scene.requestRender()
  }, [timeGeometry])

  // Presentation houses aligned with DEMO_BUILDINGS. Progressive by design:
  // nothing loads at startup — models stream in only once the camera is close
  // to the ground (≤ 4 km), one GLB at a time (never concurrent), staggered,
  // cancellable, and capped per graphics tier so memory stays bounded.
  const nearGroundRef = useRef(false)
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !demoMode || !nearGround) return
    let cancelled = false
    const primitives: Model[] = []
    const modelUrls = [
      assetUrl('models/house_scene.glb'),
      assetUrl('models/modern-house.glb'),
    ]
    const presentationCount =
      graphicsTier === 'low' ? 2 : graphicsTier === 'medium' ? 4 : graphicsTier === 'high' ? 6 : 9
    let chain: Promise<void> = Promise.resolve()
    DEMO_BUILDINGS.slice(0, presentationCount).forEach((building, index) => {
      const ring = building.geometry.coordinates[0]
      const usable = ring.slice(0, -1)
      const lon = usable.reduce((sum, point) => sum + point[0], 0) / usable.length
      const lat = usable.reduce((sum, point) => sum + point[1], 0) / usable.length
      const centre = Cartesian3.fromDegrees(lon, lat, 0)
      const url = modelUrls[index % modelUrls.length]
      // Single-flight queue: wait for the previous GLB (and a short breath)
      // before starting the next request.
      chain = chain.then(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 350))
        if (cancelled) return
        try {
          const model = await Model.fromGltfAsync({
            url,
            modelMatrix: Transforms.headingPitchRollToFixedFrame(
              centre,
              new HeadingPitchRoll(index * Math.PI / 9, 0, 0),
            ),
            maximumScale: 1,
          })
          if (cancelled) {
            model.destroy()
            return
          }
          // Varied footprints: alternate scale and yaw so repeated models do
          // not read as a stamped row of identical houses.
          model.scale = url.endsWith('house_scene.glb')
            ? 0.48 + (index % 3) * 0.07
            : 0.24 + (index % 4) * 0.05
          model.distanceDisplayCondition = new DistanceDisplayCondition(0, 900)
          model.id = `demo-house-${building.osm_id}`
          viewer.scene.primitives.add(model)
          primitives.push(model)
          viewer.scene.requestRender()
        } catch (error: unknown) {
          if (!cancelled) console.warn(`Failed to load demo house ${building.osm_id}`, error)
        }
      })
    })

    return () => {
      cancelled = true
      if (viewer.isDestroyed()) return
      for (const model of primitives) {
        viewer.scene.primitives.remove(model)
        if (!model.isDestroyed()) model.destroy()
      }
      viewer.scene.requestRender()
    }
  }, [graphicsTier, demoMode, nearGround])

  // ---- extruded building footprints (attribute-aware, tier-capped) --------
  // Mapped height/levels/type fallbacks and OSM material/colour/roof tags are
  // visual approximations, never surveyed geometry. Shaped roof faces are
  // progressive: only the nearest tier budget (High/Ultra) receives them.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    removeEntitiesByIdPrefix(viewer, ['bld-'])
    if (!layerBuildings || buildings.length === 0) return
    const labelsAllowed = showLabels && graphicsTier !== 'medium'
    const groundClamp = terrainActiveRef.current
    const roofCap = TIER_SETTINGS[graphicsTier].roofCap
    buildings.forEach((building, index) => {
      const ring = buildingRing(building)
      if (!ring || ring.length < 3) return
      const visual = buildingVisual(building)
      const selected = building.osm_id === highlightBuildingId
      const hierarchy = new PolygonHierarchy(
        ring.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat)),
      )
      const [centreLon, centreLat] = polygonCentroid(ring)
      const terrainBase = groundClamp
        ? viewer.scene.globe.getHeight(Cartographic.fromDegrees(centreLon, centreLat))
        : 0
      const showRoofDetail = roofCap > 0 && index < roofCap
      const roofFaces =
        showRoofDetail && visual.roofShape !== 'flat' && terrainBase !== undefined
          ? buildingRoofFaces(ring, visual)
          : []
      const useRoofFaces = roofFaces.length > 0
      const bodyHeightM = useRoofFaces ? visual.wallHeightM : visual.heightM
      const wallColour = Color.fromCssColorString(
        selected ? '#5eead4' : visual.wallColour,
      )
      const roofColour = Color.fromCssColorString(
        selected ? '#a7f3d0' : visual.roofColour,
      )
      viewer.entities.add({
        id: `bld-${building.osm_id}`,
        polygon: {
          hierarchy,
          height: 0,
          extrudedHeight: bodyHeightM,
          ...(groundClamp
            ? {
                heightReference: HeightReference.RELATIVE_TO_GROUND,
                extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
              }
            : {}),
          material: wallColour.withAlpha(selected ? 0.92 : 0.9),
          distanceDisplayCondition: new DistanceDisplayCondition(0, 6000),
        },
        properties: {
          bldId: building.osm_id,
          bldName: building.name ?? '',
          bldHeightSource: visual.heightSource,
        },
        label:
          labelsAllowed && building.name
            ? {
                text: building.name,
                font: '11px sans-serif',
                fillColor: Color.WHITE,
                pixelOffset: new Cartesian2(0, -14),
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
                showBackground: true,
                backgroundColor: Color.BLACK.withAlpha(0.45),
                distanceDisplayCondition: new DistanceDisplayCondition(0, 2500),
              }
            : undefined,
      })
      if (showRoofDetail && useRoofFaces && terrainBase !== undefined) {
        roofFaces.forEach((face, faceIndex) => {
          viewer.entities.add({
            id: `bld-roof-${building.osm_id}-${faceIndex}`,
            polygon: {
              hierarchy: new PolygonHierarchy(
                face.map((point) =>
                  Cartesian3.fromDegrees(
                    point.lon,
                    point.lat,
                    terrainBase + point.heightM,
                  ),
                ),
              ),
              perPositionHeight: true,
              material: roofColour.withAlpha(selected ? 0.96 : 0.92),
              distanceDisplayCondition: new DistanceDisplayCondition(0, 3000),
            },
            properties: {
              bldId: building.osm_id,
              bldName: building.name ?? '',
              bldHeightSource: visual.heightSource,
            },
          })
        })
      } else if (showRoofDetail && visual.roofShape === 'flat') {
        // Flat roofs still get an attribute-coloured cap when mapped/estimated.
        viewer.entities.add({
          id: `bld-cap-${building.osm_id}`,
          polygon: {
            hierarchy,
            ...(groundClamp
              ? {
                  heightReference: HeightReference.RELATIVE_TO_GROUND,
                  height: visual.heightM + 0.05,
                }
              : { height: visual.heightM + 0.05 }),
            material: roofColour.withAlpha(selected ? 0.96 : 0.92),
            distanceDisplayCondition: new DistanceDisplayCondition(0, 3000),
          },
          properties: {
            bldId: building.osm_id,
            bldName: building.name ?? '',
            bldHeightSource: visual.heightSource,
          },
        })
      }
    })
    viewer.scene.requestRender()
  }, [buildings, showLabels, graphicsTier, highlightBuildingId, terrainRev, layerBuildings])

  // Optional 3D Tiles model (photogrammetry scaffolding, RFC-013 Ph.C).
  // The page only supplies a URL on high/ultra tiers; a failed load never
  // breaks the globe, and the primitive is destroyed on unmount/replace.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !tilesetUrl) {
      onTilesetStatusRef.current?.('idle')
      return
    }
    let tileset: Cesium3DTileset | null = null
    let cancelled = false
    onTilesetStatusRef.current?.('loading')
    Cesium3DTileset.fromUrl(tilesetUrl)
      .then((loaded) => {
        if (cancelled) {
          loaded.destroy()
          return
        }
        tileset = loaded
        viewer.scene.primitives.add(loaded)
        viewer.scene.requestRender()
        onTilesetStatusRef.current?.('loaded')
      })
      .catch((err) => {
        if (!cancelled) {
          const detail = err instanceof Error ? err.message : String(err)
          onTilesetStatusRef.current?.('error', detail)
        }
        console.warn('3D tileset load failed:', tilesetUrl, err)
      })
    return () => {
      cancelled = true
      if (tileset && !viewer.isDestroyed()) {
        viewer.scene.primitives.remove(tileset)
        if (!tileset.isDestroyed()) tileset.destroy()
        viewer.scene.requestRender()
      }
    }
  }, [tilesetUrl])

  // ---- runtime scene graph nodes (REQ-027/REQ-028) -------------------------
  // Fetched components render as extruded volumes; unfetched nodes render as
  // outlines the page can fetch on click via the fetchComponent callback.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const fetchedNodeSet = new Set(fetchedNodeIds)
    removeEntitiesByIdPrefix(viewer, ['rt-'])

    for (const node of runtimeNodes) {
      const extent = node.spatial_extent
      if (!extent || extent.type !== 'Polygon') continue
      const ring = sanitizeRing(extent.coordinates?.[0])
      if (ring.length < 3) continue
      if (coverCells) {
        let nMinLon = Infinity
        let nMinLat = Infinity
        let nMaxLon = -Infinity
        let nMaxLat = -Infinity
        for (const [lon, lat] of ring) {
          nMinLon = Math.min(nMinLon, lon)
          nMaxLon = Math.max(nMaxLon, lon)
          nMinLat = Math.min(nMinLat, lat)
          nMaxLat = Math.max(nMaxLat, lat)
        }
        const hitsCell = coverCells.cells.some((c: QuadCellRow) => {
          const cb = c.bounds
          return !(
            nMaxLon < cb.min_lon ||
            nMinLon > cb.max_lon ||
            nMaxLat < cb.min_lat ||
            nMinLat > cb.max_lat
          )
        })
        if (!hitsCell) continue
      }
      const hierarchy = ring.map(([lon, lat]: [number, number]) => Cartesian3.fromDegrees(lon, lat))
      const isFetched = fetchedNodeSet.has(node.object_id)
      viewer.entities.add({
        id: `rt-${node.id}`,
        name: node.object_id,
        polygon: {
          hierarchy: new PolygonHierarchy(hierarchy),
          height: 0,
          extrudedHeight: isFetched ? 12 : undefined,
          ...(isFetched
            ? {
                heightReference: HeightReference.RELATIVE_TO_GROUND,
                extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
              }
            : {}),
          material: isFetched
            ? Color.CYAN.withAlpha(0.5)
            : Color.ORANGE.withAlpha(0.25),
          outline: true,
          outlineColor: isFetched
            ? Color.CYAN
            : Color.ORANGE,
          classificationType: ClassificationType.TERRAIN,
        },
        properties: {
          rtNodeId: node.id,
          rtObjectId: node.object_id,
          rtComponentVersion: node.component_version_id,
          rtLoaded: isFetched,
        },
        label:
          showLabels
            ? {
                text: node.object_id.slice(0, 10),
                font: '10px sans-serif',
                fillColor: Color.WHITE,
                pixelOffset: new Cartesian2(0, -14),
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
                showBackground: true,
                backgroundColor: isFetched
                  ? Color.CYAN.withAlpha(0.7)
                  : Color.ORANGE.withAlpha(0.7),
              }
            : undefined,
      })
    }
    viewer.scene.requestRender()
  }, [runtimeNodes, fetchedNodeIds, showLabels, graphicsTier, coverCells])

  // ---- render fetched 3D model assets as Cesium models -----------------------
  // Each fetched component asset (GLB bytes) is rendered as a Cesium Model at
  // the node's spatial extent centroid, implementing synchronized world
  // rendering (REQ-027/REQ-028).
  const renderedModelRef = useRef<Set<string>>(new Set())
  const modelBlobUrlRef = useRef<Map<string, string>>(new Map())
  const modelPrimitiveRef = useRef<Map<string, Model>>(new Map())
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const renderedModels = renderedModelRef.current
    const modelBlobUrls = modelBlobUrlRef.current
    const modelPrimitives = modelPrimitiveRef.current

    for (const node of runtimeNodes) {
      if (!fetchedAssets.has(node.object_id)) continue
      if (renderedModels.has(node.object_id)) continue

      const extent = node.spatial_extent
      if (!extent || extent.type !== 'Polygon') continue
      const ring = extent.coordinates?.[0]
      if (!ring || ring.length < 4) continue

      const data = fetchedAssets.get(node.object_id)
      if (!data) continue

      // Use the component package's global_transform for placement if
      // available; otherwise fall back to the footprint centroid.
      const transform = data.transform
      let modelMatrix: Matrix4 | undefined
      if (
        Array.isArray(transform) &&
        transform.length === 16 &&
        transform.every((v): v is number => typeof v === 'number')
      ) {
        modelMatrix = new Matrix4(
          transform[0], transform[1], transform[2], transform[3],
          transform[4], transform[5], transform[6], transform[7],
          transform[8], transform[9], transform[10], transform[11],
          transform[12], transform[13], transform[14], transform[15],
        )
      } else {
        // Footprint centroid in degrees (ECEF x/y would be meaningless here).
        const lons = ring.map(([lon]: [number, number]) => lon)
        const lats = ring.map(([, lat]: [number, number]) => lat)
        modelMatrix = Transforms.headingPitchRollToFixedFrame(
          Cartesian3.fromDegrees(
            lons.reduce((a: number, b: number) => a + b, 0) / lons.length,
            lats.reduce((a: number, b: number) => a + b, 0) / lats.length,
            0,
          ),
          new HeadingPitchRoll(0, 0, 0),
        )
      }

      // Create a blob URL from the GLB bytes so Model.fromGltf can load it
      const blob = new Blob([data.data], { type: 'model/gltf-binary' })
      const url = URL.createObjectURL(blob)
      modelBlobUrls.set(node.object_id, url)

      Model.fromGltfAsync({
        url,
        modelMatrix,
        minimumPixelSize: 1,
      })
        .then((model: Model) => {
          if (renderedModels.has(node.object_id)) {
            model.destroy()
            return
          }
          viewer.scene.primitives.add(model)
          model.id = node.object_id
          modelPrimitives.set(node.object_id, model)
          viewer.scene.requestRender()
        })
        .catch((err: unknown) => {
          console.warn(`Failed to load 3D model for ${node.object_id}:`, err)
          URL.revokeObjectURL(url)
        })

      renderedModels.add(node.object_id)
    }
    viewer.scene.requestRender()

    return () => {
      // Destroy rendered models and revoke blob URLs on unmount. The viewer
      // may already be destroyed during route teardown, so guard scene access.
      if (!viewer.isDestroyed()) {
        modelPrimitives.forEach((model, nodeId) => {
          model.destroy()
          const url = modelBlobUrls.get(nodeId)
          if (url) URL.revokeObjectURL(url)
          modelBlobUrls.delete(nodeId)
        })
        viewer.scene.requestRender()
      } else {
        modelBlobUrls.forEach((url) => URL.revokeObjectURL(url))
      }
      renderedModels.clear()
      modelPrimitives.clear()
      modelBlobUrls.clear()
    }
  }, [runtimeNodes, fetchedAssets, showLabels])


  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    removeEntitiesByIdPrefix(viewer, ['draw-'])
    if (drawVertices.length === 0) return
    const drawColor =
      drawKind === 'measure'
        ? '#fb923c'
        : drawKind === 'road'
          ? '#2dd4bf'
          : drawValidity === 'invalid'
            ? '#ef4444'
            : drawValidity === 'valid'
              ? drawing
                ? '#0ea5e9'
                : '#10b981'
              : '#f97316'
    const lineColor =
      drawKind === 'parcel'
        ? drawColor
        : drawKind === 'road'
          ? '#2dd4bf'
          : '#fb923c'
    const terrainActive = terrainActiveRef.current

    // translucent polygon preview as soon as three valid vertices exist
    if (drawKind === 'parcel' && drawVertices.length >= 3 && drawValidity !== 'invalid') {
      const ring = sanitizeRing(drawVertices.map((v) => [v.lon, v.lat]))
      if (ring.length >= 3) {
        const hierarchy = new PolygonHierarchy(
          ring.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat)),
        )
        const selectedColor = drawing ? '#38bdf8' : '#10b981'
        viewer.entities.add({
          id: 'draw-fill',
          polygon: {
            hierarchy,
            ...(terrainActive
              ? {
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                  classificationType: ClassificationType.TERRAIN,
                }
              : { height: 0 }),
            material: Color.fromCssColorString(selectedColor).withAlpha(0.2),
            outline: false,
          },
        })
      }
    }

    // area / measurement label at the ring centroid
    if (drawLabel && drawCentroid && drawVertices.length >= 3) {
      viewer.entities.add({
        id: 'draw-label',
        position: Cartesian3.fromDegrees(
          drawCentroid.lon,
          drawCentroid.lat,
          terrainActive ? 0 : 0,
        ),
        label: {
          text: drawLabel,
          font: '600 12px sans-serif',
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.fromCssColorString(
            drawValidity === 'invalid' ? '#7f1d1d' : '#0c4a6e',
          ).withAlpha(0.82),
          pixelOffset: new Cartesian2(0, 0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      })
    }

    // vertex handles (first vertex larger with a close-ring hint)
    drawVertices.forEach((v, i) => {
      const isFirst = i === 0
      const closeHint = isFirst && drawKind === 'parcel' && drawVertices.length >= 3
      viewer.entities.add({
        id: `draw-v-${i + 1}`,
        position: Cartesian3.fromDegrees(v.lon, v.lat, terrainActive ? (v.h ?? 0) : 0),
        point: {
          pixelSize: isFirst ? 12 : 8,
          color: Color.WHITE,
          outlineColor: Color.fromCssColorString(
            drawValidity === 'invalid' ? '#ef4444' : isFirst ? '#f97316' : lineColor,
          ),
          outlineWidth: 2.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: { drawVertexIndex: i },
        label: closeHint
          ? {
              text: t('closeRing'),
              font: '10px sans-serif',
              fillColor: Color.WHITE,
              showBackground: true,
              backgroundColor: Color.fromCssColorString('#9a3412').withAlpha(0.88),
              pixelOffset: new Cartesian2(0, -18),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            }
          : undefined,
      })
    })

    // midpoint handles insert new vertices on click (available while drawing
    // and while editing a closed parcel/road before submission)
    if (drawKind !== 'measure' && drawVertices.length >= 2) {
      const edgeCount = drawKind === 'parcel' && drawVertices.length >= 3
        ? drawVertices.length
        : drawVertices.length - 1
      for (let i = 0; i < edgeCount; i++) {
        const a = drawVertices[i]
        const b = drawVertices[(i + 1) % drawVertices.length]
        if (!a || !b) continue
        viewer.entities.add({
          id: `draw-mid-${i}`,
          position: Cartesian3.fromDegrees(
            (a.lon + b.lon) / 2,
            (a.lat + b.lat) / 2,
            terrainActive ? 0 : 0,
          ),
          point: {
            pixelSize: 5,
            color: Color.fromCssColorString('#38bdf8').withAlpha(0.75),
            outlineColor: Color.WHITE,
            outlineWidth: 1,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          properties: { drawMidIndex: i },
        })
      }
    }

    // connecting boundary (open for roads/measure, closed for parcels)
    if (drawVertices.length >= 2) {
      const path = drawVertices.map((v) =>
        Cartesian3.fromDegrees(v.lon, v.lat, terrainActive ? (v.h ?? 0) : 0),
      )
      if (drawKind === 'parcel' && drawVertices.length >= 3) path.push(path[0])
      viewer.entities.add({
        id: 'draw-line',
        polyline: {
          positions: path,
          width: drawKind === 'road' ? 3 : 2,
          material: Color.fromCssColorString(lineColor).withAlpha(0.95),
          clampToGround: terrainActive,
        },
      })
    }

    // live rubber-band preview from the last vertex to the cursor
    if (drawing && drawVertices.length >= 1) {
      const last = drawVertices[drawVertices.length - 1]
      const positions = new CallbackProperty(() => {
        const cursor = drawCursorRef.current
        if (!cursor) return []
        return [
          Cartesian3.fromDegrees(last.lon, last.lat, terrainActive ? (last.h ?? 0) : 0),
          Cartesian3.fromDegrees(cursor.lon, cursor.lat, terrainActive ? (cursor.h ?? 0) : 0),
        ]
      }, false)
      viewer.entities.add({
        id: 'draw-rubber',
        polyline: {
          positions,
          width: drawKind === 'road' ? 2 : 1.5,
          material: new PolylineDashMaterialProperty({
            color: Color.fromCssColorString(lineColor).withAlpha(0.75),
            dashLength: 10,
          }),
          clampToGround: terrainActive,
        },
      })
    }
    viewer.scene.requestRender()
  }, [drawVertices, drawKind, drawValidity, drawLabel, drawCentroid, drawing, t])

  // ---- 3D navigation controller: modes, orbit, pan/fly, presets ----------
  const stopOrbitAnimation = useCallback(() => {
    const state = orbitAnimRef.current
    if (state?.frame != null) window.cancelAnimationFrame(state.frame)
    orbitAnimRef.current = null
  }, [])

  const startOrbit = useCallback(
    (
      target: Cartesian3,
      desiredHeading: number,
      desiredPitch: number,
      desiredRange: number,
    ) => {
      const viewer = viewerRef.current
      if (!viewer || viewer.isDestroyed()) return
      let state = orbitAnimRef.current
      if (!state || state.target !== target) {
        if (state?.frame != null) window.cancelAnimationFrame(state.frame)
        state = {
          target,
          currentHeading: CesiumMath.toDegrees(viewer.camera.heading),
          currentPitch: CesiumMath.toDegrees(viewer.camera.pitch),
          currentRange: Math.max(
            0.01,
            Cartesian3.distance(viewer.camera.positionWC, target),
          ),
          desiredHeading,
          desiredPitch,
          desiredRange,
          frame: null,
        }
        orbitAnimRef.current = state
      } else {
        state.desiredHeading = desiredHeading
        state.desiredPitch = desiredPitch
        state.desiredRange = desiredRange
      }
      const step = () => {
        const current = orbitAnimRef.current
        if (!current || current !== state || viewer.isDestroyed()) return
        const ease = 0.22
        const dh = shortestAngleDelta(current.currentHeading, current.desiredHeading)
        current.currentHeading = normalizeDegrees(current.currentHeading + dh * ease)
        current.currentPitch += (current.desiredPitch - current.currentPitch) * ease
        current.currentRange +=
          (current.desiredRange - current.currentRange) * ease
        const pose = localPose(
          current.target,
          current.currentHeading,
          current.currentPitch,
          current.currentRange,
        )
        viewer.camera.setView({
          destination: pose.destination,
          orientation: { direction: pose.direction, up: pose.up },
        })
        viewer.scene.requestRender()
        const done =
          Math.abs(dh) < 0.05 &&
          Math.abs(current.desiredPitch - current.currentPitch) < 0.05 &&
          Math.abs(current.desiredRange - current.currentRange) <=
            Math.max(0.001, current.desiredRange * 0.0005)
        if (done) {
          const finalPose = localPose(
            current.target,
            current.desiredHeading,
            current.desiredPitch,
            current.desiredRange,
          )
          viewer.camera.setView({
            destination: finalPose.destination,
            orientation: { direction: finalPose.direction, up: finalPose.up },
          })
          orbitAnimRef.current = null
          publishCameraSnapshot(viewer)
          return
        }
        current.frame = window.requestAnimationFrame(step)
      }
      if (state.frame == null) state.frame = window.requestAnimationFrame(step)
    },
    [publishCameraSnapshot],
  )

  const orbitBy = useCallback(
    (dHeading: number, dPitch: number) => {
      const viewer = viewerRef.current
      if (!viewer) return
      const target = orbitTargetRef.current ?? viewCenterTarget(viewer)
      orbitTargetRef.current = target
      const active = orbitAnimRef.current
      const sameTarget = active && active.target === target
      const baseHeading = sameTarget
        ? active.desiredHeading
        : CesiumMath.toDegrees(viewer.camera.heading)
      const basePitch = sameTarget
        ? active.desiredPitch
        : CesiumMath.toDegrees(viewer.camera.pitch)
      const baseRange = sameTarget
        ? active.desiredRange
        : Math.max(
            0.01,
            Cartesian3.distance(viewer.camera.positionWC, target),
          )
      startOrbit(
        target,
        normalizeDegrees(baseHeading + dHeading),
        clampPitch(basePitch + dPitch),
        baseRange,
      )
    },
    [startOrbit],
  )

  const flyToPreset = useCallback(
    (preset: ViewPreset) => {
      const viewer = viewerRef.current
      if (!viewer) return
      stopOrbitAnimation()
      navMoveDirsRef.current.clear()
      navOrbitHoldRef.current.clear()
      const camera = viewer.camera
      if (preset === 'home') {
        orbitTargetRef.current = null
        camera.flyTo({
          destination: Cartesian3.fromDegrees(
            DEFAULT_FOCUS.longitude,
            DEFAULT_FOCUS.latitude,
            DEFAULT_FOCUS.height,
          ),
          orientation: {
            heading: 0,
            pitch: -CesiumMath.PI_OVER_TWO,
            roll: 0,
          },
          duration: 1.0,
        })
        return
      }
      const target =
        navModeRef.current === 'object' && navigationTarget
          ? Cartesian3.fromDegrees(
              navigationTarget.longitude,
              navigationTarget.latitude,
              navigationTarget.height ?? 0,
            )
          : (orbitTargetRef.current ?? viewCenterTarget(viewer))
      orbitTargetRef.current = target
      const range = Math.max(0.01, Cartesian3.distance(camera.positionWC, target))
      const pose = presetHeadingPitch(
        preset,
        CesiumMath.toDegrees(camera.heading),
        CesiumMath.toDegrees(camera.pitch),
      )
      const view = localPose(target, pose.heading, pose.pitch, range)
      camera.flyTo({
        destination: view.destination,
        orientation: { direction: view.direction, up: view.up },
        duration: 0.9,
      })
    },
    [navigationTarget, stopOrbitAnimation],
  )

  const setTargetUnderCenter = useCallback(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    orbitTargetRef.current = viewCenterTarget(viewer)
    publishCameraSnapshot(viewer)
  }, [publishCameraSnapshot])

  const selectObjectTarget = useCallback(() => {
    if (!navigationTarget) return
    orbitTargetRef.current = Cartesian3.fromDegrees(
      navigationTarget.longitude,
      navigationTarget.latitude,
      navigationTarget.height ?? 0,
    )
    const viewer = viewerRef.current
    if (viewer) publishCameraSnapshot(viewer)
  }, [navigationTarget, publishCameraSnapshot])

  const handleAxisClick = useCallback((axis: AxisId, sign: 1 | -1) => {
    const viewer = viewerRef.current
    if (!viewer) return
    stopOrbitAnimation()
    const target = orbitTargetRef.current ?? viewCenterTarget(viewer)
    orbitTargetRef.current = target
    const range = Math.max(
      0.01,
      Cartesian3.distance(viewer.camera.positionWC, target),
    )
    const frame = frameForMode(navModeRef.current)
    let axisWorld: Cartesian3
    if (frame === 'ENU') {
      const basis = enuBasisAt(target)
      axisWorld =
        axis === 'X' ? basis.east : axis === 'Y' ? basis.north : basis.up
    } else {
      axisWorld =
        axis === 'X'
          ? Cartesian3.UNIT_X
          : axis === 'Y'
            ? Cartesian3.UNIT_Y
            : Cartesian3.UNIT_Z
    }
    const pose = viewFromWorldAxis(target, axisWorld, sign, range)
    viewer.camera.flyTo({
      destination: pose.destination,
      orientation: { direction: pose.direction, up: pose.up },
      duration: 0.8,
    })
  }, [stopOrbitAnimation])

  const handleModeChange = useCallback(
    (mode: NavigationMode) => {
      navModeRef.current = mode
      setNavMode(mode)
      navMoveDirsRef.current.clear()
      navOrbitHoldRef.current.clear()
      const viewer = viewerRef.current
      if (!viewer) return
      if (mode === 'object') {
        orbitTargetRef.current = navigationTarget
          ? Cartesian3.fromDegrees(
              navigationTarget.longitude,
              navigationTarget.latitude,
              navigationTarget.height ?? 0,
            )
          : viewCenterTarget(viewer)
      }
      publishCameraSnapshot(viewer)
    },
    [navigationTarget, publishCameraSnapshot],
  )

  const handleSpeedChange = useCallback(
    (next: number) => {
      const clamped = Math.max(0.25, Math.min(8, Math.round(next * 100) / 100))
      navSpeedRef.current = clamped
      setNavSpeed(clamped)
      const viewer = viewerRef.current
      if (viewer) publishCameraSnapshot(viewer)
    },
    [publishCameraSnapshot],
  )

  const setCesiumCameraInputs = useCallback((enabled: boolean) => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    viewer.scene.screenSpaceCameraController.enableInputs = enabled
  }, [])

  const handleGizmoDragStart = useCallback(() => {
    setCesiumCameraInputs(false)
  }, [setCesiumCameraInputs])
  const handleGizmoDrag = useCallback(
    (dx: number, dy: number) => {
      const delta = orbitDeltaFromDrag(dx, dy, navSpeedRef.current)
      orbitBy(delta.headingDelta, delta.pitchDelta)
    },
    [orbitBy],
  )
  const handleGizmoDragEnd = useCallback(() => {
    setCesiumCameraInputs(true)
  }, [setCesiumCameraInputs])

  const ensureNavigationLoop = useCallback(() => {
    if (navLoopFrameRef.current !== null) return
    navLoopLastRef.current = performance.now()
    const tick = (now: number) => {
      const viewer = viewerRef.current
      if (!viewer || viewer.isDestroyed()) {
        navLoopFrameRef.current = null
        return
      }
      const deltaMs = Math.min(64, Math.max(1, now - navLoopLastRef.current))
      navLoopLastRef.current = now
      const mode = navModeRef.current
      const speed = navSpeedRef.current
      const camera = viewer.camera
      const height = camera.positionCartographic?.height ?? 1
      const stepMeters = movementStepMeters(height, speed, mode, deltaMs)
      let moved = false
      if (navMoveDirsRef.current.size > 0) {
        const enu = enuBasisAt(groundTargetFallback(viewer))
        for (const direction of navMoveDirsRef.current) {
          if (mode === 'free') {
            if (direction === 'forward' || direction === 'north')
              camera.moveForward(stepMeters)
            else if (direction === 'back' || direction === 'south')
              camera.moveBackward(stepMeters)
            else if (direction === 'left' || direction === 'west')
              camera.moveLeft(stepMeters)
            else if (direction === 'right' || direction === 'east')
              camera.moveRight(stepMeters)
            else if (direction === 'up') camera.move(enu.up, stepMeters)
            else camera.move(enu.up, -stepMeters)
          } else if (direction === 'east' || direction === 'right')
            camera.move(enu.east, stepMeters)
          else if (direction === 'west' || direction === 'left')
            camera.move(enu.east, -stepMeters)
          else if (direction === 'north' || direction === 'forward')
            camera.move(enu.north, stepMeters)
          else if (direction === 'south' || direction === 'back')
            camera.move(enu.north, -stepMeters)
          else if (direction === 'up') camera.move(enu.up, stepMeters)
          else camera.move(enu.up, -stepMeters)
        }
        moved = true
        if (orbitTargetRef.current) orbitTargetRef.current = viewCenterTarget(viewer)
      }
      if (navOrbitHoldRef.current.size > 0) {
        const orbitStep = 55 * speed * (deltaMs / 1000)
        let dh = 0
        let dp = 0
        for (const direction of navOrbitHoldRef.current) {
          if (direction === 'left') dh -= orbitStep
          else if (direction === 'right') dh += orbitStep
          else if (direction === 'up') dp -= orbitStep
          else dp += orbitStep
        }
        if (dh !== 0 || dp !== 0) orbitBy(dh, dp)
      }
      if (moved) {
        viewer.scene.requestRender()
        publishCameraSnapshot(viewer)
      }
      if (
        navMoveDirsRef.current.size > 0 ||
        navOrbitHoldRef.current.size > 0
      ) {
        navLoopFrameRef.current = window.requestAnimationFrame(tick)
      } else {
        navLoopFrameRef.current = null
      }
    }
    navLoopFrameRef.current = window.requestAnimationFrame(tick)
  }, [orbitBy, publishCameraSnapshot])

  const handleMoveStart = useCallback(
    (direction: PanDirection) => {
      stopOrbitAnimation()
      navMoveDirsRef.current.add(direction)
      ensureNavigationLoop()
    },
    [ensureNavigationLoop, stopOrbitAnimation],
  )
  const handleMoveEnd = useCallback((direction: PanDirection) => {
    navMoveDirsRef.current.delete(direction)
  }, [])
  const handleOrbitStart = useCallback(
    (direction: OrbitDirection) => {
      navOrbitHoldRef.current.add(direction)
      ensureNavigationLoop()
    },
    [ensureNavigationLoop],
  )
  const handleOrbitEnd = useCallback((direction: OrbitDirection) => {
    navOrbitHoldRef.current.delete(direction)
  }, [])

  useEffect(() => {
    navModeRef.current = navMode
    navSpeedRef.current = navSpeed
  }, [navMode, navSpeed])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    if (navMode === 'object' && navigationTarget) {
      orbitTargetRef.current = Cartesian3.fromDegrees(
        navigationTarget.longitude,
        navigationTarget.latitude,
        navigationTarget.height ?? 0,
      )
    }
    publishCameraSnapshot(viewer)
  }, [navMode, navSpeed, navigationTarget, publishCameraSnapshot])

  useEffect(() => {
    return () => {
      stopOrbitAnimation()
      if (navLoopFrameRef.current !== null) {
        window.cancelAnimationFrame(navLoopFrameRef.current)
        navLoopFrameRef.current = null
      }
    }
  }, [stopOrbitAnimation])

  useEffect(() => {
    const shell = shellRef.current
    if (!shell) return
    const cancelOrbitOnMapGesture = (event: Event) => {
      const target = event.target
      if (
        target instanceof HTMLCanvasElement &&
        !target.closest('.nav-hud')
      ) {
        stopOrbitAnimation()
      }
    }
    shell.addEventListener('pointerdown', cancelOrbitOnMapGesture, true)
    shell.addEventListener('wheel', cancelOrbitOnMapGesture, {
      capture: true,
      passive: true,
    })
    return () => {
      shell.removeEventListener('pointerdown', cancelOrbitOnMapGesture, true)
      shell.removeEventListener('wheel', cancelOrbitOnMapGesture, true)
    }
  }, [stopOrbitAnimation])

  // ---- one-shot camera commands (reset / north-up / tilt / presets) ---------
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !viewCommand) return
    const camera = viewer.camera
    const kind = viewCommand.kind
    if (kind === 'zoom') {
      stopOrbitAnimation()
      navMoveDirsRef.current.clear()
      navOrbitHoldRef.current.clear()
      const currentHeight = camera.positionCartographic?.height ?? 1
      const desired =
        viewCommand.height != null
          ? clampZoomHeight(viewCommand.height)
          : zoomHeightByFactor(currentHeight, viewCommand.factor ?? 1)
      setCameraHeight(viewer, desired, viewCenterTarget(viewer))
      const carto = camera.positionCartographic
      if (carto) {
        onCameraMovedRef.current?.({
          longitude: CesiumMath.toDegrees(carto.longitude),
          latitude: CesiumMath.toDegrees(carto.latitude),
          height: carto.height,
        })
      }
      publishCameraSnapshot(viewer)
      return
    }
    if (kind === 'reset' || kind === 'home') {
      flyToPreset('home')
      return
    }
    if (
      kind === 'north' ||
      kind === 'south' ||
      kind === 'top' ||
      kind === 'bottom' ||
      kind === 'left' ||
      kind === 'right' ||
      kind === 'back'
    ) {
      flyToPreset(kind)
      return
    }
    if (
      kind === 'front' &&
      viewCommand.longitude != null &&
      viewCommand.latitude != null
    ) {
      const target = Cartesian3.fromDegrees(viewCommand.longitude, viewCommand.latitude, 0)
      const transform = Transforms.eastNorthUpToFixedFrame(target)
      const localDestination = new Cartesian3(32, -18, 10)
      const destination = Matrix4.multiplyByPoint(transform, localDestination, new Cartesian3())
      camera.flyTo({
        destination,
        orientation: {
          heading: 0,
          pitch: CesiumMath.toRadians(-16),
          roll: 0,
        },
        duration: 1.4,
        maximumHeight: 500,
      })
      return
    }
    if (kind === 'front') {
      flyToPreset('front')
      return
    }
    if (kind === 'street' && viewCommand.longitude != null && viewCommand.latitude != null) {
      const target = Cartesian3.fromDegrees(viewCommand.longitude, viewCommand.latitude)
      const transform = Transforms.eastNorthUpToFixedFrame(target)
      const destination = Matrix4.multiplyByPoint(
        transform,
        new Cartesian3(12, -8, 2),
        new Cartesian3(),
      )
      const observer = Matrix4.multiplyByPoint(
        transform,
        new Cartesian3(0, 0, 2),
        new Cartesian3(),
      )
      camera.flyTo({
        destination,
        orientation: {
          direction: Cartesian3.normalize(
            Cartesian3.subtract(observer, destination, new Cartesian3()),
            new Cartesian3(),
          ),
          up: new Cartesian3(0, 0, 1),
        },
        duration: 1.4,
        maximumHeight: 20,
      })
      return
    }
    // tilt: swing the camera to a ~45° pitch around the ground point below.
    const carto = Cartographic.fromCartesian(camera.position)
    const target = Cartesian3.fromRadians(carto.longitude, carto.latitude, 0)
    const distance = camera.positionCartographic?.height ?? 5_000_000
    const offset = new HeadingPitchRange(
      camera.heading,
      CesiumMath.toRadians(-45),
      distance,
    )
    camera.lookAt(target, offset)
    camera.lookAtTransform(Matrix4.IDENTITY)
    viewer.scene.requestRender()
  }, [viewCommand, flyToPreset, stopOrbitAnimation, publishCameraSnapshot])

  // ---- focus camera ---------------------------------------------------------
  useEffect(() => {
    if (!focus) return
    let cancelled = false
    let timer: number | null = null
    const run = () => {
      if (cancelled) return
      const viewer = viewerRef.current
      if (!viewer) {
        // Cesium is lazy-loaded; a deep link or fetched viewport can arrive
        // before the viewer exists. Retry briefly until it is ready.
        timer = window.setTimeout(run, 60)
        return
      }
      stopOrbitAnimation()
      navMoveDirsRef.current.clear()
      navOrbitHoldRef.current.clear()
      orbitTargetRef.current = Cartesian3.fromDegrees(focus.longitude, focus.latitude, 0)
      // Scale flight time with distance so planet→country→city descents stay
      // smooth without long cinematic delays; explicit durations still win.
      const current = viewer.camera.positionCartographic
      const currentHeight = Math.max(1, current?.height ?? DEFAULT_FOCUS.height)
      const heightRatio = Math.max(
        currentHeight / Math.max(1, focus.height),
        focus.height / currentHeight,
      )
      const distanceDeg = Math.hypot(
        CesiumMath.toDegrees(current?.longitude ?? 0) - focus.longitude,
        CesiumMath.toDegrees(current?.latitude ?? 0) - focus.latitude,
      )
      const duration =
        focus.duration ??
        Math.min(2.4, Math.max(0.75, 0.55 + Math.log10(heightRatio) * 0.5 + Math.min(0.4, distanceDeg / 180)))
      const focusGround = viewer.scene.globe.depthTestAgainstTerrain
        ? viewer.scene.globe.getHeight(
            Cartographic.fromDegrees(focus.longitude, focus.latitude),
          )
        : undefined
      const destinationHeight =
        focusGround !== undefined && Number.isFinite(focusGround)
          ? Math.max(focus.height, focusGround + 15)
          : focus.height
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(
          focus.longitude,
          focus.latitude,
          destinationHeight,
        ),
        duration,
      })
    }
    run()
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [focus, stopOrbitAnimation])

  useEffect(() => {
    const viewer = viewerRef.current
    const scene = viewer?.scene
    if (!viewer || !scene) return
    const target = viewMode === '2d' ? SceneMode.SCENE2D : SceneMode.SCENE3D
    // Rapid 2D/3D toggling can enter this effect while Cesium is mid-morph,
    // when the camera cartographic may still be transitional/non-finite.
    // Complete the in-flight morph first, then start the requested transition
    // from a stable camera state.
    if (scene.mode === SceneMode.MORPHING) scene.completeMorph()
    if (scene.mode === target) return

    // Preserve the current camera across the morph. Cesium otherwise animates
    // 2D/3D switches from the default home view, which loses the parcel the
    // user was inspecting (the old atlas reset to the whole planet).
    const camera = scene.camera
    // Capture the camera in cartographic space. In 2D the camera's world
    // position sits far above the map plane, so restoring `positionWC` in 3D
    // would jump to millions of metres; lon/lat/height works in both modes.
    const carto = Cartographic.clone(camera.positionCartographic)
    const validCarto =
      Number.isFinite(carto.longitude) &&
      Number.isFinite(carto.latitude) &&
      Number.isFinite(carto.height)
    const restore = () => {
      scene.morphComplete.removeEventListener(restore)
      if (viewer.isDestroyed()) return
      if (!validCarto) {
        scene.requestRender()
        return
      }
      const restoredHeight = Math.max(0.01, carto.height)
      const destination = Cartesian3.fromRadians(
        carto.longitude,
        carto.latitude,
        restoredHeight,
      )
      camera.setView({
        destination,
        orientation: {
          heading: 0,
          pitch: -CesiumMath.PI_OVER_TWO,
          roll: 0,
        },
      })
      // Cesium swaps the perspective/orthographic frustum during a morph;
      // keep the near plane at centimetre scale so 1 cm camera heights do not
      // clip the globe surface.
      const frustum = camera.frustum as unknown as { near?: number }
      if (typeof frustum.near === 'number') frustum.near = 0.001
      // Report the restored camera explicitly: setView does not always cross
      // Cesium's camera.changed threshold, and the page status bar must reflect
      // the preserved location and centimetre-scale height.
      onCameraMovedRef.current?.({
        longitude: CesiumMath.toDegrees(carto.longitude),
        latitude: CesiumMath.toDegrees(carto.latitude),
        height: restoredHeight,
      })
      scene.requestRender()
    }
    scene.morphComplete.addEventListener(restore)
    if (viewMode === '2d') scene.morphTo2D(0.7)
    else scene.morphTo3D(0.7)

    // The morph animates over 0.7 s but request-render mode only paints on
    // demand; keep requesting frames for its duration so it stays smooth.
    let tick: number | undefined
    let stop: number | undefined
    if (TIER_SETTINGS[graphicsTier].requestRenderMode) {
      tick = window.setInterval(() => scene.requestRender(), 80)
      stop = window.setTimeout(() => {
        window.clearInterval(tick)
        scene.requestRender()
      }, 900)
    }
    return () => {
      scene.morphComplete.removeEventListener(restore)
      if (tick !== undefined) window.clearInterval(tick)
      if (stop !== undefined) window.clearTimeout(stop)
    }
  }, [viewMode, graphicsTier])

  // Cesium may append its error panel asynchronously after the constructor
  // throws; keep purging leftover widget DOM so it can't overlay the 2D map.
  // (The fallback branch reuses this same div — React sees `div` → `div`.)
  useEffect(() => {
    if (!webglError) return
    const el = containerRef.current
    if (!el) return
    const clean = () => {
      el.querySelectorAll(
        ':scope > .cesium-viewer, :scope > .cesium-widget, :scope > .cesium-widget-errorPanel',
      ).forEach((n) => n.remove())
    }
    clean()
    const mo = new MutationObserver(clean)
    mo.observe(el, { childList: true })
    return () => mo.disconnect()
  }, [webglError])

  // ---- keyboard navigation (mode-aware, smooth rAF, shift-independent) ----
  useEffect(() => {
    const bindingsRef = new Map<
      string,
      { move?: PanDirection; orbit?: OrbitDirection }
    >()
    const isTypingTarget = (target: EventTarget | null) =>
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)

    const keyBinding = (
      code: string,
      mode: NavigationMode,
    ): { move?: PanDirection; orbit?: OrbitDirection } | null => {
      switch (code) {
        case 'KeyW':
          return { move: mode === 'free' ? 'forward' : 'north' }
        case 'KeyS':
          return { move: mode === 'free' ? 'back' : 'south' }
        case 'KeyA':
          return { move: mode === 'free' ? 'left' : 'west' }
        case 'KeyD':
          return { move: mode === 'free' ? 'right' : 'east' }
        case 'KeyQ':
          return { move: 'down' }
        case 'KeyE':
          return { move: 'up' }
        case 'ArrowLeft':
          return mode === 'ground' ? { move: 'west' } : { orbit: 'left' }
        case 'ArrowRight':
          return mode === 'ground' ? { move: 'east' } : { orbit: 'right' }
        case 'ArrowUp':
          return mode === 'ground' ? { move: 'north' } : { orbit: 'up' }
        case 'ArrowDown':
          return mode === 'ground' ? { move: 'south' } : { orbit: 'down' }
        default:
          return null
      }
    }

    const clearAll = () => {
      bindingsRef.clear()
      navMoveDirsRef.current.clear()
      navOrbitHoldRef.current.clear()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return
      const binding = keyBinding(event.code, navModeRef.current)
      if (!binding) return
      event.preventDefault()
      if (bindingsRef.has(event.code)) return
      bindingsRef.set(event.code, binding)
      if (binding.move) {
        stopOrbitAnimation()
        navMoveDirsRef.current.add(binding.move)
      } else if (binding.orbit) {
        navOrbitHoldRef.current.add(binding.orbit)
      }
      ensureNavigationLoop()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      const binding = bindingsRef.get(event.code)
      if (!binding) return
      bindingsRef.delete(event.code)
      if (binding.move) navMoveDirsRef.current.delete(binding.move)
      if (binding.orbit) navOrbitHoldRef.current.delete(binding.orbit)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', clearAll)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', clearAll)
      clearAll()
    }
  }, [ensureNavigationLoop, stopOrbitAnimation])

  // ---- touch navigation: one-finger orbit/pan, two-finger pan + pinch ------
  useEffect(() => {
    const shell = shellRef.current
    if (!shell) return
    const touchPointers = touchPointersRef.current
    let twoFinger:
      | {
          centerX: number
          centerY: number
          dist: number
          position: Cartesian3
          direction: Cartesian3
          up: Cartesian3
          east: Cartesian3
          north: Cartesian3
          worldUp: Cartesian3
          height: number
          pitch: number
        }
      | null = null

    const centroid = () => {
      const points = [...touchPointers.values()]
      if (points.length === 0) return null
      const x = points.reduce((sum, point) => sum + point.x, 0) / points.length
      const y = points.reduce((sum, point) => sum + point.y, 0) / points.length
      const dist =
        points.length >= 2
          ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
          : 0
      return { x, y, dist }
    }

    const captureTwoFingerStart = (viewer: CesiumWidget) => {
      const points = [...touchPointers.values()]
      if (points.length < 2) return null
      const centerX = (points[0].x + points[1].x) / 2
      const centerY = (points[0].y + points[1].y) / 2
      const dist = Math.max(
        1,
        Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
      )
      const enu = enuBasisAt(groundTargetFallback(viewer))
      const camera = viewer.camera
      return {
        centerX,
        centerY,
        dist,
        position: Cartesian3.clone(camera.positionWC, new Cartesian3()),
        direction: Cartesian3.clone(camera.directionWC, new Cartesian3()),
        up: Cartesian3.clone(camera.upWC, new Cartesian3()),
        east: Cartesian3.clone(enu.east),
        north: Cartesian3.clone(enu.north),
        worldUp: Cartesian3.clone(enu.up),
        height: Math.max(0.01, camera.positionCartographic?.height ?? 1),
        pitch: camera.pitch,
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return
      if (drawingRef.current) return
      const target = event.target
      if (!(target instanceof HTMLCanvasElement)) return
      event.preventDefault()
      event.stopPropagation()
      touchPointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      })
      if (touchPointers.size >= 2 && !twoFinger) {
        const viewer = viewerRef.current
        if (viewer) twoFinger = captureTwoFingerStart(viewer)
      }
      touchLastRef.current = centroid()
      try {
        shell.setPointerCapture(event.pointerId)
      } catch {
        /* synthetic events may not support pointer capture */
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!touchPointers.has(event.pointerId)) return
      event.preventDefault()
      event.stopPropagation()
      touchPointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      })
      const viewer = viewerRef.current
      if (!viewer) return
      const next = centroid()
      const last = touchLastRef.current
      if (!next || !last) {
        touchLastRef.current = next
        return
      }
      const camera = viewer.camera
      const count = touchPointers.size
      if (count >= 2) {
        if (!twoFinger) {
          twoFinger = captureTwoFingerStart(viewer)
          if (!twoFinger) return
        }
        // Absolute-baseline two-finger gesture: compute camera pose from the
        // gesture start so sequential pointermove events cannot drift zoom.
        const dx = next.x - twoFinger.centerX
        const dy = next.y - twoFinger.centerY
        const pan = panMetersFromDrag(dx, dy, twoFinger.height, viewer.canvas.clientHeight)
        const destination = Cartesian3.clone(twoFinger.position, new Cartesian3())
        Cartesian3.add(
          destination,
          Cartesian3.multiplyByScalar(twoFinger.east, pan.east, new Cartesian3()),
          destination,
        )
        Cartesian3.add(
          destination,
          Cartesian3.multiplyByScalar(twoFinger.north, pan.north, new Cartesian3()),
          destination,
        )
        camera.setView({
          destination,
          orientation: {
            direction: twoFinger.direction,
            up: twoFinger.up,
          },
        })
        const ratio = Math.max(0.2, Math.min(10, next.dist / twoFinger.dist))
        if (Math.abs(ratio - 1) > 0.002) {
          const desired = clampZoomHeight(twoFinger.height / ratio)
          const target =
            screenGroundTarget(viewer, next.x, next.y) ??
            groundTargetFallback(viewer)
          setCameraHeight(viewer, desired, target)
        }
        if (orbitTargetRef.current) {
          orbitTargetRef.current = viewCenterTarget(viewer)
        }
      } else if (navModeRef.current === 'ground' || navModeRef.current === 'free') {
        const dx = next.x - last.x
        const dy = next.y - last.y
        const height = Math.max(0.01, camera.positionCartographic?.height ?? 1)
        const pan = panMetersFromDrag(dx, dy, height, viewer.canvas.clientHeight)
        const enu = enuBasisAt(groundTargetFallback(viewer))
        camera.move(enu.east, pan.east)
        camera.move(enu.north, pan.north)
        if (orbitTargetRef.current) {
          orbitTargetRef.current = viewCenterTarget(viewer)
        }
      } else {
        const dx = next.x - last.x
        const dy = next.y - last.y
        const delta = orbitDeltaFromDrag(dx, dy, navSpeedRef.current)
        orbitBy(delta.headingDelta, delta.pitchDelta)
      }
      viewer.scene.requestRender()
      publishCameraSnapshot(viewer)
      touchLastRef.current = next
    }

    const endPointer = (event: PointerEvent) => {
      if (!touchPointers.has(event.pointerId)) return
      event.stopPropagation()
      touchPointers.delete(event.pointerId)
      if (touchPointers.size < 2) twoFinger = null
      touchLastRef.current =
        touchPointers.size > 0 ? centroid() : null
    }

    shell.addEventListener('pointerdown', onPointerDown, {
      capture: true,
      passive: false,
    })
    shell.addEventListener('pointermove', onPointerMove, {
      capture: true,
      passive: false,
    })
    shell.addEventListener('pointerup', endPointer, true)
    shell.addEventListener('pointercancel', endPointer, true)
    return () => {
      shell.removeEventListener('pointerdown', onPointerDown, true)
      shell.removeEventListener('pointermove', onPointerMove, true)
      shell.removeEventListener('pointerup', endPointer, true)
      shell.removeEventListener('pointercancel', endPointer, true)
      touchPointers.clear()
      touchLastRef.current = null
      twoFinger = null
    }
  }, [orbitBy, publishCameraSnapshot])

  if (webglError) {
    return (
      <div className="globe-shell">
        <div className="globe-map">
          <Suspense fallback={null}>
          {viewMode === '3d' && !drawing ? (
            <ThreeAtlasFallback
              focus={focus}
              viewCommand={viewCommand}
              offChainParcels={offChainParcels}
              buildings={buildings}
              demoMode={demoMode}
              onParcelClick={onParcelClick}
              onBuildingClick={onBuildingClick}
              highlightParcelId={highlightParcelId}
              highlightBuildingId={highlightBuildingId}
              onCameraMoved={onCameraMoved}
            />
          ) : (
            <LeafletMap
              offChainParcels={offChainParcels}
              roads={roads}
              pois={pois}
              buildings={buildings.length > 0 ? buildings : demoMode ? DEMO_BUILDINGS : []}
              plannedRoads={plannedRoads}
              drawing={drawing}
              drawKind={drawKind}
              drawVertices={drawVertices}
              drawValidity={drawValidity}
              drawLabel={drawLabel}
              drawCentroid={drawCentroid}
              onDrawVertexAdd={onDrawVertexAdd}
              onDrawVertexMove={onDrawVertexMove}
              onDrawVertexInsert={onDrawVertexInsert}
              onDrawFinish={onDrawFinish}
              onParcelClick={onParcelClick}
              onBuildingClick={onBuildingClick}
              focus={focus}
              onZoom={onMapZoom}
              onCameraMoved={onCameraMoved}
              basemap={basemap}
              resizeKey={resizeKey}
              showLabels={showLabels}
              imageryMaxLevel={TIER_SETTINGS[graphicsTier].imageryMaxLevel}
              verificationStates={verificationStates}
              timeGeometry={timeGeometry}
            />
          )}
          </Suspense>
        </div>
      </div>
    )
  }

  return (
    <div ref={shellRef} className="terra-3d-shell w-full h-full">
      <div ref={containerRef} className="w-full h-full" />
      {enableNavigation && viewMode === '3d' && navOpen && (
        <NavigationHud
          getSnapshot={getCameraSnapshot}
          subscribe={subscribeCameraSnapshot}
          mode={navMode}
          speed={navSpeed}
          onClose={onNavClose}
          hasObjectTarget={Boolean(navigationTarget)}
          onModeChange={handleModeChange}
          onSpeedChange={handleSpeedChange}
          onPreset={flyToPreset}
          onSetTargetCenter={setTargetUnderCenter}
          onSelectObjectTarget={selectObjectTarget}
          onOrbitStart={handleOrbitStart}
          onOrbitEnd={handleOrbitEnd}
          onMoveStart={handleMoveStart}
          onMoveEnd={handleMoveEnd}
          onGizmoDragStart={handleGizmoDragStart}
          onGizmoDrag={handleGizmoDrag}
          onGizmoDragEnd={handleGizmoDragEnd}
          onAxisClick={handleAxisClick}
        />
      )}
    </div>
  )
}
