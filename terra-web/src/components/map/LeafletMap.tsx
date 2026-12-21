import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import * as L from 'leaflet'
import {
  MapContainer,
  TileLayer,
  Polygon,
  Polyline,
  CircleMarker,
  Marker,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { DEFAULT_FOCUS } from '../../lib/constants'
import {
  parseGeoJSON,
  VERIFICATION_STATE_COLORS,
  type OffChainParcel,
  type RoadRow,
  type PoiRow,
  type OsmBuildingFootprint,
  type VerificationState,
} from '../../lib/api'
import { buildingVisual, roadStyle, type PlannedRoad } from '../../lib/atlasLayers'
import { geometryVersionHash, sanitizeRing, type LonLat } from '../../lib/geo'
import { heightFromLeafletZoom, leafletZoomFromHeight } from '../../lib/lod'
import { useLocale } from '../../lib/locale'
import type { DrawVertex, TimeGeometryOverlay } from './TerraGlobe'

export interface LeafletMapProps {
  offChainParcels: OffChainParcel[]
  roads: RoadRow[]
  pois: PoiRow[]
  buildings: OsmBuildingFootprint[]
  plannedRoads: PlannedRoad[]
  drawing: boolean
  drawKind: 'parcel' | 'road' | 'measure'
  drawVertices: DrawVertex[]
  drawValidity?: 'draft' | 'valid' | 'invalid'
  drawLabel?: string | null
  drawCentroid?: { lon: number; lat: number } | null
  onDrawVertexAdd: (v: DrawVertex) => void
  onDrawVertexMove?: (index: number, v: DrawVertex) => void
  onDrawVertexInsert?: (index: number, v: DrawVertex) => void
  onDrawFinish: () => void
  onParcelClick: (id: string) => void
  onBuildingClick?: (osmId: number) => void
  focus?: { longitude: number; latitude: number; height: number; duration?: number } | null
  basemap?: 'imagery' | 'terrain' | 'osm'
  onZoom?: (zoom: number) => void
  onCameraMoved?: (cam: { longitude: number; latitude: number; height: number }) => void
  showLabels?: boolean
  /** Bumped by the layout when a panel reflows the map container; invalidates size. */
  resizeKey?: number
  /** Tier-capped native tile depth, mirroring the 3D globe's imagery budget. */
  imageryMaxLevel?: number
  /** Verification states keyed by geometry version hash. */
  verificationStates?: Record<string, VerificationState>
  /** Exact anchored geometry-version overlay from the 4D timeline. */
  timeGeometry?: TimeGeometryOverlay | null
}

const TILE_STYLES = {
  imagery: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 20,
    attribution: 'Esri, Maxar, Earthstar Geographics and the GIS User Community',
  },
  terrain: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topographic_Map/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 19,
    attribution: 'Esri, HERE, Garmin, FAO, NOAA, USGS and others',
  },
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxNativeZoom: 19,
    attribution: '© OpenStreetMap contributors',
  },
} as const

const CENTER: [number, number] = [DEFAULT_FOCUS.latitude, DEFAULT_FOCUS.longitude]
const DEFAULT_ZOOM = 13
const MAX_MAP_ZOOM = 26

type LeafletEventLike = { target?: unknown; originalEvent?: Event }
type LeafletMarkerLike = { getLatLng: () => { lat: number; lng: number } }

function vertexIcon(first: boolean): ReturnType<typeof L.divIcon> {
  return L.divIcon({
    className: 'terra-draw-icon',
    html: `<span class="terra-draw-vertex${first ? ' is-first' : ''}"></span>`,
    iconSize: first ? [22, 22] : [18, 18],
    iconAnchor: first ? [11, 11] : [9, 9],
  })
}

function labelIcon(text: string, state: 'draft' | 'valid' | 'invalid'): ReturnType<typeof L.divIcon> {
  const bg = state === 'invalid' ? '#7f1d1d' : state === 'valid' ? '#0c4a6e' : '#9a3412'
  const safe = text.replace(/[<>&]/g, '')
  return L.divIcon({
    className: 'terra-draw-icon',
    html: `<span class="terra-draw-label" style="background:${bg}">${safe}</span>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  })
}

function ClickHandler({
  drawing,
  zoomLock,
  onVertexAdd,
  onFinish,
  suppressUntilRef,
}: {
  drawing: boolean
  zoomLock: boolean
  onVertexAdd: (v: DrawVertex) => void
  onFinish: () => void
  suppressUntilRef: { current: number }
}) {
  const map = useMap()
  const lastClickRef = useRef<{ t: number; x: number; y: number } | null>(null)

  useEffect(() => {
    if (zoomLock) map.doubleClickZoom.disable()
    else map.doubleClickZoom.enable()
  }, [zoomLock, map])

  useMapEvents({
    click(e: { containerPoint: { x: number; y: number }; latlng: { lat: number; lng: number } }) {
      if (!drawing) return
      if (performance.now() < suppressUntilRef.current) return
      const now = performance.now()
      const prev = lastClickRef.current
      lastClickRef.current = { t: now, x: e.containerPoint.x, y: e.containerPoint.y }
      if (
        prev &&
        now - prev.t < 300 &&
        Math.hypot(e.containerPoint.x - prev.x, e.containerPoint.y - prev.y) < 6
      ) {
        suppressUntilRef.current = now + 400
        onFinish()
        return
      }
      onVertexAdd({ lon: e.latlng.lng, lat: e.latlng.lat })
    },
  })
  return null
}

function DrawCursorTracker({
  drawing,
  onCursor,
}: {
  drawing: boolean
  onCursor: (latlng: { lat: number; lng: number } | null) => void
}) {
  useMapEvents({
    mousemove(e: { latlng: { lat: number; lng: number } }) {
      if (drawing) onCursor({ lat: e.latlng.lat, lng: e.latlng.lng })
    },
    mouseout() {
      onCursor(null)
    },
  })
  return null
}

function ResizeInvalidator({ resizeKey }: { resizeKey: number }) {
  const map = useMap()
  useEffect(() => {
    map.invalidateSize()
  }, [map, resizeKey])
  return null
}

function ZoomBottomLeft() {
  const map = useMap()
  useEffect(() => {
    const control = L.control.zoom({ position: 'bottomleft' })
    control.addTo(map)
    return () => {
      control.remove()
    }
  }, [map])
  return null
}

function FocusController({ focus }: { focus: LeafletMapProps['focus'] }) {
  const map = useMap()
  useEffect(() => {
    if (!focus) return
    const zoom = leafletZoomFromHeight(focus.height)
    map.flyTo([focus.latitude, focus.longitude], zoom, { duration: focus.duration ?? 1.2 })
  }, [focus, map])
  return null
}

function ZoomReporter({ onZoom }: { onZoom?: (zoom: number) => void }) {
  const map = useMap()
  useEffect(() => {
    if (!onZoom) return
    const report = () => onZoom(map.getZoom())
    report()
    map.on('zoomend', report)
    return () => {
      map.off('zoomend', report)
    }
  }, [map, onZoom])
  return null
}

function MapZoomState({ onZoom }: { onZoom: (zoom: number) => void }) {
  const map = useMap()
  useMapEvents({
    zoomend: () => onZoom(map.getZoom()),
  })
  useEffect(() => {
    onZoom(map.getZoom())
  }, [map, onZoom])
  return null
}

function CameraReporter({
  onCameraMoved,
}: {
  onCameraMoved?: (cam: { longitude: number; latitude: number; height: number }) => void
}) {
  const map = useMap()
  useEffect(() => {
    if (!onCameraMoved) return
    const report = () => {
      const center = map.getCenter()
      onCameraMoved({
        longitude: center.lng,
        latitude: center.lat,
        height: heightFromLeafletZoom(map.getZoom()),
      })
    }
    report()
    map.on('moveend zoomend', report)
    return () => {
      map.off('moveend zoomend', report)
    }
  }, [map, onCameraMoved])
  return null
}

type Ring = [number, number][]

function parcelRing(parcel: OffChainParcel): Ring | null {
  const poly = parseGeoJSON<{ type: string; coordinates: number[][][] }>(parcel.geometry)
  if (!poly || poly.type !== 'Polygon') return null
  const ring = sanitizeRing(poly.coordinates[0])
  return ring.length >= 3 ? ring.map(([lon, lat]) => [lat, lon] as [number, number]) : null
}

export default function LeafletMap({
  offChainParcels,
  roads,
  pois,
  buildings,
  plannedRoads,
  drawing,
  drawKind,
  drawVertices,
  drawValidity = 'draft',
  drawLabel = null,
  drawCentroid = null,
  onDrawVertexAdd,
  onDrawVertexMove,
  onDrawVertexInsert,
  onDrawFinish,
  onParcelClick,
  onBuildingClick,
  focus,
  onZoom,
  onCameraMoved,
  basemap = 'imagery',
  resizeKey = 0,
  showLabels = true,
  imageryMaxLevel,
  verificationStates = {},
  timeGeometry = null,
}: LeafletMapProps) {
  const { t } = useLocale()
  const tiles = TILE_STYLES[basemap]
  const suppressUntilRef = useRef(0)
  const [mapZoom, setMapZoom] = useState(DEFAULT_ZOOM)
  const [cursor, setCursor] = useState<{ lat: number; lng: number } | null>(null)
  const initialZoom = focus ? leafletZoomFromHeight(focus.height) : DEFAULT_ZOOM

  const parcels = useMemo(
    () =>
      offChainParcels
        .map((p) => ({ parcel: p, ring: parcelRing(p) }))
        .filter((x): x is { parcel: OffChainParcel; ring: Ring } => x.ring !== null),
    [offChainParcels],
  )

  const drawPositions: Ring = drawVertices.map((v) => [v.lat, v.lon])
  const drawPath: Ring = drawPositions.slice()
  if (drawKind === 'parcel' && drawVertices.length >= 3) drawPath.push(drawPositions[0])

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

  const midpoints = useMemo(() => {
    if (drawKind === 'measure' || drawVertices.length < 2) return []
    const edgeCount =
      drawKind === 'parcel' && drawVertices.length >= 3
        ? drawVertices.length
        : drawVertices.length - 1
    const out: { index: number; lat: number; lon: number }[] = []
    for (let i = 0; i < edgeCount; i += 1) {
      const a = drawVertices[i]
      const b = drawVertices[(i + 1) % drawVertices.length]
      if (!a || !b) continue
      out.push({ index: i, lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 })
    }
    return out
  }, [drawKind, drawVertices])

  return (
    <MapContainer
      {...{
        center: focus ? [focus.latitude, focus.longitude] : CENTER,
        zoom: initialZoom,
        zoomControl: false,
        preferCanvas: true,
        minZoom: 0,
        maxZoom: MAX_MAP_ZOOM,
        zoomSnap: 0.25,
        zoomDelta: 0.5,
        className: 'leaflet-container',
        style: { width: '100%', height: '100%' },
      }}
    >
      <ZoomBottomLeft />
      <TileLayer
        {...{
          url: tiles.url,
          maxNativeZoom:
            imageryMaxLevel !== undefined
              ? Math.min(tiles.maxNativeZoom, imageryMaxLevel)
              : tiles.maxNativeZoom,
          maxZoom: MAX_MAP_ZOOM,
          attribution: tiles.attribution,
        }}
      />
      <ClickHandler
        drawing={drawing}
        zoomLock={drawing || drawVertices.length > 0}
        onVertexAdd={onDrawVertexAdd}
        onFinish={onDrawFinish}
        suppressUntilRef={suppressUntilRef}
      />
      <DrawCursorTracker drawing={drawing} onCursor={setCursor} />
      <FocusController focus={focus} />
      <ZoomReporter onZoom={onZoom} />
      <MapZoomState onZoom={setMapZoom} />
      <CameraReporter onCameraMoved={onCameraMoved} />
      <ResizeInvalidator resizeKey={resizeKey} />

      {mapZoom >= 13 && roads.map((road) => {
        const poly = parseGeoJSON<{ type: string; coordinates: number[][] }>(road.geometry)
        if (!poly || poly.type !== 'LineString') return null
        const style = roadStyle(road.highway)
        return (
          <Polyline
            key={`road-${road.id}`}
            positions={poly.coordinates.map(([lon, lat]) => [lat, lon] as [number, number])}
            pathOptions={{ color: style.color, weight: style.width, opacity: 0.95 }}
          />
        )
      })}

      {mapZoom >= 16 && buildings.map((building) => {
        const ring = sanitizeRing(building.geometry?.coordinates?.[0])
        if (ring.length < 3) return null
        const visual = buildingVisual(building)
        return (
          <Fragment key={`bld-${building.osm_id}`}>
          <Polygon
            key={`bld-${building.osm_id}`}
            positions={ring.map(([lon, lat]) => [lat, lon] as [number, number])}
            pathOptions={{
              color: visual.roofColour,
              fillColor: visual.wallColour,
              fillOpacity: 0.55,
              weight: 1,
            }}
            eventHandlers={{
              click: () => {
                if (drawing) return
                if (performance.now() < suppressUntilRef.current) return
                onBuildingClick?.(building.osm_id)
              },
            }}
          >
            {showLabels && building.name ? <Tooltip>{building.name}</Tooltip> : null}
          </Polygon>
          </Fragment>
        )
      })}

      {mapZoom >= 14 && pois.map((poi) => {
        const poly = parseGeoJSON<{ type: string; coordinates: number[] }>(poi.geometry)
        if (!poly || poly.type !== 'Point') return null
        const [lon, lat] = poly.coordinates
        if (lon == null || lat == null) return null
        return (
          <CircleMarker
            key={`poi-${poi.id}`}
            {...{
              center: [lat, lon],
              radius: 5,
              pathOptions: {
                color: '#ffffff',
                fillColor: '#4285f4',
                fillOpacity: 0.95,
                weight: 1.5,
              },
            }}
          >
            {showLabels && poi.name ? <Tooltip>{poi.name}</Tooltip> : null}
          </CircleMarker>
        )
      })}

      {plannedRoads.map((road) => (
        <Polyline
          key={`plan-${road.id}`}
          positions={road.vertices.map((v) => [v.lat, v.lon] as [number, number])}
          pathOptions={{ color: '#2dd4bf', weight: 4, opacity: 0.95 }}
        />
      ))}

      {mapZoom >= 15 && parcels.map(({ parcel, ring }) => {
        const ringLonLat: LonLat[] = ring.map(([lat, lon]) => [lon, lat] as LonLat)
        const gvHash = geometryVersionHash(sanitizeRing(ringLonLat))
        const state = verificationStates[gvHash]
        const style = state ? VERIFICATION_STATE_COLORS[state] : VERIFICATION_STATE_COLORS.estimated
        const superseded = state === 'superseded'
        return (
        <Polygon
          key={parcel.id}
          positions={ring}
          pathOptions={{
            color: style.outline,
            fillColor: style.fill,
            fillOpacity: superseded ? 0.05 : 0.14,
            weight: superseded ? 2 : 2.5,
            dashArray: superseded ? '8 8' : undefined,
          }}
          eventHandlers={{
            click: () => {
              if (drawing) return
              if (performance.now() < suppressUntilRef.current) return
              onParcelClick(parcel.id)
            },
          }}
        >
          <Tooltip>{parcel.name}</Tooltip>
        </Polygon>
        )
      })}

      {timeGeometry && timeGeometry.ring.length >= 3 && (() => {
        const style = VERIFICATION_STATE_COLORS[timeGeometry.state]
        const ring = sanitizeRing(timeGeometry.ring)
        if (ring.length < 3) return null
        return (
          <Polygon
            {...{
              positions: ring.map(([lon, lat]) => [lat, lon] as [number, number]),
              pathOptions: {
                color: style.outline,
                fillColor: style.fill,
                fillOpacity: 0.28,
                weight: 3,
                dashArray: timeGeometry.state === 'superseded' ? '10 8' : undefined,
              },
              interactive: false,
            }}
          />
        )
      })()}

      {drawKind === 'parcel' && drawVertices.length >= 3 && drawValidity !== 'invalid' && (
        <Polygon
          {...{
            positions: drawPositions,
            pathOptions: {
              stroke: false,
              fillColor: drawing ? '#38bdf8' : '#10b981',
              fillOpacity: 0.2,
            },
            interactive: false,
          }}
        />
      )}

      {drawLabel && drawCentroid && drawVertices.length >= 3 && (
        <Marker
          {...{
            position: [drawCentroid.lat, drawCentroid.lon],
            icon: labelIcon(drawLabel, drawValidity),
            interactive: false,
          }}
        />
      )}

      {drawVertices.length > 1 && (
        <Polyline
          {...{
            positions: drawPath,
            pathOptions: {
              color: lineColor,
              weight: drawKind === 'road' ? 3 : 2,
              opacity: 0.95,
            },
            interactive: false,
          }}
        />
      )}

      {midpoints.map((mid) => (
        <CircleMarker
          key={`draw-mid-${mid.index}`}
          {...{
            center: [mid.lat, mid.lon],
            radius: 3,
            pathOptions: {
              color: '#ffffff',
              fillColor: '#38bdf8',
              fillOpacity: 0.75,
              weight: 1,
            },
            eventHandlers: {
              click: (event: LeafletEventLike) => {
                const evt = event.originalEvent ?? (event as unknown as Event)
                L.DomEvent.stopPropagation(evt)
                if (performance.now() < suppressUntilRef.current) return
                suppressUntilRef.current = performance.now() + 350
                onDrawVertexInsert?.(mid.index + 1, { lon: mid.lon, lat: mid.lat, h: 0 })
              },
            },
          }}
        />
      ))}

      {drawVertices.map((v, i) => {
        const first = i === 0
        return (
          <Marker
            key={`draw-${i + 1}`}
            {...{
              position: [v.lat, v.lon],
              icon: vertexIcon(first),
              draggable: true,
              eventHandlers: {
                drag: (event: LeafletEventLike) => {
                  const latlng = (event.target as LeafletMarkerLike).getLatLng()
                  suppressUntilRef.current = performance.now() + 350
                  onDrawVertexMove?.(i, { lon: latlng.lng, lat: latlng.lat })
                },
                dragend: (event: LeafletEventLike) => {
                  const latlng = (event.target as LeafletMarkerLike).getLatLng()
                  suppressUntilRef.current = performance.now() + 350
                  onDrawVertexMove?.(i, { lon: latlng.lng, lat: latlng.lat })
                },
                click: (event: LeafletEventLike) => {
                  const evt = event.originalEvent ?? (event as unknown as Event)
                  L.DomEvent.stopPropagation(evt)
                  if (performance.now() < suppressUntilRef.current) return
                  if (first && drawKind === 'parcel' && drawVertices.length >= 3) {
                    onDrawFinish()
                  }
                },
              },
            }}
          >
            {first && drawKind === 'parcel' && drawVertices.length >= 3 ? (
              <Tooltip {...{ permanent: true, direction: 'top', offset: [0, -12] }}>
                {t('closeRing')}
              </Tooltip>
            ) : null}
          </Marker>
        )
      })}

      {drawing && cursor && drawVertices.length >= 1 && (
        <Polyline
          {...{
            positions: [
              [drawVertices[drawVertices.length - 1].lat, drawVertices[drawVertices.length - 1].lon],
              [cursor.lat, cursor.lng],
            ],
            pathOptions: {
              color: lineColor,
              weight: 1.5,
              opacity: 0.75,
              dashArray: '5 6',
            },
            interactive: false,
          }}
        />
      )}
    </MapContainer>
  )
}
