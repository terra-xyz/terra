import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Building2, MapPin, Plus, Ruler } from 'lucide-react'
import { api, type OsmBuildingFootprint } from '../lib/api'
import { useAppStore } from '../store/appStore'
import { YAOUNDE_BUILDINGS, YAOUNDE_BUILDINGS_ATTRIBUTION } from '../lib/yaoundeBuildings'
import { buildingRing, buildingVisual } from '../lib/atlasLayers'
import { polygonAreaM2, polygonCentroid } from '../lib/geo'
import AssetOwnership from '../components/AssetOwnership'

type Source = 'live' | 'demo' | 'pilot-fallback'

const HEIGHT_LABEL: Record<string, string> = {
  mapped: 'mapped height (OSM, not surveyed)',
  levels: 'levels-derived height (approx.)',
  estimated: 'estimated height (not surveyed)',
}

function BuildingShape({ footprint }: { footprint: OsmBuildingFootprint }) {
  const ring = useMemo(() => buildingRing(footprint), [footprint])
  const visual = useMemo(() => buildingVisual(footprint), [footprint])
  if (!ring || ring.length < 4) return <div className="h-28 rounded-md bg-slate-100" />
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
  const roof = visual.roofShape !== 'flat'
  return (
    <svg viewBox="0 0 100 90" className="h-28 w-full rounded-md bg-slate-50" role="img" aria-label="Building footprint preview">
      <polygon points={points} fill={visual.wallColour} stroke="#3f4a5a" strokeWidth="1" opacity="0.95" />
      {roof && (
        <polygon
          points={points}
          fill={visual.roofColour}
          stroke="#2f3a48"
          strokeWidth="0.8"
          opacity="0.55"
        />
      )}
    </svg>
  )
}

function BuildingDetails({ footprint, source }: { footprint: OsmBuildingFootprint; source: Source }) {
  const ring = useMemo(() => buildingRing(footprint), [footprint])
  const visual = useMemo(() => buildingVisual(footprint), [footprint])
  const area = useMemo(() => (ring ? polygonAreaM2(ring) : 0), [ring])
  const centroid = useMemo(() => (ring ? polygonCentroid(ring) : null), [ring])
  const name = footprint.name || `Building #${footprint.osm_id}`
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
              {visual.heightSource === 'mapped' ? '' : '~'}
              {visual.heightM.toFixed(1)} m
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Roof</dt>
            <dd className="font-medium text-slate-900">
              {visual.roofShape}
              {!visual.roofShapeMapped ? ' (approx.)' : ''}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Material</dt>
            <dd className="font-medium text-slate-900">{visual.material || 'unknown'}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Type</dt>
            <dd className="font-medium capitalize text-slate-900">
              {footprint.building_part || footprint.building || 'yes'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Centroid</dt>
            <dd className="font-mono text-xs text-slate-900">
              {centroid ? `${centroid[1].toFixed(5)}, ${centroid[0].toFixed(5)}` : '—'}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-slate-500">
          Occupies the parcel footprint. Asset ownership is independent of land/parcel
          ownership — an asset may belong to someone else or to several people. Height source:{' '}
          {HEIGHT_LABEL[visual.heightSource]}. {YAOUNDE_BUILDINGS_ATTRIBUTION}.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            to={`/atlas?select_building=${footprint.osm_id}`}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800"
          >
            View on atlas
          </Link>
          <Link
            to="/buildings"
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft size={14} /> All buildings
          </Link>
        </div>
      </div>
      <aside className="space-y-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-sm">
          <AssetOwnership osmId={footprint.osm_id} />
          <Link
            to={`/building/create?osm_id=${footprint.osm_id}`}
            className="mt-3 inline-block text-xs font-medium text-emerald-700 hover:underline"
          >
            Register or update asset ownership →
          </Link>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-sm">
          <h3 className="font-semibold text-slate-900">Rights & history</h3>
          <p className="mt-2 text-xs text-slate-500">
            Structures and assets carry their own ownership records independent of the parcel.
            Parcel-linked rights (USAGE / EASEMENT) and asset ownership are separate ledgers;
            evidence and version history are anchored per component.
          </p>
          <Link to="/building/create" className="mt-3 inline-block text-xs font-medium text-emerald-700 hover:underline">
            Create a building asset →
          </Link>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-500 shadow-sm">
          OSM id <code className="font-mono">{footprint.osm_id}</code>
          {footprint.levels != null && <> · {footprint.levels} level(s)</>}
          {footprint.height_m != null && <> · mapped {footprint.height_m} m</>}
        </div>
      </aside>
    </div>
  )
}

export default function BuildingPublicPage() {
  const { id } = useParams<{ id?: string }>()
  const dataMode = useAppStore((s) => s.dataMode)
  const [liveRows, setLiveRows] = useState<OsmBuildingFootprint[] | null>(null)
  const [liveFailed, setLiveFailed] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (dataMode !== 'live') return
    let cancelled = false
    api
      .osmBuildingFootprints(200, 0)
      .then((list) => {
        if (cancelled) return
        setLiveFailed(false)
        setLiveRows(list)
      })
      .catch(() => {
        if (cancelled) return
        setLiveFailed(true)
        setLiveRows([])
      })
    return () => {
      cancelled = true
    }
  }, [dataMode])

  const liveReady = liveRows !== null || liveFailed
  const rows: OsmBuildingFootprint[] = useMemo(
    () =>
      dataMode === 'demo'
        ? YAOUNDE_BUILDINGS
        : liveRows && liveRows.length > 0
          ? liveRows
          : liveReady
            ? YAOUNDE_BUILDINGS
            : [],
    [dataMode, liveRows, liveReady],
  )
  const source: Source =
    dataMode === 'demo'
      ? 'demo'
      : liveRows && liveRows.length > 0
        ? 'live'
        : liveReady
          ? 'pilot-fallback'
          : 'live'
  const loading = dataMode === 'live' && !liveReady

  const selected = useMemo(() => {
    if (!id) return null
    const numeric = Number(id)
    return (
      rows.find((r) => String(r.osm_id) === id || r.osm_id === numeric) ||
      YAOUNDE_BUILDINGS.find((r) => String(r.osm_id) === id || r.osm_id === numeric) ||
      null
    )
  }, [id, rows])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) =>
      `${r.name ?? ''} ${r.osm_id} ${r.building ?? ''} ${r.material ?? ''}`.toLowerCase().includes(q),
    )
  }, [rows, query])

  if (id) {
    return (
      <div className="mx-auto max-w-5xl p-4 md:p-6">
        {selected ? (
          <BuildingDetails footprint={selected} source={source} />
        ) : (
          <div className="rounded-lg border border-slate-200 bg-white p-6">
            <h1 className="text-xl font-semibold text-slate-900">Building {id} not found</h1>
            <p className="mt-2 text-sm text-slate-500">
              This building is not present in the current building index. Try the buildings list or
              the atlas.
            </p>
            <Link to="/buildings" className="mt-4 inline-block text-sm font-medium text-emerald-700 hover:underline">
              ← All buildings
            </Link>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-6xl p-4 md:p-6">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Buildings & structures</h1>
          <p className="mt-1 text-sm text-slate-600">
            Land → structure → history. House and building assets built on parcel geometry,
            provenance and evidence.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {loading
              ? 'Loading building footprints…'
              : source === 'live'
                ? `${rows.length} building footprint${rows.length === 1 ? '' : 's'} from the live OSM building index.`
                : source === 'demo'
                  ? `${rows.length} demo buildings in the Yaoundé/Soa pilot area.`
                  : `${rows.length} bundled pilot footprints — live /geo/buildings is not available yet (${YAOUNDE_BUILDINGS_ATTRIBUTION}).`}
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            to="/building/create"
            className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-800"
          >
            <Plus size={15} /> Create building
          </Link>
          <Link
            to="/atlas"
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <MapPin size={15} /> Atlas
          </Link>
        </div>
      </header>

      <div className="mb-4">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name, OSM id, type or material…"
          className="w-full max-w-md rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-600"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((footprint) => {
          const ring = buildingRing(footprint)
          const visual = buildingVisual(footprint)
          const area = ring ? polygonAreaM2(ring) : 0
          const name = footprint.name || `Building #${footprint.osm_id}`
          return (
            <article key={footprint.osm_id} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <BuildingShape footprint={footprint} />
              <h2 className="mt-3 truncate text-sm font-semibold text-slate-900">{name}</h2>
              <div className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                <Ruler size={12} /> {area.toFixed(0)} m² · {visual.heightSource === 'mapped' ? '' : '~'}
                {visual.heightM.toFixed(1)} m · {visual.roofShape}
              </div>
              <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
                <span
                  className="inline-block h-3 w-3 rounded-sm border border-slate-300"
                  style={{ backgroundColor: visual.wallColour }}
                  title="wall colour"
                />
                <span>{visual.material || footprint.building || 'building'}</span>
              </div>
              <Link
                to={`/building/${footprint.osm_id}`}
                className="mt-3 inline-block text-xs font-medium text-emerald-700 hover:underline"
              >
                Open structure →
              </Link>
            </article>
          )
        })}
      </div>
      {!loading && filtered.length === 0 && (
        <p className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-500">
          No buildings match “{query}”.
        </p>
      )}
    </div>
  )
}
