// AssetsPage — cloud‑frontend classification, Terra theme
// Mirrors the layout of a Solana‑style explorer but with Terra colours,
// categories, and the full asset catalogue from the backed API.
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Folder,
  Building,
  Home,
  MapPin,
  Settings,
} from 'lucide-react'
import { api, type AssetRecord } from '../lib/api'

const CATEGORY_COLORS = {
  building: 'bg-emerald-500',
  house: 'bg-sky-500',
  structure: 'bg-violet-600',
  infrastructure: 'bg-amber-500',
  other: 'bg-slate-500',
  land: 'bg-lime-600',
} as const

const KIND_LABEL: Record<string, string> = {
  building: 'Building',
  house: 'House',
  structure: 'Structure',
  infrastructure: 'Infrastructure',
  other: 'Other',
  land: 'Land / Parcel',
}

// ---------- Helpers ----------
function categoryColor(kind: string) {
  return CATEGORY_COLORS[kind as keyof typeof CATEGORY_COLORS] || 'bg-slate-500'
}

function categoryBg(kind: string) {
  return `border-${CATEGORY_COLORS[kind as keyof typeof CATEGORY_COLORS]?.replace('bg-', '') || 'slate-200'}`
}

// ---------- Page ----------
export default function AssetsPage() {
  const [assets, setAssets] = useState<AssetRecord[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .listAssets()
      .then((a) => {
        setAssets(a)
        setLoading(false)
      })
      .catch((e) => {
        setError((e as Error).message)
        setLoading(false)
      })
  }, [])

  if (loading) return <div className="min-h-screen flex items-center justify-center p-6">Loading…</div>
  if (error) return <div className="min-h-screen p-6">Error loading assets: {error}</div>
  if (!assets) return <div className="min-h-screen p-6">No assets found</div>

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="border-b border-slate-200 bg-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Folder className="text-2xl text-emerald-400" />
            <div>
              <h1 className="text-2xl font-bold text-white">Assets</h1>
              <p className="text-slate-300 text-sm">All available assets on Terra</p>
            </div>
          </div>
          <Link
            to="/"
            className="text-sm text-slate-300 hover:text-emerald-300 transition-colors"
          >
            ← Home
          </Link>
        </div>
      </header>

      {/* Main content */}
      <main className="max-w-7xl mx-auto px-6 py-6">
        {/* Filters / search bar */}
        <div className="mb-6 rounded-lg border border-slate-300 bg-white p-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex-1">
              <input
                type="text"
                id="assets-search"
                placeholder="Search assets…"
                className="w-full rounded-lg border border-slate-300 p-2 focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/assets/filter/building"
                className="text-sm font-medium text-emerald-600 hover:text-emerald-400 transition-colors"
              >
                All kinds
              </Link>
            </div>
          </div>
        </div>

        {/* Asset grid */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {assets!.map((a) => {
            const kind = a.asset_type ?? 'other'
            return (
              <article
                key={a.id}
                className={`group rounded-lg border-2 ${categoryBg(kind)} transition-colors hover:border-emerald-400 hover:bg-emerald-50`}
              >
                <div className="p-4 flex flex-col min-h-[160px]">
                  <div className="h-24 rounded-md bg-slate-100 flex items-center justify-center group-hover:h-32 transition-height">
                    <Building
                      className={`text-emerald-600 ${categoryColor(kind)}`}
                      size={20}
                    />
                  </div>
                  <h3 className="mt-2 text-sm font-medium text-slate-800 group-hover:text-emerald-600 transition-colors">
                    {a.name}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 truncate">
                    {a.description ?? '—'}
                  </p>
                  <div className="mt-2 flex justify-between text-xs text-slate-500">
                    <span>Type: {KIND_LABEL[kind] ?? kind}</span>
                    <span>Status: {a.status}</span>
                  </div>
                </div>
                <Link
                  to={`/asset/${a.id}`}
                  className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-emerald-600 hover:underline">
                    View details
                  </Link>
                </article>
              )}
              {assets.length === 0 && (
                <div className="col-span-full text-center py-12 text-slate-400">
                  No assets found. <Link to="/asset/create" className="text-emerald-600 hover:text-emerald-400">Create an asset</Link>
                </div>
              )}
            </div>
          )
        </div>
      </main>
    </div>
  )
}
