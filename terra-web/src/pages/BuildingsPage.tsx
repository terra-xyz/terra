// /buildings — Blockstream.info style layout + Terra theme (light/dark tokens).
// Lists building footprints (live OSM index, demo bundle / pilot fallback) with
// height, roof, material and footprint area derived from the same helpers the
// atlas and building detail page use.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Building2,
  ChevronDown,
  ExternalLink,
  Info,
  MapPin,
  Menu,
  Plus,
  Ruler,
  Search,
} from 'lucide-react'
import { api, type OsmBuildingFootprint } from '../lib/api'
import { useAppStore } from '../store/appStore'
import { YAOUNDE_BUILDINGS, YAOUNDE_BUILDINGS_ATTRIBUTION } from '../lib/yaoundeBuildings'
import { buildingRing, buildingVisual } from '../lib/atlasLayers'
import { polygonAreaM2 } from '../lib/geo'
import TerraLogo from '../components/brand/TerraLogo'

type Source = 'live' | 'demo' | 'pilot-fallback'

function FootprintThumb({ footprint }: { footprint: OsmBuildingFootprint }) {
  const ring = buildingRing(footprint)
  const visual = buildingVisual(footprint)
  if (!ring || ring.length < 4) {
    return (
      <svg viewBox="0 0 100 90" aria-hidden="true">
        <rect x="10" y="10" width="80" height="70" rx="6" fill="var(--border)" />
      </svg>
    )
  }
  const xs = ring.map((p) => p[0])
  const ys = ring.map((p) => p[1])
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const w = maxX - minX || 1
  const h = maxY - minY || 1
  const points = ring
    .map(([lon, lat]) => `${((lon - minX) / w) * 88 + 6},${((maxY - lat) / h) * 78 + 6}`)
    .join(' ')
  const roof = visual.roofShape !== 'flat'
  return (
    <svg viewBox="0 0 100 90" aria-hidden="true">
      <polygon points={points} fill={visual.wallColour} stroke="#3f4a5a" strokeWidth="2" opacity="0.95" />
      {roof && (
        <polygon points={points} fill={visual.roofColour} stroke="#2f3a48" strokeWidth="1.5" opacity="0.55" />
      )}
    </svg>
  )
}

function sourceLabel(source: Source): string {
  if (source === 'live') return 'LIVE OSM BUILDING INDEX'
  if (source === 'demo') return 'DEMO BUNDLE · YAOUNDÉ / SOA'
  return 'PILOT FALLBACK · BUNDLED FOOTPRINTS'
}

function heightLabel(heightSource: string): string {
  if (heightSource === 'mapped') return 'mapped height'
  if (heightSource === 'levels') return 'levels-derived'
  return 'estimated height'
}

export default function BuildingsPage() {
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) =>
      `${r.name ?? ''} ${r.osm_id} ${r.building ?? ''} ${r.material ?? ''} ${r.roof_shape ?? ''}`
        .toLowerCase()
        .includes(q),
    )
  }, [rows, query])

  const totals = useMemo(() => {
    let area = 0
    let withRoof = 0
    let tallest = 0
    for (const r of rows) {
      const ring = buildingRing(r)
      if (ring) area += polygonAreaM2(ring)
      const v = buildingVisual(r)
      if (v.roofShape !== 'flat') withRoof += 1
      if (v.heightM > tallest) tallest = v.heightM
    }
    const avg = rows.length > 0 ? area / rows.length : 0
    return { area, avg, withRoof, tallest }
  }, [rows])

  if (loading) {
    return (
      <div className="ex-shell exb">
        <div className="ex-state">
          <strong>Loading building footprints…</strong>
        </div>
      </div>
    )
  }

  return (
    <div className="ex-shell exb">
      {/* Header (mirrors Blockstream brand + hamburger) */}
      <header className="exb-head">
        <Link to="/welcome" className="exb-brand" aria-label="Terra home">
          <TerraLogo size={30} />
          <span className="exb-brand-name">
            terra<span>.</span>
          </span>
        </Link>
        <Link to="/welcome" className="exb-menu" aria-label="Home">
          <Menu size={17} />
        </Link>
      </header>

      {/* Nav tabs (mirrors Dashboard / Blocks / Transactions / API tabs) */}
      <nav className="exb-tabs" aria-label="Buildings explorer sections">
        <Link to="/buildings" className="exb-tab is-active">
          Dashboard
        </Link>
        <Link to="/assets" className="exb-tab">
          Assets
        </Link>
        <Link to="/atlas" className="exb-tab">
          Atlas
        </Link>
        <Link to="/transactions" className="exb-tab">
          Transactions
        </Link>
        <Link to="/claims" className="exb-tab">
          Claims
        </Link>
      </nav>

      {/* Search (mirrors blockstream search) */}
      <label className="exb-search">
        <Search size={16} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search for building name, OSM id, type, roof or material…"
          aria-label="Search buildings"
        />
        <span className="exb-search-keys">
          <kbd>/</kbd>
          <kbd>K</kbd>
        </span>
      </label>

      {/* Selector pill (mirrors Bitcoin dropdown) */}
      <div className="exb-selector" role="status" aria-label="Active dataset">
        <span className="exb-selector-tile">
          <Building2 size={13} />
        </span>
        Terra · Buildings
        <ChevronDown size={14} />
      </div>

      {/* Overview cards (mirrors Time Since Last Block / Recommended Fee) */}
      <h2 className="exb-h2">Overview</h2>
      <div className="exb-overview">
        <div className="exb-card">
          <div className="exb-card-label">
            Buildings indexed
            <Info size={12} />
          </div>
          <div className="exb-card-big">{rows.length}</div>
          <div className="exb-card-sub">{sourceLabel(source)}</div>
        </div>
        <div className="exb-card">
          <div className="exb-card-label">
            Total footprint area
            <Info size={12} />
          </div>
          <div className="exb-card-big">{totals.area.toLocaleString('en-US', { maximumFractionDigits: 0 })} m²</div>
          <div className="exb-card-sub">
            AVG {totals.avg.toFixed(0)} m² · TALLEST {totals.tallest.toFixed(1)} m
          </div>
        </div>
      </div>

      {/* Latest Buildings (mirrors Latest Blocks) */}
      <div className="exb-section-head">
        <span className="exb-section-tile">
          <Building2 size={16} />
        </span>
        <h2>Latest Buildings</h2>
        <span className="exb-section-count">
          {filtered.length} of {rows.length} structures
        </span>
      </div>

      <div className="exb-list">
        {filtered.length === 0 && (
          <div className="ex-state">
            <strong>No buildings match “{query}”.</strong>
            <button className="ex-link-btn" onClick={() => setQuery('')}>
              Clear search
            </button>
          </div>
        )}
        {filtered.map((footprint) => {
          const ring = buildingRing(footprint)
          const visual = buildingVisual(footprint)
          const area = ring ? polygonAreaM2(ring) : 0
          const name = footprint.name || `Building #${footprint.osm_id}`
          return (
            <Link key={footprint.osm_id} to={`/building/${footprint.osm_id}`} className="exb-row">
              <span className="exb-thumb">
                <FootprintThumb footprint={footprint} />
              </span>
              <span>
                <span className="exb-row-name">{name}</span>
                <span className="exb-row-sub">
                  OSM {footprint.osm_id} · {footprint.building || 'building'}
                  {footprint.material ? ` · ${footprint.material}` : ''}
                </span>
              </span>
              <span className="exb-row-meta">
                <span className="exb-row-pill">
                  <Ruler size={11} />
                  {visual.heightSource === 'mapped' ? '' : '~'}
                  {visual.heightM.toFixed(1)} m
                </span>
                <span className="exb-row-pill">
                  {visual.roofShape}
                  {visual.roofShapeMapped ? '' : ' (approx.)'}
                </span>
                <span className="exb-row-pill">
                  <MapPin size={11} />
                  {heightLabel(visual.heightSource)}
                </span>
              </span>
              <span className="exb-row-nums">
                <strong>{area.toFixed(0)} m²</strong>
                <span>open →</span>
              </span>
            </Link>
          )
        })}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap' }}>
        <Link to="/building/create" className="ex-link-btn">
          <Plus size={13} /> Create building
        </Link>
        <Link to="/atlas" className="ex-link-btn">
          <MapPin size={13} /> Atlas
        </Link>
        <Link to="/assets" className="ex-link-btn">
          <ExternalLink size={13} /> All assets
        </Link>
      </div>

      <p className="exb-note">
        {source === 'pilot-fallback'
          ? `Bundled pilot footprints — live /geo/buildings is not available yet (${YAOUNDE_BUILDINGS_ATTRIBUTION}). `
          : source === 'demo'
            ? 'Demo buildings in the Yaoundé/Soa pilot area. '
            : ''}
        Footprints are approximate OpenStreetMap geometry, not survey-grade; ownership is tracked separately.
      </p>
    </div>
  )
}
