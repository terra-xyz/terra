import { useMemo, useState } from 'react'
import { useAppStore, type OnChainParcelItem } from '../../store/appStore'
import type { OffChainParcel } from '../../lib/api'
import type { OsmBuildingFootprint } from '../../lib/api'
import { buildingVisual } from '../../lib/atlasLayers'
import { PARCEL_STATUS } from '../../lib/constants'
import { Loader2, RefreshCw, Search, X } from 'lucide-react'
import { useLocale } from '../../lib/locale'
import { isIllustrativeParcel, ILLUSTRATIVE_PARCEL_LABEL } from '../../lib/openData/localIllustrative'

interface Props {
  onSelect: (p: OnChainParcelItem) => void
  onSelectOffChain: (p: OffChainParcel) => void
  buildings?: OsmBuildingFootprint[]
  onSelectBuilding?: (building: OsmBuildingFootprint) => void
  selectedBuildingId?: number | null
  onRefreshOpenData?: () => void
}

export default function ParcelListPanel({
  onSelect,
  onSelectOffChain,
  buildings = [],
  onSelectBuilding,
  selectedBuildingId,
  onRefreshOpenData,
}: Props) {
  const { t } = useLocale()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | 'parcels' | 'buildings'>('all')
  const [visibleCount, setVisibleCount] = useState(12)
  const parcels = useAppStore((s) => s.parcels)
  const loading = useAppStore((s) => s.loadingParcels)
  const error = useAppStore((s) => s.parcelsError)
  const refresh = useAppStore((s) => s.refreshParcels)
  const selected = useAppStore((s) => s.selectedParcel)
  const offChainParcels = useAppStore((s) => s.offChainParcels)
  const loadingOffChain = useAppStore((s) => s.loadingOffChain)
  const offChainError = useAppStore((s) => s.offChainError)
  const openDataParcels = useAppStore((s) => s.openDataParcels)
  const openDataLoading = useAppStore((s) => s.openDataLoading)
  const openDataError = useAppStore((s) => s.openDataError)
  const openDataParcelSourceCovered = useAppStore((s) => s.openDataParcelSourceCovered)
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const demoOpenMode = dataMode === 'demo-open'
  const mapParcels = demoOpenMode ? openDataParcels : offChainParcels
  const selectedOff = useAppStore((s) => s.selectedOffChain)
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filteredParcels = useMemo(
    () =>
      parcels.filter((p) =>
        `${p.account.name} ${p.holder}`.toLocaleLowerCase().includes(normalizedQuery),
      ),
    [parcels, normalizedQuery],
  )
  const filteredOffChainParcels = useMemo(
    () =>
      mapParcels.filter((p) =>
        `${p.name} ${p.holder} ${p.status}`.toLocaleLowerCase().includes(normalizedQuery),
      ),
    [mapParcels, normalizedQuery],
  )
  const filteredBuildings = useMemo(
    () =>
      buildings.filter((building) =>
        `${building.name ?? ''} ${building.building ?? ''}`.toLocaleLowerCase().includes(normalizedQuery),
      ),
    [buildings, normalizedQuery],
  )

  if (
    loading ||
    (dataMode === 'live' && loadingOffChain && mapParcels.length === 0) ||
    (demoOpenMode && openDataLoading && mapParcels.length === 0 && buildings.length === 0)
  ) {
    // Show a spinner while the open-data query is in flight.
    return (
      <div className="p-3 flex justify-center py-6">
        <Loader2 size={18} className="animate-spin text-muted" />
      </div>
    )
  }

  if (parcels.length === 0 && mapParcels.length === 0 && buildings.length === 0) {
    const emptyError =
      error ?? (dataMode === 'live' ? offChainError : demoOpenMode ? openDataError : null)
    return (
      <div className="p-3 text-center">
        <p className="text-muted text-[12px] mb-2">
          {emptyError
            ? emptyError
            : demoOpenMode && !openDataParcelSourceCovered
              ? t('openDataNoParcelSourceHint')
              : t('noParcelsYet')}
        </p>
        {dataMode === 'live' && (
          <p className="text-muted text-[11px] mb-2">{t('liveDataEmptyHint')}</p>
        )}
        <div className="flex gap-2">
          <button
            className="btn btn-secondary flex-1 justify-center"
            onClick={demoOpenMode && onRefreshOpenData ? onRefreshOpenData : refresh}
          >
            <RefreshCw size={14} /> {t('refresh')}
          </button>
          {dataMode === 'live' && (
            <button className="btn btn-ghost flex-1 justify-center" onClick={() => setDataMode('demo')}>
              {t('switchToDemo')}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="parcel-list">
      <label className="parcel-search">
        <Search size={15} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('searchParcels')}
          aria-label={t('searchParcels')}
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label={t('clearSearch')}>
            <X size={14} />
          </button>
        )}
      </label>
      <div className="atlas-inventory-filter" role="group" aria-label="Object type">
        {(['all', 'parcels', 'buildings'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={kind === item ? 'active' : ''}
            onClick={() => {
              setKind(item)
              setVisibleCount(12)
            }}
            aria-pressed={kind === item}
          >
            {item === 'all' ? 'All' : item === 'parcels' ? 'Parcels' : 'Buildings'}
          </button>
        ))}
      </div>

      {(kind === 'all' || kind === 'parcels') && filteredParcels.length > 0 && (
        <>
          <div className="flex items-center gap-2 px-3 py-1.5">
            <span className="text-[12px] font-semibold flex-1">
              {t('onChainParcels')} <span className="text-muted">({filteredParcels.length})</span>
            </span>
            <button className="btn btn-ghost p-1" onClick={refresh} title={t('refresh')}>
              <RefreshCw size={13} />
            </button>
          </div>
          <ul className="max-h-[300px] overflow-y-auto">
            {filteredParcels.slice(0, visibleCount).map((p) => {
              const active = selected?.address === p.address
              return (
                <li key={p.address}>
                  <button
                    onClick={() => onSelect(p)}
                    className={`w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-bg border-l-2 ${
                      active ? 'border-emerald-500 bg-emerald-50' : 'border-transparent'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="truncate text-[13px]">{p.account.name}</div>
                      <div className="font-mono text-[10px] text-muted truncate">
                        {(p.holder || '?').slice(0, 10)}…
                      </div>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 shrink-0">
                      {PARCEL_STATUS[p.account.status] ? t(PARCEL_STATUS[p.account.status]) : '?'}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {(kind === 'all' || kind === 'parcels') && filteredOffChainParcels.length > 0 && (
        <>
          <div className="flex items-center gap-2 px-3 py-1.5 mt-1">
            <span className="text-[12px] font-semibold flex-1">
              {t('mapParcels')} <span className="text-muted">({filteredOffChainParcels.length})</span>
            </span>
            {demoMode && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                {t('demoDataBadge')}
              </span>
            )}
            {demoOpenMode && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                {t('atlasModeOpenDataDemo')}
              </span>
            )}
            {demoOpenMode && onRefreshOpenData && (
              <button
                type="button"
                className="btn btn-ghost p-1"
                onClick={onRefreshOpenData}
                title={t('refresh')}
                aria-label={t('refresh')}
              >
                <RefreshCw size={13} />
              </button>
            )}
          </div>
          <ul className="max-h-[300px] overflow-y-auto">
            {filteredOffChainParcels.slice(0, visibleCount).map((p) => {
              const active = selectedOff?.id === p.id
              return (
                <li key={p.id}>
                  <button
                    onClick={() => onSelectOffChain(p)}
                    className={`w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-bg border-l-2 ${
                      active ? 'border-emerald-500 bg-emerald-50' : 'border-transparent'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="truncate text-[13px]">{p.name}</div>
                      <div className="font-mono text-[10px] text-muted truncate">
                        {p.area_m2 != null ? `${p.area_m2.toFixed(0)} m²` : t('noArea')} ·{' '}
                        {p.holder.slice(0, 12)}…
                      </div>
                      {isIllustrativeParcel(p) && (
                        <div
                          className="text-[9px] text-amber-800 truncate"
                          title={ILLUSTRATIVE_PARCEL_LABEL}
                        >
                          {ILLUSTRATIVE_PARCEL_LABEL}
                        </div>
                      )}
                    </div>
                    {isIllustrativeParcel(p) ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 shrink-0 font-semibold">
                        {t('openDataIllustrativeShort')}
                      </span>
                    ) : (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 shrink-0 capitalize">
                        {p.status}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {(kind === 'all' || kind === 'buildings') && filteredBuildings.length > 0 && onSelectBuilding && (
        <>
          <div className="flex items-center gap-2 px-3 py-1.5 mt-1">
            <span className="text-[12px] font-semibold flex-1">
              Buildings <span className="text-muted">({filteredBuildings.length})</span>
            </span>
          </div>
          <ul className="atlas-sidebar-object-list">
            {filteredBuildings.slice(0, visibleCount).map((building) => {
              const active = selectedBuildingId === building.osm_id
              const visual = buildingVisual(building)
              return (
                <li key={building.osm_id}>
                  <button
                    type="button"
                    onClick={() => onSelectBuilding(building)}
                    className={`atlas-sidebar-object-row ${active ? 'active' : ''}`}
                  >
                    <span>
                      <strong>{building.name ?? `Building ${building.osm_id}`}</strong>
                      <small>
                        {building.building ?? 'building'} · {visual.heightSource === 'mapped' ? '' : '~'}
                        {visual.heightM.toFixed(0)} m ·{' '}
                        {visual.heightSource === 'mapped'
                          ? t('bldHeightBadgeMapped')
                          : visual.heightSource === 'levels'
                            ? t('bldHeightBadgeLevels')
                            : t('bldHeightBadgeEstimated')}
                      </small>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {(kind === 'buildings'
        ? filteredBuildings.length
        : kind === 'parcels'
          ? filteredOffChainParcels.length
          : filteredOffChainParcels.length + filteredBuildings.length
      ) > visibleCount && (
        <button type="button" className="atlas-load-more" onClick={() => setVisibleCount((count) => count + 12)}>
          Load more
        </button>
      )}
      {filteredParcels.length === 0 && filteredOffChainParcels.length === 0 && (
        <p className="parcel-search-empty">
          {normalizedQuery ? t('noParcelsMatch', { q: query.trim() }) : t('noParcelsDisplay')}
        </p>
      )}
    </div>
  )
}
