import { useMemo } from 'react'
import { Box, Eye, Footprints, X } from 'lucide-react'
import type { OsmBuildingFootprint } from '../../lib/api'
import type { OpenDataSourceEvidence } from '../../lib/openData/types'
import { polygonAreaM2, polygonCentroid } from '../../lib/geo'
import { buildingRing, buildingVisual } from '../../lib/atlasLayers'
import { useLocale } from '../../lib/locale'
import AssetOwnership from '../AssetOwnership'

interface Props {
  footprint: OsmBuildingFootprint
  onView3D: () => void
  /** Close frontal observation of the building footprint. */
  onFrontView?: () => void
  /** Street-level observation of the building footprint. */
  onStreetView?: () => void
  onClose: () => void
}

const HEIGHT_KEYS = {
  mapped: 'bldHeightMapped',
  levels: 'bldHeightLevels',
  estimated: 'bldHeightEstimated',
} as const

export default function BuildingPanel({
  footprint,
  onView3D,
  onFrontView,
  onStreetView,
  onClose,
}: Props) {
  const { t } = useLocale()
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

  const heightPrefix = visual.heightSource === 'mapped' ? '' : '~'
  const roofDetail = visual.roofShapeMapped
    ? visual.roofShape
    : `${visual.roofShape} (${t('bldRoofApprox')})`

  return (
    <div className="p-3 text-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold truncate">
          {footprint.name ?? t('buildingFallback', { id: footprint.osm_id })}
        </h3>
        <button className="btn btn-ghost p-1 shrink-0" onClick={onClose} title={t('close')}>
          <X size={14} />
        </button>
      </div>

      <p className="text-[11px] text-muted -mt-1">{t('bldFootnote')}</p>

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
          <dt className="text-muted">{t(HEIGHT_KEYS[visual.heightSource])}</dt>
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

      {metrics && (
        <p className="font-mono text-[11px] text-muted break-all">
          osm: {footprint.osm_id} · centroid: {metrics.centroid[1].toFixed(5)},{' '}
          {metrics.centroid[0].toFixed(5)}
        </p>
      )}

      {(footprint as { __evidence?: OpenDataSourceEvidence }).__evidence && (
        <div className="border rounded p-2 text-[11px] space-y-1 bg-amber-50 border-amber-200">
          <h4 className="font-semibold flex items-center gap-1 text-amber-800">
            <Eye size={12} /> {t('openDataEvidenceTitle')}
          </h4>
          <p className="text-[10px] text-amber-700">
            {t('openDataEvidenceFootnote')}
          </p>
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px]">
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataSource')}</dt>
              <dd className="font-medium break-all text-right">
                {`${(footprint as { __evidence?: OpenDataSourceEvidence }).__evidence!.sourceId}`}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataLicense')}</dt>
              <dd className="font-medium text-right">
                {`${(footprint as { __evidence?: OpenDataSourceEvidence }).__evidence!.license}`}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataCache')}</dt>
              <dd className="font-mono text-right capitalize">
                {`${(footprint as { __evidence?: OpenDataSourceEvidence }).__evidence!.cacheStatus}`}
              </dd>
            </div>
          </dl>
          <p className="text-[10px] text-amber-700 leading-snug">
            {t('openDataNotVerified')}
          </p>
        </div>
      )}

      <div className="rounded-md border border-slate-200 bg-slate-50/70 p-2">
        <AssetOwnership osmId={footprint.osm_id} />
      </div>

      <button className="btn btn-primary w-full justify-center" onClick={onView3D} disabled={!ring}>
        <Box size={14} /> {t('viewIn3D')}
      </button>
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
