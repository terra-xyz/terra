import { useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  frameForMode,
  formatAngleDegrees,
  formatHeadingDegrees,
  formatNavigationSpeed,
  VIEW_PRESETS,
  NAVIGATION_MODES,
  type AxisId,
  type CameraSnapshot,
  type NavigationMode,
  type OrbitDirection,
  type PanDirection,
  type ViewPreset,
} from '../../lib/navigation'
import { useLocale } from '../../lib/locale'
import NavigationGizmo from './NavigationGizmo'

interface NavigationHudProps {
  getSnapshot: () => CameraSnapshot
  subscribe: (listener: () => void) => () => void
  mode: NavigationMode
  speed: number
  collapsible?: boolean
  hasObjectTarget?: boolean
  onModeChange: (mode: NavigationMode) => void
  onSpeedChange: (speed: number) => void
  onPreset: (preset: ViewPreset) => void
  onSetTargetCenter: () => void
  onSelectObjectTarget?: () => void
  onOrbitStart: (direction: OrbitDirection) => void
  onOrbitEnd: (direction: OrbitDirection) => void
  onMoveStart: (direction: PanDirection) => void
  onMoveEnd: (direction: PanDirection) => void
  onGizmoDragStart: () => void
  onGizmoDrag: (dx: number, dy: number) => void
  onGizmoDragEnd: () => void
  onAxisClick: (axis: AxisId, sign: 1 | -1) => void
}

function formatAltitude(height: number): string {
  if (!Number.isFinite(height)) return '—'
  const magnitude = Math.abs(height)
  const sign = height < 0 ? '-' : ''
  if (magnitude < 1) return `${sign}${(magnitude * 100).toFixed(2)} cm`
  if (magnitude < 1000) return `${sign}${magnitude.toFixed(magnitude < 10 ? 2 : 1)} m`
  return `${sign}${(magnitude / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} km`
}

function coordDigits(height: number): number {
  if (height < 1) return 7
  if (height < 10) return 6
  if (height < 100) return 5
  return 4
}

function HoldButton({
  className = '',
  title,
  ariaLabel,
  children,
  onStart,
  onEnd,
}: {
  className?: string
  title: string
  ariaLabel: string
  children: ReactNode
  onStart: () => void
  onEnd: () => void
}) {
  return (
    <button
      type="button"
      className={`nav-ctrl-btn ${className}`}
      title={title}
      aria-label={ariaLabel}
      onPointerDown={(event) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        onStart()
      }}
      onPointerUp={(event) => {
        event.stopPropagation()
        onEnd()
      }}
      onPointerCancel={() => onEnd()}
      onLostPointerCapture={() => onEnd()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          onStart()
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          onEnd()
        }
      }}
      onBlur={onEnd}
      onClick={(event) => {
        // Keyboard/assistive activation may emit click without pointer events;
        // a short pulse is already triggered by keydown/keyup, so avoid the
        // default button action (which could steal focus from the map).
        if (event.detail === 0) event.preventDefault()
      }}
    >
      {children}
    </button>
  )
}

export default function NavigationHud({
  getSnapshot,
  subscribe,
  mode,
  speed,
  collapsible = false,
  hasObjectTarget = false,
  onModeChange,
  onSpeedChange,
  onPreset,
  onSetTargetCenter,
  onSelectObjectTarget,
  onOrbitStart,
  onOrbitEnd,
  onMoveStart,
  onMoveEnd,
  onGizmoDragStart,
  onGizmoDrag,
  onGizmoDragEnd,
  onAxisClick,
}: NavigationHudProps) {
  const { t } = useLocale()
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const [collapsed, setCollapsed] = useState(false)

  const frame = frameForMode(mode)
  const digits = coordDigits(snapshot.height)
  const compact = collapsible && collapsed
  const activeModeLabel = t(
    NAVIGATION_MODES.find((entry) => entry.id === mode)?.labelKey ?? 'navOrbitMode',
  )

  return (
    <section
      className={`nav-hud${compact ? ' is-compact' : ''}`}
      aria-label={t('navAriaLabel')}
    >
      <div className="nav-hud-top">
        <NavigationGizmo
          axes={snapshot.gizmoAxes}
          frame={frame}
          onDragStart={onGizmoDragStart}
          onDrag={onGizmoDrag}
          onDragEnd={onGizmoDragEnd}
          onAxisClick={onAxisClick}
        />
        <div className="nav-hud-telemetry" aria-live="off">
          <div className="nav-readout-row">
            <span className="nav-readout-label">{t('navModeLabel')}</span>
            <span className="nav-readout-value nav-mode-value">{activeModeLabel}</span>
            <span className="nav-frame-chip" title={t('navFrameHint')}>
              {frame}
            </span>
          </div>
          <div className="nav-readout-row">
            <span className="nav-readout-label">{t('navAltitudeLabel')}</span>
            <span className="nav-readout-value">{formatAltitude(snapshot.height)}</span>
          </div>
          <div className="nav-readout-row">
            <span className="nav-readout-label">{t('navCoordsLabel')}</span>
            <span className="nav-readout-value nav-coords">
              {snapshot.latitude.toFixed(digits)}°, {snapshot.longitude.toFixed(digits)}°
            </span>
          </div>
          <div className="nav-readout-row nav-readout-triple">
            <span title={t('navHeadingLabel')}>
              <small>H</small> {formatHeadingDegrees(snapshot.heading)}
            </span>
            <span title={t('navPitchLabel')}>
              <small>P</small> {formatAngleDegrees(snapshot.pitch, 0)}
            </span>
            <span title={t('navRollLabel')}>
              <small>R</small> {formatAngleDegrees(snapshot.roll, 0)}
            </span>
          </div>
          <div className="nav-readout-row">
            <span className="nav-readout-label">{t('navSpeedLabel')}</span>
            <span className="nav-readout-value nav-speed-value">
              {formatNavigationSpeed(speed)}
            </span>
            <span className="nav-speed-buttons">
              <button
                type="button"
                className="nav-mini-btn"
                aria-label={t('navSpeedDown')}
                title={t('navSpeedDown')}
                onClick={() => onSpeedChange(speed - 0.25)}
              >
                −
              </button>
              <button
                type="button"
                className="nav-mini-btn"
                aria-label={t('navSpeedReset')}
                title={t('navSpeedReset')}
                onClick={() => onSpeedChange(1)}
              >
                1×
              </button>
              <button
                type="button"
                className="nav-mini-btn"
                aria-label={t('navSpeedUp')}
                title={t('navSpeedUp')}
                onClick={() => onSpeedChange(speed + 0.25)}
              >
                +
              </button>
            </span>
          </div>
          {snapshot.target && (
            <div className="nav-readout-row nav-target-row">
              <span className="nav-readout-label">{t('navTargetLabel')}</span>
              <span className="nav-readout-value nav-coords">
                {snapshot.target.latitude.toFixed(5)}°, {snapshot.target.longitude.toFixed(5)}°
              </span>
            </div>
          )}
        </div>
        {collapsible && (
          <button
            type="button"
            className="nav-collapse-btn"
            aria-expanded={!collapsed}
            aria-label={collapsed ? t('navHudShow') : t('navHudHide')}
            title={collapsed ? t('navHudShow') : t('navHudHide')}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? '▸' : '▾'}
          </button>
        )}
      </div>

      {!compact && (
        <>
          <div className="nav-section" aria-label={t('navModesLabel')}>
            <div className="nav-section-title">{t('navModesLabel')}</div>
            <div className="nav-chip-row">
              {NAVIGATION_MODES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`nav-chip${mode === entry.id ? ' is-active' : ''}`}
                  aria-pressed={mode === entry.id}
                  title={t(entry.labelKey)}
                  onClick={() => onModeChange(entry.id)}
                >
                  {t(entry.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className="nav-section" aria-label={t('navPresetsLabel')}>
            <div className="nav-section-title">{t('navPresetsLabel')}</div>
            <div className="nav-preset-grid">
              {VIEW_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="nav-preset-btn"
                  title={t(preset.labelKey)}
                  aria-label={t(preset.labelKey)}
                  onClick={() => onPreset(preset.id)}
                >
                  {t(preset.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className="nav-controls-grid">
            <div className="nav-section nav-control-group">
              <div className="nav-section-title">{t('navOrbitControls')}</div>
              <div className="nav-pad-grid nav-orbit-pad">
                <HoldButton
                  title={t('navOrbitLeft')}
                  ariaLabel={t('navOrbitLeft')}
                  onStart={() => onOrbitStart('left')}
                  onEnd={() => onOrbitEnd('left')}
                >
                  ↺
                </HoldButton>
                <HoldButton
                  title={t('navOrbitUp')}
                  ariaLabel={t('navOrbitUp')}
                  onStart={() => onOrbitStart('up')}
                  onEnd={() => onOrbitEnd('up')}
                >
                  ↑
                </HoldButton>
                <HoldButton
                  title={t('navOrbitDown')}
                  ariaLabel={t('navOrbitDown')}
                  onStart={() => onOrbitStart('down')}
                  onEnd={() => onOrbitEnd('down')}
                >
                  ↓
                </HoldButton>
                <HoldButton
                  title={t('navOrbitRight')}
                  ariaLabel={t('navOrbitRight')}
                  onStart={() => onOrbitStart('right')}
                  onEnd={() => onOrbitEnd('right')}
                >
                  ↻
                </HoldButton>
              </div>
            </div>

            <div className="nav-section nav-control-group">
              <div className="nav-section-title">
                {mode === 'free' ? t('navFlyControls') : t('navPanControls')}
              </div>
              <div className="nav-pad-grid nav-pan-pad">
                {mode === 'free' ? (
                  <>
                    <HoldButton
                      title={t('navForward')}
                      ariaLabel={t('navForward')}
                      onStart={() => onMoveStart('forward')}
                      onEnd={() => onMoveEnd('forward')}
                    >
                      ▲
                    </HoldButton>
                    <HoldButton
                      title={t('navBackward')}
                      ariaLabel={t('navBackward')}
                      onStart={() => onMoveStart('back')}
                      onEnd={() => onMoveEnd('back')}
                    >
                      ▼
                    </HoldButton>
                    <HoldButton
                      title={t('navStrafeLeft')}
                      ariaLabel={t('navStrafeLeft')}
                      onStart={() => onMoveStart('left')}
                      onEnd={() => onMoveEnd('left')}
                    >
                      ◀
                    </HoldButton>
                    <HoldButton
                      title={t('navStrafeRight')}
                      ariaLabel={t('navStrafeRight')}
                      onStart={() => onMoveStart('right')}
                      onEnd={() => onMoveEnd('right')}
                    >
                      ▶
                    </HoldButton>
                  </>
                ) : (
                  <>
                    <HoldButton
                      title={t('navPanNorth')}
                      ariaLabel={t('navPanNorth')}
                      onStart={() => onMoveStart('north')}
                      onEnd={() => onMoveEnd('north')}
                    >
                      N
                    </HoldButton>
                    <HoldButton
                      title={t('navPanWest')}
                      ariaLabel={t('navPanWest')}
                      onStart={() => onMoveStart('west')}
                      onEnd={() => onMoveEnd('west')}
                    >
                      W
                    </HoldButton>
                    <HoldButton
                      title={t('navPanEast')}
                      ariaLabel={t('navPanEast')}
                      onStart={() => onMoveStart('east')}
                      onEnd={() => onMoveEnd('east')}
                    >
                      E
                    </HoldButton>
                    <HoldButton
                      title={t('navPanSouth')}
                      ariaLabel={t('navPanSouth')}
                      onStart={() => onMoveStart('south')}
                      onEnd={() => onMoveEnd('south')}
                    >
                      S
                    </HoldButton>
                  </>
                )}
                <HoldButton
                  title={t('navMoveUp')}
                  ariaLabel={t('navMoveUp')}
                  onStart={() => onMoveStart('up')}
                  onEnd={() => onMoveEnd('up')}
                >
                  +
                </HoldButton>
                <HoldButton
                  title={t('navMoveDown')}
                  ariaLabel={t('navMoveDown')}
                  onStart={() => onMoveStart('down')}
                  onEnd={() => onMoveEnd('down')}
                >
                  −
                </HoldButton>
              </div>
            </div>
          </div>

          <div className="nav-target-actions">
            <button
              type="button"
              className="nav-action-btn"
              onClick={onSetTargetCenter}
              title={t('navSetTargetCenter')}
            >
              ◎ {t('navSetTargetCenter')}
            </button>
            {hasObjectTarget && onSelectObjectTarget && (
              <button
                type="button"
                className="nav-action-btn"
                onClick={onSelectObjectTarget}
                title={t('navSelectObjectTarget')}
              >
                ◉ {t('navSelectObjectTarget')}
              </button>
            )}
          </div>
          <p className="nav-hint">
            {t('navShortcutHint')} · {t('navFrameHint')}
          </p>
        </>
      )}
    </section>
  )
}

