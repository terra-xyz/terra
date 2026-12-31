import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Box, ExternalLink, Eye, Footprints, Link2, X } from 'lucide-react'
import type { OsmBuildingFootprint } from '../../lib/api'
import type {
  BuildingParcelLink,
  ObservedBuilding,
  OpenDataSourceEvidence,
} from '../../lib/openData/types'
import { polygonAreaM2, polygonCentroid } from '../../lib/geo'
import { buildingRing, buildingVisual } from '../../lib/atlasLayers'
import { useLocale, type TranslationKey } from '../../lib/locale'
import { useAppStore } from '../../store/appStore'
import AssetOwnership from '../AssetOwnership'

interface Props {
  footprint: OsmBuildingFootprint
  onView3D: () => void
  /** Close frontal observation of the building footprint. */
  onFrontView?: () => void
  /** Street-level observation of the building footprint. */
  onStreetView?: () => void
  onClose: () => void
  /** Client-side spatial association computed for open-data buildings. */
  association?: BuildingParcelLink | null
  parcelName?: string | null
  onOpenParcel?: () => void
}

const HEIGHT_KEYS: Record<string, TranslationKey> = {
  mapped: 'bldHeightMapped',
  levels: 'bldHeightLevels',
  estimated: 'bldHeightEstimated',
}

const HEIGHT_BADGE: Record<string, TranslationKey> = {
  mapped: 'bldHeightBadgeMapped',
  levels: 'bldHeightBadgeLevels',
  estimated: 'bldHeightBadgeEstimated',
}

export default function BuildingPanel({
  footprint,
  onView3D,
  onFrontView,
  onStreetView,
  onClose,
  association,
  parcelName,
  onOpenParcel,
}: Props) {
  const { t } = useLocale()
  const dataMode = useAppStore((s) => s.dataMode)
  const observed = footprint as ObservedBuilding
  const evidence: OpenDataSourceEvidence | undefined = observed.__evidence
  const ring = useMemo(() => buildingRing(footprint), [footprint])
  const visual = useMemo(() => buildingVisual(footprint), [footprint])
  const metrics = useMemo(() => {
    if (!ring) return null
    const closed =
      ring.length > 1 &&
      ring[0][0] === ring[ring.length - 1][0] &&
      ring[0][1] === ring[ring.length - 1][1]
    return {
      area: polygonAreaM2(ring),
      centroid: polygonCentroid(ring),
      vertices: closed ? ring.length - 1 : ring.length,
    }
  }, [ring])

  const heightSource = observed.__heightProvenance ?? visual.heightSource
  const heightPrefix = heightSource === 'mapped' ? '' : '~'
  const roofDetail = visual.roofShapeMapped
    ? visual.roofShape
    : `${visual.roofShape} (${t('bldRoofApprox')})`
  const attributes = Object.entries(observed.__attributes ?? evidence?.attributes ?? {})

  return (
    <div className="p-3 text-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold truncate">
          {footprint.name ?? t('buildingFallback', { id: footprint.osm_id })}
        </h3>
        <span className="flex items-center gap-1.5 shrink-0">
          {evidence && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
              {t('openDataObservationBadge')}
            </span>
          )}
          <button className="btn btn-ghost p-1" onClick={onClose} title={t('close')}>
            <X size={14} />
          </button>
        </span>
      </div>

      <p className="text-[11px] text-muted -mt-1">
        {evidence ? t('openDataEvidenceFootnote') : t('bldFootnote')}
      </p>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
        <div className="flex justify-between">
          <dt className="text-muted">{t('labelArea')}</dt>
          <dd className="font-medium">{metrics ? `${metrics.area.toFixed(0)} m²` : '—'}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{t('labelType')}</dt>
          <dd className="font-medium capitalize">
            {footprint.building_part || footprint.building || 'yes'}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{t(HEIGHT_KEYS[heightSource] ?? 'bldHeightEstimated')}</dt>
          <dd className="font-medium">
            {heightPrefix}
            {visual.heightM.toFixed(1)} m
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{t('labelVertices')}</dt>
          <dd className="font-medium">{metrics ? metrics.vertices : '—'}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{t('bldRoofLabel')}</dt>
          <dd className="font-medium capitalize">{roofDetail}</dd>
        </div>
        <div className="flex justify-between items-center gap-2">
          <dt className="text-muted">{t('bldMaterialLabel')}</dt>
          <dd className="font-medium capitalize flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="bld-swatch"
              style={{ background: visual.wallColour }}
            />
            {visual.material ?? '—'}
          </dd>
        </div>
      </dl>

      {evidence && (
        <div className="flex items-center gap-2 text-[10px]" role="note">
          <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-900">
            {t('bldHeightProvenanceLabel')}: {t(HEIGHT_BADGE[heightSource] ?? 'bldHeightBadgeEstimated')}
          </span>
          {heightSource !== 'mapped' && (
            <span className="text-muted">{t('bldHeightApproxNote')}</span>
          )}
        </div>
      )}

      {metrics && (
        <p className="font-mono text-[11px] text-muted break-all">
          osm: {footprint.osm_id} · centroid: {metrics.centroid[1].toFixed(5)},{' '}
          {metrics.centroid[0].toFixed(5)}
        </p>
      )}

      {evidence && (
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
              <dt className="text-muted">{t('openDataCache')}</dt>
              <dd className="font-mono text-right capitalize">{evidence.cacheStatus}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">{t('openDataAdapter')}</dt>
              <dd className="font-mono text-right">{evidence.adapterVersion}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">{t('openDataRetrieved')}</dt>
              <dd className="font-mono text-right">{evidence.retrievedAt.slice(0, 19)}</dd>
            </div>
          </dl>
          {evidence.attribution && (
            <p className="text-[10px] text-slate-700">{evidence.attribution}</p>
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
                {t('openDataProviderTags')}
              </div>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[9px] max-h-36 overflow-y-auto">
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
      )}

      {evidence && association && (
        <div className="rounded-md border border-slate-200 bg-slate-50/70 p-2 text-[11px] space-y-1">
          <div className="font-semibold flex items-center gap-1">
            <Link2 size={12} /> {t('openDataAssociationTitle')}
          </div>
          <p className="text-[10px] text-muted">{t('openDataAssetsAssociationNote')}</p>
          {association.confidence === 'unassigned' ? (
            <p className="text-[10px] text-muted">{t('openDataAssociationUnassigned')}</p>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">{parcelName ?? association.parcelId}</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded capitalize ${
                  association.confidence === 'ambiguous'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-50 text-emerald-800'
                }`}
              >
                {association.confidence}
              </span>
            </div>
          )}
          {association.confidence === 'ambiguous' && (
            <p className="text-[10px] text-amber-800">{t('openDataAssociationAmbiguous')}</p>
          )}
          {association.confidence !== 'unassigned' && onOpenParcel && (
            <button
              type="button"
              className="btn btn-secondary px-2 py-1 text-[10px]"
              onClick={onOpenParcel}
            >
              {t('openDataOpenParcel')}
            </button>
          )}
        </div>
      )}

      {!evidence && (
        <div className="rounded-md border border-slate-200 bg-slate-50/70 p-2">
          <AssetOwnership osmId={footprint.osm_id} />
        </div>
      )}

      <button className="btn btn-primary w-full justify-center" onClick={onView3D} disabled={!ring}>
        <Box size={14} /> {t('viewIn3D')}
      </button>
      <Link
        to={`/building/${footprint.osm_id}${dataMode === 'demo-open' ? '?mode=demo-open' : dataMode === 'demo' ? '?mode=demo' : ''}`}
        className="btn btn-secondary w-full justify-center"
      >
        <ExternalLink size={14} /> Open 3D Building Page
      </Link>
      <p className="text-[10px] text-muted">{t('view3dFootnote')}</p>
      {(onFrontView || onStreetView) && (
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
  )
}
