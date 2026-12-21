import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Compass,
  Film,
  History,
  Layers,
  Map as MapIcon,
  MapPin,
  Play,
  Plus,
  Route,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { listStories, createStory, deleteStory } from '../story/api'
import { demoHistory, demoJourney, demoRoadJourney } from '../story/demo'
import { buildRoadRoute, parseRoadSegments, snapToRoadNetwork } from '../story/roads'
import { api, type RoadRow } from '../lib/api'
import { DEMO_ROADS } from '../lib/demoData'
import { buildTrackFromStops, bearingDeg, suggestLegSeconds, haversineM } from '../story/timeline'
import type { NavigationPath, StoryDefinition, StoryRow, StoryStop } from '../story/types'
import { useAppStore } from '../store/appStore'
import {
  AnimatedNumber,
  Field,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
} from '../components/ui/DesignKit'

const TYPE_ICONS = { journey: Film, history: History, discovery: Compass } as const

/** Preset creator points on (and near) the bundled road network. */
const PRESET_POINTS: Array<{ label: string; lon: number; lat: number }> = [
  { label: 'RN1 west', lon: 11.478, lat: 3.836 },
  { label: 'RN1 junction', lon: 11.495, lat: 3.844 },
  { label: 'RN1 east', lon: 11.522, lat: 3.857 },
  { label: 'Ekoa Link', lon: 11.517, lat: 3.851 },
]

function StoryPreview({ type, compact = false }: { type: 'journey' | 'history' | 'discovery'; compact?: boolean }) {
  if (type === 'history') {
    return (
      <svg className={`storx-preview-svg storx-preview-history${compact ? ' is-compact' : ''}`} viewBox="0 0 260 120" aria-hidden="true">
        <g className="storx-grid">
          <path d="M0 30H260M0 60H260M0 90H260M50 0V120M130 0V120M210 0V120" />
        </g>
        {[0, 1, 2].map((layer) => (
          <g key={layer} className={`storx-layer layer-${layer}`} style={{ animationDelay: `${layer * 0.5}s` }}>
            <path
              d={`M${92 + layer * 8} ${84 - layer * 18} L${150 + layer * 6} ${62 - layer * 18} L${182 - layer * 4} ${78 - layer * 18} L${132 - layer * 6} ${98 - layer * 18} Z`}
              fill={`rgba(79,70,229,${0.16 + layer * 0.11})`}
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </g>
        ))}
        <circle cx="136" cy="80" r="3.2" className="storx-pulse-dot" />
      </svg>
    )
  }
  if (type === 'discovery') {
    return (
      <svg className={`storx-preview-svg storx-preview-discovery${compact ? ' is-compact' : ''}`} viewBox="0 0 260 120" aria-hidden="true">
        <circle cx="130" cy="60" r="46" className="storx-orbit-ring" />
        <circle cx="130" cy="60" r="30" className="storx-orbit-ring thin" />
        <g className="storx-orbit-spin">
          <circle cx="130" cy="14" r="4" className="storx-orbit-dot" />
          <circle cx="176" cy="60" r="3" className="storx-orbit-dot alt" />
        </g>
        <path d="M82 78 C104 58, 122 92, 146 66 S174 42, 188 48" className="storx-route-line" />
        <circle cx="82" cy="78" r="3.4" className="storx-pulse-dot" />
        <circle cx="188" cy="48" r="3.4" className="storx-pulse-dot delay" />
      </svg>
    )
  }
  return (
    <svg className={`storx-preview-svg storx-preview-journey${compact ? ' is-compact' : ''}`} viewBox="0 0 260 120" aria-hidden="true">
      <path d="M18 88 C54 70, 66 100, 104 76 S150 48, 176 64 S214 46, 242 34" className="storx-road-base" />
      <path d="M18 88 C54 70, 66 100, 104 76 S150 48, 176 64 S214 46, 242 34" className="storx-route-line" />
      <g className="storx-stops">
        <circle cx="18" cy="88" r="4.5" />
        <circle cx="104" cy="76" r="3.6" />
        <circle cx="176" cy="64" r="3.6" />
        <circle cx="242" cy="34" r="4.5" />
      </g>
      <g className="storx-marker-float">
        <circle cx="176" cy="64" r="8" className="storx-marker-halo" />
      </g>
    </svg>
  )
}

export default function StoriesPage() {
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const [rows, setRows] = useState<StoryRow[]>([])
  const [apiError, setApiError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [picked, setPicked] = useState<number[]>([0, 1])
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [roads, setRoads] = useState<RoadRow[]>([])

  const demos = useMemo<StoryDefinition[]>(
    () => [demoRoadJourney(), demoJourney(), demoHistory()],
    [],
  )
  const totalStops = demos.reduce((sum, story) => sum + story.stops.length, 0)
  const totalDuration = demos.reduce((sum, story) => sum + story.duration_s, 0)

  const refresh = useCallback(() => {
    if (demoMode) {
      queueMicrotask(() => {
        setRows([])
        setApiError(null)
      })
      return
    }
    listStories()
      .then((result) => {
        setRows(result)
        setApiError(null)
      })
      .catch((e: unknown) => setApiError(e instanceof Error ? e.message : String(e)))
  }, [demoMode])

  useEffect(refresh, [refresh])

  useEffect(() => {
    if (demoMode) {
      queueMicrotask(() => setRoads(DEMO_ROADS))
      return
    }
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) setRoads([])
    })
    api
      .roads()
      .then((result) => {
        if (!cancelled) setRoads(result)
      })
      .catch(() => {
        if (!cancelled) setRoads([])
      })
    return () => {
      cancelled = true
    }
  }, [demoMode])

  const togglePoint = (index: number) => {
    setPicked((current) =>
      current.includes(index)
        ? current.filter((x) => x !== index)
        : [...current, index].sort((a, b) => a - b),
    )
  }

  const saveJourney = async () => {
    if (picked.length < 2) return
    setSaving(true)
    setNotice(null)
    try {
      const segments = parseRoadSegments(roads)
      const ordered = picked.map((index) => {
        const point = PRESET_POINTS[index]
        const snapped = snapToRoadNetwork(segments, [point.lon, point.lat])
        if (snapped && snapped.distanceM <= 250) {
          return { label: point.label, lon: snapped.lon, lat: snapped.lat }
        }
        return { label: point.label, lon: point.lon, lat: point.lat }
      })
      let clock = 0
      const stops: StoryStop[] = ordered.map((point, index) => {
        const kind = index === 0 ? 'start' : index === ordered.length - 1 ? 'arrival' : 'waypoint'
        if (index > 0) {
          const previous = ordered[index - 1]
          clock += suggestLegSeconds([previous.lon, previous.lat], [point.lon, point.lat])
        }
        return {
          id: `stop-${index}`,
          label: point.label,
          kind,
          time_s: Number(clock.toFixed(1)),
          lon: point.lon,
          lat: point.lat,
          height_m: 450,
          heading_deg:
            index < ordered.length - 1
              ? bearingDeg([point.lon, point.lat], [ordered[index + 1].lon, ordered[index + 1].lat])
              : undefined,
          pitch_deg: -30,
        }
      })
      const duration = Math.max(clock + 3, 8)
      const id = `story-${Date.now().toString(36)}`
      const routes: NavigationPath[] = ordered.slice(1).map((point, index) => {
        const previous = ordered[index]
        const from: [number, number] = [previous.lon, previous.lat]
        const to: [number, number] = [point.lon, point.lat]
        return (
          buildRoadRoute(roads, from, to, `leg-${index}`, { segments }) ?? {
            id: `leg-${index}`,
            method: 'great-circle' as const,
            coordinates: [from, to],
            length_m: haversineM(from, to),
            label: 'Illustrative transition (aerial)',
          }
        )
      })
      const definition: StoryDefinition = {
        schema_version: 1,
        id,
        story_type: 'journey',
        title: title.trim() || 'Untitled journey',
        stops,
        camera_track: buildTrackFromStops(stops),
        routes,
        captions: [],
        duration_s: Number(duration.toFixed(1)),
      }
      await createStory(definition)
      setTitle('')
      setNotice('Story saved. Open it from the saved stories list to replay or share it.')
      refresh()
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (id: string) => {
    try {
      await deleteStory(id)
      refresh()
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e))
    }
  }

  const selectedPoints = picked.map((index) => PRESET_POINTS[index]).filter(Boolean)

  return (
    <main className="nx-page storx-page">
      <PageHead
        eyebrow="Learn · spatial stories"
        title="Spatial stories"
        icon={Sparkles}
        description="Replay deterministic camera stories over mapped roads and parcel history, then share them as a reproducible link. Demo stories run fully offline; saved stories live on the API."
        badges={
          <>
            <Pill tone={demoMode ? 'warn' : 'ok'} dot>{demoMode ? 'Offline demo library' : 'Live story library'}</Pill>
            <Pill tone="info">RFC-014 story engine</Pill>
          </>
        }
        actions={
          <>
            <Link className="nx-btn nx-btn-secondary" to="/demo">
              <Play size={14} /> Scenario demos
            </Link>
            {!demoMode && (
              <button type="button" className="nx-btn nx-btn-primary" onClick={() => setDataMode('demo')}>
                <Sparkles size={14} /> View demo stories
              </button>
            )}
          </>
        }
      />

      <ScoreStrip label="Story library score">
        <ScoreCard
          label="Demo stories"
          value={<AnimatedNumber value={demos.length} />}
          sub="Bundled, offline, replayable"
          icon={Film}
          tone="info"
          delay={0}
        />
        <ScoreCard
          label="Story stops"
          value={<AnimatedNumber value={totalStops} />}
          sub="Camera keyframes across the demo library"
          icon={MapPin}
          tone="accent"
          delay={1}
        />
        <ScoreCard
          label="Runtime"
          value={<><AnimatedNumber value={totalDuration} /> <span className="dmx-dim">s</span></>}
          sub="Total replay duration"
          icon={Clock}
          tone="neutral"
          delay={2}
        />
        <ScoreCard
          label="Saved stories"
          value={demoMode ? '—' : <AnimatedNumber value={rows.length} />}
          sub={demoMode ? 'Switch to Live data to save' : 'Stored on the API'}
          icon={Layers}
          tone={demoMode ? 'neutral' : rows.length ? 'ok' : 'neutral'}
          delay={3}
        />
      </ScoreStrip>

      <section className="storx-section" aria-labelledby="storx-demo-title">
        <div className="storx-section-head">
          <div>
            <span className="nx-eyebrow">Story library</span>
            <h2 id="storx-demo-title">Demo stories — ready to play</h2>
          </div>
          <span className="storx-hint"><Play size={12} /> Click any card to replay the story and share the exact moment</span>
        </div>
        <div className="storx-card-grid">
          {demos.map((story, index) => {
            const Icon = TYPE_ICONS[story.story_type] ?? Film
            return (
              <Link
                key={story.id}
                to={`/story/${story.id}`}
                className={`storx-card storx-card-${story.story_type}`}
                style={{ animationDelay: `${index * 80}ms` }}
              >
                <div className="storx-card-art">
                  <StoryPreview type={story.story_type} />
                  <span className="storx-card-type"><Icon size={12} /> {story.story_type}</span>
                  <span className="storx-card-play"><Play size={15} /></span>
                </div>
                <div className="storx-card-body">
                  <h3>{story.title}</h3>
                  {story.description && <p>{story.description}</p>}
                  <div className="storx-card-meta">
                    <span><MapPin size={11} /> {story.stops.length} stops</span>
                    <span><Clock size={11} /> {story.duration_s.toFixed(0)}s</span>
                    {story.routes.length > 0 && (
                      <span><Route size={11} /> {story.routes.length} leg{story.routes.length > 1 ? 's' : ''}</span>
                    )}
                  </div>
                  <span className="storx-card-cta">Replay story <ArrowRight size={13} /></span>
                </div>
              </Link>
            )
          })}
        </div>
      </section>

      {demoMode ? (
        <section className="storx-live-cta">
          <div>
            <span className="nx-eyebrow"><Sparkles size={13} /> Creator</span>
            <h2>Build your own story from mapped stops</h2>
            <p>
              Switch to Live data to save a journey on the API and share it with <span className="nx-mono">/story/:id?time=</span>{' '}
              links.
            </p>
          </div>
          <button type="button" className="nx-btn nx-btn-primary" onClick={() => setDataMode('live')}>
            Switch to Live data
          </button>
        </section>
      ) : (
        <div className="storx-live-grid">
          <section className="nx-panel storx-saved">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Layers size={14} /> Saved stories</span>
              <span className="nx-pill nx-pill-neutral">{rows.length}</span>
            </div>
            <div className="nx-panel-body">
              {apiError && (
                <div className="nx-alert nx-alert-warn" role="status">
                  Story API offline: {apiError}
                </div>
              )}
              {rows.length === 0 && !apiError && (
                <div className="nx-empty">
                  <Film size={20} />
                  No saved stories yet. Create one below from the mapped preset stops.
                </div>
              )}
              <div className="storx-saved-list">
                {rows.map((row, index) => {
                  const Icon = TYPE_ICONS[row.story_type] ?? Film
                  return (
                    <article key={row.id} className="storx-saved-row" style={{ animationDelay: `${index * 55}ms` }}>
                      <span className="storx-saved-icon"><Icon size={15} /></span>
                      <div className="storx-saved-copy">
                        <Link to={`/story/${row.id}`}>{row.title}</Link>
                        <small>
                          {row.story_type} · {row.stop_count} stops · {row.duration_s.toFixed(0)}s
                          {row.description ? ` · ${row.description}` : ''}
                        </small>
                      </div>
                      <Link className="nx-btn nx-btn-secondary nx-btn-sm" to={`/story/${row.id}`}>
                        Open <ArrowUpRight size={12} />
                      </Link>
                      <button
                        type="button"
                        className="nx-icon-btn"
                        onClick={() => void remove(row.id)}
                        title="Delete story"
                        aria-label={`Delete ${row.title}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </article>
                  )
                })}
              </div>
            </div>
          </section>

          <section className="nx-panel storx-creator">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Plus size={14} /> Create a journey story</span>
              <Pill tone="info">camera track + road routing</Pill>
            </div>
            <div className="nx-panel-body offx-form">
              <Field label="Story title">
                <input
                  className="nx-input"
                  placeholder="Example: RN1 morning courier route"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={200}
                />
              </Field>
              <Field label="Pick stops in order" hint="Tap at least two preset stops on the mapped network.">
                <div className="storx-point-grid">
                  {PRESET_POINTS.map((point, index) => {
                    const active = picked.includes(index)
                    return (
                      <button
                        key={point.label}
                        type="button"
                        className={`storx-point${active ? ' is-active' : ''}`}
                        onClick={() => togglePoint(index)}
                        aria-pressed={active}
                      >
                        <span className="storx-point-mark">{active ? picked.indexOf(index) + 1 : <MapPin size={12} />}</span>
                        <span>
                          <strong>{point.label}</strong>
                          <small>{point.lon.toFixed(3)}, {point.lat.toFixed(3)}</small>
                        </span>
                        {active && <CheckCircle2 size={14} />}
                      </button>
                    )
                  })}
                </div>
              </Field>
              <div className="storx-route-preview">
                <div className="storx-route-preview-head">
                  <span><Route size={13} /> Route preview</span>
                  <small>{picked.length} stop(s) · {roads.length} mapped road(s)</small>
                </div>
                <div className="storx-route-chain">
                  {selectedPoints.length === 0 ? (
                    <span className="nx-muted">Select stops to see the order here.</span>
                  ) : (
                    selectedPoints.map((point, index) => (
                      <span key={point.label} className="storx-route-chip">
                        <b>{index + 1}</b> {point.label}
                        {index < selectedPoints.length - 1 && <ArrowRight size={12} />}
                      </span>
                    ))
                  )}
                </div>
              </div>
              <div className="offx-actions">
                <button
                  type="button"
                  className="nx-btn nx-btn-primary"
                  onClick={() => void saveJourney()}
                  disabled={saving || picked.length < 2}
                >
                  <Plus size={14} /> {saving ? 'Saving…' : 'Save journey story'}
                </button>
                <span className="nx-panel-note">Each leg is routed on mapped roads or labelled as an illustrative aerial transition.</span>
              </div>
              {notice && (
                <div className={`nx-alert ${notice.startsWith('Story saved') ? 'nx-alert-ok' : 'nx-alert-warn'}`} role="status">
                  {notice}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <footer className="storx-foot">
        <MapIcon size={13} />
        <p>
          Stories replay a deterministic camera track — not a live GPS feed. A shared link reproduces the same stops
          and timing on any device; the geometry/verification state shown at each stop is a read-only snapshot.
        </p>
      </footer>
    </main>
  )
}
