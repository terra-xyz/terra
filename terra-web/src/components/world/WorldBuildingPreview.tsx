// Reusable 3D building preview backed by the shared World Assets registry.
// Drop into any route to show the exact same house/building asset that is
// visible in /atlas, with honest height + source provenance for demos/exports.

import { Link } from 'react-router-dom'
import Building3DViewer from '../buildings/Building3DViewer'
import { toWorldBuildingAsset, useWorldAssetsStore, type WorldBuildingAsset } from '../../lib/worldAssets'
import { useAppStore } from '../../store/appStore'

interface Props {
  asset?: WorldBuildingAsset | null
  osmId?: number
  compact?: boolean
  className?: string
}

export default function WorldBuildingPreview({ asset, osmId, compact, className }: Props) {
  const fromRegistry = useWorldAssetsStore((s) =>
    osmId !== undefined ? s.getByOsmId(osmId) : undefined,
  )
  const fromAppStore = useAppStore((s) =>
    osmId !== undefined ? s.openDataBuildings.find((b) => b.osm_id === osmId) : undefined,
  )
  const building: WorldBuildingAsset | null =
    asset ?? fromRegistry ?? (fromAppStore ? toWorldBuildingAsset(fromAppStore) : null)

  if (!building) {
    return (
      <div className={`rounded-lg border border-dashed border p-4 text-sm text-muted ${className ?? ''}`}>
        <p>No 3D building asset loaded for this viewport yet.</p>
        <Link className="underline mt-1 inline-block" to="/atlas?mode=demo-open">
          Open the World 3D map
        </Link>
      </div>
    )
  }

  const heightLabel =
    typeof building.height_m === 'number'
      ? `${building.height_m.toFixed(1)} m`
      : building.levels
        ? `${building.levels} levels`
        : 'Height estimated'
  const provenance = building.__heightProvenance ?? building.heightQuality ?? 'estimated'
  const sourceUrl = building.__evidence?.sourceUrl

  return (
    <div className={`rounded-lg border border bg-surface overflow-hidden ${className ?? ''}`}>
      <Building3DViewer footprint={building} />
      <div className={`border-t border ${compact ? 'p-2' : 'p-3'} text-xs`}>
        <div className="flex items-center justify-between gap-2">
          <strong className="truncate">
            {building.name ?? `${building.kind === 'house' ? 'House' : 'Building'} #${building.osm_id}`}
          </strong>
          <span className="text-muted shrink-0">{building.kind}</span>
        </div>
        {!compact && (
          <div className="mt-1 text-muted space-y-0.5">
            <div>
              {heightLabel} · height provenance: <span className="font-medium">{provenance}</span>
              {building.roof_shape ? ` · roof: ${building.roof_shape}` : ''}
              {building.material ? ` · ${building.material}` : ''}
            </div>
            <div className="truncate">
              Source:{' '}
              {sourceUrl && /^https?:\/\//.test(sourceUrl) ? (
                <a className="underline" href={sourceUrl} target="_blank" rel="noreferrer">
                  {building.__evidence?.sourceId ?? building.__source ?? 'open-data'}
                </a>
              ) : (
                (building.__evidence?.sourceId ?? building.__source ?? 'open-data')
              )}
              {' · '}
              {building.__evidence?.license ?? 'OpenStreetMap (ODbL) © OpenStreetMap contributors'}
            </div>
            <div>
              Cache: {building.__evidence?.cacheStatus ?? 'cached'} ·{' '}
              <Link className="underline" to={`/building/${building.osm_id}?mode=demo-open`}>
                Full asset page
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
