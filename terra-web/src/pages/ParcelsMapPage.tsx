import { useEffect, useMemo, useState } from 'react'
import { MapContainer, TileLayer, Popup, Polygon, CircleMarker } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import {
  MapPin,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  DollarSign,
  Users,
  Play,
  Terminal,
  Building2,
} from 'lucide-react'
import { api, parseGeoJSON, type OffChainParcel } from '../lib/api'
import { DEMO_PARCELS } from '../lib/demoData'
import { useAppStore } from '../store/appStore'
import { useLocale } from '../lib/locale'

// ============================================================================
// Category 1: Spatial & Map-Based DePIN UIs
//
// Patterns:
//   • Helium Network Explorer — map clustering by zoom level, hotspot → on-chain asset link
//   • Deck.gl — GeoJsonLayer / PolygonLayer for PostGIS geometry rendering
//   • DIMO Network Dashboard — "Asset Health", "Ownership Status", "Earnings/Yield"
// Applied to: parcels.rs (list, geometry) + escrows.rs (deposit, settle)
// ============================================================================

function createClusters(
  parcels: OffChainParcel[],
  zoom: number,
): { id: string; lat: number; lon: number; count: number; parcels: OffChainParcel[] }[] {
  const gridSize = zoom <= 5 ? 5 : zoom <= 10 ? 3 : zoom <= 13 ? 1.5 : 0.5
  const grid = new Map<string, OffChainParcel[]>()

  for (const p of parcels) {
    const geo = parseGeoJSON<{ coordinates: number[][][] }>(p.geometry)
    if (!geo?.coordinates?.[0]?.[0]) continue
    const [lon, lat] = geo.coordinates[0][0] as [number, number]
    const cellX = Math.floor(lon / gridSize)
    const cellY = Math.floor(lat / gridSize)
    const key = `${cellX},${cellY}`
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key)!.push(p)
  }

  return Array.from(grid.entries()).map(([key, ps]) => {
    const [cellX, cellY] = key.split(',').map(Number)
    const centerLon = (cellX + 0.5) * gridSize
    const centerLat = (cellY + 0.5) * gridSize
    return {
      id: `cluster-${cellX}-${cellY}`,
      lat: centerLat,
      lon: centerLon,
      count: ps.length,
      parcels: ps,
    }
  })
}

interface ClusterPopupProps {
  parcels: OffChainParcel[]
  zoom: number
}

function ClusterPopup({ parcels, zoom }: ClusterPopupProps) {
  const { t } = useLocale()
  const showList = parcels.length <= 8 && zoom > 10
  return (
    <div className="parcels-map__cluster-popup">
      <h3 className="parcels-map__cluster-title">
        {parcels.length} {t('parcelsCount', { count: parcels.length })}
      </h3>
      {showList ? (
        <ul className="parcels-map__cluster-list">
          {parcels.map((p) => (
            <li key={p.id} className="parcels-map__cluster-item">
              <span className="parcels-map__cluster-item-name">{p.name}</span>
              <span
                className={`parcels-map__cluster-item-status lab-badge ${
                  p.status === 'verified' ? 'lab-badge-ok' : 'lab-badge-mut'
                }`}
              >
                {p.status}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="parcels-map__cluster-hint">{t('zoomToSeeParcels')}</p>
      )}
    </div>
  )
}

function ParcelAssetCard({ parcel }: { parcel: OffChainParcel }) {
  const { t } = useLocale()
  const geo = parseGeoJSON<{ coordinates: number[][][] }>(parcel.geometry)
  const areaM2 = parcel.area_m2 ?? 0
  return (
    <div className="parcels-map__asset-card">
      <div className="parcels-map__asset-head">
        <h4 className="parcels-map__asset-name">{parcel.name}</h4>
        <span
          className={`parcels-map__asset-status lab-badge ${
            parcel.status === 'verified' ? 'lab-badge-ok' : parcel.status === 'pending' ? 'lab-badge-warn' : 'lab-badge-mut'
          }`}
        >
          {parcel.status}
        </span>
      </div>
      <div className="parcels-map__asset-body">
        <div className="parcels-map__asset-stat">
          <span className="parcels-map__asset-stat-label">{t('areaM2')}</span>
          <span className="parcels-map__asset-stat-value">{areaM2.toLocaleString()} m²</span>
        </div>
        <div className="parcels-map__asset-stat">
          <span className="parcels-map__asset-stat-label">{t('holder')}</span>
          <span className="font-mono text-[10px] truncate">{parcel.holder}</span>
        </div>
      </div>
      {geo && geo.coordinates?.[0] && (
        <div className="parcels-map__asset-geometry">
          <svg className="parcels-map__asset-geometry-svg" viewBox="0 0 100 100" fill="none">
            <polygon
              points={geo.coordinates[0]
                .map((coord) => {
                  const [lon, lat] = coord as [number, number]
                  return `${((lon + 180) / 360) * 100},${((90 - lat) / 180) * 100}`
                })
                .join(' ')}
              fill="rgba(59, 130, 246, 0.15)"
              stroke="#3b82f6"
              stroke-width="1.5"
            />
          </svg>
          <p className="parcels-map__asset-geometry-caption">{t('geometryPreview')}</p>
        </div>
      )}
    </div>
  )
}

function PolygonLayer({ parcels }: { parcels: OffChainParcel[] }) {
  const polyStyle = { color: '#3b82f6', weight: 2, fillColor: 'rgba(59, 130, 246, 0.1)', fillOpacity: 0.3 }
  return (
    <div className="parcels-map__polygon-layer">
      {parcels.map((p) => {
    const geo = parseGeoJSON<{ coordinates: number[][][] }>(p.geometry)
        if (!geo?.coordinates?.[0]) return null
        return (
          <Polygon
            key={p.id}
            {...{
              positions: geo.coordinates[0].map((coord) => {
                const [lon, lat] = coord as [number, number]
                return [lat, lon] as [number, number]
              }),
              pathOptions: polyStyle,
            }}
          >
            <Popup>
              <div className="parcels-map__polygon-popup">
                <h3>{p.name}</h3>
                <p className="parcels-map__polygon-popup-status">{p.status}</p>
              </div>
            </Popup>
          </Polygon>
        )
      })}
    </div>
  )
}

export default function ParcelsMapPage() {
  const { t } = useLocale()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const [parcels, setParcels] = useState<OffChainParcel[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(10)
  const [center, setCenter] = useState<[number, number]>([4.0511, 9.7679])
  const [selectedParcel, setSelectedParcel] = useState<OffChainParcel | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      if (dataMode === 'demo') {
        setParcels(DEMO_PARCELS)
        setSelectedParcel((prev) =>
          prev && DEMO_PARCELS.some((p) => p.id === prev.id)
            ? DEMO_PARCELS.find((p) => p.id === prev.id) ?? null
            : null,
        )
        const firstDemo = DEMO_PARCELS[0]
        const demoGeo = parseGeoJSON<{ coordinates: number[][][] }>(firstDemo?.geometry ?? null)
        if (demoGeo?.coordinates?.[0]?.[0]) {
          setCenter([demoGeo.coordinates[0][0][1] as number, demoGeo.coordinates[0][0][0] as number])
        }
        setLoading(false)
        return
      }
      try {
        const list = await api.listParcels()
        if (cancelled) return
        setParcels(list)
        setSelectedParcel((prev) =>
          prev && list.some((p) => p.id === prev.id)
            ? list.find((p) => p.id === prev.id) ?? null
            : null,
        )
        if (list.length > 0) {
          const first = list[0]
          const geo = parseGeoJSON<{ coordinates: number[][][] }>(first.geometry)
          if (geo?.coordinates?.[0]?.[0]) {
            setCenter([geo.coordinates[0][0][1] as number, geo.coordinates[0][0][0] as number])
          }
        }
      } catch (err) {
        if (cancelled) return
        setParcels([])
        if (err instanceof Error) {
          setError(err.message.includes('404') ? t('noParcels') : err.message)
        } else {
          setError(t('errUnknown'))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [dataMode, t, refreshTick])

  const clusters = useMemo(() => createClusters(parcels, zoom), [parcels, zoom])
  const circleStyle = { color: '#3b82f6', fillColor: 'rgba(59, 130, 246, 0.2)', fillOpacity: 0.5, weight: 2 }

  return (
    <div className="parcels-map page-container">
      <header className="parcels-map__head">
        <div className="parcels-map__brand">
          <MapPin size={20} className="parcels-map__brand-icon" />
          <div>
            <h1 className="parcels-map__title">{t('parcelsMapTitle')}</h1>
            <p className="parcels-map__sub">{t('parcelsMapSub')}</p>
          </div>
        </div>
        <div className="parcels-map__stats">
          <div className="parcels-map__stat">
            <span className="parcels-map__stat-value">{parcels.length}</span>
            <span className="parcels-map__stat-label">{t('totalParcels')}</span>
          </div>
          <div className="parcels-map__stat">
            <span className="parcels-map__stat-value parcels-map__stat-value--verified">
              {parcels.filter((p) => p.status === 'verified').length}
            </span>
            <span className="parcels-map__stat-label">{t('verifiedParcels')}</span>
          </div>
          {demoMode && (
            <span className="data-mode-banner">{t('dataModeDemoBanner')}</span>
          )}
          <button
            className="btn btn-secondary parcels-map__refresh-btn"
            onClick={() => setRefreshTick((tick) => tick + 1)}
            disabled={loading}
          >
            <RefreshCw size={14} /> {t('refresh')}
          </button>
        </div>
      </header>

      {error && (
        <div className="parcels-map__error-toast">
          <AlertTriangle size={16} className="parcels-map__error-icon" />
          <span className="parcels-map__error-msg">{error}</span>
          <button
            className="parcels-map__error-dismiss"
            onClick={() => setError(null)}
            aria-label={t('dismissError')}
          >
            <XCircle size={14} />
          </button>
        </div>
      )}

      <div className="parcels-map__map-container">
        <MapContainer
          {...{
            center,
            zoom,
            preferCanvas: true,
            onZoomEnd: (e: { target: { getZoom: () => number } }) => setZoom(e.target.getZoom()),
            onMoveEnd: (e: { target: { getCenter: () => { lat: number; lng: number } } }) => {
              const c = e.target.getCenter()
              setCenter([c.lat, c.lng])
            },
            style: { height: '100%', width: '100%' },
          }}
        >
          <TileLayer
            {...{
              attribution: '&copy; OpenStreetMap contributors',
              url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
            }}
          />
          {zoom > 11 && (
            <PolygonLayer parcels={parcels} />
          )}
          {zoom <= 11 && clusters.map((c) => (
            <CircleMarker
              key={c.id}
              {...{
                center: [c.lat, c.lon],
                radius: Math.min(12, 6 + c.count),
                pathOptions: circleStyle,
              }}
            >
              <Popup>
                <ClusterPopup parcels={c.parcels} zoom={zoom} />
              </Popup>
            </CircleMarker>
          ))}
        </MapContainer>
      </div>

      <aside className="parcels-map__sidebar">
        {selectedParcel ? (
          <div className="parcels-map__asset-detail">
            <button
              className="parcels-map__asset-detail-close"
              onClick={() => setSelectedParcel(null)}
              aria-label={t('close')}
            >
              <XCircle size={16} />
            </button>
            <ParcelAssetCard parcel={selectedParcel} />
            <div className="parcels-map__asset-actions">
              <button
                className="btn btn-primary parcels-map__asset-btn"
                onClick={() => {
                  // Navigate to escrow flow for this parcel
                }}
              >
                <DollarSign size={14} /> {t('createEscrow')}
              </button>
              <button className="btn btn-secondary parcels-map__asset-btn">
                <ShieldCheck size={14} /> {t('viewZKProof')}
              </button>
              <button className="btn btn-secondary parcels-map__asset-btn">
                <Users size={14} /> {t('viewValidators')}
              </button>
            </div>
          </div>
        ) : (
          <div className="parcels-map__asset-placeholder">
            <Building2 size={24} className="parcels-map__asset-placeholder-icon" />
            <h3 className="parcels-map__asset-placeholder-title">{t('selectParcel')}</h3>
            <p className="parcels-map__asset-placeholder-desc">{t('selectParcelDesc')}</p>
            {parcels.length > 0 ? (
              <button
                className="btn btn-secondary parcels-map__asset-btn"
                onClick={() => setSelectedParcel(parcels[0])}
              >
                <Play size={14} /> {t('viewFirstParcel')}
              </button>
            ) : !loading && !demoMode ? (
              <>
                <p className="parcels-map__asset-placeholder-desc">{t('liveDataEmptyHint')}</p>
                <button
                  className="btn btn-secondary parcels-map__asset-btn"
                  onClick={() => setDataMode('demo')}
                >
                  {t('switchToDemo')}
                </button>
              </>
            ) : null}
          </div>
        )}
      </aside>

      <div className="parcels-map__terminal">
        <div className="parcels-map__terminal-head">
          <Terminal size={14} /> <span className="parcels-map__terminal-title">{t('spatialReadout')}</span>
        </div>
        <div className="parcels-map__terminal-body">
          <div className="parcels-map__terminal-line parcels-map__terminal-line--ok">
            <CheckCircle2 size={12} className="parcels-map__terminal-icon" />
            <span className="font-mono text-[10px]">cluster_grid_size={zoom <= 5 ? 5 : zoom <= 10 ? 3 : 1.5}</span>
            <span className="parcels-map__terminal-status ok">{t('clusteringActive')}</span>
          </div>
          {selectedParcel && (
            <div className="parcels-map__terminal-line parcels-map__terminal-line--info">
              <MapPin size={12} className="parcels-map__terminal-icon" />
              <span className="font-mono text-[10px]">{selectedParcel.name}</span>
              <span className="parcels-map__terminal-status info">{t('selected')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
