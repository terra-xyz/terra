// /buildings — Blockstream.info style layout + Terra theme (light/dark tokens).
// Lists building footprints (live OSM index, demo bundle / pilot fallback) with
// height, roof, material and footprint-derived measurements and public
// protocol statistics, scopable by jurisdiction / area.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Building2,
  Home,
  Info,
  Layers,
  MapPin,
  Mountain,
  Ruler,
  Search,
  Shapes,
} from 'lucide-react'
import { api, type OsmBuildingFootprint } from '../lib/api'
import { useAppStore } from '../store/appStore'
import { YAOUNDE_BUILDINGS, YAOUNDE_BUILDINGS_ATTRIBUTION } from '../lib/yaoundeBuildings'
import { buildingRing, buildingVisual } from '../lib/atlasLayers'
import { polygonAreaM2, polygonCentroid } from '../lib/geo'
import {
  areaScopeKey,
  getJurisdictionResolver,
  type ResolvedJurisdiction,
} from '../lib/jurisdiction'

type Source = 'live' | 'demo' | 'demo-open' | 'pilot-fallback'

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
  if (source === 'demo-open') return 'OPEN DATA DEMO · OSM / OVERPASS'
  return 'PILOT FALLBACK · BUNDLED FOOTPRINTS'
}

function insideScope(j: ResolvedJurisdiction | undefined, scope: string): boolean {
  if (scope === 'all') return true
  if (!j) return false
  if (scope.startsWith('country:')) return j.countryCode === scope.slice('country:'.length)
  if (scope.startsWith('admin:')) return j.admin1Code === scope.slice('admin:'.length)
  if (scope.startsWith('area:')) return areaScopeKey(j) === scope
  return true
}

export default function BuildingsPage() {
  const dataMode = useAppStore((s) => s.dataMode)
  const openDataBuildings = useAppStore((s) => s.openDataBuildings)
  const openDataLoading = useAppStore((s) => s.openDataLoading)
  const openDataAttribution = useAppStore((s) => s.openDataAttribution)
  const [liveRows, setLiveRows] = useState<OsmBuildingFootprint[] | null>(null)
  const [liveFailed, setLiveFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [heightFilter, setHeightFilter] = useState('all')
  const [roofFilter, setRoofFilter] = useState('all')
  const [materialFilter, setMaterialFilter] = useState('all')
  const [scope, setScope] = useState('all')
  const [jurisdictions, setJurisdictions] = useState<Record<number, ResolvedJurisdiction>>({})

  useEffect(() => {
    if (dataMode === 'demo-open') {
      const controller = new AbortController()
      void import('../lib/openData/sessionAssets').then(({ ensureOpenDataLoaded }) =>
        ensureOpenDataLoaded(controller.signal).catch(() => {
          /* error state is stored in openDataError */
        }),
      )
      return () => controller.abort()
    }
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
        if (cancelled) {
          return
        }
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
      dataMode === 'demo-open'
        ? openDataBuildings
        : dataMode === 'demo'
          ? YAOUNDE_BUILDINGS
          : liveRows && liveRows.length > 0
            ? liveRows
            : liveReady
              ? YAOUNDE_BUILDINGS
              : [],
    [dataMode, openDataBuildings, liveRows, liveReady],
  )
  const source: Source =
    dataMode === 'demo-open'
      ? 'demo-open'
      : dataMode === 'demo'
        ? 'demo'
        : liveRows && liveRows.length > 0
          ? 'live'
          : liveReady
            ? 'pilot-fallback'
            : 'live'
  const loading =
    (dataMode === 'live' && !liveReady) ||
    (dataMode === 'demo-open' && openDataLoading && openDataBuildings.length === 0)

  useEffect(() => {
    if (rows.length === 0) return
    let cancelled = false
    getJurisdictionResolver()
      .then((resolver) => {
        if (cancelled) return
        const next: Record<number, ResolvedJurisdiction> = {}
        for (const r of rows) {
          const ring = buildingRing(r)
          if (!ring) continue
          const centroid = polygonCentroid(ring)
          next[r.osm_id] = resolver.resolve(centroid[0], centroid[1])
        }
        setJurisdictions(next)
      })
      .catch(() => {
        /* jurisdiction labels are optional presentation metadata */
      })
    return () => {
      cancelled = true
    }
  }, [rows])

  const options = useMemo(() => {
    const kinds = new Set<string>()
    const heights = new Set<string>()
    const roofs = new Set<string>()
    const materials = new Set<string>()
    for (const r of rows) {
      const visual = buildingVisual(r)
      kinds.add(r.building_part || r.building || 'building')
      heights.add(visual.heightSource)
      roofs.add(visual.roofShape)
      materials.add(visual.material || r.material || 'unknown')
    }
    return {
      kinds: Array.from(kinds).sort(),
      heights: Array.from(heights).sort(),
      roofs: Array.from(roofs).sort(),
      materials: Array.from(materials).sort(),
    }
  }, [rows])

  const scopeOptions = useMemo(() => {
    const countries = new Map<string, string>()
    const admins = new Map<string, string>()
    const areas = new Map<string, string>()
    for (const j of Object.values(jurisdictions)) {
      countries.set(j.countryCode, j.countryName)
      if (j.admin1Code) admins.set(j.admin1Code, j.admin1Name ?? j.admin1Code)
      areas.set(areaScopeKey(j), `${j.locality ?? j.admin1Name ?? 'Unknown'} area`)
    }
    return [
      ...Array.from(countries, ([code, name]) => ({ value: `country:${code}`, label: `${name} (${code})` })),
      ...Array.from(admins, ([code, name]) => ({ value: `admin:${code}`, label: `${name} (${code})` })),
      ...Array.from(areas, ([key, label]) => ({ value: key, label })),
    ]
  }, [jurisdictions])

  // Rows inside the chosen jurisdiction / area scope (drives the overview stats).
  const scopedRows = useMemo(
    () => rows.filter((r) => insideScope(jurisdictions[r.osm_id], scope)),
    [rows, jurisdictions, scope],
  )

  const totals = useMemo(() => {
    let area = 0
    let tallest = 0
    let roofed = 0
    let mappedHeight = 0
    let levelsSum = 0
    let levelsCount = 0
    let floorArea = 0
    const materials = new Set<string>()
    const scopes = new Set<string>()
    for (const r of scopedRows) {
      const ring = buildingRing(r)
      const visual = buildingVisual(r)
      const a = ring ? polygonAreaM2(ring) : 0
      area += a
      if (visual.heightM > tallest) tallest = visual.heightM
      if (visual.roofShape !== 'flat') roofed += 1
      if (visual.heightSource === 'mapped') mappedHeight += 1
      if (r.levels != null) {
        levelsSum += r.levels
        levelsCount += 1
        floorArea += a * r.levels
      } else {
        floorArea += a
      }
      materials.add(visual.material || r.material || 'unknown')
      const j = jurisdictions[r.osm_id]
      if (j) scopes.add(j.scopeId)
    }
    const count = scopedRows.length
    return {
      count,
      area,
      avg: count > 0 ? area / count : 0,
      tallest,
      roofedPct: count > 0 ? (roofed / count) * 100 : 0,
      mappedPct: count > 0 ? (mappedHeight / count) * 100 : 0,
      avgLevels: levelsCount > 0 ? levelsSum / levelsCount : 0,
      floorArea,
      materials: materials.size,
      jurisdictions: scopes.size,
    }
  }, [scopedRows, jurisdictions])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return scopedRows.filter((r) => {
      const visual = buildingVisual(r)
      const kind = r.building_part || r.building || 'building'
      const material = visual.material || r.material || 'unknown'
      if (kindFilter !== 'all' && kind !== kindFilter) return false
      if (heightFilter !== 'all' && visual.heightSource !== heightFilter) return false
      if (roofFilter !== 'all' && visual.roofShape !== roofFilter) return false
      if (materialFilter !== 'all' && material !== materialFilter) return false
      if (!q) return true
      return `${r.name ?? ''} ${r.osm_id} ${r.building ?? ''} ${r.building_part ?? ''} ${material} ${visual.roofShape}`
        .toLowerCase()
        .includes(q)
    })
  }, [scopedRows, query, kindFilter, heightFilter, roofFilter, materialFilter])

  if (loading) {
    return (
      <div className="ex-shell exb">
        <div className="ex-inner">
          <div className="ex-state">
            <strong>Loading building footprints…</strong>
          </div>
        </div>
      </div>
    )
  }

  const activeScopeLabel =
    scope === 'all'
      ? 'All jurisdictions'
      : (scopeOptions.find((o) => o.value === scope)?.label ?? 'Selected scope')

  return (
    <div className="ex-shell exb">
      <div className="ex-inner">
        {/* Search + parameter filters */}
        <div className="exb-toolbar">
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
          <div className="exb-filters" role="group" aria-label="Building filters">
            <label className="exb-filter">
              <span>Kind</span>
              <select
                aria-label="Filter by building kind"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
              >
                <option value="all">All kinds</option>
                {options.kinds.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label className="exb-filter">
              <span>Height</span>
              <select
                aria-label="Filter by height source"
                value={heightFilter}
                onChange={(e) => setHeightFilter(e.target.value)}
              >
                <option value="all">Any height</option>
                {options.heights.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
            <label className="exb-filter">
              <span>Roof</span>
              <select
                aria-label="Filter by roof shape"
                value={roofFilter}
                onChange={(e) => setRoofFilter(e.target.value)}
              >
                <option value="all">Any roof</option>
                {options.roofs.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="exb-filter">
              <span>Material</span>
              <select
                aria-label="Filter by wall material"
                value={materialFilter}
                onChange={(e) => setMaterialFilter(e.target.value)}
              >
                <option value="all">Any material</option>
                {options.materials.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Overview (Blockstream style cards) + jurisdiction/area scope */}
        <div className="exb-overview-head">
          <h2 className="exb-h2">Overview</h2>
          <label className="exb-scope">
            <span>Scope</span>
            <select
              aria-label="Scope overview by jurisdiction or area"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="all">All jurisdictions / areas</option>
              {scopeOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="exb-overview">
          <div className="exb-card">
            <div className="exb-card-label">
              Buildings indexed
              <Info size={12} />
            </div>
            <div className="exb-card-big">{totals.count}</div>
            <div className="exb-card-sub">
              {sourceLabel(source)} · {activeScopeLabel}
            </div>
          </div>
          <div className="exb-card">
            <div className="exb-card-label">
              Total footprint area
              <Info size={12} />
            </div>
            <div className="exb-card-big">
              {totals.area.toLocaleString('en-US', { maximumFractionDigits: 0 })} m²
            </div>
            <div className="exb-card-sub">
              AVG {totals.avg.toFixed(0)} m² · TALLEST {totals.tallest.toFixed(1)} m
            </div>
          </div>
        </div>

        {/* Protocol building statistics for the selected jurisdiction / area */}
        <div className="exb-stats" aria-label="Building protocol statistics">
          <div className="exb-stat">
            <span className="exb-stat-label">
              <Ruler size={12} /> Avg footprint
            </span>
            <strong>{totals.avg.toFixed(1)} m²</strong>
            <small>mean footprint per structure</small>
          </div>
          <div className="exb-stat">
            <span className="exb-stat-label">
              <Mountain size={12} /> Tallest structure
            </span>
            <strong>{totals.tallest.toFixed(1)} m</strong>
            <small>max visual height</small>
          </div>
          <div className="exb-stat">
            <span className="exb-stat-label">
              <Layers size={12} /> Est. floor area
            </span>
            <strong>
              {totals.floorArea.toLocaleString('en-US', { maximumFractionDigits: 0 })} m²
            </strong>
            <small>footprint × mapped levels (approx.)</small>
          </div>
          <div className="exb-stat">
            <span className="exb-stat-label">
              <Home size={12} /> Roofed structures
            </span>
            <strong>{totals.roofedPct.toFixed(0)}%</strong>
            <small>non-flat roof shapes tagged</small>
          </div>
          <div className="exb-stat">
            <span className="exb-stat-label">
              <Shapes size={12} /> Mapped-height coverage
            </span>
            <strong>{totals.mappedPct.toFixed(0)}%</strong>
            <small>OSM height tag present</small>
          </div>
          <div className="exb-stat">
            <span className="exb-stat-label">
              <Layers size={12} /> Avg levels
            </span>
            <strong>{totals.avgLevels > 0 ? totals.avgLevels.toFixed(1) : '—'}</strong>
            <small>storeys among tagged buildings</small>
          </div>
          <div className="exb-stat">
            <span className="exb-stat-label">
              <Building2 size={12} /> Materials / kinds
            </span>
            <strong>
              {totals.materials} / {options.kinds.length}
            </strong>
            <small>distinct public OSM tags in scope</small>
          </div>
          <div className="exb-stat">
            <span className="exb-stat-label">
              <MapPin size={12} /> Jurisdictions covered
            </span>
            <strong>{totals.jurisdictions}</strong>
            <small>admin-1 scopes represented</small>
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
              <strong>No buildings match the current filters.</strong>
              <button
                className="ex-link-btn"
                onClick={() => {
                  setQuery('')
                  setKindFilter('all')
                  setHeightFilter('all')
                  setRoofFilter('all')
                  setMaterialFilter('all')
                }}
              >
                Clear filters
              </button>
            </div>
          )}
          {filtered.map((footprint) => {
            const ring = buildingRing(footprint)
            const visual = buildingVisual(footprint)
            const area = ring ? polygonAreaM2(ring) : 0
            const name = footprint.name || `Building #${footprint.osm_id}`
            const jur = jurisdictions[footprint.osm_id]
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
                  <span className="exb-row-jurisdiction">
                    <MapPin size={10} />
                    {jur
                      ? `${jur.scopeId} · ${jur.admin1Name ?? jur.countryName}${jur.locality ? ` · ${jur.locality}` : ''}`
                      : 'resolving jurisdiction…'}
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
                    {visual.heightSource === 'mapped'
                      ? 'mapped height'
                      : visual.heightSource === 'levels'
                        ? 'levels-derived'
                        : 'estimated'}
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

        <div className="exa-footer-links">
          <Link to="/building/create" className="ex-link-btn">
            Create building
          </Link>
          <Link to="/atlas" className="ex-link-btn">
            <MapPin size={13} /> Atlas
          </Link>
        </div>

        <p className="exb-note">
          {source === 'pilot-fallback'
            ? `Bundled pilot footprints — live /geo/buildings is not available yet (${YAOUNDE_BUILDINGS_ATTRIBUTION}). `
            : source === 'demo'
              ? 'Demo buildings in the Yaoundé/Soa pilot area. '
              : source === 'demo-open'
                ? `Open-data buildings queried from external geospatial sources (${openDataAttribution.join(' · ') || '© OpenStreetMap contributors'}). `
                : ''}
          Footprints are approximate OpenStreetMap geometry, not survey-grade; ownership is tracked separately.
        </p>
      </div>
    </div>
  )
}
