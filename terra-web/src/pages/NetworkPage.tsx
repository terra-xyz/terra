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
  CAPABILITY_LEVELS,
  MAX_REPUTATION,
  TIERS,
  type Eligibility,
  type GateResult,
} from '../lib/routingSim'
import { api, type AuthorityRegistry, type Jurisdiction } from '../lib/api'
import {
  DEMO_BLOCKHASH,
  DEMO_INITIAL_SLOT,
  DEMO_TASKS,
  DEMO_VALIDATORS,
  bindingActive,
  type DemoValidator,
} from '../lib/validatorDemo'
import { useLocale, type TranslationKey } from '../lib/locale'
import { useAppStore } from '../store/appStore'
import {
  AnimatedNumber,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
} from '../components/ui/DesignKit'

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

function fetchNetworkProfiles(): Promise<ProfileResults> {
  return Promise.allSettled([api.listJurisdictions(), api.listRegistries()])
}

// Fixed clock for the whole session — react-hooks/purity forbids Date.now() in render.
const NOW_S = Math.floor(Date.now() / 1000)
const PW = 680
const PH = 340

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

interface Row {
  v: DemoValidator
  e: Eligibility
}

export default function NetworkPage() {
  const { t } = useLocale()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const [taskId, setTaskId] = useState(DEMO_TASKS[0].id)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [slot, setSlot] = useState(DEMO_INITIAL_SLOT)
  const [jurisdictions, setJurisdictions] = useState<Jurisdiction[]>([])
  const [registries, setRegistries] = useState<AuthorityRegistry[]>([])
  const [profilesLoading, setProfilesLoading] = useState(() => !demoMode)
  const [profilesError, setProfilesError] = useState<string | null>(null)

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

  const demoOrganizations = useMemo(() => {
    const countries = new Map<string, { countryName: string; organizations: string[] }>()
    for (const validator of DEMO_VALIDATORS) {
      const country = countries.get(validator.country) ?? {
        countryName: validator.countryName,
        organizations: [],
      }
      country.organizations.push(validator.name)
      countries.set(validator.country, country)
    }
    return [...countries.entries()].map(([countryCode, value]) => ({ countryCode, ...value }))
  }, [])

  const task = useMemo(() => DEMO_TASKS.find((item) => item.id === taskId) ?? DEMO_TASKS[0], [taskId])

  const rows = useMemo<Row[]>(
    () =>
      DEMO_VALIDATORS.map((v) => ({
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
          bindingActive(task.jurisdiction, v.country),
          NOW_S,
        ),
      })),
    [task],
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

  const gatesPassed = GATE_KEYS.filter((key) => detailRow?.e[key].pass).length
  const totalValidators = registries.reduce((sum, registry) => sum + registry.validators.length, 0)

  const gateDot = (g: GateResult) => (
    <span className={`netx-gate ${g.pass ? 'ok' : 'no'}`} title={g.detail}>
      {g.pass ? '✓' : '✗'}
    </span>
  )

  return (
    <main className="nx-page netx-page">
      <PageHead
        eyebrow="Verify · validator network"
        title="Validator network"
        icon={Network}
        description={
          demoMode
            ? 'Deterministic validator routing simulator — the same six gates, two-tier quorum rules and random admission gate as routing.rs. Inspect eligibility, presence and the winner for each task and slot.'
            : 'Live jurisdictions and authority registries returned by the API. Switch to Demo data to run the deterministic routing simulator.'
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
              value={
                <>
                  <AnimatedNumber value={eligibleIds.length} /> <span className="dmx-dim">/ {rows.length}</span>
                </>
              }
              sub="Passed all six route_task gates"
              icon={Users}
              tone={eligibleIds.length ? 'ok' : 'err'}
              progress={(eligibleIds.length / Math.max(1, rows.length)) * 100}
              delay={0}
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
              delay={1}
            />
            <ScoreCard
              label="Current slot"
              value={<AnimatedNumber value={slot} />}
              sub="Advancing the slot rerolls the deterministic gate"
              icon={RotateCw}
              tone="info"
              delay={2}
            />
            <ScoreCard
              label="Competitor set"
              value={<AnimatedNumber value={competitors} />}
              sub={`admit threshold ${admitBps(competitors)} bps`}
              icon={Gauge}
              tone="neutral"
              delay={3}
            />
          </ScoreStrip>

          <section className="netx-tasks" aria-label="Task selection">
            {DEMO_TASKS.map((item) => {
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
                <span className="nx-panel-title"><Globe2 size={14} /> Validator presence map</span>
                <div className="netx-legend">
                  <span><i style={{ background: '#10b981' }} /> available</span>
                  <span><i style={{ background: '#f59e0b' }} /> busy</span>
                  <span><i style={{ background: '#ef4444' }} /> suspended</span>
                  {task.radiusM > 0 && <span><i className="ring" /> task radius</span>}
                </div>
              </div>
              <div className="netx-plot-wrap">
                <svg
                  viewBox={`0 0 ${PW} ${PH}`}
                  className="netx-plot"
                  role="img"
                  aria-label="Validator presence plot"
                >
                  <rect x="0" y="0" width={PW} height={PH} rx="14" className="netx-plot-bg" />
                  {plot.lines.map((line, index) => (
                    <line
                      key={index}
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                      className={line.strong ? 'netx-grid strong' : 'netx-grid'}
                    />
                  ))}
                  {plot.radiusPoly && (
                    <polygon points={plot.radiusPoly} className="netx-radius" />
                  )}
                  {plot.centerPt && (
                    <g>
                      <line x1={plot.centerPt.x - 7} y1={plot.centerPt.y} x2={plot.centerPt.x + 7} y2={plot.centerPt.y} className="netx-center-line" />
                      <line x1={plot.centerPt.x} y1={plot.centerPt.y - 7} x2={plot.centerPt.x} y2={plot.centerPt.y + 7} className="netx-center-line" />
                      <text x={plot.centerPt.x + 10} y={plot.centerPt.y - 6} className="netx-plot-label">
                        {task.centerLabel}
                      </text>
                    </g>
                  )}
                  {plot.dots.map(({ row, p }) => {
                    if (!p) return null
                    const isWinner = row.v.id === winnerId && gatePass
                    const isEligible = row.e.eligible
                    const isSelected = detailRow?.v.id === row.v.id
                    return (
                      <g
                        key={row.v.id}
                        className={`netx-marker${isSelected ? ' is-selected' : ''}${isWinner ? ' is-winner' : ''}`}
                        onClick={() => setSelectedId(row.v.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            setSelectedId(row.v.id)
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
                        {(isSelected || isWinner) && (
                          <text x={p.x} y={p.y - 13} textAnchor="middle" className="netx-marker-label">
                            {row.v.id}
                          </text>
                        )}
                      </g>
                    )
                  })}
                </svg>
                <div className="netx-map-foot">
                  <span><MapPin size={12} /> {task.centerLabel} · radius {(task.radiusM / 1000).toFixed(0)} km</span>
                  <span>Click a marker or row to open its dossier</span>
                </div>
              </div>
            </section>

            <aside className="nx-panel netx-route-panel">
              <div className="nx-panel-head">
                <span className="nx-panel-title"><Gauge size={14} /> route_task result</span>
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
                  <button
                    type="button"
                    className="nx-btn nx-btn-primary"
                    onClick={() => setSlot((s) => s + 1)}
                  >
                    <RotateCw size={14} /> Advance slot (re-roll)
                  </button>
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary"
                    onClick={() => setSlot(DEMO_INITIAL_SLOT)}
                  >
                    Reset slot
                  </button>
                </div>
                <dl className="netx-req-list">
                  <div><dt>min tier</dt><dd>{task.minTier} · {TIERS[task.minTier]}</dd></div>
                  <div><dt>min reputation</dt><dd>{task.minReputation} bps</dd></div>
                  <div><dt>capability</dt><dd>{task.capabilityCode === 255 ? 'ANY' : CAPABILITY_CODES[task.capabilityCode]}</dd></div>
                  <div><dt>jurisdiction</dt><dd>{task.jurisdiction ?? 'any'}</dd></div>
                  <div><dt>radius</dt><dd>{task.radiusM.toLocaleString()} m</dd></div>
                </dl>
                <p className="nx-panel-note">{task.description}</p>
              </div>
            </aside>
          </div>

          <div className="netx-board">
            <section className="nx-panel netx-matrix">
              <div className="nx-panel-head">
                <span className="nx-panel-title">Eligibility matrix</span>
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
                          onClick={() => setSelectedId(row.v.id)}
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
                <span className="nx-panel-title"><Users size={14} /> Validator dossier</span>
                {detailRow && detailRow.v.id === winnerId && gatePass && (
                  <Pill tone="ok">route winner</Pill>
                )}
              </div>
              <div className="nx-panel-body netx-dossier-body">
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
                </div>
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
                <div className="netx-caps">
                  {Object.entries(detailRow.v.capabilities).map(([code, level]) => (
                    <span key={code} className={`netx-cap${level === 0 ? ' weak' : ''}`}>
                      {CAPABILITY_CODES[Number(code)]} · {CAPABILITY_LEVELS[level]}
                    </span>
                  ))}
                </div>
                <div className="netx-gates-list">
                  <div className="netx-gates-title">
                    <span>Gate trace</span>
                    <small>{gatesPassed} / 6 pass</small>
                  </div>
                  {GATE_KEYS.map((key) => (
                    <div key={key} className={`netx-gate-row ${detailRow.e[key].pass ? 'ok' : 'no'}`}>
                      <span className="netx-gate-row-mark">{detailRow.e[key].pass ? '✓' : '✗'}</span>
                      <span className="netx-gate-row-copy">
                        <code>{key}</code>
                        <small>{detailRow.e[key].detail}</small>
                      </span>
                    </div>
                  ))}
                  {detailRow.v.id === winnerId && winnerDraw !== null && (
                    <div className={`netx-gate-row ${gatePass ? 'ok' : 'no'}`}>
                      <span className="netx-gate-row-mark">{gatePass ? '✓' : '✗'}</span>
                      <span className="netx-gate-row-copy">
                        <code>random</code>
                        <small>
                          draw_bps {winnerDraw} vs admit {admitBps(competitors)} bps · {competitors} competitor(s)
                          {competitors === 1 ? ' — always passes' : ''}
                        </small>
                      </span>
                    </div>
                  )}
                </div>
                <p className="nx-panel-note">
                  {detailRow.e.eligible
                    ? `${gatesPassed} of 6 gates pass. All gates must pass before the deterministic draw_bps gate.`
                    : 'First failing gate decides; later gates are shown for transparency.'}
                </p>
              </div>
            </aside>
          </div>

          <section className="nx-panel netx-orgs">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Building2 size={14} /> Illustrative validator organizations</span>
              <Pill tone="warn">demo profiles</Pill>
            </div>
            <div className="netx-org-grid">
              {demoOrganizations.map((country) => (
                <div key={country.countryCode} className="netx-org">
                  <strong>{country.countryName} <span>{country.countryCode}</span></strong>
                  <small>{country.organizations.join(' · ')}</small>
                </div>
              ))}
            </div>
          </section>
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
              <span className="nx-eyebrow"><Sparkles size={13} /> Routing simulator</span>
              <h2>Try the deterministic validator router</h2>
              <p>
                The routing simulator uses the bundled demo validator set and mirrors{' '}
                <span className="nx-mono">routing.rs</span>. Live validator listings await a{' '}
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
            ? 'Deterministic: the same task and slot always reroute to the same winner. The six gates mirror routing.rs; the draw uses a synchronous FNV-1a with identical bps semantics and is labelled DEMO, not on-chain entropy.'
            : 'Live directory data is read-only. Validator routing simulation and demo profiles are hidden while Live data is selected.'}
        </p>
      </footer>
    </main>
  )
}
