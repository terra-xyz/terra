import { useEffect, useMemo, useState } from 'react'
import type { OffChainParcel, OsmBuildingFootprint } from '../../lib/api'
import type { ObservedParcel, ObservedBuilding } from '../../lib/openData/types'
import {
  areaPartsAreaM2,
  areaPartsBbox,
  areaPartsCentroid,
  areaPartsDigest,
  areaPartsPerimeterM,
  areaPartsVertexCount,
  parseAreaParts,
} from '../../lib/geo'
import { buildingVisual } from '../../lib/atlasLayers'
import { useAppStore } from '../../store/appStore'
import { useLocale, type TranslationKey } from '../../lib/locale'
import {
  isIllustrativeParcel,
  ILLUSTRATIVE_PARCEL_LABEL,
} from '../../lib/openData/localIllustrative'
import {
  Box,
  Building2,
  Eye,
  FileText,
  Footprints,
  History,
  Landmark,
  Layers,
  Loader2,
  MapPin,
  ScrollText,
  ShieldAlert,
  Users,
} from 'lucide-react'

interface Props {
  parcel: OffChainParcel
  onView3D?: () => void
  onFrontView?: () => void
  onStreetView?: () => void
  onSelectBuilding?: (building: OsmBuildingFootprint) => void
}

type DetailTab = 'zone' | 'assets' | 'rights' | 'parties' | 'evidence' | 'history'

const TABS: { id: DetailTab; labelKey: TranslationKey; icon: typeof MapPin }[] = [
  { id: 'zone', labelKey: 'openDataTabZone', icon: MapPin },
  { id: 'assets', labelKey: 'openDataTabAssets', icon: Building2 },
  { id: 'rights', labelKey: 'openDataTabRights', icon: ScrollText },
  { id: 'parties', labelKey: 'openDataTabParties', icon: Users },
  { id: 'evidence', labelKey: 'openDataTabEvidence', icon: FileText },
  { id: 'history', labelKey: 'openDataTabHistory', icon: History },
]

function heightLabelKey(source: string): TranslationKey {
  if (source === 'mapped') return 'bldHeightMapped'
  if (source === 'levels') return 'bldHeightLevels'
  return 'bldHeightEstimated'
}

function actorLabelKey(role: string): TranslationKey {
  if (role === 'co-owner') return 'openDataRoleCoOwner'
  if (role === 'manager') return 'openDataRoleManager'
  if (role === 'beneficiary') return 'openDataRoleBeneficiary'
  return 'openDataRoleOwner'
}

function rightTypeLabelKey(type: string): TranslationKey {
  if (type === 'lease') return 'openDataRightLease'
  if (type === 'mortgage') return 'openDataRightMortgage'
  if (type === 'easement') return 'openDataRightEasement'
  return 'openDataRightOwnership'
}

export default function OpenDataParcelPanel({
  parcel,
  onView3D,
  onFrontView,
  onStreetView,
  onSelectBuilding,
}: Props) {
  const { t } = useLocale()
  const [tab, setTab] = useState<DetailTab>('zone')
  const observed = parcel as ObservedParcel
  const evidence = observed.__evidence
  const illustrative = isIllustrativeParcel(parcel) || Boolean(evidence?.illustrative)
  const parts = useMemo(() => parseAreaParts(parcel.geometry), [parcel.geometry])
  const metrics = useMemo(() => {
    if (parts.length === 0) return null
    const centroid = areaPartsCentroid(parts)
    const bbox = areaPartsBbox(parts)
    if (!centroid || !bbox) return null
    return {
      area: parcel.area_m2 ?? areaPartsAreaM2(parts),
      perimeter: areaPartsPerimeterM(parts),
      vertices: areaPartsVertexCount(parts),
      centroid,
      bbox,
    }
  }, [parts, parcel.area_m2])

  const ringKey = useMemo(() => JSON.stringify(parts), [parts])
  const [digestState, setDigestState] = useState<{ key: string; digest: string } | null>(null)
  useEffect(() => {
    if (parts.length === 0) return
    let cancelled = false
    areaPartsDigest(parts).then((digest) => {
      if (!cancelled) setDigestState({ key: ringKey, digest })
    })
    return () => {
      cancelled = true
    }
  }, [parts, ringKey])
  const digest = digestState?.key === ringKey ? digestState.digest : null

  const links = useAppStore((s) => s.openDataLinks)
  const buildings = useAppStore((s) => s.openDataBuildings) as ObservedBuilding[]
  const rights = useAppStore((s) => s.openDataRights)
  const parties = useAppStore((s) => s.openDataParties)
  const events = useAppStore((s) => s.openDataEvents)

  const parcelLinks = useMemo(
    () => links.filter((link) => link.parcelId === parcel.id),
    [links, parcel.id],
  )
  const linkedBuildings = useMemo(() => {
    const byId = new Map<string, { link: (typeof parcelLinks)[number]; building: OsmBuildingFootprint }>()
    for (const link of parcelLinks) {
      if (link.confidence === 'unassigned') continue
      const building = buildings.find((b) => String(b.osm_id) === String(link.buildingId))
      if (building) byId.set(String(building.osm_id), { link, building })
    }
    return [...byId.values()]
  }, [buildings, parcelLinks])

  const parcelRights = useMemo(
    () => rights.filter((right) => right.parcelId === parcel.id),
    [rights, parcel.id],
  )
  const parcelParties = useMemo(() => {
    const ids = new Set(parcelRights.map((right) => right.partyId))
    return parties.filter((party) => ids.has(party.id))
  }, [parcelRights, parties])

  const attributes = Object.entries(evidence?.attributes ?? observed.__attributes ?? {})
  const recentEvents = events.slice(0, 12)
  const canLink = Boolean(evidence?.sourceUrl?.startsWith('http'))

  return (
    <div className="p-3 text-sm space-y-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold truncate">{parcel.name}</h3>
        <span className="flex items-center gap-1.5 shrink-0">
          {illustrative ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 font-semibold">
              {t('openDataIllustrativeShort')}
            </span>
          ) : (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
              {t('openDataObservationBadge')}
            </span>
          )}
        </span>
      </div>

      {illustrative && (
        <div
          className="rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950 space-y-1"
          role="note"
        >
          <div className="font-semibold flex items-center gap-1">
            <ShieldAlert size={12} /> {ILLUSTRATIVE_PARCEL_LABEL}
          </div>
          <p className="text-[10px] leading-snug">{t('openDataIllustrativeParcelNote')}</p>
        </div>
      )}

      <p className="text-[11px] text-muted">
        {illustrative ? t('openDataIllustrativeParcelNote') : t('openDataEvidenceFootnote')}
      </p>

      <div className="flex flex-wrap gap-1 border-b pb-2" role="tablist" aria-label={t('openDataParcelSections')}>
        {TABS.map(({ id, labelKey, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`px-2 py-1 rounded text-[11px] inline-flex items-center gap-1 border ${
              tab === id
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold'
                : 'border-transparent text-muted hover:bg-slate-50'
            }`}
            onClick={() => setTab(id)}
          >
            <Icon size={11} /> {t(labelKey)}
          </button>
        ))}
      </div>

      {tab === 'zone' && (
        <div className="space-y-2" role="tabpanel">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
            <div className="flex justify-between">
              <dt className="text-muted">{t('labelArea')}</dt>
              <dd className="font-medium">{metrics ? `${metrics.area.toFixed(2)} m²` : '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('labelPerimeter')}</dt>
              <dd className="font-medium">{metrics ? `${metrics.perimeter.toFixed(2)} m` : '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('labelVertices')}</dt>
              <dd className="font-medium">{metrics ? metrics.vertices : '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataGeometryParts')}</dt>
              <dd className="font-medium">{parts.length}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataSource')}</dt>
              <dd className="font-medium text-right break-all">{evidence?.sourceId ?? '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataCache')}</dt>
              <dd className="font-mono text-right capitalize">{evidence?.cacheStatus ?? '—'}</dd>
            </div>
          </dl>
          {metrics && (
            <div className="border rounded p-2 text-[11px] space-y-1">
              <h4 className="font-semibold flex items-center gap-1">
                <Layers size={12} /> {t('labelGeometry')}
              </h4>
              <p className="font-mono text-[10px] break-all">
                {t('labelCentroid')}: {metrics.centroid[1].toFixed(7)}, {metrics.centroid[0].toFixed(7)}
              </p>
              <p className="font-mono text-[10px] break-all">
                {t('labelBbox')}: [{metrics.bbox.minLon.toFixed(6)}, {metrics.bbox.minLat.toFixed(6)},{' '}
                {metrics.bbox.maxLon.toFixed(6)}, {metrics.bbox.maxLat.toFixed(6)}]
              </p>
              <p className="font-mono text-[10px] break-all">
                sha256:{' '}
                {digest ? (
                  <span className="text-emerald-700">{digest}</span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 size={11} className="animate-spin" /> {t('hashing')}
                  </span>
                )}
              </p>
            </div>
          )}
          {onView3D && parts.length > 0 && (
            <button className="btn btn-secondary w-full justify-center" onClick={onView3D}>
              <Box size={14} /> {t('viewIn3D')}
            </button>
          )}
          {(onFrontView || onStreetView) && parts.length > 0 && (
            <div className="flex gap-2">
              {onFrontView && (
                <button
                  type="button"
                  className="btn btn-secondary flex-1 justify-center"
                  onClick={onFrontView}
                  title={t('frontViewHint')}
                >
                  <Eye size={14} /> {t('frontViewAction')}
                </button>
              )}
              {onStreetView && (
                <button
                  type="button"
                  className="btn btn-secondary flex-1 justify-center"
                  onClick={onStreetView}
                >
                  <Footprints size={14} /> {t('streetViewAction')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'assets' && (
        <div className="space-y-2" role="tabpanel">
          <p className="text-[10px] text-muted leading-snug">{t('openDataAssetsAssociationNote')}</p>
          {linkedBuildings.length === 0 ? (
            <p className="text-[11px] text-muted">{t('openDataNoLinkedBuildings')}</p>
          ) : (
            <ul className="space-y-1">
              {linkedBuildings.map(({ link, building }) => {
                const observedBuilding = building as ObservedBuilding
                const visual = buildingVisual(observedBuilding)
                const name = observedBuilding.name ?? t('buildingFallback', { id: observedBuilding.osm_id })
                return (
                  <li key={observedBuilding.osm_id}>
                    <button
                      type="button"
                      className="w-full text-left border rounded p-2 hover:bg-slate-50"
                      onClick={() => onSelectBuilding?.(observedBuilding)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium truncate">{name}</span>
                        <span className="text-[10px] rounded bg-amber-100 text-amber-800 px-1.5 py-0.5">
                          {t('openDataObservationBadge')}
                        </span>
                      </div>
                      <div className="text-[10px] text-muted font-mono mt-0.5">
                        OSM {observedBuilding.osm_id} · {visual.heightSource === 'mapped' ? '' : '~'}
                        {visual.heightM.toFixed(1)} m ·{' '}
                        {t(heightLabelKey(observedBuilding.__heightProvenance ?? visual.heightSource))}
                      </div>
                      <div className="text-[10px] mt-0.5">
                        {t('openDataAssociationLabel')}:{' '}
                        <b className="capitalize">{link.confidence}</b>
                        {link.confidence === 'ambiguous' && (
                          <span className="text-amber-700"> · {t('openDataAssociationAmbiguous')}</span>
                        )}
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {tab === 'rights' && (
        <div className="space-y-2" role="tabpanel">
          <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900">
            {t('illustrativeLegalFootnote')}
          </div>
          {parcelRights.length === 0 ? (
            <p className="text-[11px] text-muted">{t('openDataNoIllustrativeRights')}</p>
          ) : (
            <ul className="space-y-1">
              {parcelRights.map((right) => (
                <li key={right.id} className="border rounded p-2 text-[11px]">
                  <div className="font-semibold flex items-center gap-1">
                    <Landmark size={12} />
                    {t(rightTypeLabelKey(right.type))}
                  </div>
                  <div className="text-[10px] text-muted">
                    {t('openDataShare')}: {(right.shareBps / 100).toFixed(2)}%
                  </div>
                  <div className="text-[10px] text-amber-800 mt-1">{right.simulationLabel}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'parties' && (
        <div className="space-y-2" role="tabpanel">
          <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900">
            {t('openDataSyntheticPartiesNote')}
          </div>
          {parcelParties.length === 0 ? (
            <p className="text-[11px] text-muted">{t('openDataNoIllustrativeParties')}</p>
          ) : (
            <ul className="space-y-1">
              {parcelParties.map((party) => (
                <li key={party.id} className="border rounded p-2 text-[11px]">
                  <div className="font-semibold">{party.name}</div>
                  <div className="text-[10px] text-muted">{t(actorLabelKey(party.role))}</div>
                  <div className="text-[10px] text-amber-800 mt-1">{party.simulationLabel}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'evidence' && (
        <div className="space-y-2" role="tabpanel">
          {evidence ? (
            <div className="border rounded p-2 text-[11px] space-y-1 bg-amber-50 border-amber-200">
              <h4 className="font-semibold flex items-center gap-1 text-amber-800">
                <Eye size={12} /> {t('openDataEvidenceTitle')}
              </h4>
              <p className="text-[10px] text-amber-700">{t('openDataNotVerified')}</p>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">{t('openDataSource')}</dt>
                  <dd className="font-medium break-all text-right">{evidence.sourceId}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">{t('openDataRecordId')}</dt>
                  <dd className="font-mono break-all text-right">{evidence.sourceRecordId}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">{t('openDataLicense')}</dt>
                  <dd className="font-medium text-right">{evidence.license}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">{t('openDataRetrieved')}</dt>
                  <dd className="font-mono text-right">{evidence.retrievedAt.slice(0, 19)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">{t('openDataAdapter')}</dt>
                  <dd className="font-mono text-right">{evidence.adapterVersion}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">{t('openDataCache')}</dt>
                  <dd className="font-mono text-right capitalize">{evidence.cacheStatus}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">{t('openDataState')}</dt>
                  <dd className="font-medium text-right">{evidence.verificationState}</dd>
                </div>
              </dl>
              {evidence.attribution && (
                <p className="text-[10px] text-slate-700">{evidence.attribution}</p>
              )}
              {evidence.sourceUrl && (
                <p className="text-[10px] break-all">
                  {canLink ? (
                    <a
                      href={evidence.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-emerald-700 underline"
                    >
                      {evidence.sourceUrl}
                    </a>
                  ) : (
                    <span className="text-muted">{evidence.sourceUrl}</span>
                  )}
                </p>
              )}
              {evidence.rawPayloadSha256 && (
                <p className="font-mono text-[9px] break-all text-muted">
                  payload sha256: {evidence.rawPayloadSha256}
                </p>
              )}
              {evidence.featurePayloadSha256 && (
                <p className="font-mono text-[9px] break-all text-muted">
                  feature sha256: {evidence.featurePayloadSha256}
                </p>
              )}
              {evidence.cacheStatus === 'bundled-fallback' && (
                <p className="text-[10px] text-amber-800">{t('openDataBundledSnapshotNote')}</p>
              )}
              {attributes.length > 0 && (
                <div className="pt-1 border-t border-amber-200">
                  <div className="font-semibold text-[10px] text-amber-900 mb-1">
                    {t('openDataProviderAttributes')}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[9px] max-h-40 overflow-y-auto">
                    {attributes.map(([key, value]) => (
                      <div key={key} className="col-span-2 flex justify-between gap-2 border-b border-amber-100 py-0.5">
                        <dt className="font-mono text-muted break-all">{key}</dt>
                        <dd className="font-mono text-right break-all">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-muted">{t('openDataEvidenceFootnote')}</p>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-2" role="tabpanel">
          <div className="text-[10px] text-muted">{t('openDataHistoryNote')}</div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
            <div className="flex justify-between">
              <dt className="text-muted">{t('labelCreated')}</dt>
              <dd className="font-mono">{parcel.created_at.slice(0, 19)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('labelUpdated')}</dt>
              <dd className="font-mono">{parcel.updated_at.slice(0, 19)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataRetrieved')}</dt>
              <dd className="font-mono">{evidence?.retrievedAt.slice(0, 19) ?? '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataState')}</dt>
              <dd className="font-medium">{illustrative ? 'illustrative' : 'observed'}</dd>
            </div>
          </dl>
          {recentEvents.length === 0 ? (
            <p className="text-[11px] text-muted">{t('openDataNoEvents')}</p>
          ) : (
            <ul className="space-y-1 text-[10px]">
              {recentEvents.map((ev) => (
                <li key={`${ev.runId ?? 'run'}:${ev.seq}`} className="border rounded p-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{ev.kind}</span>
                    <span className="text-muted font-mono">{ev.t_offset_ms} ms</span>
                  </div>
                  <p className="text-muted leading-snug">{ev.detail}</p>
                  <div className="text-[9px] text-muted mt-0.5">
                    {ev.source}
                    {ev.count !== undefined ? ` · count ${ev.count}` : ''}
                    {ev.duration_ms !== undefined ? ` · ${ev.duration_ms} ms` : ''}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
