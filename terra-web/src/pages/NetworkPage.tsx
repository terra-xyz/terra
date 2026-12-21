import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Building2,
  CheckCircle2,
  Gauge,
  Globe2,
  MapPin,
  Network,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react'
import {
  admitBps,
  drawBps,
  evaluateEligibility,
  passesRandomGate,
  routeSeed,
  selectWinner,
  AVAILABILITIES,
  CAPABILITY_CODES,
  MAX_REPUTATION,
  TIERS,
  type Eligibility,
  type GateResult,
  type TaskRequirement,
} from '../lib/routingSim'
import { api, type AuthorityRegistry, type Jurisdiction } from '../lib/api'
import {
  DEMO_BLOCKHASH,
  DEMO_INITIAL_SLOT,
  type DemoValidator,
} from '../lib/validatorDemo'
import {
  ACTIVITY_KINDS,
  JURISDICTION_STATUS_LABEL,
  activityForValidator,
  type DemoJurisdiction,
} from '../lib/networkGeo'
import { useLocale, type TranslationKey } from '../lib/locale'
import { useAppStore } from '../store/appStore'
import {
  AnimatedNumber,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
  Segmented,
  SelectControl,
} from '../components/ui/DesignKit'
import NetworkRadar from '../components/network/NetworkRadar'

const TASK_LABEL_KEYS: Record<string, TranslationKey> = {
  'task-survey-lagos': 'taskLandSurvey',
  'task-docs-global': 'taskDocsGlobal',
  'task-legal-pt': 'taskLegalPt',
  'task-imagery': 'taskImagery',
}

const GATE_KEYS = ['availability', 'tier', 'reputation', 'capability', 'jurisdiction', 'geo'] as const
type GateKey = (typeof GATE_KEYS)[number]
const GATE_LABEL: Record<GateKey, string> = {
  availability: 'avail',
  tier: 'tier',
  reputation: 'rep',
  capability: 'cap',
  jurisdiction: 'jur',
  geo: 'geo',
}

type ProfileResults = [
  PromiseSettledResult<Jurisdiction[]>,
  PromiseSettledResult<AuthorityRegistry[]>,
]
type MapFocus = 'world' | 'task' | 'jurisdiction'
type MapLayer = 'limits' | 'links' | 'activity' | 'institutions'
type DossierView = 'validator' | 'jurisdiction'
interface ViewBox {
  x: number
  y: number
  w: number
  h: number
}

function fetchNetworkProfiles(): Promise<ProfileResults> {
  return Promise.allSettled([api.listJurisdictions(), api.listRegistries()])
}

// Fixed clock for the whole session — react-hooks/purity forbids Date.now() in render.
const NOW_S = Math.floor(Date.now() / 1000)
const PW = 680
const PH = 340
const WORLD_VIEW: ViewBox = { x: 0, y: 0, w: PW, h: PH }
const FALLBACK_TASK: TaskRequirement = {
  id: 'task-survey-lagos',
  label: 'Land survey — Lagos metro',
  description: '',
  minTier: 2,
  minReputation: 5000,
  capabilityCode: 3,
  jurisdiction: null,
  radiusM: 900_000,
  centerLatE7: 65_244_000,
  centerLonE7: 33_792_000,
  centerLabel: 'Lagos',
}
type DemoBinding = { from: string; to: string; status: 'ACTIVE' }

function availColor(status: number): string {
  if (status === 0 || status === 1) return '#10b981'
  if (status === 2) return '#f59e0b'
  if (status === 5) return '#ef4444'
  return '#94a3b8'
}

function project(latE7: number, lonE7: number): { x: number; y: number } {
  return {
    x: ((lonE7 / 1e7 + 180) / 360) * PW,
    y: ((90 - latE7 / 1e7) / 180) * PH,
  }
}

function projectLonLat(lon: number, lat: number): { x: number; y: number } {
  return project(Math.round(lat * 1e7), Math.round(lon * 1e7))
}

function destination(latE7: number, lonE7: number, bearingDeg: number, distM: number) {
  const R = 6_371_000
  const lat = (latE7 / 1e7) * (Math.PI / 180)
  const lon = (lonE7 / 1e7) * (Math.PI / 180)
  const brg = (bearingDeg * Math.PI) / 180
  const ang = distM / R
  const lat2 = Math.asin(Math.sin(lat) * Math.cos(ang) + Math.cos(lat) * Math.sin(ang) * Math.cos(brg))
  const lon2 =
    lon +
    Math.atan2(
      Math.sin(brg) * Math.sin(ang) * Math.cos(lat),
      Math.cos(ang) - Math.sin(lat) * Math.sin(lat2),
    )
  return project(Math.round(lat2 * 1e7), Math.round((lon2 * 180) / Math.PI * 1e7))
}

function bboxView(minLon: number, minLat: number, maxLon: number, maxLat: number): ViewBox {
  const a = projectLonLat(minLon, maxLat)
  const b = projectLonLat(maxLon, minLat)
  const cx = (a.x + b.x) / 2
  const cy = (a.y + b.y) / 2
  let w = Math.max(130, (b.x - a.x) * 1.42)
  let h = Math.max(92, (b.y - a.y) * 1.42)
  const ratio = PW / PH
  if (w / h < ratio) w = h * ratio
  else h = w / ratio
  if (w >= PW || h >= PH) return WORLD_VIEW
  return {
    x: Math.max(0, Math.min(PW - w, cx - w / 2)),
    y: Math.max(0, Math.min(PH - h, cy - h / 2)),
    w,
    h,
  }
}

function capitalPoint(jurisdiction: DemoJurisdiction) {
  const city =
    jurisdiction.cities.find((item) => item.name === jurisdiction.capital) ?? jurisdiction.cities[0]
  return city ? projectLonLat(city.lon, city.lat) : projectLonLat((jurisdiction.bounds[0] + jurisdiction.bounds[2]) / 2, (jurisdiction.bounds[1] + jurisdiction.bounds[3]) / 2)
}

function centroidPoint(jurisdiction: DemoJurisdiction) {
  return projectLonLat(
    (jurisdiction.bounds[0] + jurisdiction.bounds[2]) / 2,
    (jurisdiction.bounds[1] + jurisdiction.bounds[3]) / 2,
  )
}

function boundsLabel(j: DemoJurisdiction) {
  const [minLon, minLat, maxLon, maxLat] = j.bounds
  return `${Math.abs(minLat).toFixed(1)}°${minLat >= 0 ? 'N' : 'S'}–${Math.abs(maxLat).toFixed(1)}°${maxLat >= 0 ? 'N' : 'S'}, ${Math.abs(minLon).toFixed(1)}°${minLon >= 0 ? 'E' : 'W'}–${Math.abs(maxLon).toFixed(1)}°${maxLon >= 0 ? 'E' : 'W'}`
}

interface Row {
  v: DemoValidator
  e: Eligibility
}

export default function NetworkPage() {
  const { t } = useLocale()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const [taskId, setTaskId] = useState(FALLBACK_TASK.id)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedJurisdictionCode, setSelectedJurisdictionCode] = useState<string | null>(null)
  const [dossierView, setDossierView] = useState<DossierView>('validator')
  const [mapFocus, setMapFocus] = useState<MapFocus>('world')
  const [layers, setLayers] = useState<Record<MapLayer, boolean>>({
    limits: true,
    links: true,
    activity: false,
    institutions: true,
  })
  const [slot, setSlot] = useState(DEMO_INITIAL_SLOT)
  const [jurisdictions, setJurisdictions] = useState<Jurisdiction[]>([])
  const [registries, setRegistries] = useState<AuthorityRegistry[]>([])
  const [profilesLoading, setProfilesLoading] = useState(() => !demoMode)
  const [profilesError, setProfilesError] = useState<string | null>(null)
  const [landPaths, setLandPaths] = useState<string[]>([])
  const [demoJurisdictions, setDemoJurisdictions] = useState<DemoJurisdiction[]>([])
  const [demoValidators, setDemoValidators] = useState<DemoValidator[]>([])
  const [demoTasks, setDemoTasks] = useState<TaskRequirement[]>([])
  const [demoBindings, setDemoBindings] = useState<DemoBinding[]>([])

  const applyProfiles = useCallback(([jurisdictionResult, registryResult]: ProfileResults) => {
    setJurisdictions(jurisdictionResult.status === 'fulfilled' ? jurisdictionResult.value : [])
    setRegistries(registryResult.status === 'fulfilled' ? registryResult.value : [])
    const errors = [jurisdictionResult, registryResult]
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) => (result.reason instanceof Error ? result.reason.message : String(result.reason)))
    setProfilesError(errors.length ? errors.join(' · ') : null)
    setProfilesLoading(false)
  }, [])

  const loadProfiles = useCallback(async () => {
    setProfilesLoading(true)
    setProfilesError(null)
    applyProfiles(await fetchNetworkProfiles())
  }, [applyProfiles])

  useEffect(() => {
    if (demoMode) return
    let live = true
    fetchNetworkProfiles().then((results) => {
      if (live) applyProfiles(results)
    })
    return () => {
      live = false
    }
  }, [applyProfiles, demoMode])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetch(`${import.meta.env.BASE_URL}continents-paths.json`).then((r) => r.json()).catch(() => []),
      fetch(`${import.meta.env.BASE_URL}network-jurisdictions.json`).then((r) => r.json()).catch(() => []),
      fetch(`${import.meta.env.BASE_URL}network-validators.json`).then((r) => r.json()).catch(() => []),
      fetch(`${import.meta.env.BASE_URL}network-tasks.json`).then((r) => r.json()).catch(() => null),
    ]).then(([paths, jurisdictions, validators, taskData]) => {
      if (cancelled) return
      if (Array.isArray(paths)) setLandPaths(paths as string[])
      if (Array.isArray(jurisdictions)) setDemoJurisdictions(jurisdictions as DemoJurisdiction[])
      if (Array.isArray(validators)) setDemoValidators(validators as DemoValidator[])
      const loaded = taskData as { tasks?: unknown; bindings?: unknown } | null
      if (Array.isArray(loaded?.tasks)) setDemoTasks(loaded.tasks as TaskRequirement[])
      if (Array.isArray(loaded?.bindings)) setDemoBindings(loaded.bindings as DemoBinding[])
    })
    return () => {
      cancelled = true
    }
  }, [])

  const tasks = useMemo(() => (demoTasks.length ? demoTasks : [FALLBACK_TASK]), [demoTasks])
  const task = useMemo(() => tasks.find((item) => item.id === taskId) ?? tasks[0], [taskId, tasks])

  const rows = useMemo<Row[]>(
    () =>
      demoValidators.map((v) => ({
        v,
        e: evaluateEligibility(
          task,
          {
            tier: v.tier,
            reputation: v.reputation,
            availability: v.availability,
            jurisdiction: v.country,
            capabilities: v.capabilities,
            presence: v.presence,
          },
          task.jurisdiction !== null &&
            demoBindings.some((b) => b.from === v.country && b.to === task.jurisdiction && b.status === 'ACTIVE'),
          NOW_S,
        ),
      })),
    [demoBindings, demoValidators, task],
  )

  const eligibleIds = useMemo(() => rows.filter((r) => r.e.eligible).map((r) => r.v.id), [rows])
  const competitors = Math.max(1, eligibleIds.length)
  const seed = routeSeed(task.id, DEMO_BLOCKHASH, slot)
  const winnerId = selectWinner(seed, eligibleIds)
  const winnerDraw = winnerId ? drawBps(seed, winnerId) : null
  const gatePass = winnerId !== null && winnerDraw !== null && passesRandomGate(winnerDraw, competitors)

  const detailRow =
    rows.find((r) => r.v.id === selectedId) ??
    rows.find((r) => r.v.id === winnerId) ??
    rows.find((r) => r.e.eligible) ??
    rows[0]

  const taskJurisdiction = useMemo(() => {
    if (task.jurisdiction) return demoJurisdictions.find((j) => j.code === task.jurisdiction)
    if (task.radiusM > 0) {
      const lat = task.centerLatE7 / 1e7
      const lon = task.centerLonE7 / 1e7
      return demoJurisdictions.find(
        (j) => lon >= j.bounds[0] && lon <= j.bounds[2] && lat >= j.bounds[1] && lat <= j.bounds[3],
      )
    }
    return undefined
  }, [demoJurisdictions, task])

  const activeJurisdiction =
    (selectedJurisdictionCode
      ? demoJurisdictions.find((j) => j.code === selectedJurisdictionCode)
      : undefined) ?? taskJurisdiction
  const activeJurisdictionCode = activeJurisdiction?.code ?? null

  const jurisdictionRows = useMemo(
    () => (activeJurisdiction ? rows.filter((r) => r.v.country === activeJurisdiction.code) : []),
    [activeJurisdiction, rows],
  )
  const eligibleJurisdictionCount = jurisdictionRows.filter((r) => r.e.eligible).length

  const signedJurisdictions = demoJurisdictions.filter((j) => j.status === 'signed').length
  const unsignedJurisdictions = demoJurisdictions.length - signedJurisdictions

  const jurisdictionShapes = useMemo(
    () =>
      demoJurisdictions.map((jurisdiction) => ({
        jurisdiction,
        rings: jurisdiction.rings.map((ring) =>
          ring
            .map(([lon, lat]) => {
              const p = projectLonLat(lon, lat)
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`
            })
            .join(' '),
        ),
        capital: capitalPoint(jurisdiction),
        centroid: centroidPoint(jurisdiction),
      })),
    [demoJurisdictions],
  )

  const plot = useMemo(() => {
    const lines: { x1: number; y1: number; x2: number; y2: number; strong: boolean }[] = []
    for (let lon = -180; lon <= 180; lon += 30) {
      const { x } = project(0, lon * 1e7)
      lines.push({ x1: x, y1: 0, x2: x, y2: PH, strong: lon === 0 })
    }
    for (let lat = -90; lat <= 90; lat += 30) {
      const { y } = project(lat * 1e7, 0)
      lines.push({ x1: 0, y1: y, x2: PW, y2: y, strong: lat === 0 })
    }
    let radiusPoly = ''
    let centerPt: { x: number; y: number } | null = null
    if (task.radiusM > 0) {
      centerPt = project(task.centerLatE7, task.centerLonE7)
      const pts: string[] = []
      for (let b = 0; b < 360; b += 5) {
        const p = destination(task.centerLatE7, task.centerLonE7, b, task.radiusM)
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      }
      radiusPoly = pts.join(' ')
    }
    const dots = rows.map((r) => {
      const p = r.v.presence ? project(r.v.presence.latE7, r.v.presence.lonE7) : null
      return { row: r, p }
    })
    return { lines, radiusPoly, centerPt, dots }
  }, [rows, task])

  const networkLinks: Array<{
    id: string
    x1: number
    y1: number
    x2: number
    y2: number
    className: string
  }> = []
  for (const row of rows) {
    if (!row.v.presence) continue
    const jurisdiction = demoJurisdictions.find((j) => j.code === row.v.country)
    if (!jurisdiction) continue
    const from = project(row.v.presence.latE7, row.v.presence.lonE7)
    const to = capitalPoint(jurisdiction)
    const isWinner = row.v.id === winnerId && gatePass
    networkLinks.push({
      id: `org-${row.v.id}`,
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
      className: `netx-link org${row.e.eligible ? ' is-eligible' : ' is-filtered'}${isWinner ? ' is-winner' : ''}`,
    })
  }
  const taskOrigin =
    task.radiusM > 0
      ? project(task.centerLatE7, task.centerLonE7)
      : (() => {
          const j = demoJurisdictions.find((candidate) => candidate.code === task.jurisdiction)
          return j ? capitalPoint(j) : null
        })()
  if (taskOrigin) {
    for (const row of rows) {
      if (!row.e.eligible || !row.v.presence) continue
      const from = taskOrigin
      const to = project(row.v.presence.latE7, row.v.presence.lonE7)
      networkLinks.push({
        id: `route-${row.v.id}`,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        className: `netx-link route${row.v.id === winnerId && gatePass ? ' is-winner' : ''}`,
      })
    }
  }

  const bindingLinks = useMemo(() => {
    return demoBindings.map((binding) => {
      const from = demoJurisdictions.find((j) => j.code === binding.from)
      const to = demoJurisdictions.find((j) => j.code === binding.to)
      if (!from || !to) return null
      return {
        key: `${binding.from}-${binding.to}`,
        from: capitalPoint(from),
        to: capitalPoint(to),
        label: `${binding.from}→${binding.to} ${binding.status}`,
        midpoint: {
          x: (capitalPoint(from).x + capitalPoint(to).x) / 2,
          y: (capitalPoint(from).y + capitalPoint(to).y) / 2,
        },
      }
    }).filter((item): item is NonNullable<typeof item> => item !== null)
  }, [demoBindings, demoJurisdictions])

  const activityDots = useMemo(() => {
    if (!layers.activity) return []
    const dots: Array<{
      key: string
      x: number
      y: number
      color: string
      label: string
      validatorId: string
    }> = []
    for (const row of rows) {
      if (!row.v.presence) continue
      const p = project(row.v.presence.latE7, row.v.presence.lonE7)
      const counts = activityForValidator(row.v.tasksCompleted, row.v.accuracyBps)
      ACTIVITY_KINDS.forEach((kind, index) => {
        const count = counts[kind.id]
        if (!count) return
        const angle = -Math.PI / 2 + (index / ACTIVITY_KINDS.length) * Math.PI * 2
        dots.push({
          key: `${row.v.id}-${kind.id}`,
          x: p.x + Math.cos(angle) * 14,
          y: p.y + Math.sin(angle) * 14,
          color: kind.color,
          label: `${row.v.name} · ${kind.label}: ${count}`,
          validatorId: row.v.id,
        })
      })
    }
    return dots
  }, [layers.activity, rows])

  const activityTotals = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const kind of ACTIVITY_KINDS) totals[kind.id] = 0
    for (const row of rows) {
      const counts = activityForValidator(row.v.tasksCompleted, row.v.accuracyBps)
      for (const kind of ACTIVITY_KINDS) totals[kind.id] += counts[kind.id]
    }
    return totals
  }, [rows])

  const view = useMemo<ViewBox>(() => {
    if (mapFocus === 'jurisdiction' && activeJurisdiction) {
      return bboxView(...activeJurisdiction.bounds)
    }
    if (mapFocus === 'task') {
      if (task.radiusM > 0) {
        const lat = task.centerLatE7 / 1e7
        const lon = task.centerLonE7 / 1e7
        const dLat = task.radiusM / 111_320
        const dLon = task.radiusM / (111_320 * Math.max(0.25, Math.cos((lat * Math.PI) / 180)))
        return bboxView(lon - dLon, lat - dLat, lon + dLon, lat + dLat)
      }
      if (taskJurisdiction) return bboxView(...taskJurisdiction.bounds)
    }
    return WORLD_VIEW
  }, [activeJurisdiction, mapFocus, task, taskJurisdiction])

  const dossierJurisdiction = activeJurisdiction ?? taskJurisdiction ?? null
  const dossierRows = useMemo(
    () => (dossierJurisdiction ? rows.filter((r) => r.v.country === dossierJurisdiction.code) : []),
    [dossierJurisdiction, rows],
  )
  const dossierEligible = dossierRows.filter((r) => r.e.eligible).length

  const validatorRadar = useMemo(() => {
    if (!detailRow) return []
    const { v, e } = detailRow
    const maxCapability = Math.max(0, ...Object.values(v.capabilities))
    return [
      {
        label: 'Available',
        value: v.availability <= 1 ? 100 : v.availability === 2 ? 45 : 10,
        display: AVAILABILITIES[v.availability],
      },
      { label: 'Tier', value: (v.tier / 4) * 100, display: TIERS[v.tier] },
      { label: 'Reputation', value: v.reputation / 100, display: `${v.reputation} bps` },
      { label: 'Capability', value: (maxCapability / 3) * 100, display: maxCapability ? `L${maxCapability}` : '—' },
      { label: 'Jurisdiction', value: e.jurisdiction.pass ? 100 : 25, display: e.jurisdiction.pass ? 'pass' : 'fail' },
      { label: 'Geo', value: e.geo.pass ? 100 : v.presence ? 35 : 15, display: e.geo.pass ? 'pass' : 'fail' },
    ]
  }, [detailRow])

  const jurisdictionRadar = useMemo(() => {
    if (!dossierJurisdiction) return []
    const avgReputation = dossierRows.length
      ? Math.round(dossierRows.reduce((sum, r) => sum + r.v.reputation, 0) / dossierRows.length)
      : 0
    const avgCapability = dossierRows.length
      ? dossierRows.reduce((sum, r) => {
          const values = Object.values(r.v.capabilities)
          return sum + (values.length ? (Math.max(...values) / 3) * 100 : 0)
        }, 0) / dossierRows.length
      : 0
    const onlineShare = dossierRows.length
      ? (dossierRows.filter((r) => r.v.availability <= 1).length / dossierRows.length) * 100
      : 0
    return [
      {
        label: 'Signed',
        value: dossierJurisdiction.status === 'signed' ? 100 : 15,
        display: dossierJurisdiction.status === 'signed' ? 'yes' : 'no',
      },
      { label: 'Validators', value: Math.min(100, (dossierRows.length / 3) * 100), display: `${dossierRows.length}` },
      {
        label: 'Eligible',
        value: dossierRows.length ? (dossierEligible / dossierRows.length) * 100 : 0,
        display: `${dossierEligible}/${dossierRows.length}`,
      },
      {
        label: 'Reputation',
        value: avgReputation / 100,
        display: avgReputation ? `${avgReputation}` : '—',
      },
      { label: 'Capability', value: avgCapability, display: `${Math.round(avgCapability)}%` },
      { label: 'Online', value: onlineShare, display: `${Math.round(onlineShare)}%` },
    ]
  }, [dossierEligible, dossierJurisdiction, dossierRows])

  const selectValidator = (id: string) => {
    setSelectedId(id)
    setDossierView('validator')
  }

  const selectJurisdiction = (code: string) => {
    setSelectedJurisdictionCode(code)
    setDossierView('jurisdiction')
  }

  const toggleLayer = (layer: MapLayer) => {
    setLayers((current) => ({ ...current, [layer]: !current[layer] }))
  }

  const gateDot = (g: GateResult) => (
    <span className={`netx-gate ${g.pass ? 'ok' : 'no'}`} title={g.detail}>
      {g.pass ? '✓' : '✗'}
    </span>
  )

  const gatePassCount = detailRow ? GATE_KEYS.filter((key) => detailRow.e[key].pass).length : 0
  const totalValidators = registries.reduce((sum, registry) => sum + registry.validators.length, 0)
  const statusTone =
    activeJurisdiction?.status === 'signed' ? 'ok' : 'neutral'

  return (
    <main className="nx-page netx-page">
      <PageHead
        eyebrow="Verify · validator network"
        title="Validator network"
        icon={Network}
        description={
          demoMode
            ? 'A map-first view of jurisdictions, institutions and validators. Explore delimitations, protocol-signed territories, validator links and activity layers — then inspect eligibility scoring and radar profiles.'
            : 'Live jurisdictions and authority registries returned by the API. Switch to Demo data to explore the interactive geographic network and routing simulator.'
        }
        badges={
          <>
            <Pill tone={demoMode ? 'warn' : 'ok'} dot>{demoMode ? 'Demo dataset' : 'Live data'}</Pill>
            {demoMode && <Pill tone="info">routing.rs mirror</Pill>}
          </>
        }
        actions={
          <>
            <Link className="nx-btn nx-btn-secondary" to="/lab?tab=pipeline">
              <ShieldCheck size={14} /> Verification lab
            </Link>
            {!demoMode && (
              <button
                type="button"
                className="nx-btn nx-btn-secondary"
                onClick={() => void loadProfiles()}
                disabled={profilesLoading}
              >
                <RefreshCw size={14} className={profilesLoading ? 'spin' : ''} /> Refresh
              </button>
            )}
          </>
        }
      />

      {demoMode ? (
        <>
          <ScoreStrip label="Network score">
            <ScoreCard
              label="Eligible validators"
              value={<><AnimatedNumber value={eligibleIds.length} /> <span className="dmx-dim">/ {rows.length}</span></>}
              sub="Passed all six route_task gates"
              icon={Users}
              tone={eligibleIds.length ? 'ok' : 'err'}
              progress={(eligibleIds.length / Math.max(1, rows.length)) * 100}
              delay={0}
            />
            <ScoreCard
              label="Signed jurisdictions"
              value={<><AnimatedNumber value={signedJurisdictions} /> <span className="dmx-dim">/ {demoJurisdictions.length}</span></>}
              sub={`${unsignedJurisdictions} not signed · ${demoJurisdictions.length} authorities`}
              icon={Globe2}
              tone={signedJurisdictions ? 'ok' : 'warn'}
              progress={demoJurisdictions.length ? (signedJurisdictions / demoJurisdictions.length) * 100 : 0}
              delay={1}
            />
            <ScoreCard
              label="Selected winner"
              value={winnerId ?? 'None'}
              sub={
                winnerId
                  ? gatePass
                    ? 'Random admission gate passed'
                    : 'Rejected by draw_bps — advance slot'
                  : 'No eligible candidate'
              }
              icon={Sparkles}
              tone={gatePass ? 'ok' : winnerId ? 'warn' : 'neutral'}
              delay={2}
            />
            <ScoreCard
              label="Current slot"
              value={<AnimatedNumber value={slot} />}
              sub={`${competitors} competitor(s) · admit ${admitBps(competitors)} bps`}
              icon={RotateCw}
              tone="info"
              delay={3}
            />
          </ScoreStrip>

          <section className="netx-tasks" aria-label="Task selection">
            {tasks.map((item) => {
              const active = item.id === taskId
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`netx-task${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => {
                    setTaskId(item.id)
                    setSelectedId(null)
                    setSelectedJurisdictionCode(null)
                    setMapFocus('world')
                  }}
                >
                  <span className="netx-task-icon"><MapPin size={14} /></span>
                  <span className="netx-task-copy">
                    <strong>{TASK_LABEL_KEYS[item.id] ? t(TASK_LABEL_KEYS[item.id]) : item.label}</strong>
                    <small>
                      {item.capabilityCode === 255 ? 'any capability' : CAPABILITY_CODES[item.capabilityCode]} ·{' '}
                      rep ≥ {item.minReputation} · {item.jurisdiction ? item.jurisdiction : 'any jurisdiction'}
                      {item.radiusM > 0 ? ` · ${(item.radiusM / 1000).toFixed(0)} km` : ''}
                    </small>
                  </span>
                  {active && <CheckCircle2 size={15} className="netx-task-check" />}
                </button>
              )
            })}
          </section>

          <div className="netx-top">
            <section className="nx-panel netx-map-panel">
              <div className="nx-panel-head">
                <span className="nx-panel-title"><Globe2 size={14} /> Network map · jurisdictions, institutions &amp; validators</span>
                <Segmented
                  ariaLabel="Map view"
                  value={mapFocus}
                  onChange={setMapFocus}
                  options={[
                    { value: 'world', label: 'World' },
                    { value: 'task', label: 'Task space' },
                    { value: 'jurisdiction', label: 'Jurisdiction' },
                  ]}
                />
              </div>
              <div className="netx-map-toolbar">
                <div className="netx-layer-toggles" role="group" aria-label="Map layers">
                  {([
                    ['limits', 'Limits'],
                    ['links', 'Links'],
                    ['activity', 'Activity'],
                    ['institutions', 'Institutions'],
                  ] as Array<[MapLayer, string]>).map(([layer, label]) => (
                    <button
                      key={layer}
                      type="button"
                      className={`netx-layer-btn${layers[layer] ? ' is-on' : ''}`}
                      aria-pressed={layers[layer]}
                      onClick={() => toggleLayer(layer)}
                    >
                      <i aria-hidden="true" /> {label}
                    </button>
                  ))}
                </div>
                <span className="netx-map-hint">Click a country limit or validator node to inspect it</span>
              </div>
              <div className="netx-plot-wrap">
                <svg
                  viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
                  className="netx-plot"
                  role="img"
                  aria-label="Interactive validator, jurisdiction and activity network map"
                >
                  <rect x="0" y="0" width={PW} height={PH} rx="14" className="netx-plot-bg" />
                  {landPaths.length > 0 && (
                    <g className="netx-land" aria-hidden="true">
                      {landPaths.map((d, index) => <path key={index} d={d} />)}
                    </g>
                  )}
                  {plot.lines.map((line, index) => (
                    <line
                      key={index}
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                      className={line.strong ? 'netx-grid strong' : 'netx-grid'}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}

                  {layers.limits && (
                    <g className="netx-limits">
                      {jurisdictionShapes.map(({ jurisdiction, rings }) => {
                        const active = jurisdiction.code === activeJurisdictionCode
                        const taskMatch = taskJurisdiction?.code === jurisdiction.code
                        return (
                          <g key={jurisdiction.code}>
                            {rings.map((points, index) => (
                              <polygon
                                key={index}
                                points={points}
                                className={`netx-jurisdiction is-${jurisdiction.status}${active ? ' is-active' : ''}${taskMatch ? ' is-task' : ''}`}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  selectJurisdiction(jurisdiction.code)
                                }}
                              >
                                <title>
                                  {jurisdiction.name} ({jurisdiction.code}) · {JURISDICTION_STATUS_LABEL[jurisdiction.status]} · {jurisdiction.region}
                                </title>
                              </polygon>
                            ))}
                          </g>
                        )
                      })}
                    </g>
                  )}

                  {layers.links && (
                    <g className="netx-links" aria-hidden="true">
                      {networkLinks.map((link) => (
                        <line
                          key={link.id}
                          x1={link.x1}
                          y1={link.y1}
                          x2={link.x2}
                          y2={link.y2}
                          className={link.className}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                      {bindingLinks.map((link) => (
                        <g key={link.key}>
                          <line
                            x1={link.from.x}
                            y1={link.from.y}
                            x2={link.to.x}
                            y2={link.to.y}
                            className="netx-link binding"
                            vectorEffect="non-scaling-stroke"
                          />
                          <text x={link.midpoint.x} y={link.midpoint.y - 4} textAnchor="middle" className="netx-binding-label">
                            {link.label}
                          </text>
                        </g>
                      ))}
                    </g>
                  )}

                  {plot.radiusPoly && (
                    <polygon points={plot.radiusPoly} className="netx-radius" vectorEffect="non-scaling-stroke" />
                  )}
                  {plot.centerPt && (
                    <g>
                      <line x1={plot.centerPt.x - 7} y1={plot.centerPt.y} x2={plot.centerPt.x + 7} y2={plot.centerPt.y} className="netx-center-line" />
                      <line x1={plot.centerPt.x} y1={plot.centerPt.y - 7} x2={plot.centerPt.x} y2={plot.centerPt.y + 7} className="netx-center-line" />
                      <text x={plot.centerPt.x + 10} y={plot.centerPt.y - 7} className="netx-plot-label">
                        {task.centerLabel}
                      </text>
                    </g>
                  )}

                  {layers.institutions && (
                    <g className="netx-institutions">
                      {jurisdictionShapes.map(({ jurisdiction, capital }) => {
                        const active = jurisdiction.code === activeJurisdictionCode
                        return (
                          <g
                            key={jurisdiction.code}
                            className={`netx-institution${active ? ' is-active' : ''}${jurisdiction.status === 'signed' ? ' is-signed' : ''}`}
                            onClick={(event) => {
                              event.stopPropagation()
                              selectJurisdiction(jurisdiction.code)
                            }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault()
                                selectJurisdiction(jurisdiction.code)
                              }
                            }}
                          >
                            <title>
                              {jurisdiction.authorityOrg} · {jurisdiction.capital} · {jurisdiction.registryMode}
                            </title>
                            <rect x={capital.x - 4.5} y={capital.y - 4.5} width="9" height="9" transform={`rotate(45 ${capital.x} ${capital.y})`} />
                          </g>
                        )
                      })}
                    </g>
                  )}

                  {jurisdictionShapes.map(({ jurisdiction, centroid }) => {
                    const active = jurisdiction.code === activeJurisdictionCode
                    const signed = jurisdiction.status === 'signed'
                    return (
                      <g
                        key={`badge-${jurisdiction.code}`}
                        className={`netx-jurisdiction-badge is-${jurisdiction.status}${active ? ' is-active' : ''}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          selectJurisdiction(jurisdiction.code)
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            selectJurisdiction(jurisdiction.code)
                          }
                        }}
                      >
                        <title>
                          {jurisdiction.name}: {JURISDICTION_STATUS_LABEL[jurisdiction.status]}
                        </title>
                        <rect x={centroid.x - 13} y={centroid.y - 8} width="26" height="16" rx="6" />
                        <text x={centroid.x} y={centroid.y + 3} textAnchor="middle">
                          {jurisdiction.code} {signed ? '✓' : '–'}
                        </text>
                      </g>
                    )
                  })}

                  {activityDots.map((dot) => (
                    <g
                      key={dot.key}
                      className="netx-activity-dot"
                      onClick={(event) => {
                        event.stopPropagation()
                        selectValidator(dot.validatorId)
                      }}
                    >
                      <title>{dot.label}</title>
                      <circle cx={dot.x} cy={dot.y} r="2.8" fill={dot.color} />
                    </g>
                  ))}

                  {plot.dots.map(({ row, p }) => {
                    if (!p) return null
                    const isWinner = row.v.id === winnerId && gatePass
                    const isEligible = row.e.eligible
                    const isSelected = detailRow?.v.id === row.v.id
                    return (
                      <g
                        key={row.v.id}
                        className={`netx-marker${isSelected ? ' is-selected' : ''}${isWinner ? ' is-winner' : ''}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          selectValidator(row.v.id)
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            selectValidator(row.v.id)
                          }
                        }}
                      >
                        <title>
                          {row.v.id} — {row.v.name} ({row.v.presence?.city ?? 'no presence'})
                          {isWinner ? ' — WINNER' : isEligible ? ' — eligible' : ''}
                        </title>
                        {isSelected && <circle cx={p.x} cy={p.y} r="15" className="netx-marker-halo" />}
                        {isWinner && <circle cx={p.x} cy={p.y} r="11" className="netx-marker-winner" />}
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={isSelected ? 7 : 5.5}
                          fill={availColor(row.v.availability)}
                          stroke={isEligible ? '#065f46' : 'var(--surface)'}
                          strokeWidth={isEligible ? 2.2 : 1.4}
                        />
                        {(isSelected || isWinner || view.w < PW * 0.7) && (
                          <text x={p.x} y={p.y - 13} textAnchor="middle" className="netx-marker-label">
                            {row.v.id}
                          </text>
                        )}
                      </g>
                    )
                  })}
                </svg>

                <div className="netx-map-foot">
                  <div className="netx-map-legend">
                    <span><i className="lg-validator" /> Validator</span>
                    <span><i className="lg-institution" /> Institution / authority</span>
                    <span><i className="lg-jurisdiction signed" /> Jurisdiction signed</span>
                    <span><i className="lg-jurisdiction unsigned" /> Not signed</span>
                    <span><i className="lg-task" /> Task centre</span>
                    {layers.activity && ACTIVITY_KINDS.map((kind) => (
                      <span key={kind.id}><i className="lg-dot" style={{ background: kind.color }} /> {kind.label} ({activityTotals[kind.id]})</span>
                    ))}
                  </div>
                  <span className="netx-map-hint">
                    {activeJurisdiction
                      ? `${activeJurisdiction.name} limits · ${boundsLabel(activeJurisdiction)}`
                      : 'Global task · select a jurisdiction to inspect its limits'}
                  </span>
                </div>
              </div>
            </section>

            <aside className="nx-panel netx-route-panel">
              <div className="nx-panel-head">
                <span className="nx-panel-title"><Gauge size={14} /> route_task &amp; active space</span>
                <span className="nx-pill nx-pill-neutral">slot {slot}</span>
              </div>
              <div className="nx-panel-body netx-route-body">
                <div className="netx-flow">
                  <div className="netx-flow-step">
                    <span>Eligible</span>
                    <strong>{eligibleIds.length} / {rows.length}</strong>
                  </div>
                  <span className="netx-flow-arrow">→</span>
                  <div className="netx-flow-step">
                    <span>Seed</span>
                    <strong className="nx-mono">{seed.slice(0, 14)}…</strong>
                  </div>
                  <span className="netx-flow-arrow">→</span>
                  <div className={`netx-flow-step${gatePass ? ' win' : winnerId ? ' warn' : ''}`}>
                    <span>Winner</span>
                    <strong>{winnerId ?? 'none'}</strong>
                  </div>
                </div>
                {winnerId && (
                  <div className={`netx-gatebox ${gatePass ? 'ok' : 'no'}`}>
                    {gatePass ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                    <span>
                      draw_bps({winnerId}) = <strong>{winnerDraw}</strong>{' '}
                      {gatePass ? '<' : '≥'} admit <strong>{admitBps(competitors)}</strong> bps
                      {gatePass ? ' — admitted' : ' — NotRouteWinner'}
                    </span>
                  </div>
                )}
                {!winnerId && (
                  <div className="nx-alert nx-alert-warn">
                    <XCircle size={14} /> No candidate passed every route gate for this task.
                  </div>
                )}
                <div className="netx-route-actions">
                  <button type="button" className="nx-btn nx-btn-primary" onClick={() => setSlot((s) => s + 1)}>
                    <RotateCw size={14} /> Advance slot (re-roll)
                  </button>
                  <button type="button" className="nx-btn nx-btn-secondary" onClick={() => setSlot(DEMO_INITIAL_SLOT)}>
                    Reset slot
                  </button>
                </div>

                <div className="netx-space">
                  <div className="netx-space-head">
                    <span className="netx-space-kicker">Space we are in</span>
                    <div className="netx-space-picker">
                      <SelectControl
                        ariaLabel="Inspect jurisdiction"
                        value={activeJurisdictionCode ?? ''}
                        onChange={(value) => selectJurisdiction(value)}
                        options={demoJurisdictions.map((j) => ({
                          value: j.code,
                          label: `${j.code} · ${j.name}`,
                          hint: `${j.region} · ${JURISDICTION_STATUS_LABEL[j.status]}`,
                        }))}
                        placeholder="Select a jurisdiction"
                      />
                      {activeJurisdiction && (
                        <button type="button" className="netx-mini-link" onClick={() => setMapFocus('jurisdiction')}>
                          Focus limits
                        </button>
                      )}
                    </div>
                  </div>
                  {activeJurisdiction ? (
                    <>
                      <div className="netx-space-title">
                        <span className="netx-flag">{activeJurisdiction.code}</span>
                        <div>
                          <strong>{activeJurisdiction.name}</strong>
                          <small>{activeJurisdiction.region} · capital {activeJurisdiction.capital}</small>
                        </div>
                        <Pill tone={statusTone}>{JURISDICTION_STATUS_LABEL[activeJurisdiction.status]}</Pill>
                      </div>
                      <dl className="nx-kv netx-space-kv">
                        <dt>City / task point</dt>
                        <dd>
                          {task.centerLabel !== '—' && task.centerLatE7 === 0 && task.centerLonE7 === 0
                            ? activeJurisdiction.capital
                            : task.centerLabel !== '—'
                              ? task.centerLabel
                              : activeJurisdiction.capital}
                          {task.centerLatE7 !== 0 || task.centerLonE7 !== 0
                            ? ` · ${(task.centerLatE7 / 1e7).toFixed(3)}°, ${(task.centerLonE7 / 1e7).toFixed(3)}°`
                            : ` · ${activeJurisdiction.cities[0]?.lon.toFixed(3)}°, ${activeJurisdiction.cities[0]?.lat.toFixed(3)}°`}
                        </dd>
                        <dt>Delimitation</dt>
                        <dd>{boundsLabel(activeJurisdiction)} · illustrative limits</dd>
                        <dt>Authority org</dt>
                        <dd>{activeJurisdiction.authorityOrg} · {activeJurisdiction.registryMode}</dd>
                        <dt>Validators here</dt>
                        <dd>{jurisdictionRows.length} total · {eligibleJurisdictionCount} eligible for this task</dd>
                      </dl>
                      <div className="netx-space-validators">
                        {jurisdictionRows.length === 0 ? (
                          <span className="nx-panel-note">No validator nodes are registered in this jurisdiction.</span>
                        ) : (
                          jurisdictionRows.map(({ v, e }) => (
                            <button
                              key={v.id}
                              type="button"
                              className={`netx-space-validator${detailRow?.v.id === v.id ? ' is-active' : ''}`}
                              onClick={() => selectValidator(v.id)}
                            >
                              <i style={{ background: availColor(v.availability) }} />
                              <span>
                                <strong>{v.id}</strong>
                                <small>{v.name} · {v.presence?.city ?? 'no presence'}</small>
                              </span>
                              <Pill tone={e.eligible ? 'ok' : 'neutral'}>{e.eligible ? 'eligible' : 'filtered'}</Pill>
                            </button>
                          ))
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="netx-space-global">
                      <p className="nx-panel-note">
                        This task has global scope — no country, region or city delimiter is active. Pick a
                        jurisdiction on the map or above to inspect its limits and validators.
                      </p>
                    </div>
                  )}
                </div>

                <p className="nx-panel-note">{task.description}</p>
              </div>
            </aside>
          </div>

          <div className="netx-board">
            <section className="nx-panel netx-matrix">
              <div className="nx-panel-head">
                <span className="nx-panel-title">Validator eligibility matrix</span>
                <Pill tone="info">avail → tier → rep → cap → jur → geo → random</Pill>
              </div>
              <div className="netx-table-wrap">
                <table className="netx-table">
                  <thead>
                    <tr>
                      <th>Validator</th>
                      <th>Country</th>
                      {GATE_KEYS.map((key) => <th key={key}>{GATE_LABEL[key]}</th>)}
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const isWinner = row.v.id === winnerId && gatePass
                      const isSelected = detailRow?.v.id === row.v.id
                      return (
                        <tr
                          key={row.v.id}
                          className={`${isWinner ? 'is-winner' : ''}${isSelected ? ' is-selected' : ''}`}
                          onClick={() => selectValidator(row.v.id)}
                        >
                          <td>
                            <div className="netx-validator-cell">
                              <strong>{row.v.id}</strong>
                              <small>{row.v.name}</small>
                            </div>
                          </td>
                          <td><span className="netx-country">{row.v.country}</span></td>
                          {GATE_KEYS.map((key) => <td key={key}>{gateDot(row.e[key])}</td>)}
                          <td>
                            {isWinner ? (
                              <Pill tone="ok">winner</Pill>
                            ) : row.e.eligible ? (
                              <Pill tone="info">eligible</Pill>
                            ) : (
                              <span className="nx-muted">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <aside className="nx-panel netx-dossier">
              <div className="nx-panel-head">
                <span className="nx-panel-title">
                  {dossierView === 'validator' ? <><Users size={14} /> Validator dossier</> : <><Globe2 size={14} /> Jurisdiction dossier</>}
                </span>
                <Segmented
                  ariaLabel="Dossier view"
                  value={dossierView}
                  onChange={setDossierView}
                  options={[
                    { value: 'validator', label: 'Validator' },
                    { value: 'jurisdiction', label: 'Jurisdiction' },
                  ]}
                />
              </div>
              <div className="nx-panel-body netx-dossier-body">
                {dossierView === 'validator' && detailRow && (
                  <>
                    <div className="netx-dossier-id">
                      <span className="netx-avatar">{detailRow.v.id.slice(0, 2)}</span>
                      <div>
                        <strong>{detailRow.v.name}</strong>
                        <code title={detailRow.v.wallet}>{detailRow.v.wallet}</code>
                      </div>
                    </div>
                    <div className="netx-dossier-pills">
                      <Pill tone="info">{detailRow.v.id}</Pill>
                      <Pill tone="neutral">{detailRow.v.country} · {detailRow.v.countryName}</Pill>
                      <Pill tone="neutral">{TIERS[detailRow.v.tier]}</Pill>
                      <Pill tone={detailRow.v.availability <= 1 ? 'ok' : detailRow.v.availability === 2 ? 'warn' : 'err'}>
                        {AVAILABILITIES[detailRow.v.availability]}
                      </Pill>
                      <Pill tone={detailRow.e.eligible ? 'ok' : 'err'}>
                        {detailRow.e.eligible ? 'eligible' : 'filtered'}
                      </Pill>
                      {detailRow.v.id === winnerId && gatePass && <Pill tone="ok">route winner</Pill>}
                    </div>
                    <NetworkRadar
                      axes={validatorRadar}
                      color={availColor(detailRow.v.availability)}
                      ariaLabel={`Validator score radar for ${detailRow.v.name}`}
                    />
                    <div className="netx-reputation">
                      <div className="netx-reputation-head">
                        <span>Reputation</span>
                        <strong>{detailRow.v.reputation} / {MAX_REPUTATION} bps</strong>
                      </div>
                      <div className="netx-reputation-bar">
                        <i style={{ width: `${(detailRow.v.reputation / MAX_REPUTATION) * 100}%` }} />
                      </div>
                    </div>
                    <div className="netx-dossier-stats">
                      <div><span>Stake</span><strong>{detailRow.v.stakeSol.toLocaleString()} SOL</strong></div>
                      <div><span>Tasks</span><strong>{detailRow.v.tasksCompleted}</strong></div>
                      <div><span>Accuracy</span><strong>{(detailRow.v.accuracyBps / 100).toFixed(1)}%</strong></div>
                      <div><span>Presence</span><strong>{detailRow.v.presence?.city ?? '—'}</strong></div>
                    </div>
                    <p className="nx-panel-note">
                      {detailRow.e.eligible
                        ? `${gatePassCount} of 6 gates pass. All gates must pass before the deterministic draw_bps gate.`
                        : 'First failing gate decides; later gates are shown for transparency.'}
                    </p>
                  </>
                )}

                {dossierView === 'jurisdiction' && dossierJurisdiction && (
                  <>
                    <div className="netx-dossier-id">
                      <span className="netx-avatar">{dossierJurisdiction.code}</span>
                      <div>
                        <strong>{dossierJurisdiction.name}</strong>
                        <code>{dossierJurisdiction.region} · capital {dossierJurisdiction.capital}</code>
                      </div>
                    </div>
                    <div className="netx-dossier-pills">
                      <Pill tone={dossierJurisdiction.status === 'signed' ? 'ok' : 'neutral'}>
                        {JURISDICTION_STATUS_LABEL[dossierJurisdiction.status]}
                      </Pill>
                      <Pill tone="neutral">{dossierJurisdiction.registryMode}</Pill>
                      <Pill tone="info">{dossierJurisdiction.code}</Pill>
                    </div>
                    <NetworkRadar
                      axes={jurisdictionRadar}
                      color={dossierJurisdiction.status === 'signed' ? '#10b981' : '#f59e0b'}
                      ariaLabel={`Jurisdiction score radar for ${dossierJurisdiction.name}`}
                    />
                    <div className="netx-dossier-stats">
                      <div><span>Validators</span><strong>{dossierRows.length}</strong></div>
                      <div><span>Eligible</span><strong>{dossierEligible}/{dossierRows.length}</strong></div>
                      <div><span>Cities</span><strong>{dossierJurisdiction.cities.length}</strong></div>
                      <div><span>Authority</span><strong>{dossierJurisdiction.registryMode}</strong></div>
                    </div>
                    <div className="netx-jurisdiction-facts">
                      <div>
                        <span className="nx-eyebrow">Delimitation</span>
                        <strong>{boundsLabel(dossierJurisdiction)}</strong>
                      </div>
                      <div>
                        <span className="nx-eyebrow">Cities</span>
                        <div className="netx-mini-chips">
                          {dossierJurisdiction.cities.map((city) => (
                            <span key={city.name} className="netx-mini-chip is-static">
                              {city.name} · {city.lat.toFixed(2)}°, {city.lon.toFixed(2)}°
                            </span>
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="nx-eyebrow">Authority &amp; institution</span>
                        <strong>{dossierJurisdiction.authorityOrg}</strong>
                      </div>
                    </div>
                    <div className="netx-jurisdiction-actions">
                      <button type="button" className="nx-btn nx-btn-secondary nx-btn-sm" onClick={() => setMapFocus('jurisdiction')}>
                        <MapPin size={13} /> Focus limits on map
                      </button>
                      <button type="button" className="nx-btn nx-btn-ghost nx-btn-sm" onClick={() => setMapFocus('world')}>
                        World view
                      </button>
                    </div>
                  </>
                )}

                {dossierView === 'jurisdiction' && !dossierJurisdiction && (
                  <div className="nx-empty">
                    <Globe2 size={22} />
                    Select a jurisdiction limit on the map or choose one from the space selector.
                  </div>
                )}
              </div>
            </aside>
          </div>

        </>
      ) : (
        <>
          <ScoreStrip label="Network profile score">
            <ScoreCard label="Jurisdictions" value={<AnimatedNumber value={jurisdictions.length} />} sub="Registered jurisdictions" icon={Globe2} tone="info" delay={0} />
            <ScoreCard label="Authority registries" value={<AnimatedNumber value={registries.length} />} sub="Active validator sets" icon={Building2} tone="ok" delay={1} />
            <ScoreCard label="Validators" value={<AnimatedNumber value={totalValidators} />} sub="Across returned registries" icon={Users} tone="neutral" delay={2} />
            <ScoreCard label="Data mode" value="Live" sub="Read-only API directory" icon={Activity} tone="accent" delay={3} />
          </ScoreStrip>

          {profilesError && (
            <div className="nx-alert nx-alert-err" role="alert">
              <XCircle size={15} /> Some profile data could not be loaded: {profilesError}
            </div>
          )}

          <div className="netx-directory-grid">
            <section className="nx-panel">
              <div className="nx-panel-head">
                <span className="nx-panel-title"><Globe2 size={14} /> Registered jurisdictions</span>
                <span className="nx-pill nx-pill-neutral">{jurisdictions.length}</span>
              </div>
              {jurisdictions.length ? (
                <div className="netx-profile-list">
                  {jurisdictions.map((profile) => (
                    <div className="netx-profile-row" key={profile.id}>
                      <span className="netx-profile-mark">{profile.country_code.slice(0, 2).toUpperCase()}</span>
                      <div>
                        <strong>{profile.jurisdiction_name}</strong>
                        <small>{profile.country_code.toUpperCase()} · {profile.authority || 'Authority not named'}</small>
                      </div>
                      <Pill tone="ok">{profile.status}</Pill>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="nx-empty">
                  {profilesLoading ? 'Loading jurisdictions…' : 'No registered jurisdictions returned by the API.'}
                </div>
              )}
            </section>

            <section className="nx-panel">
              <div className="nx-panel-head">
                <span className="nx-panel-title"><Building2 size={14} /> Authority registries</span>
                <span className="nx-pill nx-pill-neutral">{registries.length}</span>
              </div>
              {registries.length ? (
                <div className="netx-profile-list">
                  {registries.map((registry) => (
                    <div className="netx-profile-row" key={registry.pubkey}>
                      <span className="netx-profile-mark authority"><Building2 size={15} /></span>
                      <div>
                        <strong>Authority registry</strong>
                        <small>
                          {registry.validators.length} validator(s) · {registry.mode === 1 ? 'peer consensus' : 'bootstrap'} ·{' '}
                          {registry.pubkey.slice(0, 8)}…
                        </small>
                      </div>
                      <Pill tone="ok">registered</Pill>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="nx-empty">
                  {profilesLoading ? 'Loading authority registries…' : 'No authority registries returned by the API.'}
                </div>
              )}
            </section>
          </div>

          <section className="nx-panel netx-live-cta">
            <div>
              <span className="nx-eyebrow"><Sparkles size={13} /> Routing simulator &amp; map</span>
              <h2>Explore the network map and deterministic router</h2>
              <p>
                The map network, jurisdiction delimitations, validator links and scoring radar use the bundled demo
                network and mirror <span className="nx-mono">routing.rs</span>. Live validator listings await a{' '}
                <span className="nx-mono">/validators</span> API endpoint.
              </p>
            </div>
            <button type="button" className="nx-btn nx-btn-primary" onClick={() => setDataMode('demo')}>
              <Sparkles size={14} /> Switch to Demo data
            </button>
          </section>
        </>
      )}

      <footer className="netx-foot">
        <p>
          {demoMode
            ? 'Deterministic: the same task and slot always reroute to the same winner. Jurisdiction boundaries are simplified illustrative demo limits, not cadastral maps. The six gates mirror routing.rs; the draw uses a synchronous FNV-1a with identical bps semantics and is labelled DEMO, not on-chain entropy.'
            : 'Live directory data is read-only. Validator routing simulation and demo profiles are hidden while Live data is selected.'}
        </p>
      </footer>
    </main>
  )
}
