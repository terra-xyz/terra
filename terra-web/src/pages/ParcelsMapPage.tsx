import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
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
import { api, parseGeoJSON, type OffChainParcel, type OsmBuildingFootprint } from '../lib/api'
import { DEMO_PARCELS, DEMO_BUILDINGS } from '../lib/demoData'
import { polygonCentroid, polygonAreaM2, type LonLat } from '../lib/geo'
import { buildingRing, buildingVisual } from '../lib/atlasLayers'
import { useAppStore } from '../store/appStore'
import { useLocale } from '../lib/locale'
import type { FocusTarget } from '../components/map/TerraGlobe'
import { useVerificationStates } from '../lib/useVerificationStates'
import VerificationSummaryCard from '../components/verification/VerificationSummaryCard'
import AssetOwnership from '../components/AssetOwnership'

// Shared Atlas map element: the same TerraGlobe/Cesium surface (with Leaflet
// fallback) used on /atlas and /demo, never a separate Leaflet-only map.

const AtlasMap = lazy(() => import('../components/map/AtlasMap'))

function parcelGeometry(parcel: OffChainParcel | null): { coordinates: number[][][] } | null {
  return parseGeoJSON<{ type?: string; coordinates: number[][][] }>(parcel?.geometry ?? null)
}

function parcelFocus(parcel: OffChainParcel | null): FocusTarget | null {
  const geo = parcelGeometry(parcel)
  const ring = geo?.coordinates?.[0]
  if (!ring || ring.length < 3) return null
  const [longitude, latitude] = polygonCentroid(ring.map(([lon, lat]) => [lon, lat] as LonLat))
  return { longitude, latitude, height: 2200, duration: 0.8 }
}

function ParcelAssetCard({ parcel }: { parcel: OffChainParcel }) {
  const { t } = useLocale()
  const geo = parcelGeometry(parcel)
  const areaM2 = parcel.area_m2 ?? 0
  return (
    <div className="parcels-map__asset-card">
      <div className="parcels-map__asset-head">
        <h4 className="parcels-map__asset-name">{parcel.name}</h4>
        <span
          className={`parcels-map__asset-status lab-badge ${
            parcel.status === 'verified'
              ? 'lab-badge-ok'
              : parcel.status === 'pending'
                ? 'lab-badge-warn'
                : 'lab-badge-mut'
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
              strokeWidth="1.5"
            />
          </svg>
          <p className="parcels-map__asset-geometry-caption">{t('geometryPreview')}</p>
        </div>
      )}
    </div>
  )
}

function BuildingAssetCard({ building }: { building: OsmBuildingFootprint }) {
  const { t } = useLocale()
  const ring = buildingRing(building)
  const area = ring ? polygonAreaM2(ring) : 0
  const visual = buildingVisual(building)
  const name = building.name || `Building #${building.osm_id}`
  return (
    <div className="parcels-map__asset-card">
      <div className="parcels-map__asset-head">
        <h4 className="parcels-map__asset-name">{name}</h4>
        <span className="parcels-map__asset-status lab-badge lab-badge-mut">asset</span>
      </div>
      <div className="parcels-map__asset-body">
        <div className="parcels-map__asset-stat">
          <span className="parcels-map__asset-stat-label">{t('areaM2')}</span>
          <span className="parcels-map__asset-stat-value">{area.toLocaleString()} m²</span>
        </div>
        <div className="parcels-map__asset-stat">
          <span className="parcels-map__asset-stat-label">{t('height')}</span>
          <span className="parcels-map__asset-stat-value">
            {visual.heightSource === 'mapped' ? '' : '~'}
            {visual.heightM.toFixed(1)} m
          </span>
        </div>
        <div className="parcels-map__asset-stat">
          <span className="parcels-map__asset-stat-label">{t('roof')}</span>
          <span className="parcels-map__asset-stat-value font-mono text-[10px] truncate">
            {visual.roofShape}
            {visual.roofShape !== 'flat' ? '' : ''}
          </span>
        </div>
      </div>
      <AssetOwnership osmId={building.osm_id} />
    </div>
  )
}

export default function ParcelsMapPage() {
  const { t } = useLocale()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const [parcels, setParcels] = useState<OffChainParcel[]>([])
  const [buildings, setBuildings] = useState<OsmBuildingFootprint[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedParcel, setSelectedParcel] = useState<OffChainParcel | null>(null)
  const [selectedBuilding, setSelectedBuilding] = useState<OsmBuildingFootprint | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      if (dataMode === 'demo') {
        setParcels(DEMO_PARCELS)
        setBuildings(DEMO_BUILDINGS)
        setSelectedParcel((prev) =>
          prev && DEMO_PARCELS.some((p) => p.id === prev.id)
            ? DEMO_PARCELS.find((p) => p.id === prev.id) ?? null
            : null,
        )
        setSelectedBuilding(null)
        setLoading(false)
        return
      }
      try {
        const [list, bldgs] = await Promise.all([api.listParcels(), api.osmBuildingFootprints(500)])
        if (cancelled) return
        setParcels(list)
        setBuildings(bldgs)
        setSelectedParcel((prev) =>
          prev && list.some((p) => p.id === prev.id)
            ? list.find((p) => p.id === prev.id) ?? null
            : null,
        )
        setSelectedBuilding(null)
      } catch (err) {
        if (cancelled) return
        setParcels([])
        setBuildings([])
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

  const focus = useMemo(
    () => parcelFocus(selectedParcel) ?? parcelFocus(parcels[0] ?? null),
    [parcels, selectedParcel],
  )

  const { verificationStates, summaries } = useVerificationStates(parcels, demoMode)
  const selectedSummary = selectedParcel ? summaries[selectedParcel.id] ?? null : null

  const mapElement = (
    <Suspense fallback={<div className="map-boot-status">{t('loadingEllipsis')}</div>}>
      <AtlasMap
        offChainParcels={parcels}
        buildings={buildings}
        onBuildingClick={(osmId) => {
          const found = buildings.find((b) => b.osm_id === osmId)
          if (found) setSelectedBuilding(found)
        }}
        roads={[]}
        pois={[]}
        plannedRoads={[]}
        drawing={false}
        drawKind="parcel"
        drawVertices={[]}
        onDrawVertexAdd={() => {}}
        onDrawFinish={() => {}}
        onParcelClick={(id) => {
          const found = parcels.find((p) => p.id === id)
          if (found) {
            setSelectedParcel(found)
            setSelectedBuilding(null)
          }
        }}
        viewMode="2d"
        focus={focus}
        basemap="imagery"
        demoMode={demoMode}
        showLabels
        graphicsTier="medium"
        autoTier
        verificationStates={verificationStates}
      />
    </Suspense>
  )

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

      <div className="parcels-map__map-container">{mapElement}</div>

      <aside className="parcels-map__sidebar">
        {selectedBuilding ? (
          <div className="parcels-map__asset-detail">
            <button
              className="parcels-map__asset-detail-close"
              onClick={() => setSelectedBuilding(null)}
              aria-label={t('close')}
            >
              <XCircle size={16} />
            </button>
            <BuildingAssetCard building={selectedBuilding} />
          </div>
        ) : selectedParcel ? (
          <div className="parcels-map__asset-detail">
            <button
              className="parcels-map__asset-detail-close"
              onClick={() => setSelectedParcel(null)}
              aria-label={t('close')}
            >
              <XCircle size={16} />
            </button>
            <ParcelAssetCard parcel={selectedParcel} />
            {selectedSummary && (
              <VerificationSummaryCard
                summary={selectedSummary}
                parcelName={selectedParcel.name}
                demoMode={demoMode}
                compact
              />
            )}
            <div className="parcels-map__asset-actions">
              <button className="btn btn-primary parcels-map__asset-btn" onClick={() => {}}>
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
            <span className="font-mono text-[10px]">
              atlas-map · {parcels.length} {t('totalParcels')}
            </span>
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
