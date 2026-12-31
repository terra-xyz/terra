import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Building2, Search, Server, Layers } from 'lucide-react'
import { api, type AssetRecord } from '../lib/api'
import { DEMO_BUILDINGS, DEMO_PARCELS } from '../lib/demoData'
import { useAppStore } from '../store/appStore'
import { openDataToAssetItems } from '../lib/openData/sessionAssets'

type Kind = 'building' | 'house' | 'structure' | 'infrastructure' | 'other' | 'land'

interface AssetItem {
  key: string
  name: string
  kind: Kind
  status: string
  owner: string
  area_m2?: number
  height_m?: number
  osm_id?: number
  parcel_id?: string | null
  to: string
}

const KIND_LABEL: Record<Kind, string> = {
  building: 'Building',
  house: 'House',
  structure: 'Structure',
  infrastructure: 'Infrastructure',
  other: 'Other',
  land: 'Land / Parcel',
}

const KIND_DOT: Record<Kind, string> = {
  building: 'bg-emerald-600',
  house: 'bg-sky-600',
  structure: 'bg-violet-600',
  infrastructure: 'bg-amber-600',
  other: 'bg-slate-500',
  land: 'bg-lime-600',
}

const STATUS_STYLES: Record<string, string> = {
  observed: 'bg-sky-50 text-sky-700 border-sky-200',
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  registered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  verified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  planned: 'bg-amber-50 text-amber-700 border-amber-200',
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  demolished: 'bg-slate-100 text-slate-600 border-slate-200',
  archived: 'bg-slate-100 text-slate-600 border-slate-200',
}

function demoItems(): AssetItem[] {
  const buildings: AssetItem[] = DEMO_BUILDINGS.map((b) => ({
    key: `b-${b.osm_id}`,
    name: b.name ?? `Building #${b.osm_id}`,
    kind: 'building',
    status: 'active',
    owner: 'demo1111111111111111111111111111111',
    area_m2: undefined,
    height_m: b.height_m ?? undefined,
    osm_id: b.osm_id,
    parcel_id: null,
    to: `/building/${b.osm_id}`,
  }))
  const parcels: AssetItem[] = DEMO_PARCELS.map((p) => ({
    key: `p-${p.id}`,
    name: p.name,
    kind: 'land',
    status: p.status,
    owner: p.holder,
    parcel_id: p.id,
    to: `/parcel/${p.id}`,
  }))
  return [...buildings, ...parcels]
}

export default function AllAssetsPage() {
  const dataMode = useAppStore((s) => s.dataMode)
  const openDataBuildings = useAppStore((s) => s.openDataBuildings)
  const openDataParcels = useAppStore((s) => s.openDataParcels)
  const openDataLinks = useAppStore((s) => s.openDataLinks)
  const openDataRights = useAppStore((s) => s.openDataRights)
  const [live, setLive] = useState<AssetRecord[] | null>(null)
  const [liveFailed, setLiveFailed] = useState(false)
  const [tab, setTab] = useState<'all' | Kind>('all')
  const [status, setStatus] = useState<string>('all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (dataMode === 'demo-open') {
      const controller = new AbortController()
      void import('../lib/openData/sessionAssets').then(({ ensureOpenDataLoaded }) =>
        ensureOpenDataLoaded(controller.signal).catch(() => {
          /* handled via openDataError */
        }),
      )
      return () => controller.abort()
    }
    if (dataMode === 'demo') return
    let cancelled = false
    api
      .listAssets({ limit: 200 })
      .then((list) => {
        if (cancelled) return
        setLive(list)
        setLiveFailed(false)
      })
      .catch(() => {
        if (cancelled) return
        setLive(null)
        setLiveFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [dataMode])

  const items: AssetItem[] = useMemo(() => {
    if (dataMode === 'demo-open') {
      return openDataToAssetItems(openDataBuildings, openDataParcels, openDataLinks, openDataRights)
    }
    if (dataMode === 'demo') {
      return demoItems()
    }
    if (live && live.length > 0) {
      return live.map((a: AssetRecord) => ({
        key: a.id,
        name: a.name,
        kind: (a.asset_type as Kind) ?? 'other',
        status: a.status,
        owner: a.owners?.[0]?.owner ?? a.created_by,
        osm_id: a.osm_id ?? undefined,
        parcel_id: a.parcel_id,
        to: a.osm_id != null ? `/building/${a.osm_id}` : `/asset/${a.id}`,
      }))
    }
    return demoItems()
  }, [dataMode, openDataBuildings, openDataParcels, openDataLinks, openDataRights, live])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((it) => {
      if (tab !== 'all' && it.kind !== tab) return false
      if (status !== 'all' && it.status !== status) return false
      if (!q) return true
      return `${it.name} ${it.kind} ${it.status} ${it.owner}`.toLowerCase().includes(q)
    })
  }, [items, tab, status, query])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length }
    for (const it of items) c[it.kind] = (c[it.kind] ?? 0) + 1
    return c
  }, [items])

  const tabs: ('all' | Kind)[] = ['all', 'building', 'house', 'structure', 'infrastructure', 'other', 'land']

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <Link to="/atlas" className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-emerald-700">
              <ArrowLeft size={15} /> Atlas
            </Link>
            <span className="text-slate-300">/</span>
            <h1 className="text-lg font-bold">Assets</h1>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Server size={14} />
            <span>{live && live.length > 0 ? 'live index' : liveFailed ? 'demo bundle' : 'loading…'}</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-md">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter assets by name, type, status, owner…"
              className="w-full rounded-md border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-emerald-500"
            />
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Layers size={15} className="text-slate-400" />
            <span className="text-slate-600">{filtered.length} of {items.length}</span>
          </div>
        </div>

        {/* Classification / filter tabs (cloud frontend classification system) */}
        <div className="mb-3 flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                tab === t
                  ? 'border-emerald-600 bg-emerald-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t === 'all' ? 'All' : KIND_LABEL[t]}
              <span className="ml-1 opacity-70">{counts[t] ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Status</span>
          {['all', 'active', 'registered', 'verified', 'planned', 'pending', 'demolished', 'archived'].map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={`rounded-full border px-2 py-0.5 text-xs ${
                status === s
                  ? 'border-slate-800 bg-slate-800 text-white'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {/* Asset table (Solscan-style) */}
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          <div className="hidden grid-cols-4 gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid">
            <span>Asset</span>
            <span>Type</span>
            <span>Status</span>
            <span className="text-right">Owner / details</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {filtered.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-slate-500">No assets match the current filters.</li>
            )}
            {filtered.map((it) => (
              <li key={it.key}>
                <Link
                  to={it.to}
                  className="grid grid-cols-1 items-center gap-1 px-4 py-3 hover:bg-slate-50 md:grid-cols-4"
                >
                  <div className="flex items-center gap-2">
                    <span className={`inline-block h-2 w-2 rounded-full ${KIND_DOT[it.kind]}`} />
                    <span className="font-medium">{it.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-sm text-slate-600">
                    {it.kind === 'building' ? <Building2 size={14} /> : <Layers size={14} />}
                    {KIND_LABEL[it.kind]}
                    {it.height_m != null && <span className="text-xs text-slate-400">· {it.height_m.toFixed(1)} m</span>}
                  </div>
                  <div>
                    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLES[it.status] ?? 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                      {it.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 md:text-right">
                    {it.owner.length > 12 ? `${it.owner.slice(0, 4)}…${it.owner.slice(-4)}` : it.owner}
                    {it.parcel_id && <div className="text-slate-400">parcel {it.parcel_id.slice(0, 8)}…</div>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        {!live && liveFailed && (
          <p className="mt-3 text-xs text-slate-400">
            Live asset index unavailable — showing bundled demo buildings and parcels.
          </p>
        )}
      </main>
    </div>
  )
}