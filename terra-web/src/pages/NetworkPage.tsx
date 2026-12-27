import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Building2,
  CheckCircle2,
  Gauge,
  Globe2,
  Loader2,
  MapPin,
  Network,
  RefreshCw,
  RotateCw,
  Search,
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
  type TaskRequirement,
} from '../lib/routingSim'
import { api, type AuthorityRegistry, type Jurisdiction } from '../lib/api'
import { DEMO_BLOCKHASH, DEMO_INITIAL_SLOT, type DemoValidator } from '../lib/validatorDemo'
import {
  ACTIVITY_KINDS,
  JURISDICTION_STATUS_LABEL,
  VALIDATOR_HEALTH_META,
  activityForValidator,
  boundsLabel,
  featureBounds,
  formatAreaKm2,
  formatDistanceKm,
  geometryAreaKm2,
  geometryPerimeterKm,
  normalizeGeoBoundariesAdm1,
  pointInGeometry,
  validatorHealth,
  type CountriesCollection,
  type CountryFeature,
  type DemoJurisdiction,
  type JurisdictionProfile,
  type SubJurisdictionFeature,
  type SubJurisdictionsCollection,
  type ValidatorHealthKey,
} from '../lib/networkGeo'
import { useAppStore } from '../store/appStore'
import {
  AnimatedNumber,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
  SidePanel,
} from '../components/ui/DesignKit'
import NetworkRadar, { type RadarAxis } from '../components/network/NetworkRadar'
import NetworkLeafletMap, {
  type NetworkMapFocus,
  type NetworkMapLayers,
} from '../components/network/NetworkLeafletMap'
import MapFullscreenButton from '../components/map/MapFullscreenButton'

type ProfileResults = [
  PromiseSettledResult<Jurisdiction[]>,
  PromiseSettledResult<AuthorityRegistry[]>,
]

// Per-session memory caches for lazy per-country boundary files (high detail
// geoBoundaries results supersede the bundled Natural Earth fallback).
const subJurisdictionCache = new Map<string, { data: SubJurisdictionsCollection; source: string }>()
const countryOutlineCache = new Map<string, CountryFeature>()

interface Row {
  v: DemoValidator
  e: Eligibility
}

interface LoadedTasks {
  tasks?: TaskRequirement[]
  bindings?: Array<{ from: string; to: string; status: 'ACTIVE' }>
}

const NOW_S = Math.floor(Date.now() / 1000)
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

function fetchNetworkProfiles(): Promise<ProfileResults> {
  return Promise.allSettled([api.listJurisdictions(), api.listRegistries()])
}

function healthBreakdown(validators: DemoValidator[]) {
  const counts: Record<ValidatorHealthKey, number> = {
    good: 0,
    busy: 0,
    probation: 0,
    offline: 0,
    suspended: 0,
  }
  for (const v of validators) counts[validatorHealth(v.availability, v.tier)] += 1
  const total = validators.length
  return {
    counts,
    total,
    goodPct: total ? Math.round((counts.good / total) * 100) : 0,
    entries: VALIDATOR_HEALTH_META.map((meta) => ({
      ...meta,
      count: counts[meta.key],
      pct: total ? Math.round((counts[meta.key] / total) * 100) : 0,
    })),
  }
}

function HealthPanel({ validators }: { validators: DemoValidator[] }) {
  const breakdown = healthBreakdown(validators)
  if (breakdown.total === 0) {
    return <p className="netx-side-note">No validator nodes are registered in this jurisdiction.</p>
  }
  return (
    <div className="netx-health">
      <div className="netx-health-head">
        <span>{breakdown.total} validator node(s)</span>
        <strong>{breakdown.goodPct}% good standing</strong>
      </div>
      <div className="netx-health-bar" aria-hidden="true">
        {breakdown.entries.filter((entry) => entry.count > 0).map((entry) => (
          <span
            key={entry.key}
            style={{ width: `${(entry.count / breakdown.total) * 100}%`, background: entry.color }}
            title={`${entry.label}: ${entry.count}`}
          />
        ))}
      </div>
      <div className="netx-health-legend">
        {breakdown.entries.map((entry) => (
          <span key={entry.key} className={entry.count === 0 ? 'is-zero' : ''}>
            <i style={{ background: entry.color }} />
            {entry.label} <strong>{entry.count}</strong> ({entry.pct}%)
          </span>
        ))}
      </div>
    </div>
  )
}

function validatorRadarAxes(row: Row): RadarAxis[] {
  const { v, e } = row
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
}

function jurisdictionRadarAxes(jurisdiction: DemoJurisdiction | undefined, rows: Row[]): RadarAxis[] {
  if (!jurisdiction) {
    return [
      { label: 'Signed', value: 15, display: 'no' },
      { label: 'Validators', value: 0, display: '0' },
      { label: 'Eligible', value: 0, display: '0/0' },
      { label: 'Reputation', value: 0, display: '—' },
      { label: 'Capability', value: 0, display: '0%' },
      { label: 'Online', value: 0, display: '0%' },
    ]
  }
  const eligible = rows.filter((row) => row.e.eligible).length
  const avgReputation = rows.length
    ? Math.round(rows.reduce((sum, row) => sum + row.v.reputation, 0) / rows.length)
    : 0
  const avgCapability = rows.length
    ? rows.reduce((sum, row) => {
        const values = Object.values(row.v.capabilities)
        return sum + (values.length ? (Math.max(...values) / 3) * 100 : 0)
      }, 0) / rows.length
    : 0
  const onlineShare = rows.length
    ? (rows.filter((row) => row.v.availability <= 1).length / rows.length) * 100
    : 0
  return [
    {
      label: 'Signed',
      value: jurisdiction.status === 'signed' ? 100 : 15,
      display: jurisdiction.status === 'signed' ? 'yes' : 'no',
    },
    { label: 'Validators', value: Math.min(100, (rows.length / 3) * 100), display: `${rows.length}` },
    {
      label: 'Eligible',
      value: rows.length ? (eligible / rows.length) * 100 : 0,
      display: `${eligible}/${rows.length}`,
    },
    {
      label: 'Reputation',
      value: avgReputation / 100,
      display: avgReputation ? `${avgReputation}` : '—',
    },
    { label: 'Capability', value: avgCapability, display: `${Math.round(avgCapability)}%` },
    { label: 'Online', value: onlineShare, display: `${Math.round(onlineShare)}%` },
  ]
}

function toLiveJurisdictions(
  live: Jurisdiction[],
  base: DemoJurisdiction[],
): DemoJurisdiction[] {
  const byCode = new Map(base.map((j) => [j.code, j]))
  return live.map((record) => {
    const code = record.country_code.toUpperCase()
    const existing = byCode.get(code)
    const signed = record.status.toLowerCase() === 'active'
    return {
      code,
      name: record.jurisdiction_name || existing?.name || code,
      region: existing?.region ?? 'Live API jurisdiction record',
      capital: existing?.capital ?? '—',
      cities: existing?.cities ?? [],
      bounds: existing?.bounds ?? [0, 0, 0, 0],
      rings: existing?.rings ?? [],
      status: signed ? 'signed' : 'unsigned',
      authorityOrg: record.authority || existing?.authorityOrg || 'Authority not named',
      registryMode: existing?.registryMode ?? 'bootstrap',
      legalFramework: existing?.legalFramework ?? 'Live API jurisdiction record (cross-border identity registry)',
      rules: [
        'Jurisdiction returned by the live API (read-only).',
        `Credential schema CID: ${record.credential_schema_cid ? `${record.credential_schema_cid.slice(0, 18)}…` : '—'}`,
        `Verification key algorithm: ${record.algorithm_id}`,
        'Validator routing simulator uses the bundled demo dataset in Demo data mode.',
      ],
      restrictions: [
        'Live /validators endpoint is not available yet — validator counts stay empty in Live mode.',
        'Protocol writes are disabled in this read-only directory.',
      ],
      cases: [],
    }
  })
}

export default function NetworkPage() {
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const networkMapShellRef = useRef<HTMLDivElement | null>(null)

  const [countries, setCountries] = useState<CountriesCollection | null>(null)
  const [subJurisdictions, setSubJurisdictions] = useState<SubJurisdictionsCollection | null>(null)
  const [subSource, setSubSource] = useState<string | null>(null)
  const [subLoading, setSubLoading] = useState(false)
  const [highResCountry, setHighResCountry] = useState<CountryFeature | null>(null)
  const [matrixOpen, setMatrixOpen] = useState(true)
  const [matrixScopeOnly, setMatrixScopeOnly] = useState(false)
  const [demoJurisdictions, setDemoJurisdictions] = useState<DemoJurisdiction[]>([])
  const [demoValidators, setDemoValidators] = useState<DemoValidator[]>([])
  const [demoTasks, setDemoTasks] = useState<TaskRequirement[]>([])
  const [demoBindings, setDemoBindings] = useState<Array<{ from: string; to: string; status: 'ACTIVE' }>>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [taskId, setTaskId] = useState(FALLBACK_TASK.id)
  const [slot, setSlot] = useState(DEMO_INITIAL_SLOT)
  const [selectedCountryCode, setSelectedCountryCode] = useState<string | null>(null)
  const [selectedSubCode, setSelectedSubCode] = useState<string | null>(null)
  const [selectedCityName, setSelectedCityName] = useState<string | null>(null)
  const [selectedValidatorId, setSelectedValidatorId] = useState<string | null>(null)
  const [countryQuery, setCountryQuery] = useState('')
  const [layers, setLayers] = useState<NetworkMapLayers>({
    countries: true,
    limits: true,
    subdivisions: true,
    communities: true,
    validators: true,
    cities: true,
    task: true,
    links: true,
    activity: false,
    institutions: true,
  })
  const [focus, setFocus] = useState<NetworkMapFocus>({ kind: 'world', nonce: 0 })

  const [jurisdictions, setJurisdictions] = useState<Jurisdiction[]>([])
  const [registries, setRegistries] = useState<AuthorityRegistry[]>([])
  const [profilesLoading, setProfilesLoading] = useState(() => !demoMode)
  const [profilesError, setProfilesError] = useState<string | null>(null)

  const focusMap = useCallback((request: Omit<NetworkMapFocus, 'nonce'>) => {
    setFocus((previous) => ({ ...request, nonce: previous.nonce + 1 }))
  }, [])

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
      fetch(`${import.meta.env.BASE_URL}countries.geojson?v=4`).then((r) => {
        if (!r.ok) throw new Error('country boundaries unavailable')
        return r.json()
      }),
      fetch(`${import.meta.env.BASE_URL}network-jurisdictions.json?v=4`).then((r) => r.json()).catch(() => []),
      fetch(`${import.meta.env.BASE_URL}network-validators.json?v=4`).then((r) => r.json()).catch(() => []),
      fetch(`${import.meta.env.BASE_URL}network-tasks.json?v=2`).then((r) => r.json()).catch(() => null),
    ])
      .then(([countriesData, jurisdictionData, validatorData, taskData]) => {
        if (cancelled) return
        setCountries(countriesData as CountriesCollection)
        if (Array.isArray(jurisdictionData)) {
          setDemoJurisdictions(
            (jurisdictionData as DemoJurisdiction[]).map((jurisdiction) => ({
              ...jurisdiction,
              rules: jurisdiction.rules ?? [],
              restrictions: jurisdiction.restrictions ?? [],
              cases: jurisdiction.cases ?? [],
              cities: jurisdiction.cities ?? [],
            })),
          )
        }
        if (Array.isArray(validatorData)) setDemoValidators(validatorData as DemoValidator[])
        const loaded = taskData as LoadedTasks | null
        if (Array.isArray(loaded?.tasks)) setDemoTasks(loaded.tasks)
        if (Array.isArray(loaded?.bindings)) setDemoBindings(loaded.bindings)
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const liveJurisdictions = useMemo(
    () => toLiveJurisdictions(jurisdictions, demoJurisdictions),
    [demoJurisdictions, jurisdictions],
  )
  const activeJurisdictions = demoMode ? demoJurisdictions : liveJurisdictions

  const tasks = useMemo(() => (demoTasks.length ? demoTasks : [FALLBACK_TASK]), [demoTasks])
  const task = useMemo(() => tasks.find((item) => item.id === taskId) ?? tasks[0], [taskId, tasks])

  const rows = useMemo<Row[]>(
    () =>
      demoMode
        ? demoValidators.map((v) => ({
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
          }))
        : [],
    [demoBindings, demoMode, demoValidators, task],
  )

  const eligibleIds = useMemo(() => rows.filter((r) => r.e.eligible).map((r) => r.v.id), [rows])
  const competitors = Math.max(1, eligibleIds.length)
  const seed = routeSeed(task.id, DEMO_BLOCKHASH, slot)
  const winnerId = selectWinner(seed, eligibleIds)
  const winnerDraw = winnerId ? drawBps(seed, winnerId) : null
  const gatePass = winnerId !== null && winnerDraw !== null && passesRandomGate(winnerDraw, competitors)

  const taskJurisdiction = useMemo(() => {
    if (!demoMode) return undefined
    if (task.jurisdiction) return demoJurisdictions.find((j) => j.code === task.jurisdiction)
    if (task.radiusM > 0) {
      const lat = task.centerLatE7 / 1e7
      const lon = task.centerLonE7 / 1e7
      return demoJurisdictions.find(
        (j) => lon >= j.bounds[0] && lon <= j.bounds[2] && lat >= j.bounds[1] && lat <= j.bounds[3],
      )
    }
    return undefined
  }, [demoJurisdictions, demoMode, task])

  const activeCountryCode =
    selectedCountryCode ??
    (demoMode ? taskJurisdiction?.code : activeJurisdictions[0]?.code) ??
    null
  const activeFeature = countries?.features.find((f) => f.properties.code === activeCountryCode)

  // Load sub-jurisdiction boundaries lazily for the active country: bundled
  // Natural Earth fallback first, then optional live high-detail geoBoundaries
  // ADM1 (ODbL) when online. Also lazy-load the 1:10m country outline.
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const code = activeCountryCode
    let localFeatures: SubJurisdictionFeature[] = []

    const load = async () => {
      if (!code) {
        setSubJurisdictions(null)
        setSubSource(null)
        setSubLoading(false)
        setHighResCountry(null)
        return
      }
      setSubJurisdictions(null)
      setSubSource(null)
      setSubLoading(true)
      setHighResCountry(null)
      const cached = subJurisdictionCache.get(code)
      if (cached) {
        setSubJurisdictions(cached.data)
        setSubSource(cached.source)
        setHighResCountry(countryOutlineCache.get(code) ?? null)
        setSubLoading(false)
        return
      }
      try {
        const res = await fetch(
          `${import.meta.env.BASE_URL}network-subjurisdictions/${encodeURIComponent(code)}.json?v=2`,
          { signal: controller.signal },
        )
        if (res.ok) {
          const data = (await res.json()) as SubJurisdictionsCollection
          if (!cancelled && Array.isArray(data.features)) {
            localFeatures = data.features
            subJurisdictionCache.set(code, { data, source: 'Natural Earth 1:10m (bundled)' })
            setSubJurisdictions(data)
            setSubSource('Natural Earth 1:10m (bundled)')
          }
        }
      } catch {
        // Missing country file or offline: map still shows country outline.
      }
      if (cancelled) return

      const country = countries?.features.find((feature) => feature.properties.code === code)
      if (country) {
        const cachedOutline = countryOutlineCache.get(code)
        if (cachedOutline) {
          setHighResCountry(cachedOutline)
        } else {
          fetch(
            `${import.meta.env.BASE_URL}network-countries-hr/${encodeURIComponent(code)}.json?v=2`,
            { signal: controller.signal },
          )
            .then((res) => (res.ok ? res.json() : null))
            .then((data: CountriesCollection | null) => {
              if (!cancelled && data?.features?.[0]) {
                countryOutlineCache.set(code, data.features[0])
                setHighResCountry(data.features[0])
              }
            })
            .catch(() => {})
        }
      }

      const iso3 = country?.properties.iso3
      if (iso3) {
        try {
          const metaRes = await fetch(
            `https://www.geoboundaries.org/api/current/gbOpen/${encodeURIComponent(iso3)}/ADM1/`,
            { signal: controller.signal },
          )
          if (metaRes.ok) {
            const meta = (await metaRes.json()) as { gjDownloadURL?: string }
            if (meta.gjDownloadURL) {
              const gbRes = await fetch(meta.gjDownloadURL, { signal: controller.signal })
              if (gbRes.ok) {
                const raw: unknown = await gbRes.json()
                const normalized = normalizeGeoBoundariesAdm1(raw, code, localFeatures)
                if (!cancelled && normalized) {
                  const source = 'geoBoundaries ADM1 (ODbL) · high detail'
                  subJurisdictionCache.set(code, { data: normalized, source })
                  setSubJurisdictions(normalized)
                  setSubSource(source)
                }
              }
            }
          }
        } catch {
          // Keep bundled fallback; offline or rate-limited.
        }
      }
      if (!cancelled) setSubLoading(false)
    }
    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [activeCountryCode, countries])

  const activeJurisdiction = activeJurisdictions.find((j) => j.code === activeCountryCode)
  const activeRows = activeCountryCode ? rows.filter((r) => r.v.country === activeCountryCode) : []
  const activeSubFeatures = useMemo(
    () =>
      (subJurisdictions?.features ?? [])
        .filter((feature) => feature.properties.countryCode === activeCountryCode)
        .sort((a, b) => a.properties.name.localeCompare(b.properties.name)),
    [activeCountryCode, subJurisdictions],
  )
  const activeStateFeatures = useMemo(
    () => activeSubFeatures.filter((feature) => feature.properties.level === 'state' && feature.geometry !== null),
    [activeSubFeatures],
  )
  const validatorSubCodeById = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of rows) {
      let code = row.v.subJurisdictionCode ?? ''
      if (row.v.country === activeCountryCode && row.v.presence && activeStateFeatures.length > 0) {
        const lon = row.v.presence.lonE7 / 1e7
        const lat = row.v.presence.latE7 / 1e7
        const hit = activeStateFeatures.find((feature) => pointInGeometry(lon, lat, feature.geometry))
        if (hit) code = hit.properties.code
      }
      map.set(row.v.id, code)
    }
    return map
  }, [activeCountryCode, activeStateFeatures, rows])
  const validatorSubNameById = useMemo(() => {
    const byCode = new Map(activeStateFeatures.map((feature) => [feature.properties.code, feature.properties.name]))
    const map = new Map<string, string>()
    for (const row of rows) {
      const code = validatorSubCodeById.get(row.v.id) ?? ''
      map.set(row.v.id, byCode.get(code) ?? row.v.subJurisdictionName ?? '')
    }
    return map
  }, [activeStateFeatures, rows, validatorSubCodeById])
  const topLevelSubFeatures = useMemo(
    () => activeSubFeatures.filter((feature) => feature.properties.parentCode === activeCountryCode),
    [activeCountryCode, activeSubFeatures],
  )
  const selectedSubFeature =
    activeSubFeatures.find((feature) => feature.properties.code === selectedSubCode) ?? null
  const childSubFeatures = selectedSubFeature
    ? activeSubFeatures.filter(
        (feature) => feature.properties.parentCode === selectedSubFeature.properties.code,
      )
    : []
  const scopeRows = selectedSubFeature
    ? activeRows.filter((row) => validatorSubCodeById.get(row.v.id) === selectedSubFeature.properties.code)
    : activeRows
  const activeName =
    activeJurisdiction?.name ?? activeFeature?.properties.name ?? (activeCountryCode ? activeCountryCode : null)
  const scopeName = selectedSubFeature?.properties.name ?? activeName
  const activeBounds = featureBounds(activeFeature) ?? activeJurisdiction?.bounds ?? null
  const scopeCities: Array<{ name: string; lon: number; lat: number }> = selectedSubFeature
    ? selectedSubFeature.properties.cities
    : activeJurisdiction?.cities ?? []
  const activeAreaKm2 = activeFeature ? geometryAreaKm2(activeFeature.geometry) : null
  const activePerimeterKm = activeFeature ? geometryPerimeterKm(activeFeature.geometry) : null
  const selectedSubAreaKm2 = selectedSubFeature?.geometry ? geometryAreaKm2(selectedSubFeature.geometry) : null
  const selectedSubPerimeterKm = selectedSubFeature?.geometry
    ? geometryPerimeterKm(selectedSubFeature.geometry)
    : null
  const effectiveProfile: JurisdictionProfile = {
    ...(activeJurisdiction?.profile ?? {}),
    ...(selectedSubFeature?.properties.profileOverride ?? {}),
  }
  const hasProfile = Object.keys(effectiveProfile).length > 0
  const scopeStats = useMemo(() => {
    const list = scopeRows.map((row) => row.v)
    const count = list.length
    const avg = (selector: (v: DemoValidator) => number) =>
      count ? Math.round(list.reduce((sum, v) => sum + selector(v), 0) / count) : 0
    return {
      count,
      eligible: scopeRows.filter((row) => row.e.eligible).length,
      avgReputation: avg((v) => v.reputation),
      avgAccuracyBps: avg((v) => v.accuracyBps),
      totalTasks: list.reduce((sum, v) => sum + v.tasksCompleted, 0),
      totalStakeSol: list.reduce((sum, v) => sum + v.stakeSol, 0),
      online: list.filter((v) => v.availability <= 1).length,
    }
  }, [scopeRows])
  const selectedCity = activeJurisdiction?.cities.find((city) => city.name === selectedCityName) ?? null
  const cityValidators = selectedCityName
    ? activeRows.filter((row) => row.v.presence?.city === selectedCityName)
    : []
  const relatedBindings = activeCountryCode
    ? demoBindings.filter((b) => b.from === activeCountryCode || b.to === activeCountryCode)
    : []

  const signedJurisdictions = activeJurisdictions.filter((j) => j.status === 'signed').length
  const unsignedJurisdictions = activeJurisdictions.length - signedJurisdictions
  const health = useMemo(() => healthBreakdown(demoValidators), [demoValidators])

  const mapRows = useMemo(
    () =>
      rows.map((row) => ({
        v: row.v,
        eligible: row.e.eligible,
        winner: row.v.id === winnerId && gatePass,
      })),
    [gatePass, rows, winnerId],
  )

  const drawerRow = selectedValidatorId
    ? (rows.find((r) => r.v.id === selectedValidatorId) ?? null)
    : null
  const matrixRows = matrixScopeOnly ? scopeRows : rows

  const countryCatalog = useMemo(() => {
    const features = countries?.features ?? []
    const list = features.map((feature) => {
      const code = feature.properties.code
      const jurisdiction = activeJurisdictions.find((j) => j.code === code)
      return {
        code,
        name: feature.properties.name || jurisdiction?.name || code,
        continent: feature.properties.continent ?? '',
        status: jurisdiction?.status ?? 'unsigned',
        signed: jurisdiction?.status === 'signed',
        inDemo: Boolean(jurisdiction),
      }
    })
    for (const jurisdiction of activeJurisdictions) {
      if (!list.some((item) => item.code === jurisdiction.code)) {
        list.push({
          code: jurisdiction.code,
          name: jurisdiction.name,
          continent: '',
          status: jurisdiction.status,
          signed: jurisdiction.status === 'signed',
          inDemo: true,
        })
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name))
  }, [activeJurisdictions, countries])

  const queryResults = useMemo(() => {
    const query = countryQuery.trim().toLowerCase()
    if (!query) return []
    return countryCatalog
      .filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.code.toLowerCase().includes(query) ||
          item.continent.toLowerCase().includes(query),
      )
      .slice(0, 8)
  }, [countryCatalog, countryQuery])

  const selectCountry = useCallback(
    (code: string) => {
      setSelectedCountryCode(code)
      setSelectedSubCode(null)
      setSelectedCityName(null)
      setSelectedValidatorId(null)
      setCountryQuery('')
      focusMap({ kind: 'country', code })
    },
    [focusMap],
  )

  const selectSubJurisdiction = useCallback(
    (countryCode: string, code: string) => {
      setSelectedCountryCode(countryCode)
      setSelectedSubCode(code)
      setSelectedCityName(null)
      setSelectedValidatorId(null)
      setCountryQuery('')
      focusMap({ kind: 'sub', code })
    },
    [focusMap],
  )

  const selectCity = useCallback(
    (countryCode: string, name: string, lon: number, lat: number) => {
      const sub = (subJurisdictions?.features ?? []).find(
        (feature) =>
          feature.properties.countryCode === countryCode &&
          feature.properties.cities.some((city) => city.name === name),
      )
      setSelectedCountryCode(countryCode)
      setSelectedSubCode(sub?.properties.code ?? null)
      setSelectedCityName(name)
      setSelectedValidatorId(null)
      setCountryQuery('')
      focusMap({ kind: 'city', code: countryCode, lon, lat, zoom: 6.5 })
    },
    [focusMap, subJurisdictions],
  )

  const selectValidator = useCallback(
    (id: string) => {
      const row = rows.find((item) => item.v.id === id)
      setSelectedValidatorId(id)
      if (row) {
        setSelectedCountryCode(row.v.country)
        setSelectedSubCode(row.v.subJurisdictionCode ?? null)
        setSelectedCityName(null)
      }
    },
    [rows],
  )

  const toggleLayer = (layer: keyof NetworkMapLayers) => {
    setLayers((current) => ({ ...current, [layer]: !current[layer] }))
  }

  const selectTask = (id: string) => {
    setTaskId(id)
    setSelectedCountryCode(null)
    setSelectedSubCode(null)
    setSelectedCityName(null)
    setSelectedValidatorId(null)
    focusMap({ kind: 'task' })
  }

  const gateRowsFor = (row: Row) => {
    const gates: Array<{ key: string; pass: boolean; detail: string }> = (
      ['availability', 'tier', 'reputation', 'capability', 'jurisdiction', 'geo'] as const
    ).map((key) => ({
      key,
      pass: row.e[key].pass,
      detail: row.e[key].detail,
    }))
    if (row.v.id === winnerId && winnerDraw !== null) {
      gates.push({
        key: 'random',
        pass: gatePass,
        detail: `draw_bps ${winnerDraw} vs admit ${admitBps(competitors)} bps · ${competitors} competitor(s)${competitors === 1 ? ' — always passes' : ''}`,
      })
    }
    return gates
  }

  const totalValidators = registries.reduce((sum, registry) => sum + registry.validators.length, 0)

  return (
    <main className="nx-page netx-page">
      <PageHead
        eyebrow="Verify · validator network"
        title="Validator network"
        icon={Network}
        description={
          demoMode
            ? 'Navigate real country boundaries, inspect jurisdiction law and restrictions, follow validator links and activity, and compare validator scoring on the radar model.'
            : 'Explore live API jurisdictions on the interactive world map. Switch to Demo data for the validator routing simulator and full network layers.'
        }
        badges={
          <>
            <Pill tone={demoMode ? 'warn' : 'ok'} dot>{demoMode ? 'Demo dataset' : 'Live data'}</Pill>
            <Pill tone="info">Interactive 2D map</Pill>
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
            value={<><AnimatedNumber value={signedJurisdictions} /> <span className="dmx-dim">/ {activeJurisdictions.length}</span></>}
            sub={`${unsignedJurisdictions} not signed · ${activeJurisdictions.length} authorities`}
            icon={Globe2}
            tone={signedJurisdictions ? 'ok' : 'warn'}
            progress={activeJurisdictions.length ? (signedJurisdictions / activeJurisdictions.length) * 100 : 0}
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
            label="Validator health"
            value={<><AnimatedNumber value={health.goodPct} suffix="%" /></>}
            sub={`${health.counts.good} good · ${health.counts.busy} busy · ${health.counts.suspended} suspended`}
            icon={Gauge}
            tone={health.goodPct >= 70 ? 'ok' : 'warn'}
            progress={health.goodPct}
            delay={3}
          />
        </ScoreStrip>
      ) : (
        <ScoreStrip label="Network profile score">
          <ScoreCard label="Jurisdictions" value={<AnimatedNumber value={jurisdictions.length} />} sub="Registered live jurisdictions" icon={Globe2} tone="info" delay={0} />
          <ScoreCard label="Authority registries" value={<AnimatedNumber value={registries.length} />} sub="Active validator sets" icon={Building2} tone="ok" delay={1} />
          <ScoreCard label="Validators" value={<AnimatedNumber value={totalValidators} />} sub="Across returned registries" icon={Users} tone="neutral" delay={2} />
          <ScoreCard label="Data mode" value="Live" sub="Read-only API directory" icon={Activity} tone="accent" delay={3} />
        </ScoreStrip>
      )}

      {demoMode && (
        <section className="netx-tasks" aria-label="Task selection">
          {tasks.map((item) => {
            const active = item.id === taskId
            return (
              <button
                key={item.id}
                type="button"
                className={`netx-task${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => selectTask(item.id)}
              >
                <span className="netx-task-icon"><MapPin size={14} /></span>
                <span className="netx-task-copy">
                  <strong>{item.label}</strong>
                  <small>
                    {item.capabilityCode === 255 ? 'any capability' : CAPABILITY_CODES[item.capabilityCode]} · rep ≥{' '}
                    {item.minReputation} · {item.jurisdiction ?? 'any jurisdiction'}
                    {item.radiusM > 0 ? ` · ${(item.radiusM / 1000).toFixed(0)} km` : ''}
                  </small>
                </span>
                {active && <CheckCircle2 size={15} className="netx-task-check" />}
              </button>
            )
          })}
        </section>
      )}

      {loadError && (
        <div className="nx-alert nx-alert-err" role="alert">
          <XCircle size={15} /> Map data could not be loaded: {loadError}
        </div>
      )}
      {!demoMode && profilesError && (
        <div className="nx-alert nx-alert-err" role="alert">
          <XCircle size={15} /> Some profile data could not be loaded: {profilesError}
        </div>
      )}

      <div className="netx-workspace">
        <section className="nx-panel netx-map-panel">
          <div className="nx-panel-head">
            <span className="nx-panel-title"><Globe2 size={14} /> Interactive network map</span>
            <div className="netx-view-buttons">
              <button type="button" className="netx-mini-btn" onClick={() => focusMap({ kind: 'world' })}>World</button>
              {demoMode && (
                <button type="button" className="netx-mini-btn" onClick={() => focusMap({ kind: 'task' })}>Task space</button>
              )}
              <button
                type="button"
                className="netx-mini-btn"
                disabled={!activeCountryCode}
                onClick={() => activeCountryCode && focusMap({ kind: 'country', code: activeCountryCode })}
              >
                Selected boundary
              </button>
            </div>
          </div>

          <div className="netx-map-toolbar">
            <div className="netx-country-search">
              <Search size={14} aria-hidden="true" />
              <input
                className="nx-input"
                value={countryQuery}
                onChange={(event) => setCountryQuery(event.target.value)}
                placeholder="Search country, ISO code or continent…"
                aria-label="Search country or jurisdiction"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && queryResults[0]) selectCountry(queryResults[0].code)
                  if (event.key === 'Escape') setCountryQuery('')
                }}
              />
              {queryResults.length > 0 && (
                <div className="netx-search-results" role="listbox" aria-label="Country search results">
                  {queryResults.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      className="netx-search-result"
                      onClick={() => selectCountry(item.code)}
                    >
                      <span>{item.name}</span>
                      <small>{item.code}{item.continent ? ` · ${item.continent}` : ''} · {item.inDemo ? (item.signed ? 'signed' : 'not signed') : 'no jurisdiction'}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="netx-layer-toggles" role="group" aria-label="Map layers">
              {([
                ['countries', 'Countries'],
                ['subdivisions', 'Sub-jurisdictions'],
                ['communities', 'Communities'],
                ['validators', 'Validators'],
                ['cities', 'Cities'],
                ['task', 'Task'],
                ['limits', 'Limits'],
                ['links', 'Links'],
                ['activity', 'Activity'],
                ['institutions', 'Institutions'],
              ] as Array<[keyof NetworkMapLayers, string]>).map(([layer, label]) => (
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
          </div>

          <div className="netx-quick-jurisdictions" aria-label="Quick jurisdiction navigation">
            <span>Jurisdictions</span>
            {activeJurisdictions.map((jurisdiction) => (
              <button
                key={jurisdiction.code}
                type="button"
                className={`netx-jurisdiction-chip${activeCountryCode === jurisdiction.code ? ' is-active' : ''} is-${jurisdiction.status}`}
                onClick={() => selectCountry(jurisdiction.code)}
              >
                <i aria-hidden="true" /> {jurisdiction.code} · {jurisdiction.name}
              </button>
            ))}
          </div>

          <div className="netx-leaflet-shell" ref={networkMapShellRef}>
            <NetworkLeafletMap
              countries={countries}
              countryOutline={highResCountry}
              jurisdictions={activeJurisdictions}
              subJurisdictions={subJurisdictions}
              rows={mapRows}
              bindings={demoMode ? demoBindings : []}
              task={demoMode ? task : null}
              taskJurisdiction={demoMode ? taskJurisdiction : undefined}
              layers={layers}
              focus={focus}
              selectedCountryCode={activeCountryCode}
              selectedSubCode={selectedSubCode}
              selectedCityName={selectedCityName}
              selectedValidatorId={selectedValidatorId}
              onSelectCountry={selectCountry}
              onSelectSubJurisdiction={selectSubJurisdiction}
              onSelectValidator={selectValidator}
              onSelectCity={selectCity}
            />
            <MapFullscreenButton targetRef={networkMapShellRef} label="Fullscreen map" />
            {!countries && !loadError && (
              <div className="netx-map-loading">
                <Loader2 size={18} className="spin" /> Loading country boundaries…
              </div>
            )}
          </div>

          <div className="netx-map-legend">
            <span><i className="lg-validator" /> Validator (by jurisdiction)</span>
            <span><i className="lg-sub" /> Sub-jurisdiction (admin-1)</span>
            <span><i className="lg-community" /> Community (demo)</span>
            <span><i className="lg-institution" /> Institution / authority</span>
            <span><i className="lg-jurisdiction signed" /> Signed jurisdiction</span>
            <span><i className="lg-jurisdiction unsigned" /> Not signed</span>
            <span><i className="lg-task" /> Task centre / radius</span>
            <span><i className="lg-city" /> City</span>
            {layers.activity && ACTIVITY_KINDS.map((kind) => (
              <span key={kind.id}><i className="lg-dot" style={{ background: kind.color }} /> {kind.label}</span>
            ))}
          </div>
          <div className="netx-map-foot">
            <span>
              Drag to pan · scroll or pinch to zoom · click any country boundary, sub-jurisdiction, city or validator node ·{' '}
              {activeBounds ? `${scopeName ?? 'Selected'}: ${boundsLabel(selectedSubFeature ? selectedSubFeature.properties.bounds : activeBounds)}` : 'World view'}
            </span>
          </div>
        </section>

        <aside className="nx-panel netx-country-panel">
          <div className="nx-panel-head">
            <span className="nx-panel-title"><MapPin size={14} /> Jurisdiction &amp; law</span>
            {activeJurisdiction && (
              <Pill tone={activeJurisdiction.status === 'signed' ? 'ok' : 'neutral'}>
                {JURISDICTION_STATUS_LABEL[activeJurisdiction.status]}
              </Pill>
            )}
          </div>
          <div className="netx-country-body">
            {!activeCountryCode ? (
              <div className="nx-empty">
                <Globe2 size={24} />
                Select a country boundary on the map or search for a country above.
              </div>
            ) : (
              <>
                <div className="netx-country-title">
                  <span className="netx-flag">{activeCountryCode}</span>
                  <div>
                    <h2>{activeName}</h2>
                    <p>
                      {activeJurisdiction
                        ? `${activeJurisdiction.region} · capital ${activeJurisdiction.capital}`
                        : `${activeFeature?.properties.continent ?? 'World'} · no Terra jurisdiction registered`}
                    </p>
                  </div>
                </div>

                <div className="netx-country-actions">
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm"
                    onClick={() => focusMap({ kind: 'country', code: activeCountryCode })}
                  >
                    <MapPin size={13} /> Fit boundary
                  </button>
                  {selectedCity && (
                    <Pill tone="info"><MapPin size={11} /> {selectedCity.name} selected</Pill>
                  )}
                </div>

                <section className="netx-side-section">
                  <span className="nx-eyebrow">Delimitation &amp; cities</span>
                  <dl className="netx-side-kv">
                    <div><dt>Region / state</dt><dd>{selectedSubFeature ? `${selectedSubFeature.properties.name} · ${selectedSubFeature.properties.type}` : activeJurisdiction?.region ?? '—'}</dd></div>
                    <div><dt>Capital</dt><dd>{activeJurisdiction?.capital ?? '—'}</dd></div>
                    <div><dt>Limits</dt><dd>{selectedSubFeature ? boundsLabel(selectedSubFeature.properties.bounds) : activeBounds ? boundsLabel(activeBounds) : '—'}</dd></div>
                    <div><dt>Approx. area</dt><dd>{selectedSubFeature ? formatAreaKm2(selectedSubAreaKm2) : formatAreaKm2(activeAreaKm2)}</dd></div>
                    <div><dt>Perimeter</dt><dd>{selectedSubFeature ? formatDistanceKm(selectedSubPerimeterKm) : formatDistanceKm(activePerimeterKm)}</dd></div>
                    <div><dt>Boundary source</dt><dd>{subSource ?? (subLoading ? 'Loading…' : '—')}</dd></div>
                    <div><dt>Zoom precision</dt><dd>Vector map to z19 · boundaries generalized, not survey-grade</dd></div>
                    <div><dt>Authority org</dt><dd>{activeJurisdiction?.authorityOrg ?? 'Not registered in demo'}</dd></div>
                    <div><dt>Registry mode</dt><dd>{activeJurisdiction?.registryMode ?? '—'}</dd></div>
                  </dl>
                  {scopeCities.length > 0 ? (
                    <div className="netx-city-list">
                      {scopeCities.map((city) => (
                        <button
                          key={city.name}
                          type="button"
                          className={`netx-city-chip${selectedCityName === city.name ? ' is-active' : ''}`}
                          onClick={() => selectCity(activeCountryCode, city.name, city.lon, city.lat)}
                        >
                          <MapPin size={12} /> {city.name}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="netx-side-note">
                      {selectedSubFeature
                        ? `No demo city node in ${selectedSubFeature.properties.name}.`
                        : 'No city nodes in the demo dataset for this country.'}
                    </p>
                  )}
                  {selectedCity && (
                    <div className="netx-city-detail">
                      <strong><MapPin size={13} /> {selectedCity.name}</strong>
                      <small>{selectedCity.lat.toFixed(3)}°, {selectedCity.lon.toFixed(3)}°</small>
                      <p>
                        Validators present: {cityValidators.length ? cityValidators.map((r) => r.v.id).join(', ') : 'none'}.
                        {demoMode && task.centerLabel === selectedCity.name
                          ? ` Active task centred here: ${task.label}.`
                          : ''}
                      </p>
                    </div>
                  )}
                </section>

                <section className="netx-side-section">
                  <div className="netx-sub-head-row">
                    <span className="nx-eyebrow">Jurisdiction profile</span>
                    {hasProfile && <Pill tone="info">illustrative demo</Pill>}
                  </div>
                  {hasProfile ? (
                    <>
                      <div className="netx-profile-grid">
                        {effectiveProfile.validationNoticeDays !== undefined && (
                          <div className="netx-profile-card">
                            <span>Validation notice</span>
                            <strong>{effectiveProfile.validationNoticeDays} day(s) before validation</strong>
                          </div>
                        )}
                        {(effectiveProfile.approvalsRequired !== undefined ||
                          effectiveProfile.requiredSignatories?.length) && (
                          <div className="netx-profile-card">
                            <span>Approvals / sign-off</span>
                            <strong>{effectiveProfile.approvalsRequired ?? 1} approval(s)</strong>
                            {effectiveProfile.requiredSignatories?.length ? (
                              <small>{effectiveProfile.requiredSignatories.join(' · ')}</small>
                            ) : null}
                          </div>
                        )}
                        {effectiveProfile.tenureType && (
                          <div className="netx-profile-card">
                            <span>Tenure</span>
                            <strong>
                              {effectiveProfile.tenureType}
                              {effectiveProfile.maxLeaseYears ? ` · up to ${effectiveProfile.maxLeaseYears} years` : ''}
                            </strong>
                            <small>
                              {effectiveProfile.freeholdAllowed
                                ? 'Freehold permitted in this demo profile'
                                : 'Freehold not permitted in this demo profile'}
                            </small>
                          </div>
                        )}
                        {(effectiveProfile.taxRequired !== undefined || effectiveProfile.taxCadence) && (
                          <div className="netx-profile-card">
                            <span>Tax / obligation</span>
                            <strong>{effectiveProfile.taxRequired ? 'Required' : 'Not required'}</strong>
                            {effectiveProfile.taxCadence ? <small>{effectiveProfile.taxCadence}</small> : null}
                          </div>
                        )}
                      </div>
                      {effectiveProfile.requiredDocuments?.length ? (
                        <div className="netx-profile-docs">
                          <span className="nx-eyebrow">Required documents</span>
                          <div className="netx-city-list">
                            {effectiveProfile.requiredDocuments.map((doc) => (
                              <span key={doc} className="netx-city-chip is-static">{doc}</span>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {effectiveProfile.illegalWithoutDocuments !== undefined && (
                        <p className="netx-side-note">
                          <strong>Without papers:</strong>{' '}
                          {effectiveProfile.illegalWithoutDocuments
                            ? 'the claim is invalid / unenforceable under this demo profile until every required document is anchored.'
                            : 'claims may still be recorded subject to the rules above.'}
                        </p>
                      )}
                      {selectedSubFeature?.properties.profileOverride && (
                        <p className="netx-side-note">
                          Sub-jurisdiction overrides applied over the {activeName ?? 'parent'} profile.
                        </p>
                      )}
                      <p className="netx-side-note">{effectiveProfile.note ?? 'Illustrative demo profile — not legal advice.'}</p>
                    </>
                  ) : (
                    <p className="netx-side-note">No structured profile registered for {scopeName ?? 'this scope'} yet.</p>
                  )}
                </section>

                <section className="netx-side-section">
                  <div className="netx-sub-head-row">
                    <span className="nx-eyebrow">Sub-jurisdictions</span>
                    <small>{topLevelSubFeatures.length} state / province-level{subSource ? ` · ${subSource}` : ''}</small>
                  </div>
                  {subLoading && topLevelSubFeatures.length === 0 ? (
                    <p className="netx-side-note">Loading sub-jurisdictions for {activeName ?? 'this country'}…</p>
                  ) : topLevelSubFeatures.length > 0 ? (
                    <div className="netx-sub-list">
                      {topLevelSubFeatures.map((feature) => {
                        const p = feature.properties
                        const count = activeRows.filter((row) => validatorSubCodeById.get(row.v.id) === p.code).length
                        const children = activeSubFeatures.filter((item) => item.properties.parentCode === p.code).length
                        return (
                          <button
                            key={p.code}
                            type="button"
                            className={`netx-sub-row${selectedSubCode === p.code ? ' is-active' : ''}`}
                            onClick={() => selectSubJurisdiction(activeCountryCode, p.code)}
                          >
                            <span>
                              <strong>{p.name}</strong>
                              <small>
                                {p.type} · {p.code}
                                {count > 0 ? ` · ${count} validator(s)` : ''}
                                {children > 0 ? ` · ${children} nested` : ''}
                              </small>
                            </span>
                            {selectedSubCode === p.code && <CheckCircle2 size={13} />}
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="netx-side-note">No sub-jurisdiction layer is loaded for {activeName ?? 'this country'}.</p>
                  )}
                  {selectedSubFeature && (
                    <div className="netx-sub-detail">
                      <div className="netx-sub-detail-head">
                        <strong>{selectedSubFeature.properties.name}</strong>
                        <Pill tone={selectedSubFeature.properties.illustrative ? 'info' : 'neutral'}>
                          {selectedSubFeature.properties.type}
                        </Pill>
                      </div>
                      <small>
                        {selectedSubFeature.properties.code} · parent {selectedSubFeature.properties.parentCode}
                        {selectedSubFeature.properties.illustrative ? ' · illustrative demo entry (no boundary)' : ''}
                      </small>
                      <dl className="netx-side-kv">
                        <div><dt>Validators</dt><dd>{scopeRows.length}</dd></div>
                        <div><dt>Nested</dt><dd>{childSubFeatures.length}</dd></div>
                        <div><dt>Bounds</dt><dd>{boundsLabel(selectedSubFeature.properties.bounds)}</dd></div>
                        <div><dt>Approx. area</dt><dd>{formatAreaKm2(selectedSubAreaKm2)}</dd></div>
                        <div><dt>Perimeter</dt><dd>{formatDistanceKm(selectedSubPerimeterKm)}</dd></div>
                        {selectedSubFeature.properties.source && (
                          <div><dt>Source</dt><dd>{selectedSubFeature.properties.source}</dd></div>
                        )}
                      </dl>
                      {childSubFeatures.length > 0 && (
                        <div className="netx-sub-children">
                          <span className="nx-eyebrow">Nested community jurisdictions</span>
                          <div className="netx-city-list">
                            {childSubFeatures.map((child) => (
                              <button
                                key={child.properties.code}
                                type="button"
                                className={`netx-city-chip${selectedSubCode === child.properties.code ? ' is-active' : ''}`}
                                onClick={() => selectSubJurisdiction(activeCountryCode, child.properties.code)}
                              >
                                {child.properties.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <p className="netx-side-note">
                        {selectedSubFeature.properties.illustrative
                          ? 'Illustrative demo entry: proves community-level nesting without asserting a boundary.'
                          : `Inherits the ${activeName ?? 'national'} legal framework until a sub-jurisdiction registry is registered for ${selectedSubFeature.properties.name}.`}
                      </p>
                    </div>
                  )}
                </section>

                <section className="netx-side-section">
                  <span className="nx-eyebrow">Protocol law &amp; rules</span>
                  {activeJurisdiction ? (
                    <>
                      <p className="netx-law-framework">{activeJurisdiction.legalFramework}</p>
                      <ul className="netx-rule-list">
                        {(activeJurisdiction.rules ?? []).map((rule, index) => (
                          <li key={index}><CheckCircle2 size={12} /> {rule}</li>
                        ))}
                      </ul>
                      <div className="netx-restrictions">
                        <span className="nx-eyebrow">Restrictions</span>
                        <ul>
                          {(activeJurisdiction.restrictions ?? []).map((rule, index) => (
                            <li key={index}><XCircle size={12} /> {rule}</li>
                          ))}
                        </ul>
                      </div>
                      {activeCountryCode && (
                        <div className="netx-validator-count">
                          <strong>{scopeRows.length} validator(s)</strong>
                          in {scopeName}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="nx-alert nx-alert-warn">
                      <ShieldCheck size={15} />
                      <span>
                        No Terra jurisdiction or legal rule set is registered for {activeName} in this dataset. The
                        boundary is map context only; this country is not signed into the protocol.
                      </span>
                    </div>
                  )}
                </section>

                <section className="netx-side-section">
                  <span className="nx-eyebrow">Performance snapshot · {scopeName ?? 'selected'}</span>
                  <div className="netx-perf-grid">
                    <div><span>Validators</span><strong>{scopeStats.count}</strong></div>
                    <div><span>Eligible</span><strong>{scopeStats.eligible}</strong></div>
                    <div><span>Online</span><strong>{scopeStats.online}</strong></div>
                    <div><span>Avg accuracy</span><strong>{(scopeStats.avgAccuracyBps / 100).toFixed(1)}%</strong></div>
                    <div><span>Avg reputation</span><strong>{scopeStats.avgReputation.toLocaleString('en-US')}</strong></div>
                    <div><span>Tasks done</span><strong>{scopeStats.totalTasks.toLocaleString('en-US')}</strong></div>
                  </div>
                  <p className="netx-side-note">
                    Stake in scope: {scopeStats.totalStakeSol.toLocaleString('en-US')} SOL · updates when you select a
                    country or sub-jurisdiction on the map.
                  </p>
                </section>

                <section className="netx-side-section netx-side-radar">
                  <div className="netx-side-radar-head">
                    <span className="nx-eyebrow">Jurisdiction radar rule</span>
                    <small>{activeJurisdiction ? `6-axis protocol score · ${scopeName ?? 'selected'}` : 'no protocol score'}</small>
                  </div>
                  <NetworkRadar
                    axes={jurisdictionRadarAxes(activeJurisdiction, scopeRows)}
                    color={activeJurisdiction?.status === 'signed' ? '#10b981' : '#f59e0b'}
                    ariaLabel={`Jurisdiction score radar for ${scopeName ?? 'selected country'}`}
                  />
                </section>

                <section className="netx-side-section">
                  <span className="nx-eyebrow">Validator status</span>
                  <HealthPanel validators={scopeRows.map((row) => row.v)} />
                  {scopeRows.length > 0 && (
                    <div className="netx-side-validators">
                      {scopeRows.map((row) => (
                        <button
                          key={row.v.id}
                          type="button"
                          className="netx-validator-row"
                          onClick={() => selectValidator(row.v.id)}
                        >
                          <span className="netx-validator-dot" style={{ background: row.v.availability <= 1 ? '#10b981' : row.v.availability === 2 ? '#f59e0b' : row.v.availability === 5 ? '#ef4444' : '#94a3b8' }} />
                          <span className="netx-validator-copy">
                            <strong>{row.v.id} · {row.v.name}</strong>
                            <small>
                              {AVAILABILITIES[row.v.availability]} · {TIERS[row.v.tier]} · rep {row.v.reputation}
                              {validatorSubNameById.get(row.v.id) ? ` · ${validatorSubNameById.get(row.v.id)}` : ''}
                            </small>
                          </span>
                          <Pill tone={row.e.eligible ? 'ok' : 'neutral'}>{row.e.eligible ? 'eligible' : 'filtered'}</Pill>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="netx-side-section">
                  <span className="nx-eyebrow">Cases in this jurisdiction</span>
                  {activeJurisdiction && (activeJurisdiction.cases ?? []).length > 0 ? (
                    <div className="netx-case-list">
                      {activeJurisdiction.cases.map((item) => (
                        <article key={item.id} className="netx-case-card">
                          <div className="netx-case-head">
                            <code>{item.id}</code>
                            <Pill tone={item.status.includes('Verified') || item.status.includes('Quorum met') || item.status.includes('Anchored') ? 'ok' : item.status.includes('Observer') ? 'neutral' : 'info'}>
                              {item.status}
                            </Pill>
                          </div>
                          <strong>{item.title}</strong>
                          <small>{item.kind} · quorum {item.quorum}</small>
                          <p>{item.rule}</p>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="netx-side-note">No protocol cases are recorded in this jurisdiction.</p>
                  )}
                  {relatedBindings.length > 0 && (
                    <div className="netx-binding-list">
                      {relatedBindings.map((binding) => {
                        const other = binding.from === activeCountryCode ? binding.to : binding.from
                        return (
                          <button
                            key={`${binding.from}-${binding.to}`}
                            type="button"
                            className="netx-binding-card"
                            onClick={() => selectCountry(other)}
                          >
                            <span><strong>{binding.from} → {binding.to}</strong><small>Cross-border binding</small></span>
                            <Pill tone="ok">{binding.status}</Pill>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </section>

                {demoMode && (
                  <section className="netx-side-section netx-side-routing">
                    <span className="nx-eyebrow">Current task routing</span>
                    <p className="netx-task-description">{task.label} — {task.description}</p>
                    <div className="netx-flow">
                      <div className="netx-flow-step">
                        <span>Eligible</span>
                        <strong>{eligibleIds.length} / {rows.length}</strong>
                      </div>
                      <span className="netx-flow-arrow">→</span>
                      <div className={`netx-flow-step${gatePass ? ' win' : winnerId ? ' warn' : ''}`}>
                        <span>Winner</span>
                        <strong>{winnerId ?? 'none'}</strong>
                      </div>
                    </div>
                    <div className={`netx-gatebox ${gatePass ? 'ok' : 'no'}`}>
                      {gatePass ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                      <span>
                        {winnerId && winnerDraw !== null
                          ? `draw_bps(${winnerId}) = ${winnerDraw} ${gatePass ? '<' : '≥'} admit ${admitBps(competitors)} bps · slot ${slot}`
                          : 'No candidate passed every route gate for this task.'}
                      </span>
                    </div>
                    <div className="netx-route-actions">
                      <button type="button" className="nx-btn nx-btn-primary nx-btn-sm" onClick={() => setSlot((s) => s + 1)}>
                        <RotateCw size={13} /> Advance slot
                      </button>
                      <button type="button" className="nx-btn nx-btn-secondary nx-btn-sm" onClick={() => setSlot(DEMO_INITIAL_SLOT)}>
                        Reset slot
                      </button>
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </aside>
      </div>

      {demoMode ? (
        <section className="nx-panel netx-matrix">
          <div className="nx-panel-head">
            <span className="nx-panel-title">Validator eligibility matrix</span>
            <div className="netx-matrix-actions">
              <button
                type="button"
                className={`netx-mini-btn${matrixScopeOnly ? ' is-active' : ''}`}
                aria-pressed={matrixScopeOnly}
                onClick={() => setMatrixScopeOnly((value) => !value)}
              >
                {matrixScopeOnly ? `Scope: ${scopeName ?? 'selected'}` : 'All validators'}
              </button>
              <button
                type="button"
                className="netx-mini-btn"
                aria-expanded={matrixOpen}
                onClick={() => setMatrixOpen((value) => !value)}
              >
                {matrixOpen ? 'Hide matrix' : 'Show matrix'}
              </button>
            </div>
          </div>
          {matrixOpen && (
            <div className="netx-table-wrap">
              {matrixRows.length === 0 ? (
                <p className="netx-side-note" style={{ padding: '12px 14px' }}>
                  No validators in {scopeName ?? 'the selected scope'}.
                </p>
              ) : (
                <table className="netx-table">
                  <thead>
                    <tr>
                      <th>Validator</th>
                      <th>Country</th>
                      <th>Jurisdiction</th>
                      <th>Status</th>
                      <th>Reputation</th>
                      <th>Task eligibility</th>
                      {(['availability', 'tier', 'reputation', 'capability', 'jurisdiction', 'geo'] as const).map((key) => (
                        <th key={key}>{key === 'jurisdiction' ? 'jur' : key === 'capability' ? 'cap' : key === 'reputation' ? 'rep' : key === 'availability' ? 'avail' : key}</th>
                      ))}
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matrixRows.map((row) => {
                      const isWinner = row.v.id === winnerId && gatePass
                      return (
                        <tr
                          key={row.v.id}
                          className={`${isWinner ? 'is-winner' : ''}${selectedValidatorId === row.v.id ? ' is-selected' : ''}`}
                          onClick={() => selectValidator(row.v.id)}
                        >
                          <td>
                            <div className="netx-validator-cell">
                              <strong>{row.v.id}</strong>
                              <small>{row.v.name}</small>
                            </div>
                          </td>
                          <td><span className="netx-country">{row.v.country}</span></td>
                          <td>
                            <div className="netx-validator-cell">
                              <strong>{validatorSubNameById.get(row.v.id) || row.v.subJurisdictionName || '—'}</strong>
                              <small>{validatorSubCodeById.get(row.v.id) || row.v.subJurisdictionCode || 'unassigned'}</small>
                            </div>
                          </td>
                          <td>
                            <span className="netx-status-text">
                              <i style={{ background: row.v.availability <= 1 ? '#10b981' : row.v.availability === 2 ? '#f59e0b' : row.v.availability === 5 ? '#ef4444' : '#94a3b8' }} />
                              {AVAILABILITIES[row.v.availability]}
                            </span>
                          </td>
                          <td className="nx-mono">{row.v.reputation}</td>
                          <td>
                            <Pill tone={row.e.eligible ? 'ok' : 'neutral'}>{row.e.eligible ? 'eligible' : 'filtered'}</Pill>
                          </td>
                          {(['availability', 'tier', 'reputation', 'capability', 'jurisdiction', 'geo'] as const).map((key) => (
                            <td key={key}>
                              <span className={`netx-gate ${row.e[key].pass ? 'ok' : 'no'}`} title={row.e[key].detail}>
                                {row.e[key].pass ? '✓' : '✗'}
                              </span>
                            </td>
                          ))}
                          <td>{isWinner ? <Pill tone="ok">winner</Pill> : <span className="nx-muted">—</span>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </section>
      ) : (
        <>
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
                    <button
                      type="button"
                      className="netx-profile-row is-clickable"
                      key={profile.id}
                      onClick={() => selectCountry(profile.country_code.toUpperCase())}
                    >
                      <span className="netx-profile-mark">{profile.country_code.slice(0, 2).toUpperCase()}</span>
                      <div>
                        <strong>{profile.jurisdiction_name}</strong>
                        <small>{profile.country_code.toUpperCase()} · {profile.authority || 'Authority not named'}</small>
                      </div>
                      <Pill tone="ok">{profile.status}</Pill>
                    </button>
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
                          {registry.validators.length} validator(s) · {registry.mode === 1 ? 'peer consensus' : 'bootstrap'} · {registry.pubkey.slice(0, 8)}…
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
              <span className="nx-eyebrow"><Sparkles size={13} /> Routing simulator</span>
              <h2>Explore the validator routing and network layers</h2>
              <p>
                Switch to Demo data to see the full validator network, jurisdiction boundaries, activity map and
                routing simulator on top of the interactive map.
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
            ? 'Country and sub-jurisdiction boundaries: Natural Earth (public domain), simplified for display as geographic context — not cadastral or legal-delimitation evidence. Validator markers sit at jurisdiction centroids (never exact GPS). Community-level entries marked illustrative are demo records. Demo jurisdiction rules and cases are illustrative. Deterministic routing mirrors routing.rs; slot draws use a synchronous FNV-1a labelled DEMO, not on-chain entropy.'
            : 'Live directory data is read-only on top of Natural Earth country boundaries. Validator routing simulation, demo rules and cases appear in Demo data mode.'}
        </p>
      </footer>

      {drawerRow && (
        <SidePanel
          open={Boolean(drawerRow)}
          onClose={() => setSelectedValidatorId(null)}
          kicker="Validator radar dossier"
          title={`${drawerRow.v.id} · ${drawerRow.v.name}`}
          subtitle={`${drawerRow.v.countryName} · ${validatorSubNameById.get(drawerRow.v.id) ?? drawerRow.v.subJurisdictionName ?? 'jurisdiction unknown'} · ${drawerRow.v.wallet}`}
          width={480}
          footer={
            <>
              <button
                type="button"
                className="nx-btn nx-btn-secondary"
                onClick={() => {
                  const code = drawerRow.v.country
                  const subCode = validatorSubCodeById.get(drawerRow.v.id) || drawerRow.v.subJurisdictionCode
                  setSelectedValidatorId(null)
                  if (subCode) selectSubJurisdiction(code, subCode)
                  else selectCountry(code)
                }}
              >
                <MapPin size={14} /> Inspect {validatorSubNameById.get(drawerRow.v.id) ?? drawerRow.v.subJurisdictionName ?? drawerRow.v.countryName} jurisdiction
              </button>
              <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setSelectedValidatorId(null)}>
                Close
              </button>
            </>
          }
        >
          <div className="netx-drawer-body">
            <div className="netx-dossier-pills">
              <Pill tone="info">{drawerRow.v.id}</Pill>
              <Pill tone="neutral">{drawerRow.v.country} · {drawerRow.v.countryName}</Pill>
              <Pill tone="neutral">{TIERS[drawerRow.v.tier]}</Pill>
              <Pill tone={drawerRow.v.availability <= 1 ? 'ok' : drawerRow.v.availability === 2 ? 'warn' : 'err'}>
                {AVAILABILITIES[drawerRow.v.availability]}
              </Pill>
              <Pill tone={drawerRow.e.eligible ? 'ok' : 'err'}>
                {drawerRow.e.eligible ? 'eligible' : 'filtered'}
              </Pill>
              {drawerRow.v.id === winnerId && gatePass && <Pill tone="ok">route winner</Pill>}
            </div>
            <NetworkRadar
              axes={validatorRadarAxes(drawerRow)}
              color={drawerRow.v.availability <= 1 ? '#10b981' : drawerRow.v.availability === 2 ? '#f59e0b' : '#ef4444'}
              ariaLabel={`Validator score radar for ${drawerRow.v.name}`}
            />
            <div className="netx-reputation">
              <div className="netx-reputation-head">
                <span>Reputation</span>
                <strong>{drawerRow.v.reputation} / {MAX_REPUTATION} bps</strong>
              </div>
              <div className="netx-reputation-bar">
                <i style={{ width: `${(drawerRow.v.reputation / MAX_REPUTATION) * 100}%` }} />
              </div>
            </div>
            <div className="netx-dossier-stats">
              <div><span>Stake</span><strong>{drawerRow.v.stakeSol.toLocaleString()} SOL</strong></div>
              <div><span>Tasks</span><strong>{drawerRow.v.tasksCompleted}</strong></div>
              <div><span>Accuracy</span><strong>{(drawerRow.v.accuracyBps / 100).toFixed(1)}%</strong></div>
              <div><span>Jurisdiction</span><strong>{validatorSubNameById.get(drawerRow.v.id) ?? drawerRow.v.subJurisdictionName ?? '—'}</strong></div>
            </div>
            <div className="netx-caps">
              {Object.entries(drawerRow.v.capabilities).map(([code, level]) => (
                <span key={code} className={`netx-cap${level === 0 ? ' weak' : ''}`}>
                  {CAPABILITY_CODES[Number(code)]} · {['DECLARED', 'OBSERVED', 'VERIFIED', 'TRUSTED'][level] ?? level}
                </span>
              ))}
            </div>
            <div className="netx-drawer-section">
              <span className="nx-eyebrow">Activity mix</span>
              <div className="netx-activity-chips">
                {ACTIVITY_KINDS.map((kind) => {
                  const counts = activityForValidator(drawerRow.v.tasksCompleted, drawerRow.v.accuracyBps)
                  return (
                    <span key={kind.id} className="netx-activity-chip">
                      <i style={{ background: kind.color }} /> {kind.label.split(' ')[0]} {counts[kind.id]}
                    </span>
                  )
                })}
              </div>
            </div>
            <div className="netx-gates-list">
              <div className="netx-gates-title">
                <span>Gate trace</span>
                <small>{gateRowsFor(drawerRow).filter((gate) => gate.pass).length} / {gateRowsFor(drawerRow).length} pass</small>
              </div>
              {gateRowsFor(drawerRow).map((gate) => (
                <div key={gate.key} className={`netx-gate-row ${gate.pass ? 'ok' : 'no'}`}>
                  <span className="netx-gate-row-mark">{gate.pass ? '✓' : '✗'}</span>
                  <span className="netx-gate-row-copy">
                    <code>{gate.key}</code>
                    <small>{gate.detail}</small>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </SidePanel>
      )}
    </main>
  )
}
