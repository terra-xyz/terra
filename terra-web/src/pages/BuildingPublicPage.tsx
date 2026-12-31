// /building/:id — building detail view with rotatable 3D footprint preview,
// fullscreen 3D mode, styled public facts (icons + public OSM tags) and
// jurisdiction label. Scrolls inside its own scope; the page shell stays fixed.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Box,
  Building2,
  Compass,
  Globe2,
  Hash,
  Home,
  Layers,
  MapPin,
  Mountain,
  Palette,
  Plus,
  Ruler,
  Shapes,
  Share2,
  ShieldCheck,
} from 'lucide-react'
import { api, type OsmBuildingFootprint } from '../lib/api'
import { useAppStore } from '../store/appStore'
import { YAOUNDE_BUILDINGS, YAOUNDE_BUILDINGS_ATTRIBUTION } from '../lib/yaoundeBuildings'
import { buildingRing, buildingVisual } from '../lib/atlasLayers'
import {
  polygonAreaM2,
  polygonBbox,
  polygonCentroid,
  polygonPerimeterM,
} from '../lib/geo'
import {
  getJurisdictionResolver,
  type ResolvedJurisdiction,
} from '../lib/jurisdiction'
import AssetOwnership from '../components/AssetOwnership'
import Building3DViewer from '../components/buildings/Building3DViewer'

type Source = 'live' | 'demo' | 'demo-open' | 'pilot-fallback'

function heightSourceLabel(heightSource: string): string {
  if (heightSource === 'mapped') return 'mapped OSM height tag'
  if (heightSource === 'levels') return 'levels-derived (approx.)'
  return 'estimated fallback (not surveyed)'
}

function Fact({
  icon,
  label,
  value,
  hint,
}: {
  icon: ReactNode
  label: string
  value: ReactNode
  hint?: ReactNode
}) {
  return (
    <div className="bld-fact">
      <span className="bld-fact-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="bld-fact-copy">
        <span className="bld-fact-label">{label}</span>
        <strong className="bld-fact-value">{value}</strong>
        {hint && <span className="bld-fact-hint">{hint}</span>}
      </div>
    </div>
  )
}

function BuildingDetails({
  footprint,
  source,
  jurisdiction,
}: {
  footprint: OsmBuildingFootprint
  source: Source
  jurisdiction: ResolvedJurisdiction | null
}) {
  const ring = useMemo(() => buildingRing(footprint), [footprint])
  const visual = useMemo(() => buildingVisual(footprint), [footprint])
  const area = useMemo(() => (ring ? polygonAreaM2(ring) : 0), [ring])
  const perimeter = useMemo(() => (ring ? polygonPerimeterM(ring) : 0), [ring])
  const centroid = useMemo(() => (ring ? polygonCentroid(ring) : null), [ring])
  const bbox = useMemo(() => (ring ? polygonBbox(ring) : null), [ring])
  const widthM = bbox
    ? (bbox.maxLon - bbox.minLon) *
      111_320 *
      Math.cos((((bbox.minLat + bbox.maxLat) / 2) * Math.PI) / 180)
    : 0
  const depthM = bbox ? (bbox.maxLat - bbox.minLat) * 110_540 : 0
  const levels = footprint.levels ?? null
  const floorArea = area * (levels ?? 1)
  const name = footprint.name || `Building #${footprint.osm_id}`

  const publicTags: Array<{ label: string; value: string }> = []
  if (footprint.building) publicTags.push({ label: 'building', value: footprint.building })
  if (footprint.building_part) publicTags.push({ label: 'building:part', value: footprint.building_part })
  if (footprint.height_m != null) publicTags.push({ label: 'height', value: `${footprint.height_m} m` })
  if (footprint.levels != null) publicTags.push({ label: 'levels', value: String(footprint.levels) })
  if (footprint.roof_shape) publicTags.push({ label: 'roof:shape', value: footprint.roof_shape })
  if (footprint.roof_height_m != null)
    publicTags.push({ label: 'roof:height', value: `${footprint.roof_height_m} m` })
  if (footprint.material) publicTags.push({ label: 'material', value: footprint.material })
  if (footprint.colour) publicTags.push({ label: 'colour', value: footprint.colour })
  if (footprint.roof_material) publicTags.push({ label: 'roof:material', value: footprint.roof_material })
  if (footprint.roof_colour) publicTags.push({ label: 'roof:colour', value: footprint.roof_colour })

  const sourceNote =
    source === 'live'
      ? 'live OSM building index'
      : source === 'demo-open'
        ? 'open-data demo · external OpenStreetMap / Overpass'
        : source === 'demo'
          ? 'demo data · Yaoundé / Soa pilot area'
          : `bundled pilot fallback (${YAOUNDE_BUILDINGS_ATTRIBUTION})`

  const [copied, setCopied] = useState(false)
  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return ''
    const url = new URL(window.location.href)
    if (source === 'demo-open') url.searchParams.set('mode', 'demo-open')
    else if (source === 'demo') url.searchParams.set('mode', 'demo')
    return url.toString()
  }, [source])

  const copyShareUrl = () => {
    if (!shareUrl || !navigator.clipboard) return
    void navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    })
  }

  return (
    <div className="bld-inner">
      <div className="bld-top">
        <Link to="/buildings" className="bld-back">
          <ArrowLeft size={15} /> All buildings
        </Link>
        <div className="bld-title-row">
          <div className="bld-title-copy">
            <h1 className="bld-title">{name}</h1>
            <p className="bld-sub">
              Land → structure → history · OpenStreetMap footprint — approximate, not survey-grade
              · {sourceNote}
            </p>
          </div>
          <div className="bld-pills">
            {jurisdiction && (
              <span className="bld-pill">
                <MapPin size={12} /> {jurisdiction.scopeId}
              </span>
            )}
            <span className="bld-pill">
              <Hash size={12} /> OSM {footprint.osm_id}
            </span>
            <button
              type="button"
              className="bld-pill"
              onClick={copyShareUrl}
              title="Copy shareable link for demos or social media"
            >
              <Share2 size={12} /> {copied ? 'Copied!' : 'Share'}
            </button>
          </div>
        </div>
      </div>

      <div className="bld-grid">
        <div className="bld-main">
          <section className="bld-card">
            <div className="bld-card-head">
              <span className="bld-card-icon">
                <Building2 size={16} />
              </span>
              <div>
                <h2 className="bld-card-title">3D structure</h2>
                <p className="bld-card-sub">
                  Extruded from the public footprint polygon · drag to orbit, fullscreen to inspect
                </p>
              </div>
            </div>
            <Building3DViewer footprint={footprint} />
            <p className="bld-card-note">
              Height source: {heightSourceLabel(visual.heightSource)}. Roof form:
              {visual.roofShape}
              {visual.roofShapeMapped ? '' : ' (approx.)'}. {YAOUNDE_BUILDINGS_ATTRIBUTION}.
            </p>
          </section>

          <section className="bld-card">
            <div className="bld-card-head">
              <span className="bld-card-icon">
                <Ruler size={16} />
              </span>
              <div>
                <h2 className="bld-card-title">Public building facts</h2>
                <p className="bld-card-sub">
                  Derived from public OSM geometry and tags — approximate, not survey-grade
                </p>
              </div>
            </div>
            <div className="bld-facts">
              <Fact
                icon={<Ruler size={15} />}
                label="Footprint area"
                value={`${area.toFixed(1)} m²`}
                hint="spherical shoelace on the footprint ring"
              />
              <Fact
                icon={<Shapes size={15} />}
                label="Perimeter"
                value={`${perimeter.toFixed(1)} m`}
                hint={`${ring?.length ?? 0} polygon vertices`}
              />
              <Fact
                icon={<Box size={15} />}
                label="Bounding extent"
                value={`${widthM.toFixed(1)} × ${depthM.toFixed(1)} m`}
                hint="east-west × north-south"
              />
              <Fact
                icon={<Mountain size={15} />}
                label="Height"
                value={`${visual.heightSource === 'mapped' ? '' : '~'}${visual.heightM.toFixed(1)} m`}
                hint={heightSourceLabel(visual.heightSource)}
              />
              <Fact
                icon={<Layers size={15} />}
                label="Levels"
                value={levels != null ? `${levels}` : '—'}
                hint={
                  levels != null
                    ? `est. floor area ${floorArea.toFixed(0)} m² (footprint × levels)`
                    : 'levels tag not present'
                }
              />
              <Fact
                icon={<Home size={15} />}
                label="Roof"
                value={
                  <>
                    {visual.roofShape}
                    {!visual.roofShapeMapped ? ' (approx.)' : ''}
                  </>
                }
                hint={`roof height ${visual.roofHeightM.toFixed(1)} m${
                  footprint.roof_material ? ` · ${footprint.roof_material}` : ''
                }`}
              />
              <Fact
                icon={<Palette size={15} />}
                label="Wall material"
                value={visual.material || footprint.material || 'unknown'}
                hint={
                  <span className="bld-swatch-line">
                    <span
                      className="bld-swatch"
                      style={{ background: visual.wallColour }}
                      aria-hidden="true"
                    />
                    wall colour {visual.wallColour}
                  </span>
                }
              />
              <Fact
                icon={<Building2 size={15} />}
                label="Building type"
                value={footprint.building_part || footprint.building || 'building'}
                hint="public building tag"
              />
              <Fact
                icon={<Globe2 size={15} />}
                label="Jurisdiction"
                value={jurisdiction ? jurisdiction.scopeId : '—'}
                hint={
                  jurisdiction
                    ? `${jurisdiction.countryName}${jurisdiction.admin1Name ? ` · ${jurisdiction.admin1Name}` : ''}${
                        jurisdiction.locality ? ` · ${jurisdiction.locality}` : ''
                      }`
                    : 'resolving jurisdiction…'
                }
              />
              <Fact
                icon={<Compass size={15} />}
                label="Centroid"
                value={centroid ? `${centroid[1].toFixed(5)}, ${centroid[0].toFixed(5)}` : '—'}
                hint="WGS84 lat, lon"
              />
              <Fact
                icon={<Hash size={15} />}
                label="OSM element"
                value={String(footprint.osm_id)}
                hint="OpenStreetMap building footprint"
              />
              <Fact
                icon={<ShieldCheck size={15} />}
                label="Provenance"
                value="OpenStreetMap (ODbL)"
                hint="public community-mapped, not survey control"
              />
            </div>

            {publicTags.length > 0 && (
              <>
                <h3 className="bld-tags-head">Public OSM tags</h3>
                <div className="bld-tags">
                  {publicTags.map((t) => (
                    <span key={t.label} className="bld-tag">
                      <code>{t.label}</code>=<strong>{t.value}</strong>
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>

        <aside className="bld-aside">
          <div className="bld-card">
            <AssetOwnership osmId={footprint.osm_id} />
            <Link
              to={`/building/create?osm_id=${footprint.osm_id}`}
              className="bld-link"
            >
              <Plus size={13} /> Register or update asset ownership
            </Link>
          </div>
          <div className="bld-card">
            <h3 className="bld-card-title">Rights &amp; history</h3>
            <p className="bld-card-note">
              Structures and assets carry their own ownership records independent of the parcel.
              Parcel-linked rights (USAGE / EASEMENT) and asset ownership are separate ledgers;
              evidence and version history are anchored per component.
            </p>
            <Link to="/building/create" className="bld-link">
              <Plus size={13} /> Create a building asset
            </Link>
          </div>
        </aside>
      </div>
    </div>
  )
}

export default function BuildingPublicPage() {
  const { id } = useParams<{ id?: string }>()
  const dataMode = useAppStore((s) => s.dataMode)
  const openDataBuildings = useAppStore((s) => s.openDataBuildings)
  const openDataLoading = useAppStore((s) => s.openDataLoading)
  const [liveRows, setLiveRows] = useState<OsmBuildingFootprint[] | null>(null)
  const [liveFailed, setLiveFailed] = useState(false)
  const [openDataBusy, setOpenDataBusy] = useState(false)
  const [jurisdiction, setJurisdiction] = useState<ResolvedJurisdiction | null>(null)

  useEffect(() => {
    if (dataMode === 'demo-open') {
      const controller = new AbortController()
      let cancelled = false
      const numeric = id ? Number(id) : NaN
      const alreadyPresent =
        Number.isFinite(numeric) && openDataBuildings.some((b) => b.osm_id === numeric)
      if (!alreadyPresent) {
        /* eslint-disable-next-line react-hooks/set-state-in-effect -- busy flag guards the async open-data fetch; cleared in .finally */
        setOpenDataBusy(true)
        void import('../lib/openData/sessionAssets')
          .then(async ({ ensureOpenDataBuildingById, ensureOpenDataLoaded }) => {
            if (Number.isFinite(numeric) && numeric > 0) {
              await ensureOpenDataBuildingById(numeric, controller.signal)
            } else {
              await ensureOpenDataLoaded(controller.signal)
            }
          })
          .catch(() => {
            /* handled gracefully by empty/not-found state */
          })
          .finally(() => {
            if (!cancelled) setOpenDataBusy(false)
          })
      }
      return () => {
        cancelled = true
        controller.abort()
      }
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
        if (cancelled) return
        setLiveFailed(true)
        setLiveRows([])
      })
    return () => {
      cancelled = true
    }
  }, [dataMode, id, openDataBuildings])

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

  const selected = useMemo(() => {
    if (!id) return null
    const numeric = Number(id)
    return (
      rows.find((r) => String(r.osm_id) === id || r.osm_id === numeric) ||
      (dataMode !== 'demo-open'
        ? YAOUNDE_BUILDINGS.find((r) => String(r.osm_id) === id || r.osm_id === numeric)
        : null) ||
      null
    )
  }, [id, rows, dataMode])

  const loadingOpenData =
    dataMode === 'demo-open' && (openDataBusy || openDataLoading) && !selected

  useEffect(() => {
    if (!selected) return
    const ring = buildingRing(selected)
    if (!ring) return
    const centroid = polygonCentroid(ring)
    let cancelled = false
    getJurisdictionResolver()
      .then((resolver) => {
        if (!cancelled) setJurisdiction(resolver.resolve(centroid[0], centroid[1]))
      })
      .catch(() => {
        /* jurisdiction is optional presentation metadata */
      })
    return () => {
      cancelled = true
    }
  }, [selected])

  if (!id) {
    return (
      <div className="bld-scroll">
        <div className="bld-inner">
          <div className="ex-state">
            <strong>No building selected</strong>
            <Link to="/buildings" className="ex-link-btn">
              <ArrowLeft size={14} /> Browse buildings
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="bld-scroll">
      {selected ? (
        <BuildingDetails footprint={selected} source={source} jurisdiction={jurisdiction} />
      ) : loadingOpenData ? (
        <div className="bld-inner">
          <div className="ex-state">
            <strong>Loading open-data 3D building…</strong>
          </div>
        </div>
      ) : (
        <div className="bld-inner">
          <div className="bld-card bld-missing">
            <h1 className="bld-title">Building {id} not found</h1>
            <p className="bld-sub">
              This building is not present in the current building index. Try the buildings list or
              the atlas.
            </p>
            <Link to="/buildings" className="ex-link-btn">
              <ArrowLeft size={14} /> All buildings
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
