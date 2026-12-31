// Route-agnostic status strip for the shared World Assets layer.
// Shows which free databases are feeding the current 3D scene, how many
// buildings are in the shared registry, and the required attribution.

import { Link } from 'react-router-dom'
import {
  setWorldViewport,
  useWorldAssetsStore,
  type WorldBbox,
} from '../../lib/worldAssets'
import { useAppStore } from '../../store/appStore'

interface Props {
  bbox?: WorldBbox
  compact?: boolean
  className?: string
}

export default function WorldAssetsStatus({ bbox, compact, className }: Props) {
  const dataMode = useAppStore((s) => s.dataMode)
  const assets = useWorldAssetsStore((s) => s.assets)
  const tilesets = useWorldAssetsStore((s) => s.tilesets)
  const sources = useWorldAssetsStore((s) => s.sourceStatuses)
  const attribution = useWorldAssetsStore((s) => s.attribution)
  const loading = useWorldAssetsStore((s) => s.loading)
  const error = useWorldAssetsStore((s) => s.error)
  const viaBackend = useWorldAssetsStore((s) => s.viaBackend)
  const enableInDemo = useWorldAssetsStore((s) => s.enableInDemo)
  const setEnableInDemo = useWorldAssetsStore((s) => s.setEnableInDemo)

  const active = dataMode === 'demo-open' || (dataMode === 'demo' && enableInDemo)
  if (!active) return null

  const okSources = sources.filter((s) => s.status === 'ok').length
  const activeTilesets = tilesets.length

  return (
    <div className={`rounded-lg border border bg-surface px-3 py-2 text-xs ${className ?? ''}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link to="/atlas?mode=demo-open" className="font-semibold underline">
          World 3D Assets
        </Link>
        <span>{loading ? 'loading…' : `${assets.length} buildings`}</span>
        <span>
          {okSources}/{sources.length} free sources
        </span>
        {activeTilesets > 0 && <span>{activeTilesets} 3D Tiles</span>}
        <span className="text-muted">{viaBackend ? 'via backend cache' : 'direct open data'}</span>
        {bbox && (
          <button
            type="button"
            className="underline"
            onClick={() => setWorldViewport(bbox, 'world-assets-status')}
          >
            sync viewport
          </button>
        )}
        {dataMode === 'demo' && (
          <label className="ml-auto flex items-center gap-1 text-muted">
            <input
              type="checkbox"
              checked={enableInDemo}
              onChange={(e) => setEnableInDemo(e.target.checked)}
            />
            in demo mode
          </label>
        )}
      </div>
      {!compact && attribution.length > 0 && (
        <div className="mt-1 text-[10px] text-muted leading-snug">
          {attribution.slice(0, 4).join(' · ')}
        </div>
      )}
      {error && <div className="mt-1 text-[10px] text-amber-700">{error}</div>}
    </div>
  )
}
