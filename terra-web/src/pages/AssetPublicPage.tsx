import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Box, Building2 } from 'lucide-react'
import { api, type AssetRecord } from '../lib/api'
import { useAppStore } from '../store/appStore'
import { DEMO_BUILDINGS, DEMO_PARCELS } from '../lib/demoData'
import { classifyOsmBuildingKind } from '../lib/openData/sessionAssets'

export default function AssetPublicPage() {
  const { id } = useParams<{ id: string }>()
  const dataMode = useAppStore((s) => s.dataMode)
  const openDataBuildings = useAppStore((s) => s.openDataBuildings)
  const openDataParcels = useAppStore((s) => s.openDataParcels)
  const [liveAsset, setLiveAsset] = useState<AssetRecord | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    if (!id) return
    if (dataMode === 'demo-open') {
      /* eslint-disable react-hooks/set-state-in-effect -- reset stale not-found flag before the async open-data fetch */
      setMissing(false)
      /* eslint-enable react-hooks/set-state-in-effect */
      const controller = new AbortController()
      const numeric = Number(id.replace(/^osm-/, ''))
      void import('../lib/openData/sessionAssets').then(async ({ ensureOpenDataBuildingById, ensureOpenDataLoaded }) => {
        if (Number.isFinite(numeric) && numeric > 0) {
          await ensureOpenDataBuildingById(numeric, controller.signal)
        } else {
          await ensureOpenDataLoaded(controller.signal)
        }
      })
      return () => controller.abort()
    }
    if (dataMode === 'demo') {
      setMissing(false)
      return
    }
    let cancelled = false
    api
      .getAsset(id)
      .then((a) => {
        if (cancelled) return
        setLiveAsset(a)
        setMissing(false)
      })
      .catch(() => {
        if (cancelled) return
        setMissing(true)
      })
    return () => {
      cancelled = true
    }
  }, [id, dataMode])

  const asset = useMemo<AssetRecord | null>(() => {
    if (dataMode === 'live') return liveAsset
    if (!id) return null
    const buildings = dataMode === 'demo-open' ? openDataBuildings : DEMO_BUILDINGS
    const parcels = dataMode === 'demo-open' ? openDataParcels : DEMO_PARCELS
    const numeric = Number(id.replace(/^osm-/, ''))
    const b = buildings.find((x) => String(x.osm_id) === id || x.osm_id === numeric)
    if (b) {
      const kind = classifyOsmBuildingKind(b.building_part || b.building)
      const assetType: AssetRecord['asset_type'] = kind === 'land' ? 'other' : kind
      const now = new Date().toISOString()
      return {
        id: `osm-${b.osm_id}`,
        name: b.name ?? `${kind === 'house' ? 'House' : 'Building'} #${b.osm_id}`,
        asset_type: assetType,
        status: 'active',
        description: `${dataMode === 'demo-open' ? 'Open-data observation · ' : ''}OpenStreetMap ${b.building_part || b.building || 'building'} footprint`,
        osm_id: b.osm_id,
        parcel_id: null,
        geometry: b.geometry ?? null,
        metadata: {},
        created_by: dataMode === 'demo-open' ? 'open-data:osm' : 'demo',
        created_at: now.slice(0, 10),
        updated_at: now.slice(0, 10),
        owners: [],
      }
    }
    const p = parcels.find((x) => x.id === id)
    if (p) {
      const now = new Date().toISOString()
      let parsedGeom: AssetRecord['geometry'] = null
      if (p.geometry) {
        try {
          parsedGeom = JSON.parse(p.geometry) as AssetRecord['geometry']
        } catch {
          parsedGeom = null
        }
      }
      return {
        id: p.id,
        name: p.name,
        asset_type: 'other',
        status: 'active',
        description: `Land parcel record (${p.area_m2 != null ? `${Math.round(p.area_m2)} m²` : 'open data'})`,
        osm_id: null,
        parcel_id: p.id,
        geometry: parsedGeom,
        metadata: {},
        created_by: p.holder,
        created_at: now.slice(0, 10),
        updated_at: now.slice(0, 10),
        owners: [{ owner: p.holder, role: 'owner', share_bps: 10000 }],
      }
    }
    return null
  }, [dataMode, liveAsset, id, openDataBuildings, openDataParcels])

  if (missing || (dataMode !== 'live' && !asset && openDataBuildings.length > 0)) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <h1 className="text-xl font-semibold">Asset not found</h1>
        <Link to="/assets" className="mt-3 inline-block text-sm font-medium text-emerald-700 hover:underline">
          ← All assets
        </Link>
      </div>
    )
  }
  if (!asset) return <div className="mx-auto max-w-2xl p-6">Loading…</div>

  return (
    <div className="mx-auto max-w-3xl p-4 md:p-6">
      <Link to="/assets" className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-emerald-700">
        <ArrowLeft size={15} /> All assets
      </Link>
      <div className="mt-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 size={18} className="text-emerald-700" />
            <h1 className="text-xl font-bold">{asset.name}</h1>
          </div>
          {asset.osm_id != null && (
            <Link
              to={`/building/${asset.osm_id}`}
              className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
            >
              <Box size={13} /> View 3D Building
            </Link>
          )}
        </div>
        <p className="mt-1 text-sm text-slate-600">{asset.description}</p>
        <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-2 text-sm">
          <div className="flex justify-between gap-2"><dt className="text-slate-500">Type</dt><dd className="font-medium">{asset.asset_type}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-slate-500">Status</dt><dd className="font-medium">{asset.status}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-slate-500">OSM ID</dt><dd className="font-medium">{asset.osm_id ?? '—'}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-slate-500">Parcel</dt><dd className="font-medium">{asset.parcel_id ?? '—'}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-slate-500">Created</dt><dd className="font-medium">{asset.created_at}</dd></div>
        </dl>
        {asset.owners.length > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Owners</div>
            <ul className="mt-1 space-y-1 text-sm">
              {asset.owners.map((o) => (
                <li key={o.owner} className="flex justify-between gap-2">
                  <span className="font-mono text-xs">{o.owner}</span>
                  <span className="text-slate-500">{o.role} · {(o.share_bps / 100).toFixed(2)}%</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
