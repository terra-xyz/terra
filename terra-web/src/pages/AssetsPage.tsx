// /assets — Solana-Explorer style layout + Terra theme (light/dark tokens).
// Lists every available asset (live API index, demo bundle fallback) with the
// cloud-frontend classification system (kind + status filters).
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Building2,
  ChevronRight,
  Gauge,
  Home,
  Layers,
  MapPin,
  Search,
  Server,
  Settings,
} from 'lucide-react'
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

const TABS: Array<'all' | Kind> = [
  'all',
  'building',
  'house',
  'structure',
  'infrastructure',
  'other',
  'land',
]

const STATUSES = [
  'all',
  'observed',
  'active',
  'registered',
  'verified',
  'planned',
  'pending',
  'demolished',
  'archived',
]

function demoItems(): AssetItem[] {
  const buildings: AssetItem[] = DEMO_BUILDINGS.map((b) => ({
    key: `b-${b.osm_id}`,
    name: b.name ?? `Building #${b.osm_id}`,
    kind: 'building',
    status: 'active',
    owner: 'demo1111111111111111111111111111111',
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

function KindGlyph({ kind }: { kind: Kind }) {
  if (kind === 'building') return <Building2 size={15} />
  if (kind === 'house') return <Home size={15} />
  if (kind === 'structure') return <Layers size={15} />
  if (kind === 'infrastructure') return <Settings size={15} />
  if (kind === 'land') return <MapPin size={15} />
  return <Layers size={15} />
}

function shortOwner(owner: string): string {
  return owner.length > 14 ? `${owner.slice(0, 6)}…${owner.slice(-4)}` : owner
}

function fmt(n: number): string {
  return n.toLocaleString('en-US')
}

export default function AssetsPage() {
  const dataMode = useAppStore((s) => s.dataMode)
  const openDataBuildings = useAppStore((s) => s.openDataBuildings)
  const openDataParcels = useAppStore((s) => s.openDataParcels)
  const openDataLinks = useAppStore((s) => s.openDataLinks)
  const openDataRights = useAppStore((s) => s.openDataRights)
  const openDataLoading = useAppStore((s) => s.openDataLoading)
  const [live, setLive] = useState<AssetRecord[] | null>(null)
  const [liveFailed, setLiveFailed] = useState(false)
  const [loading, setLoading] = useState(dataMode === 'live')
  const [tab, setTab] = useState<'all' | Kind>('all')
  const [status, setStatus] = useState('all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (dataMode === 'demo-open') {
      /* eslint-disable react-hooks/set-state-in-effect -- demo modes resolve synchronously; live mode toggles loading inside the async callbacks */
      setLoading(false)
      /* eslint-enable react-hooks/set-state-in-effect */
      const controller = new AbortController()
      void import('../lib/openData/sessionAssets').then(({ ensureOpenDataLoaded }) =>
        ensureOpenDataLoaded(controller.signal).catch(() => {
          /* handled via openDataError */
        }),
      )
      return () => controller.abort()
    }
    if (dataMode === 'demo') {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    api
      .listAssets({ limit: 200 })
      .then((list) => {
        if (cancelled) return
        setLive(list)
        setLiveFailed(false)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setLive(null)
        setLiveFailed(true)
        setLoading(false)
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

  const isLiveIndex = dataMode === 'live' && Boolean(live && live.length > 0)
  const isOpenData = dataMode === 'demo-open'
  const showLoading =
    loading || (isOpenData && openDataLoading && openDataBuildings.length === 0 && openDataParcels.length === 0)

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length }
    for (const it of items) c[it.kind] = (c[it.kind] ?? 0) + 1
    return c
  }, [items])

  const statusCounts = useMemo(() => {
    const c: Record<string, number> = { all: items.length }
    for (const it of items) c[it.status] = (c[it.status] ?? 0) + 1
    return c
  }, [items])

  const verifiedActive = useMemo(
    () => items.filter((it) => it.status === 'verified' || it.status === 'active' || it.status === 'registered').length,
    [items],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((it) => {
      if (tab !== 'all' && it.kind !== tab) return false
      if (status !== 'all' && it.status !== status) return false
      if (!q) return true
      return `${it.name} ${it.kind} ${it.status} ${it.owner} ${it.osm_id ?? ''} ${it.parcel_id ?? ''}`
        .toLowerCase()
        .includes(q)
    })
  }, [items, tab, status, query])

  const verifiedPct = items.length > 0 ? ((verifiedActive / items.length) * 100).toFixed(1) : '0.0'

  if (showLoading) {
    return (
      <div className="ex-shell exa">
        <div className="ex-inner">
          <div className="ex-state">
            <strong>Loading assets…</strong>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="ex-shell exa">
      <div className="ex-inner">
        {/* Search + sideways filters only */}
        <header className="exa-top">
          <label className="exa-search">
            <Search size={15} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search for assets, buildings, parcels, owners…"
              aria-label="Search assets"
            />
            <kbd>/</kbd>
          </label>
          <div className="exa-filters" role="group" aria-label="Asset filters">
            <label className="exa-filter">
              <span>Kind</span>
              <select
                aria-label="Filter by asset kind"
                value={tab}
                onChange={(e) => setTab(e.target.value as 'all' | Kind)}
              >
                {TABS.map((t) => (
                  <option key={t} value={t}>
                    {t === 'all' ? 'All kinds' : KIND_LABEL[t]} ({counts[t] ?? 0})
                  </option>
                ))}
              </select>
            </label>
            <label className="exa-filter">
              <span>Status</span>
              <select
                aria-label="Filter by asset status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s === 'all' ? 'All statuses' : s}
                    {s !== 'all' ? ` (${statusCounts[s] ?? 0})` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </header>

        {/* Overview stat cards */}
        <section className="exa-stats-row">
          <div className="exa-stat">
            <div className="exa-stat-label">Total Assets</div>
            <div className="exa-stat-box">
              <span className="exa-stat-big">{fmt(items.length)}</span>
              <span className="exa-stat-max">/ {fmt(items.length)}</span>
            </div>
            <div className="exa-stat-sub">
              <b>{filtered.length}</b> shown ·{' '}
              {isOpenData
                ? 'open data demo (OSM & cadastre)'
                : isLiveIndex
                  ? 'live API index'
                  : 'demo bundle'}
            </div>
          </div>
          <div className="exa-stat">
            <div className="exa-stat-label">Verified &amp; Active</div>
            <div className="exa-stat-box">
              <span className="exa-stat-big">{fmt(verifiedActive)}</span>
              <span className="exa-stat-max">/ {fmt(items.length)}</span>
            </div>
            <div className="exa-stat-sub">
              <b>{verifiedPct}%</b> classified &amp; tracked
            </div>
          </div>
        </section>

        {/* Live stats (mirrors "Live Cluster Stats") */}
        <h2 className="exa-h2">Live Asset Stats</h2>
        <div className="exa-panel">
          <div className="exa-panel-row">
            <span>Source</span>
            <strong>
              {isOpenData
                ? 'open data demo (external OSM / Overpass)'
                : isLiveIndex
                  ? 'live index (API)'
                  : liveFailed
                    ? 'demo bundle (API unavailable)'
                    : 'demo bundle'}
            </strong>
          </div>
          <div className="exa-panel-row">
            <span>Total assets</span>
            <strong>{fmt(items.length)}</strong>
          </div>
          <div className="exa-panel-row">
            <span>Buildings</span>
            <strong>{fmt(counts.building ?? 0)}</strong>
          </div>
          <div className="exa-panel-row">
            <span>Houses</span>
            <strong>{fmt(counts.house ?? 0)}</strong>
          </div>
          <div className="exa-panel-row">
            <span>Structures</span>
            <strong>{fmt(counts.structure ?? 0)}</strong>
          </div>
          <div className="exa-panel-row">
            <span>Infrastructure</span>
            <strong>{fmt(counts.infrastructure ?? 0)}</strong>
          </div>
          <div className="exa-panel-row">
            <span>Other</span>
            <strong>{fmt(counts.other ?? 0)}</strong>
          </div>
          <div className="exa-panel-row">
            <span>Land / parcels</span>
            <strong>{fmt(counts.land ?? 0)}</strong>
          </div>
          <div className="exa-panel-row">
            <span>Active / verified</span>
            <strong>{fmt(verifiedActive)}</strong>
          </div>
        </div>

        {/* Cloud-frontend classification system */}
        <h2 className="exa-h2">Classification</h2>
        <div className="exa-tabs" role="tablist" aria-label="Asset kind">
          {TABS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={`exa-tab${tab === t ? ' is-active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t === 'all' ? 'All' : KIND_LABEL[t]}
              <i>{counts[t] ?? 0}</i>
            </button>
          ))}
        </div>
        <div className="exa-chips">
          <span className="exa-chips-label">Status</span>
          {STATUSES.map((s) => (
            <button
              key={s}
              className={`exa-chip${status === s ? ' is-active' : ''}`}
              onClick={() => setStatus(s)}
            >
              {s}
              {s !== 'all' && <span> {statusCounts[s] ?? 0}</span>}
            </button>
          ))}
        </div>

        {/* Live assets list (mirrors live transactions) */}
        <h2 className="exa-h2">Live Assets</h2>
        <div className="exa-list">
          {filtered.length === 0 && (
            <div className="ex-state">
              <strong>No assets match the current filters.</strong>
              <button
                className="ex-link-btn"
                onClick={() => {
                  setTab('all')
                  setStatus('all')
                  setQuery('')
                }}
              >
                Clear filters
              </button>
            </div>
          )}
          {filtered.map((it) => (
            <Link key={it.key} to={it.to} className="exa-row">
              <span className="exa-row-icon">
                <KindGlyph kind={it.kind} />
              </span>
              <span className="exa-row-name">{it.name}</span>
              <span className="exa-row-tags">
                <span className={`exa-kind exa-kind-${it.kind}`}>
                  <i />
                  {KIND_LABEL[it.kind]}
                  {it.height_m != null && <span> · {it.height_m.toFixed(1)} m</span>}
                </span>
                <span className={`exa-status exa-status-${it.status}`}>{it.status}</span>
              </span>
              <span className="exa-row-owner">
                {shortOwner(it.owner)}
                {it.parcel_id && <span> · parcel {it.parcel_id.slice(0, 6)}…</span>}
              </span>
              <ChevronRight size={15} className="exa-row-chev" />
            </Link>
          ))}
        </div>

        <p className="exa-note">
          {!isLiveIndex && liveFailed
            ? 'Live asset index unavailable — showing bundled demo buildings and parcels. '
            : ''}
          Classification is a cloud-frontend presentation layer over Terra asset records; it does not
          change ownership or on-chain state.
        </p>

        <div className="exa-footer-links">
          <Link to="/atlas" className="ex-link-btn">
            <MapPin size={13} /> Atlas
          </Link>
          <Link to="/buildings" className="ex-link-btn">
            <Building2 size={13} /> Buildings
          </Link>
          <Link to="/transactions" className="ex-link-btn">
            <Activity size={13} /> Transactions
          </Link>
          <Link to="/claims" className="ex-link-btn">
            <Gauge size={13} /> Claims
          </Link>
          <Link to="/console" className="ex-link-btn">
            <Server size={13} /> Console
          </Link>
        </div>
      </div>
    </div>
  )
}
