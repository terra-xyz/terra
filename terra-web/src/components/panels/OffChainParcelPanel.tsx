import { useEffect, useMemo, useState } from 'react'
import type { OffChainParcel } from '../../lib/api'
import type { OpenDataSourceEvidence } from '../../lib/openData/types'
import {
  areaPartsAreaM2,
  areaPartsBbox,
  areaPartsCentroid,
  areaPartsDigest,
  areaPartsPerimeterM,
  areaPartsVertexCount,
  parseAreaParts,
  type AreaPart,
} from '../../lib/geo'
import { Box, Eye, Footprints, MapPin, Loader2 } from 'lucide-react'
import { useLocale } from '../../lib/locale'

interface Props {
  parcel: OffChainParcel
  onView3D?: () => void
  /** Close frontal observation of the parcel geometry. */
  onFrontView?: () => void
  /** Street-level observation of the parcel geometry. */
  onStreetView?: () => void
}

function parseParts(geometry: string | null): AreaPart[] {
  return parseAreaParts(geometry)
}

/** Detail view for parcels that have geometry but no on-chain account
 *  (demo seed data, local demo registrations, API-only records). */
export default function OffChainParcelPanel({
  parcel,
  onView3D,
  onFrontView,
  onStreetView,
}: Props) {
  const { t } = useLocale()
  const parts = useMemo(() => parseParts(parcel.geometry), [parcel.geometry])
  const metrics = useMemo(() => {
    if (parts.length === 0) return null
    const c = areaPartsCentroid(parts)
    const b = areaPartsBbox(parts)
    if (!c || !b) return null
    return {
      area: parcel.area_m2 ?? areaPartsAreaM2(parts),
      centroid: c,
      bbox: b,
      perimeter: areaPartsPerimeterM(parts),
      vertices: areaPartsVertexCount(parts),
    }
  }, [parts, parcel.area_m2])

  const ringKey = useMemo(() => JSON.stringify(parts), [parts])
  const [digestFor, setDigestFor] = useState<{ key: string; digest: string } | null>(null)
  useEffect(() => {
    if (parts.length === 0) return
    let cancelled = false
    areaPartsDigest(parts).then((d) => {
      if (!cancelled) setDigestFor({ key: ringKey, digest: d })
    })
    return () => {
      cancelled = true
    }
  }, [parts, ringKey])
  const digest = digestFor && digestFor.key === ringKey ? digestFor.digest : null

  const isDemo = parcel.holder.startsWith('demo')
  const openDataEvidence = (parcel as { __evidence?: OpenDataSourceEvidence }).__evidence

  return (
    <div className="p-3 text-sm space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold truncate">{parcel.name}</h3>
        <span className="flex items-center gap-1.5 shrink-0">
          {isDemo && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">{t('demoShort')}</span>
          )}
          {openDataEvidence ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
              {t('openDataObservationBadge')}
            </span>
          ) : (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 capitalize">
              {parcel.status}
            </span>
          )}
        </span>
      </div>

      <p className="text-[11px] text-muted -mt-2">
        {openDataEvidence ? t('openDataEvidenceFootnote') : t('offChainBlurb')}
      </p>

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
          <dt className="text-muted">{t('labelCreated')}</dt>
          <dd className="font-medium">{parcel.created_at.slice(0, 10)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{t('labelUpdated')}</dt>
          <dd className="font-medium">{parcel.updated_at.slice(0, 10)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{t('labelHolder')}</dt>
          <dd className="font-mono text-[10px] break-all text-right">{parcel.holder}</dd>
        </div>
      </dl>

      {parcel.onchain_id && (
        <p className="font-mono text-[10px] text-muted break-all">
          {t('labelOnchainPda')}: {parcel.onchain_id}
        </p>
      )}

      {openDataEvidence && (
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
                {openDataEvidence.sourceId}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataLicense')}</dt>
              <dd className="font-medium text-right">
                {openDataEvidence.license}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataRetrieved')}</dt>
              <dd className="font-mono text-right">
                {openDataEvidence.retrievedAt.slice(0, 16)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t('openDataCache')}</dt>
              <dd className="font-mono text-right capitalize">
                {openDataEvidence.cacheStatus}
              </dd>
            </div>
          </dl>
          <p className="text-[10px] text-amber-700 leading-snug">
            {t('openDataNotVerified')}
          </p>
        </div>
      )}

      {metrics && (
        <div className="border rounded p-2 text-[11px] space-y-1">
          <h4 className="font-semibold flex items-center gap-1">
            <MapPin size={12} /> {t('labelGeometry')}
          </h4>
          <p className="font-mono text-[11px] break-all">
            {t('labelCentroid')}: {metrics.centroid[1].toFixed(7)}, {metrics.centroid[0].toFixed(7)}
          </p>
          <p className="font-mono text-[11px] break-all">
            {t('labelBbox')}: [{metrics.bbox.minLon.toFixed(6)}, {metrics.bbox.minLat.toFixed(6)},{' '}
            {metrics.bbox.maxLon.toFixed(6)}, {metrics.bbox.maxLat.toFixed(6)}]
          </p>
          <p className="font-mono text-[11px] break-all">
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
  )
}
