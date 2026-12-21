// 4D geometry-version timeline slider.
//
// The slider snaps ONLY to anchored GeometryVersion entries supplied by the
// caller (append-only chain records). There is no interpolation between
// versions and no synthesised geometry: every stop is an exact anchor.
import { ChevronLeft, ChevronRight, Clock, X } from 'lucide-react'
import { VERIFICATION_STATE_COLORS } from '../../lib/api'
import {
  anchoredAtLabel,
  snapTimelineIndex,
  type TimelineStop,
} from '../../lib/timeline4d'

export interface Timeline4DProps {
  stops: TimelineStop[]
  /** Current slider stop index (snapped to an anchored stop). */
  value: number
  onChange: (index: number) => void
  /** Leave the timeline overlay and return to live current geometry. */
  onExit?: () => void
  /** Demo fixtures are labelled so they never read as chain state. */
  demo?: boolean
  className?: string
}

export default function Timeline4D({
  stops,
  value,
  onChange,
  onExit,
  demo = false,
  className = '',
}: Timeline4DProps) {
  if (stops.length === 0) return null
  const index = snapTimelineIndex(stops.length, value)
  const stop = stops[Math.max(0, index)]
  if (!stop) return null
  const style = VERIFICATION_STATE_COLORS[stop.state]
  const lastVersion = stops[stops.length - 1]?.version ?? stop.version

  const setIndex = (next: number) => onChange(snapTimelineIndex(stops.length, next))

  return (
    <div
      className={`timeline4d ${className}`.trim()}
      role="group"
      aria-label="4D anchored geometry-version timeline"
      style={{ ['--tl-accent' as string]: style.outline }}
    >
      <div className="timeline4d-head">
        <span className="timeline4d-title">
          <Clock size={13} /> 4D · anchored versions only
        </span>
        {demo && <span className="timeline4d-demo">demo fixture</span>}
        {onExit && (
          <button
            type="button"
            className="timeline4d-exit"
            onClick={onExit}
            aria-label="Exit 4D timeline overlay"
            title="Return to current geometry"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="timeline4d-row">
        <button
          type="button"
          className="timeline4d-step"
          onClick={() => setIndex(index - 1)}
          disabled={index <= 0}
          aria-label="Previous anchored version"
        >
          <ChevronLeft size={14} />
        </button>
        <div className="timeline4d-track">
          <input
            className="timeline4d-range"
            type="range"
            min={0}
            max={Math.max(0, stops.length - 1)}
            step={1}
            value={index}
            disabled={stops.length < 2}
            aria-label="Anchored geometry version"
            aria-valuetext={`Version ${stop.version} of ${lastVersion}, ${style.label}, anchored ${anchoredAtLabel(stop.anchoredAt)}`}
            onChange={(event) => setIndex(Number(event.currentTarget.value))}
          />
          <div className="timeline4d-ticks" aria-hidden="true">
            {stops.map((s) => (
              <button
                key={s.version}
                type="button"
                tabIndex={-1}
                className={`timeline4d-tick${s.index === index ? ' on' : ''}`}
                style={{
                  left: `${stops.length > 1 ? (s.index / (stops.length - 1)) * 100 : 0}%`,
                  background: VERIFICATION_STATE_COLORS[s.state].fill,
                }}
                onClick={() => setIndex(s.index)}
                title={`v${s.version} · ${VERIFICATION_STATE_COLORS[s.state].label}`}
              />
            ))}
          </div>
        </div>
        <button
          type="button"
          className="timeline4d-step"
          onClick={() => setIndex(index + 1)}
          disabled={index >= stops.length - 1}
          aria-label="Next anchored version"
        >
          <ChevronRight size={14} />
        </button>
      </div>

      <div className="timeline4d-meta">
        <span className="timeline4d-version">v{stop.version}</span>
        <span
          className="timeline4d-state"
          style={{ color: style.outline, borderColor: style.outline }}
        >
          {style.label}
        </span>
        <span className="timeline4d-date">{anchoredAtLabel(stop.anchoredAt)}</span>
        {stop.record.provenance && (
          <span className="timeline4d-prov">{stop.record.provenance}</span>
        )}
        <span className="timeline4d-note">
          snaps to {stops.length} anchored {stops.length === 1 ? 'entry' : 'entries'} · no interpolation
        </span>
      </div>
    </div>
  )
}
