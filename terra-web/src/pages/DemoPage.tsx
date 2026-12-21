import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Box,
  Camera,
  CheckCircle2,
  ChevronRight,
  Download,
  Fingerprint,
  Globe2,
  Layers3,
  LifeBuoy,
  ListChecks,
  Map as MapIcon,
  MapPin,
  Pause,
  Play,
  RotateCcw,
  Route,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Video,
  type LucideIcon,
} from 'lucide-react'
import {
  type DemoScenarioInfo,
  type DemoScenarioResult,
  type OffChainParcel,
  parseGeoJSON,
} from '../lib/api'
import { useActivityStore } from '../lib/activityStore'
import ActivityFeed from '../components/ActivityFeed'
import { buildLocalDemoScenario } from '../lib/localDemo'
import ProtocolViz, { NarrationBar } from '../components/demo/ProtocolViz'
import { STAGE_DEFS, buildStageTrack, spatialStateFor, validatorInfo } from '../lib/protocolStages'
import AtlasMap from '../components/map/AtlasMap'
import { DEMO_PARCELS } from '../lib/demoData'
import { polygonCentroid, type LonLat } from '../lib/geo'
import { DEFAULT_FOCUS } from '../lib/constants'
import { useLocale } from '../lib/locale'
import {
  buildVerificationStatesMap,
  demoStateForIndex,
  demoVerificationSummary,
} from '../lib/verificationState'
import { demoPermalink, parseDemoUrl } from '../lib/urlState'
import type { TerraGlobeHandle } from '../components/map/TerraGlobe'
import {
  buildProofCardModel,
  downloadBlob,
  proofCardBlob,
  proofCardFilename,
} from '../lib/proofSnapshot'
import { startCanvasRecording, type DemoRecorderHandle } from '../lib/demoRecorder'
import {
  AnimatedNumber,
  Field,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
  Segmented,
  SelectControl,
} from '../components/ui/DesignKit'

// Demo scenario player (B5/B6 frontend) — renders a deterministic scenario
// from the local seeded engine as an animated protocol timeline. Every payload
// is DEMO STATE and is labelled as such; it is never presented as chain state.

const FALLBACK: DemoScenarioInfo[] = [
  { name: 'parcel-registration', description: 'parcel → ownership right → spatial asset → geometry v0', method: 'POST', path: '/demo/scenarios/parcel-registration' },
  { name: 'verification', description: 'claim → evidence → observation → task → routing → quorum → verified', method: 'POST', path: '/demo/scenarios/verification' },
  { name: 'cross-border', description: 'jurisdictions → identity binding → membership → cross-border verification', method: 'POST', path: '/demo/scenarios/cross-border' },
  { name: 'dispute', description: 'dispute → freeze → adjudication → judgment → execution', method: 'POST', path: '/demo/scenarios/dispute' },
  { name: 'validator-routing', description: 'requirement → eligibility gates → deterministic winner + random gate', method: 'POST', path: '/demo/scenarios/validator-routing' },
  { name: 'spatial-update', description: 'canonical v1 → new observation → candidate → quorum → v2 appended', method: 'POST', path: '/demo/scenarios/spatial-update' },
  { name: 'fraud-review', description: 'fraud report → committee → votes → finalize → restriction', method: 'POST', path: '/demo/scenarios/fraud-review' },
  { name: 'recovery', description: 'heartbeats → validator offline → quorum check → injection → restored', method: 'POST', path: '/demo/scenarios/recovery' },
  { name: 'field-observation', description: 'external AR field client observation → evidence → hash → manifest → quorum → immutable record', method: 'POST', path: '/demo/scenarios/field-observation' },
]

const SCENARIO_ICON: Record<string, LucideIcon> = {
  'parcel-registration': MapPin,
  verification: ShieldCheck,
  'cross-border': Globe2,
  dispute: Scale,
  'validator-routing': Route,
  'spatial-update': Layers3,
  'fraud-review': ShieldAlert,
  recovery: LifeBuoy,
  'field-observation': Camera,
}

const ENVELOPE_KEYS = new Set([
  'demo',
  'deterministic',
  'scenario',
  'seed',
  'note',
  'program',
  'events',
  'result',
  'source',
])

type DetState = 'idle' | 'checking' | 'same' | 'diff' | 'error'
type ScenarioSource = 'local'
type PolygonGeometry = { type: string; coordinates: number[][][] }

function titleCase(value: string) {
  return value.replaceAll('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function parcelRing(parcel: OffChainParcel | null): LonLat[] {
  const geometry = parseGeoJSON<PolygonGeometry>(parcel?.geometry)
  if (!geometry || geometry.type !== 'Polygon' || !geometry.coordinates[0]) return []
  return geometry.coordinates[0].map(([lon, lat]) => [lon, lat] as LonLat)
}

function parcelFocus(parcel: OffChainParcel | null) {
  const ring = parcelRing(parcel)
  if (ring.length < 3) return null
  const [longitude, latitude] = polygonCentroid(ring)
  const footprintHeight = Math.sqrt(Math.max(1, parcel?.area_m2 ?? 400)) * 4
  return { longitude, latitude, height: Math.max(55, Math.min(180, footprintHeight)) }
}

export default function DemoPage() {
  const { t } = useLocale()
  const catalogue = useMemo<DemoScenarioInfo[]>(
    () =>
      FALLBACK.map((item) =>
        item.name === 'field-observation'
          ? { ...item, description: t('fieldObservationDesc'), badge: t('fieldObservationBadge') }
          : item,
      ),
    [t],
  )
  const [sel, setSel] = useState(
    () => new URLSearchParams(window.location.search).get('scenario') ?? 'verification',
  )
  const [seed, setSeed] = useState(
    () => new URLSearchParams(window.location.search).get('seed') ?? 'default',
  )
  const [data, setData] = useState<DemoScenarioResult | null>(null)
  const [phase, setPhase] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [det, setDet] = useState<DetState>('idle')
  const [scenarioSource, setScenarioSource] = useState<ScenarioSource | null>(null)
  const [speed, setSpeed] = useState<'1' | '2' | '4'>('2')
  const [runId, setRunId] = useState(0)
  const [selectedSceneParcelId, setSelectedSceneParcelId] = useState(DEMO_PARCELS[0].id)
  const [sceneView, setSceneView] = useState<'2d' | '3d'>('3d')
  const [sceneWebglError, setSceneWebglError] = useState<string | null>(null)
  const [view, setView] = useState<'events' | 'viz'>('viz')
  const tlRef = useRef<HTMLDivElement | null>(null)
  const snapshotRef = useRef<TerraGlobeHandle | null>(null)
  const recorderRef = useRef<DemoRecorderHandle | null>(null)
  const [recording, setRecording] = useState(false)
  const [exportNote, setExportNote] = useState<string | null>(null)

  const sceneParcels = DEMO_PARCELS
  const selectedSceneParcel =
    sceneParcels.find((parcel) => parcel.id === selectedSceneParcelId) ?? sceneParcels[0] ?? null
  const selectedScenario = catalogue.find((s) => s.name === sel)
  const dataScenario = catalogue.find((s) => s.name === data?.scenario)
  const selectedBadge = dataScenario?.badge ?? selectedScenario?.badge ?? null
  const sceneFocus = parcelFocus(selectedSceneParcel) ?? DEFAULT_FOCUS
  const includesValidatorReview = [
    'verification',
    'validator-routing',
    'spatial-update',
    'fraud-review',
    'recovery',
  ].includes(data?.scenario ?? '')

  const demoVerificationStates = useMemo(
    () => buildVerificationStatesMap(sceneParcels, (_parcel, index) => demoStateForIndex(index)),
    [sceneParcels],
  )

  const selectedSceneIndex = Math.max(
    0,
    sceneParcels.findIndex((parcel) => parcel.id === selectedSceneParcelId),
  )
  const selectedDemoSummary = useMemo(
    () => demoVerificationSummary(demoStateForIndex(selectedSceneIndex), { geometryVersion: 0 }),
    [selectedSceneIndex],
  )

  const events = useMemo(() => data?.events ?? [], [data])
  const last = events.length - 1
  const track = useMemo(() => buildStageTrack(events, phase), [events, phase])
  const validators = useMemo(
    () => (data ? validatorInfo(data) : { labels: [], present: false }),
    [data],
  )
  const spatial = spatialStateFor(track)
  const speedNumber = Number(speed)

  // Playback: reveal events using the payload's own deterministic timestamps.
  useEffect(() => {
    if (!playing || !data) return
    if (phase >= data.events.length - 1) {
      const stop = setTimeout(() => setPlaying(false), 0)
      return () => clearTimeout(stop)
    }
    const prev = data.events[Math.max(phase, 0)].t_offset_ms
    const next = data.events[phase + 1].t_offset_ms
    const delay = Math.min(Math.max((next - prev) / speedNumber, 140), 1400)
    const id = setTimeout(() => setPhase((p) => p + 1), delay)
    return () => clearTimeout(id)
  }, [playing, phase, data, speedNumber])

  // Permalink sync: /demo?scenario=&seed=&stage=N always reproduces this frame.
  useEffect(() => {
    if (!data) return
    const url = demoPermalink(window.location.origin, import.meta.env.BASE_URL, {
      scenario: data.scenario,
      seed: data.seed,
      stage: Math.max(0, phase),
    })
    try {
      window.history.replaceState(null, '', url)
    } catch {
      // ignore sandboxed history
    }
  }, [data, phase])

  // Keep the newest revealed event in view.
  useEffect(() => {
    const el = tlRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [phase])

  // Feed (B4): stream each revealed event into the global activity feed.
  useEffect(() => {
    if (!data || phase < 0) return
    const e = data.events[phase]
    useActivityStore.getState().push({
      id: `${data.scenario}:${data.seed}:${runId}:${e.seq}`,
      at: Date.now(),
      kind: e.kind.toLowerCase(),
      summary: e.detail,
      source: 'demo',
      link: `/demo?scenario=${data.scenario}&seed=${encodeURIComponent(data.seed)}`,
    })
  }, [phase, data, runId])

  const run = useCallback(
    async (name?: string, sd?: string, stage?: number) => {
      const scenario = name ?? sel
      const seedVal = (sd ?? seed) || undefined
      setBusy(true)
      setErr(null)
      setDet('idle')
      try {
        const result = buildLocalDemoScenario(scenario, seedVal ?? 'default')
        setData(result)
        setScenarioSource('local')
        const clampedStage =
          stage === undefined ? 0 : Math.max(0, Math.min(result.events.length - 1, stage))
        setPhase(clampedStage)
        setRunId((n) => n + 1)
        setPlaying(result.events.length > 1)
      } catch (e) {
        setData(null)
        setPlaying(false)
        setScenarioSource(null)
        setErr(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [sel, seed],
  )

  // Start the walkthrough on arrival; query parameters select a specific replay.
  const autoRan = useRef(false)
  useEffect(() => {
    if (autoRan.current) return
    autoRan.current = true
    const parsed = parseDemoUrl(window.location.search)
    const name = parsed.scenario ?? 'verification'
    const sd = parsed.seed
    setTimeout(() => {
      void run(name, sd, parsed.stage)
    }, 0)
  }, [run])

  const checkDeterminism = async () => {
    setDet('checking')
    try {
      const a = buildLocalDemoScenario(sel, seed || 'default')
      const b = buildLocalDemoScenario(sel, seed || 'default')
      setDet(JSON.stringify(a) === JSON.stringify(b) ? 'same' : 'diff')
      setScenarioSource('local')
    } catch {
      setDet('error')
    }
  }

  const step = () => {
    setPlaying(false)
    setPhase((p) => Math.min(p + 1, last))
  }

  const restart = () => {
    setPlaying(false)
    setPhase(0)
  }

  const togglePlay = () => {
    if (!data) return
    if (phase >= last) setPhase(0)
    setPlaying((p) => !p)
  }

  const exportProofStill = useCallback(async (): Promise<boolean> => {
    if (!selectedSceneParcel) return false
    setExportNote('Capturing proof snapshot…')
    try {
      const frame = await (snapshotRef.current?.captureFrame() ?? Promise.resolve(null))
      const model = buildProofCardModel({
        parcelName: selectedSceneParcel.name,
        parcelId: selectedSceneParcel.id,
        state: selectedDemoSummary.state,
        quorum: `${selectedDemoSummary.attestationCount}/${selectedDemoSummary.requiredApprovals}`,
        evidenceCount: selectedDemoSummary.evidenceCount,
        geometryVersion: selectedDemoSummary.geometryVersion,
        accuracyClass: selectedDemoSummary.accuracyClass,
        network: 'Demo mode · local fixture',
        capturedAt: Math.floor(Date.now() / 1000),
        link: window.location.href,
      })
      const ring = parcelRing(selectedSceneParcel)
      const blob = await proofCardBlob(model, { frame, ring })
      downloadBlob(blob, proofCardFilename(selectedSceneParcel.id, model.capturedAt))
      setExportNote(frame ? 'Proof snapshot saved (live frame).' : 'Proof snapshot saved (vector fallback).')
      window.setTimeout(() => setExportNote(null), 3000)
      return true
    } catch (error) {
      setExportNote(error instanceof Error ? error.message : String(error))
      return false
    }
  }, [selectedDemoSummary, selectedSceneParcel])

  const toggleRecording = useCallback(async () => {
    if (!data) return
    if (recorderRef.current) {
      const recorder = recorderRef.current
      recorderRef.current = null
      setRecording(false)
      const blob = await recorder.stop()
      if (blob) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        downloadBlob(blob, `terra-demo-${data.scenario}-${stamp}.webm`)
        setExportNote('Demo clip saved.')
        window.setTimeout(() => setExportNote(null), 3000)
      } else {
        setExportNote('Recorder produced no data — saving a proof snapshot instead.')
        await exportProofStill()
      }
      return
    }
    const handle = startCanvasRecording(snapshotRef.current?.getCanvas() ?? null, {
      onError: (message) => setExportNote(`Recorder unavailable: ${message}`),
    })
    if (!handle) {
      setExportNote('MediaRecorder unavailable here — saving a proof snapshot instead.')
      await exportProofStill()
      return
    }
    recorderRef.current = handle
    setRecording(true)
    setExportNote('Recording demo canvas… press Stop recording to save.')
  }, [data, exportProofStill])

  useEffect(() => () => recorderRef.current?.cancel(), [])

  const entities = data
    ? Object.entries(data).filter(([k]) => !ENVELOPE_KEYS.has(k))
    : []

  const detLabel =
    det === 'same'
      ? { tone: 'ok' as const, text: t('detSame') }
      : det === 'diff'
        ? { tone: 'err' as const, text: t('detDiff') }
        : det === 'checking'
          ? { tone: 'info' as const, text: t('detChecking') }
          : det === 'error'
            ? { tone: 'err' as const, text: t('detError') }
            : null

  const currentKind = phase >= 0 ? events[phase]?.kind ?? '' : ''
  const decisionReady =
    currentKind.includes('QUORUM') ||
    currentKind.includes('VERIFIED') ||
    currentKind.includes('FINALIZED')
  const reveals = phase < 0 ? 0 : Math.min(phase + 1, events.length)
  const progress = events.length ? (reveals / events.length) * 100 : 0

  const reviewedUnits = useMemo(() => {
    if (!includesValidatorReview) return 0
    if (decisionReady) return 3
    let count = 0
    for (let i = 0; i <= phase && i < events.length; i += 1) {
      const kind = events[i]?.kind ?? ''
      if (/ATTEST|REVIEW/i.test(kind)) count += 1
      if (/OBSERV|EVIDENCE/i.test(kind)) count += 1
    }
    return Math.min(2, count)
  }, [decisionReady, events, includesValidatorReview, phase])

  const parcelOptions = sceneParcels.map((parcel) => ({
    value: parcel.id,
    label: parcel.name,
    hint: parcel.area_m2 ? `${Math.round(parcel.area_m2).toLocaleString()} m²` : undefined,
  }))

  return (
    <main className="nx-page dmx-page">
      <PageHead
        eyebrow="Learn · deterministic scenario player"
        title="Protocol scenario studio"
        icon={Activity}
        description={t('demoIntro')}
        badges={
          <>
            <Pill tone="warn" dot>{t('demoState')}</Pill>
            <Pill tone="info">{t('builtinCatalogue')}</Pill>
            <Pill tone="neutral">No wallet · no chain writes</Pill>
          </>
        }
        actions={
          <Link className="nx-btn nx-btn-secondary" to="/console">
            API console
          </Link>
        }
      />

      <ScoreStrip label="Demo score">
        <ScoreCard
          label="Scenario result"
          value={data ? data.result : 'Ready'}
          sub={data ? titleCase(data.scenario) : 'Choose a scenario and run it'}
          icon={CheckCircle2}
          tone={data ? 'ok' : 'neutral'}
          progress={data ? 100 : 0}
          delay={0}
        />
        <ScoreCard
          label="Timeline"
          value={
            <>
              <AnimatedNumber value={reveals} /> <span className="dmx-dim">/ {events.length || '—'}</span>
            </>
          }
          sub={phase >= 0 ? `${(events[phase]?.t_offset_ms ?? 0) / 1000}s · ${titleCase(currentKind)}` : 'Awaiting run'}
          icon={ListChecks}
          tone="info"
          progress={progress}
          delay={1}
        />
        <ScoreCard
          label="Validator reviews"
          value={
            includesValidatorReview ? (
              <><AnimatedNumber value={reviewedUnits} /> <span className="dmx-dim">/ 3</span></>
            ) : (
              'n/a'
            )
          }
          sub={includesValidatorReview ? 'Seeded replay · demo validators' : 'Scenario does not route to validators'}
          icon={ShieldCheck}
          tone={includesValidatorReview ? (decisionReady ? 'ok' : 'warn') : 'neutral'}
          progress={includesValidatorReview ? (reviewedUnits / 3) * 100 : 0}
          delay={2}
        />
        <ScoreCard
          label="Runtime"
          value={
            events.length ? (
              <><AnimatedNumber value={(events[last]?.t_offset_ms ?? 0) / 1000} decimals={2} suffix="s" /></>
            ) : (
              '—'
            )
          }
          sub={`seed ${data?.seed ?? (seed || 'default')} · local preview`}
          icon={Fingerprint}
          tone="neutral"
          delay={3}
        />
      </ScoreStrip>

      <div className="dmx-layout">
        <aside className="nx-panel dmx-sidebar" aria-label="Scenario library">
          <div className="nx-panel-head">
            <span className="nx-panel-title"><ListChecks size={14} /> Scenario library</span>
            <span className="nx-pill nx-pill-neutral">{catalogue.length}</span>
          </div>
          <div className="dmx-scenario-list">
            {catalogue.map((scenario, index) => {
              const Icon = SCENARIO_ICON[scenario.name] ?? Activity
              const selected = scenario.name === sel
              return (
                <button
                  key={scenario.name}
                  type="button"
                  className={`dmx-scenario${selected ? ' is-active' : ''}`}
                  onClick={() => {
                    setSel(scenario.name)
                    void run(scenario.name, seed)
                  }}
                  aria-pressed={selected}
                  style={{ animationDelay: `${index * 40}ms` }}
                >
                  <span className="dmx-scenario-ico"><Icon size={15} /></span>
                  <span className="dmx-scenario-copy">
                    <strong>{titleCase(scenario.name)}</strong>
                    <small>{scenario.description}</small>
                    {scenario.badge && <span className="dmx-scenario-badge">{scenario.badge}</span>}
                  </span>
                  <ChevronRight size={14} className="dmx-scenario-arrow" />
                </button>
              )
            })}
          </div>

          <div className="dmx-controls">
            <Field label={t('seedLabel')} hint="Same seed → byte-identical run">
              <input
                className="nx-input nx-input-mono"
                value={seed}
                spellCheck={false}
                onChange={(event) => setSeed(event.target.value)}
                aria-label={t('seedLabel')}
              />
            </Field>
            <div className="dmx-control-row">
              <button
                type="button"
                className="nx-btn nx-btn-primary dmx-run-btn"
                onClick={() => void run()}
                disabled={busy}
              >
                <Play size={14} /> {busy ? t('runningEllipsis') : t('runScenario')}
              </button>
              <button
                type="button"
                className="nx-btn nx-btn-secondary"
                onClick={checkDeterminism}
                disabled={busy || det === 'checking'}
                title="Run twice locally and compare payloads byte-for-byte"
              >
                <Fingerprint size={14} /> {t('verifyDeterminism')}
              </button>
            </div>
            {detLabel && (
              <Pill tone={detLabel.tone} dot pulse={det === 'checking'}>{detLabel.text}</Pill>
            )}
            <div className="dmx-speed">
              <span>Playback speed</span>
              <Segmented
                ariaLabel={t('speedLabel')}
                value={speed}
                onChange={setSpeed}
                options={[
                  { value: '1', label: '1×' },
                  { value: '2', label: '2×' },
                  { value: '4', label: '4×' },
                ]}
              />
            </div>
          </div>
        </aside>

        <div className="dmx-main">
          {err && (
            <div className="nx-alert nx-alert-err" role="alert">
              <AlertTriangle size={15} /> {err}
            </div>
          )}
          {exportNote && (
            <div className="nx-alert nx-alert-info" role="status">{exportNote}</div>
          )}

          {data ? (
            <>
              <section className="nx-panel dmx-resultbar">
                <div className="dmx-result-main">
                  <span className="dmx-result-title">
                    <CheckCircle2 size={15} /> {titleCase(data.scenario)}
                  </span>
                  <div className="dmx-result-badges">
                    <Pill tone="ok">{data.result}</Pill>
                    <Pill tone="warn">{scenarioSource === 'local' ? 'LOCAL PREVIEW' : 'SEEDED'}</Pill>
                    {selectedBadge && <Pill tone="info">{selectedBadge}</Pill>}
                  </div>
                  <span className="dmx-result-meta">
                    seed <code>{data.seed}</code> · {events.length} events ·{' '}
                    {Math.round(events[last]?.t_offset_ms ?? 0)} ms
                  </span>
                </div>
                <div className="dmx-playback">
                  <button
                    type="button"
                    className="nx-btn nx-btn-primary nx-btn-sm"
                    onClick={togglePlay}
                    disabled={events.length < 2}
                  >
                    {playing ? <Pause size={13} /> : <Play size={13} />}
                    {playing ? t('pauseWord') : phase >= last ? t('replayWord') : t('playWord')}
                  </button>
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm"
                    onClick={step}
                    disabled={playing || phase >= last}
                  >
                    <ChevronRight size={13} /> {t('stepWord')}
                  </button>
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm"
                    onClick={restart}
                    disabled={phase <= 0 && !playing}
                  >
                    <RotateCcw size={13} /> {t('restartWord')}
                  </button>
                  <span className="dmx-playback-sep" />
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm"
                    onClick={() => void exportProofStill()}
                    title="Capture a proof-snapshot PNG of the current frame"
                  >
                    <Download size={13} /> Proof snapshot
                  </button>
                  <button
                    type="button"
                    className={`nx-btn nx-btn-sm ${recording ? 'nx-btn-primary' : 'nx-btn-secondary'}`}
                    onClick={() => void toggleRecording()}
                    aria-pressed={recording}
                    title="Record the demo canvas (falls back to proof snapshot)"
                  >
                    <Video size={13} /> {recording ? 'Stop recording' : 'Record demo'}
                  </button>
                </div>
              </section>

              <section className="dmx-spatial" aria-label={t('spatialReplayAria')}>
                <div className="nx-panel dmx-scene">
                  <div className="nx-panel-head">
                    <span className="nx-panel-title"><MapIcon size={14} /> {t('parcelContext')}</span>
                    <div className="dmx-scene-actions">
                      <SelectControl
                        ariaLabel={t('chooseSceneParcel')}
                        value={selectedSceneParcelId}
                        onChange={setSelectedSceneParcelId}
                        options={parcelOptions}
                      />
                      <Segmented
                        ariaLabel={t('parcelMapView')}
                        value={sceneView}
                        onChange={(next) => setSceneView(next)}
                        options={[
                          { value: '2d', label: <><MapIcon size={12} /> 2D</> },
                          {
                            value: '3d',
                            label: <><Box size={12} /> 3D</>,
                            title: sceneWebglError ? t('view3dRequiresWebgl') : t('view3dGlobe'),
                          },
                        ]}
                      />
                    </div>
                  </div>
                  <NarrationBar track={track} events={events} phase={phase} variant="scene" />
                  <div className={`dmx-scene-map st-${spatial.stage ?? 'idle'}`}>
                    <AtlasMap
                      offChainParcels={sceneParcels}
                      roads={[]}
                      pois={[]}
                      buildings={[]}
                      plannedRoads={[]}
                      drawing={false}
                      drawKind="parcel"
                      drawVertices={[]}
                      onDrawVertexAdd={() => undefined}
                      onDrawFinish={() => undefined}
                      onParcelClick={setSelectedSceneParcelId}
                      onBuildingClick={() => undefined}
                      highlightParcelId={selectedSceneParcelId}
                      highlightBuildingId={null}
                      verificationStates={demoVerificationStates}
                      viewMode={sceneView}
                      focus={sceneFocus}
                      basemap="imagery"
                      demoMode
                      resizeKey={0}
                      graphicsTier="high"
                      autoTier
                      showLabels={sceneView === '3d'}
                      onCameraMoved={() => undefined}
                      onMapZoom={() => undefined}
                      onWebGLStatus={(error) => {
                        setSceneWebglError(error)
                        if (error) setSceneView('2d')
                      }}
                      onFps={() => undefined}
                      onTierCapped={() => undefined}
                      onTerrainStatus={() => undefined}
                      tilesetUrl={null}
                      runtimeNodes={[]}
                      coverCells={null}
                      fetchedNodeIds={[]}
                      fetchedAssets={new Map()}
                      onFetchComponent={() => undefined}
                      viewCommand={null}
                      snapshotRef={snapshotRef}
                    />
                    {phase >= 0 && spatial.stage && (
                      <span className={`dmx-state-pill st-${spatial.stage}`}>
                        <i aria-hidden="true" /> {t(spatial.labelKey)}
                      </span>
                    )}
                    <span className="dmx-scene-source sample">{t('sampleLot')}</span>
                    {sceneWebglError && (
                      <span className="dmx-scene-fallback">{t('threeDUnavailable')}</span>
                    )}
                  </div>
                  <div className="dmx-scene-foot">
                    <strong>{selectedSceneParcel?.name ?? t('parcelContext')}</strong>
                    <span>
                      {selectedSceneParcel?.area_m2
                        ? `${(selectedSceneParcel.area_m2 / 10_000).toFixed(2)} ha`
                        : t('areaNotRecorded')}
                    </span>
                    <span className="dmx-scene-foot-verif">
                      demo state: {selectedDemoSummary.state} · {selectedDemoSummary.accuracyClass}
                    </span>
                  </div>
                </div>

                <aside className="nx-panel dmx-review">
                  <div className="nx-panel-head">
                    <span className="nx-panel-title">
                      <ShieldCheck size={14} />{' '}
                      {includesValidatorReview ? t('validatorReplay') : t('protocolReplay')}
                    </span>
                    <span className="dmx-sim">{t('simulated')}</span>
                  </div>
                  <div className="dmx-review-summary">
                    <span className={`dmx-review-dot${phase >= 0 ? ' is-running' : ''}`} />
                    <div>
                      <strong>
                        {phase < 0 ? t('awaitingScenario') : titleCase(currentKind)}
                      </strong>
                      <small>
                        {phase < 0 ? t('startPlayback') : events[phase]?.detail}
                      </small>
                    </div>
                  </div>
                  {includesValidatorReview ? (
                    <>
                      <div className="dmx-reviewers">
                        {(['reviewerOne', 'reviewerTwo', 'reviewerThree'] as const).map(
                          (reviewerKey, index) => {
                            const hasReviewStarted = phase >= 0 && phase >= index + 1
                            const selectedWinner =
                              data.scenario === 'validator-routing' && currentKind === 'WINNER_SELECTED'
                            const isNotSelected = selectedWinner && index > 0
                            const settled =
                              decisionReady || (selectedWinner && index === 0)
                            return (
                              <div className="dmx-reviewer" key={reviewerKey}>
                                <span
                                  className={`dmx-review-avatar${
                                    settled ? ' is-approved' : hasReviewStarted ? ' is-checking' : ''
                                  }`}
                                >
                                  {String(index + 1).padStart(2, '0')}
                                </span>
                                <span className="dmx-reviewer-copy">
                                  <strong>{t(reviewerKey)}</strong>
                                  <small>
                                    {decisionReady
                                      ? t('reviewRecorded')
                                      : selectedWinner && index === 0
                                        ? t('seededWinner')
                                        : isNotSelected
                                          ? t('notSelected')
                                          : hasReviewStarted
                                            ? t('checkingGates')
                                            : t('inQueue')}
                                  </small>
                                </span>
                                <i className={settled ? 'is-approved' : hasReviewStarted ? 'is-checking' : ''} />
                              </div>
                            )
                          },
                        )}
                      </div>
                      <div className="dmx-review-foot">
                        <Fingerprint size={13} /> {t('seededReplay')}
                      </div>
                    </>
                  ) : (
                    <div className="dmx-review-empty">{t('noVotes')}</div>
                  )}
                  <ActivityFeed pollMs={5000} />
                </aside>
              </section>

              <section className="dmx-lower">
                <div className="nx-panel dmx-protocol">
                  <div className="nx-panel-head">
                    <span className="nx-panel-title">
                      {view === 'events' ? (
                        <>{t('eventTimeline')} <span className="dmx-dim">{t('deterministicOffsets')}</span></>
                      ) : (
                        <>{t('protocolVizHeading')} <span className="dmx-dim">{t('sameEventStream')}</span></>
                      )}
                    </span>
                    <div className="dmx-protocol-tools">
                      <Segmented
                        ariaLabel={t('timelineViewMode')}
                        value={view}
                        onChange={setView}
                        options={[
                          { value: 'events', label: t('eventsWord') },
                          { value: 'viz', label: t('visualizationWord') },
                        ]}
                      />
                    </div>
                    <span className="dmx-progress" aria-hidden="true">
                      <i style={{ width: `${progress}%` }} />
                    </span>
                  </div>
                  {view === 'events' && (
                    <NarrationBar track={track} events={events} phase={phase} />
                  )}
                  {view === 'events' ? (
                    <div className="dmx-timeline" ref={tlRef}>
                      {events.map((event, index) =>
                        index <= phase ? (
                          <article
                            key={event.seq}
                            className={`dmx-event${index === phase ? ' is-current' : ''}`}
                          >
                            <span className="dmx-event-seq">{event.seq}</span>
                            <div className="dmx-event-copy">
                              <div className="dmx-event-kind">
                                {titleCase(event.kind)}
                                <span className={`dmx-stage st-${track.stages[index]}`}>
                                  {t(STAGE_DEFS[track.stages[index]].labelKey)}
                                </span>
                              </div>
                              <p>{event.detail}</p>
                              <div className="dmx-event-meta nx-mono">
                                t+{(event.t_offset_ms / 1000).toFixed(2)}s · {event.ref.slice(0, 18)}…
                              </div>
                            </div>
                          </article>
                        ) : null,
                      )}
                      {phase < 0 && <p className="nx-muted">{t('pressRun')}</p>}
                    </div>
                  ) : (
                    <div className="dmx-viz-wrap">
                      <ProtocolViz
                        track={track}
                        events={events}
                        phase={phase}
                        validators={validators}
                        spatial={spatial}
                      />
                    </div>
                  )}
                </div>

                {view === 'events' && (
                  <div className="nx-panel dmx-entities">
                    <div className="nx-panel-head">
                      <span className="nx-panel-title">{t('scenarioEntities')}</span>
                      <span className="nx-pill nx-pill-neutral">{entities.length}</span>
                    </div>
                    <div className="dmx-entity-list">
                      {entities.map(([key, value]) => (
                        <div className="dmx-entity" key={key}>
                          <span className="dmx-entity-key">{key.replaceAll('_', ' ')}</span>
                          {typeof value === 'string' ? (
                            <code className="dmx-entity-value">{value}</code>
                          ) : (
                            <pre className="dmx-entity-pre">{JSON.stringify(value, null, 2)}</pre>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="dmx-note nx-mono">{data.note}</div>
                  </div>
                )}
              </section>
            </>
          ) : (
            !err && (
              <div className="nx-panel nx-panel-body dmx-empty">
                <Play size={20} />
                <strong>{t('walkthroughA')}{t('runScenario')}{t('walkthroughB')}</strong>
              </div>
            )
          )}
        </div>
      </div>
    </main>
  )
}
