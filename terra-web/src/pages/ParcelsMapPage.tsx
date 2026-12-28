import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react'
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
import { api, type OffChainParcel, type OsmBuildingFootprint } from '../lib/api'
import { DEMO_PARCELS, DEMO_BUILDINGS } from '../lib/demoData'
import {
  areaPartsAreaM2,
  areaPartsBbox,
  areaPartsCentroid,
  parseAreaParts,
  polygonAreaM2,
  type AreaPart,
} from '../lib/geo'
import { buildingRing, buildingVisual } from '../lib/atlasLayers'
import { useAppStore } from '../store/appStore'
import { useLocale } from '../lib/locale'
import type { FocusTarget } from '../components/map/TerraGlobe'
import { useVerificationStates } from '../lib/useVerificationStates'
import VerificationSummaryCard from '../components/verification/VerificationSummaryCard'
import AssetOwnership from '../components/AssetOwnership'
import { fetchOpenData } from '../lib/openData/engine'
import type { OpenDataStoryEvent } from '../lib/openData/types'
import { useActivityStore } from '../lib/activityStore'
import { mergeParcels } from '../lib/dataMode'
import { parseAtlasUrl } from '../lib/urlState'
import {
  isIllustrativeParcel,
  ILLUSTRATIVE_PARCEL_LABEL,
} from '../lib/openData/localIllustrative'

// Shared Atlas map element: the same TerraGlobe/Cesium surface (with Leaflet
// fallback) used on /atlas and /demo, never a separate Leaflet-only map.

const AtlasMap = lazy(() => import('../components/map/AtlasMap'))

function parcelFocus(parcel: OffChainParcel | null): FocusTarget | null {
  const centroid = areaPartsCentroid(parseAreaParts(parcel?.geometry ?? null))
  if (!centroid) return null
  const [longitude, latitude] = centroid
  return { longitude, latitude, height: 2200, duration: 0.8 }
}

/** SVG preview path covering all Polygon/MultiPolygon parts and holes. */
function geometryPreview(parts: AreaPart[]): string | null {
  const bbox = areaPartsBbox(parts)
  if (!bbox) return null
  const width = Math.max(1e-9, bbox.maxLon - bbox.minLon)
  const height = Math.max(1e-9, bbox.maxLat - bbox.minLat)
  const project = ([lon, lat]: [number, number]) => {
    const x = ((lon - bbox.minLon) / width) * 90 + 5
    const y = ((bbox.maxLat - lat) / height) * 90 + 5
    return `${x.toFixed(2)},${y.toFixed(2)}`
  }
  const ringPath = (ring: [number, number][]) =>
    `M ${ring.map(project).join(' L ')} Z`
  return parts
    .flatMap((part) => [part.outer, ...part.holes].map(ringPath))
    .join(' ')
}

function ParcelAssetCard({
  parcel,
  openDataMode = false,
}: {
  parcel: OffChainParcel
  openDataMode?: boolean
}) {
  const { t } = useLocale()
  const parts = useMemo(() => parseAreaParts(parcel.geometry), [parcel.geometry])
  const areaM2 = parcel.area_m2 ?? areaPartsAreaM2(parts)
  const previewPath = useMemo(() => geometryPreview(parts), [parts])
  const illustrative = isIllustrativeParcel(parcel)
  return (
    <div className="parcels-map__asset-card">
      <div className="parcels-map__asset-head">
        <h4 className="parcels-map__asset-name">{parcel.name}</h4>
        {openDataMode ? (
          <span
            className="parcels-map__asset-status lab-badge lab-badge-warn"
            title={illustrative ? ILLUSTRATIVE_PARCEL_LABEL : undefined}
          >
            {illustrative ? ILLUSTRATIVE_PARCEL_LABEL : t('openDataObservationBadge')}
          </span>
        ) : (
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
        )}
      </div>
      {illustrative && (
        <p className="text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded p-1.5 mb-2">
          {t('openDataIllustrativeParcelNote')}
        </p>
      )}
      <div className="parcels-map__asset-body">
        <div className="parcels-map__asset-stat">
          <span className="parcels-map__asset-stat-label">{t('areaM2')}</span>
          <span className="parcels-map__asset-stat-value">{areaM2.toLocaleString()} m²</span>
        </div>
        <div className="parcels-map__asset-stat">
          <span className="parcels-map__asset-stat-label">{t('holder')}</span>
          <span className="font-mono text-[10px] truncate">{parcel.holder || '—'}</span>
        </div>
      </div>
      {previewPath && (
        <div className="parcels-map__asset-geometry">
          <svg className="parcels-map__asset-geometry-svg" viewBox="0 0 100 100" fill="none">
            <path
              d={previewPath}
              fill="rgba(59, 130, 246, 0.15)"
              fillRule="evenodd"
              stroke="#3b82f6"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <p className="parcels-map__asset-geometry-caption">{t('geometryPreview')}</p>
        </div>
      )}
    </div>
  )
}

function BuildingAssetCard({
  building,
  openDataMode = false,
}: {
  building: OsmBuildingFootprint
  openDataMode?: boolean
}) {
  const { t } = useLocale()
  const ring = buildingRing(building)
  const area = ring ? polygonAreaM2(ring) : 0
  const visual = buildingVisual(building)
  const name = building.name || `Building #${building.osm_id}`
  return (
    <div className="parcels-map__asset-card">
      <div className="parcels-map__asset-head">
        <h4 className="parcels-map__asset-name">{name}</h4>
        <span className="parcels-map__asset-status lab-badge lab-badge-mut">
          {openDataMode ? t('openDataObservationBadge') : 'asset'}
        </span>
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
      {!openDataMode && <AssetOwnership osmId={building.osm_id} />}
    </div>
  )
}

export default function ParcelsMapPage() {
  const { t } = useLocale()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const openDataAttribution = useAppStore((s) => s.openDataAttribution)
  const openDataParcelSourceCovered = useAppStore((s) => s.openDataParcelSourceCovered)
  const demoMode = dataMode === 'demo'
  const demoOpenMode = dataMode === 'demo-open'
  const initialUrlState = useMemo(() => parseAtlasUrl(window.location.search), [])
  // Apply ?mode= before the data effect so direct demo-open/demo URLs never
  // issue a live API request from a persisted/default live session.
  const [modeReady, setModeReady] = useState(
    () => !initialUrlState.mode || initialUrlState.mode === useAppStore.getState().dataMode,
  )
  /* eslint-disable react-hooks/set-state-in-effect -- URL query is an external system; apply it synchronously before paint */
  useLayoutEffect(() => {
    if (initialUrlState.mode && initialUrlState.mode !== useAppStore.getState().dataMode) {
      setDataMode(initialUrlState.mode)
    }
    setModeReady(true)
  }, [initialUrlState.mode, setDataMode])
  /* eslint-enable react-hooks/set-state-in-effect */
  const [parcels, setParcels] = useState<OffChainParcel[]>([])
  const [buildings, setBuildings] = useState<OsmBuildingFootprint[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedParcel, setSelectedParcel] = useState<OffChainParcel | null>(null)
  const [selectedBuilding, setSelectedBuilding] = useState<OsmBuildingFootprint | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => {
    if (!modeReady) return
    let cancelled = false
    const controller = new AbortController()
    const applyLists = (list: OffChainParcel[], bldgs: OsmBuildingFootprint[]) => {
      setParcels(list)
      setBuildings(bldgs)
      setSelectedParcel((prev) =>
        prev && list.some((p) => p.id === prev.id)
          ? list.find((p) => p.id === prev.id) ?? null
          : null,
      )
      setSelectedBuilding(null)
    }
    ;(async () => {
      setLoading(true)
      setError(null)
      if (dataMode === 'demo') {
        applyLists(DEMO_PARCELS, DEMO_BUILDINGS)
        setLoading(false)
        return
      }
      if (dataMode === 'demo-open') {
        const store = useAppStore.getState()
        if (refreshTick === 0 && (store.openDataParcels.length > 0 || store.openDataBuildings.length > 0)) {
          const merged = mergeParcels(store.localParcels, store.openDataParcels)
          store.setOpenData({ openDataParcels: merged })
          applyLists(merged, store.openDataBuildings)
          setError(store.openDataError)
          setLoading(false)
          return
        }
        store.setOpenData({ openDataLoading: true, openDataError: null })
        try {
          // Viewport-bounded central Paris query (IGN cadastre coverage).
          const pushEvent = (ev: OpenDataStoryEvent) => {
            useAppStore.getState().addOpenDataEvent(ev)
            useActivityStore.getState().push({
              id: `${ev.runId ?? 'od'}:${ev.seq}`,
              at: Date.now(),
              kind: ev.kind,
              summary: ev.detail,
              source: ev.source === 'simulated' ? 'open-data-sim' : 'open-data',
            })
          }
          const state = await fetchOpenData(
            { minx: 2.345, miny: 48.853, maxx: 2.36, maxy: 48.86 },
            controller.signal,
            pushEvent,
          )
          if (cancelled) return
          const locals = useAppStore.getState().localParcels
          const mergedParcels = mergeParcels(locals, state.parcels)
          useAppStore.getState().setOpenData({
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
          applyLists(mergedParcels, state.buildings)
          setError(state.error)
        } catch (err) {
          if (cancelled) return
          const message = err instanceof Error ? err.message : t('errUnknown')
          useAppStore.getState().setOpenData({ openDataLoading: false, openDataError: message })
          applyLists([], [])
          setError(message)
        } finally {
          if (!cancelled) setLoading(false)
        }
        return
      }
      try {
        const [list, bldgs] = await Promise.all([api.listParcels(), api.osmBuildingFootprints(500)])
        if (cancelled) return
        applyLists(list, bldgs)
      } catch (err) {
        if (cancelled) return
        applyLists([], [])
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
      controller.abort()
    }
  }, [modeReady, dataMode, t, refreshTick])

  const focus = useMemo(
    () =>
      parcelFocus(selectedParcel) ??
      parcelFocus(parcels[0] ?? null) ??
      (demoOpenMode
        ? { longitude: 2.3522, latitude: 48.8566, height: 2200, duration: 0.8 }
        : null),
    [parcels, selectedParcel, demoOpenMode],
  )

  const { verificationStates, summaries } = useVerificationStates(
    parcels,
    demoMode,
    demoOpenMode,
  )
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
        {demoOpenMode && (
          <div className="rounded border border-amber-200 bg-amber-50 p-2 mb-2 text-[11px] text-amber-900">
            <div className="font-semibold">{t('openDataObservationBadge')}</div>
            <p>{t('openDataEvidenceFootnote')}</p>
            {openDataAttribution.length > 0 && (
              <p className="text-[10px] mt-1 break-words">{openDataAttribution.join(' · ')}</p>
            )}
            {!loading && !openDataParcelSourceCovered && (
              <p className="text-[10px] mt-1">{t('openDataNoParcelSourceHint')}</p>
            )}
          </div>
        )}
        {selectedBuilding ? (
          <div className="parcels-map__asset-detail">
            <button
              className="parcels-map__asset-detail-close"
              onClick={() => setSelectedBuilding(null)}
              aria-label={t('close')}
            >
              <XCircle size={16} />
            </button>
            <BuildingAssetCard building={selectedBuilding} openDataMode={demoOpenMode} />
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
            <ParcelAssetCard parcel={selectedParcel} openDataMode={demoOpenMode} />
            {selectedSummary && (
              <VerificationSummaryCard
                summary={selectedSummary}
                parcelName={selectedParcel.name}
                demoMode={demoMode}
                openDataMode={demoOpenMode}
                compact
              />
            )}
            {!demoOpenMode && (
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
            )}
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
            ) : !loading && !demoMode && !demoOpenMode ? (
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
