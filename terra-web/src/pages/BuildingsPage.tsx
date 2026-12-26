// BuildingsPage — Terra colour theme, Blockstream‑info layout
// Shows building assets with height/roof details and OSM footprint preview.
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Building2,
  MapPin,
  Ruler,
  Clock,
  Eye,
} from 'lucide-react'
import { api, type OsmBuildingFootprint } from '../lib/api'
import { useAppStore } from '../store/appStore'

type Source = 'live' | 'demo' | 'pilot-fallback'

const HEIGHT_LABEL: Record<string, string> = {
  mapped: 'mapped height (OSM, not surveyed)',
  levels: 'levels-derived height (approx.)',
  estimated: 'estimated height (not surveyed)',
}

function BuildingShape({ footprint }: { footprint: OsmBuildingFootprint }) {
  const ring = footprint.ring
  if (!ring || ring.length < 4) return <div className="h-24 rounded-md bg-slate-100" />
  const xs = ring.map((p) => p[0])
  const ys = ring.map((p) => p[1])
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const w = maxX - minX || 1
  const h = maxY - minY || 1
  const points = ring
    .map(([lon, lat]) => `${((lon - minX) / w) * 92 + 4},${((maxY - lat) / h) * 82 + 4}`)
    .join(' ')
  const roof = footprint.roofShape !== 'flat'
  return (
    <svg
      viewBox="0 0 100 90"
      className="h-24 w-full rounded-md bg-slate-50"
      role="img"
      aria-label="Building footprint preview"
    >
      <polygon
        points={points}
        fill={footprint.wallColour}
        stroke="#3f4a5a"
        strokeWidth={1}
        opacity="0.95"
      />
      {roof && (
        <polygon
          points={points}
          fill={footprint.roofColour}
          stroke="#2f3a48"
          strokeWidth={0.8}
          opacity="0.55"
        />
      )}
    </svg>
  )
}

function BuildingDetails({
  footprint,
  source,
}: { footprint: OsmBuildingFootprint; source: Source }) {
  const ring = footprint.ring
  const area = ring ? polygonAreaM2(ring) : 0
  const centroid = ring ? polygonCentroid(ring) : null
  const name = footprint.name || `Building #${footprint.osm_id}`
  const visual = footprint.roofShape !== 'flat' ? footprint : null
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_320px]">
      <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <Building2 size={18} className="text-emerald-700" />
          <h2 className="text-lg font-semibold text-slate-900">{name}</h2>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Land → structure → history · OpenStreetMap footprint — approximate, not survey-grade
          {source === 'pilot-fallback' ? ' (bundled pilot fallback)' : source === 'demo' ? ' (demo data)' : ''}
        </p>
        <div className="mt-3">
          <BuildingShape footprint={footprint} />
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-2 text-sm">
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Footprint area</dt>
            <dd className="font-medium text-slate-900">{area.toFixed(1)} m²</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Height</dt>
            <dd className="font-medium text-slate-900">
              {footprint.heightM.toFixed(1)} m
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Roof shape</dt>
            <dd className="font-medium text-slate-900">
              {footprint.roofShape ?? 'flat'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">OSM ID</dt>
            <dd className="font-medium text-slate-900">
              {footprint.osm_id}
            </dd>
          </div>
        </dl>
      </div>
      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-medium text-slate-600">Privacy &amp; access</h3>
          <p className="mt-1 text-xs text-slate-500">
            Building footprints are derived from open OSM data and are approximate.
            They do not replace survey‑grade measurements. Footprints are public‑domain
            and stored with encrypted ciphertext only; the original OSM data is not
            retained beyond the initial import.
          </p>
        </div>
        <div>
          <h3 className="text-sm font-medium text-slate-600">Actions</h3>
          <ul className="mt-1 text-sm text-slate-500">
            <li>View ownership history</li>
            <li>Request re‑measurement</li>
            <li>Report discrepancy</li>
          </ul>
        </div>
      </div>
    </div>
  )
}

export default function BuildingsPage() {
  const [buildings, setBuildings] = useState<OsmBuildingFootprint[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .listBuildingFootprints()
      .then((b) => {
        setBuildings(b)
        setLoading(false)
      })
      .catch((e) => {
        setError((e as Error).message)
        setLoading(false)
      })
  }, [])

  if (loading) return <div className="min-h-screen flex items-center justify-center p-6">Loading…</div>
  if (error) return <div className="min-h-screen p-6">Error loading buildings: {error}</div>
  if (!buildings) return <div className="min-h-screen p-6">No buildings found</div>

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="border-b border-slate-200 bg-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <MapPin className="text-2xl text-emerald-400" />
            <div>
              <h1 className="text-2xl font-bold text-white">Buildings</h1>
              <p className="text-slate-300 text-sm">3D building footprints on Terra</p>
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
        {/* Filter controls */}
        <div className="mb-6 rounded-lg border border-slate-300 bg-white p-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              onChange={(e) => {
                // filter logic could go here
              }}
              className="rounded-lg border border-slate-300 p-2 flex-1 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              <option value="all">All buildings</option>
              <option value="mapped">Mapped height</option>
              <option value="levels">Levels-derived</option>
              <option value="estimated">Estimated height</option>
            </select>
            <Link
              to="/"
              className="text-sm font-medium text-emerald-600 hover:text-emerald-400 transition-colors ml-4"
            >
              ← Home
            </Link>
          </div>
        </div>

        {/* Buildings grid */}
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {buildings!.map((b) => (
            <div key={b.osm_id} className="group rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-emerald-400 transition-colors">
              <BuildingShape footprint={b} />
              <div className="mt-3">
                <h3 className="text-sm font-medium text-slate-800 group-hover:text-emerald-600 transition-colors">
                  {b.name || `Building #${b.osm_id}`}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {HEIGHT_LABEL[footprint.heightSource ?? 'estimated'] ?? 'height unknown'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Area: {polygonAreaM2(b.ring).toFixed(1)} m² · OSM ID: {b.osm_id}
                </p>
                <Link
                  to={`/building/${b.osm_id}`}
                  className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-emerald-600 hover:underline">
                    View details
                  </Link>
                <p className="mt-2 text-xs text-slate-400">
                  {footprint.roofShape !== 'flat'
                    ? 'Roof shape: ' + footprint.roofShape
                    : 'Roof: flat'}
                </p>
              </div>
            </div>
          ))}
          {buildings!.length === 0 && (
            <div className="col-span-full text-center py-12 text-slate-400">
              No buildings found. <Link to="/building/create" className="text-emerald-600 hover:text-emerald-400">Create a building</Link>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
