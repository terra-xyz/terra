// Shared UI kit for the redesigned pages.
// Stat "score" cards, animated numbers, custom selects/segmented controls,
// switches and side panels — no native unstyled form controls.
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { Check, ChevronDown, Loader2, X, type LucideIcon } from 'lucide-react'

// ---------------------------------------------------------------------------
// Motion helpers
// ---------------------------------------------------------------------------

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  duration = 700,
}: {
  value: number
  decimals?: number
  prefix?: string
  suffix?: string
  duration?: number
}) {
  const [display, setDisplay] = useState(value)
  const previous = useRef(value)

  useEffect(() => {
    const from = previous.current
    const to = value
    previous.current = value
    let frame = 0
    if (!Number.isFinite(to) || from === to || prefersReducedMotion() || duration <= 0) {
      frame = requestAnimationFrame(() => setDisplay(to))
      return () => cancelAnimationFrame(frame)
    }
    let start: number | null = null
    const tick = (now: number) => {
      if (start === null) start = now
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(from + (to - from) * eased)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, duration])

  const text = Number.isFinite(display)
    ? display.toLocaleString(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : String(display)
  return (
    <span className="nx-num">
      {prefix}
      {text}
      {suffix}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Score card (stat score style shared by every page)
// ---------------------------------------------------------------------------

export type ScoreTone = 'neutral' | 'accent' | 'ok' | 'info' | 'warn' | 'err'

export function ScoreCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = 'neutral',
  progress,
  active = false,
  onClick,
  delay = 0,
  className = '',
  title,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  icon?: LucideIcon
  tone?: ScoreTone
  progress?: number
  active?: boolean
  onClick?: () => void
  delay?: number
  className?: string
  title?: string
}) {
  const style = { '--nx-delay': `${Math.max(0, delay) * 55}ms` } as CSSProperties
  const content = (
    <>
      <span className="nx-score-glow" aria-hidden="true" />
      <span className="nx-score-top">
        {Icon && (
          <span className="nx-score-icon">
            <Icon size={15} strokeWidth={1.9} />
          </span>
        )}
        <span className="nx-score-label">{label}</span>
      </span>
      <span className="nx-score-value">{value}</span>
      {sub && <span className="nx-score-sub">{sub}</span>}
      {progress !== undefined && (
        <span className="nx-score-bar" aria-hidden="true">
          <i style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </span>
      )}
    </>
  )
  const classes = `nx-score nx-tone-${tone}${active ? ' is-active' : ''}${onClick ? ' is-clickable' : ''} ${className}`
  if (onClick) {
    return (
      <button type="button" className={classes} style={style} onClick={onClick} title={title} aria-pressed={active}>
        {content}
      </button>
    )
  }
  return (
    <article className={classes} style={style} title={title}>
      {content}
    </article>
  )
}

export function ScoreStrip({
  children,
  className = '',
  label,
}: {
  children: ReactNode
  className?: string
  label?: string
}) {
  return (
    <section className={`nx-score-strip ${className}`} aria-label={label}>
      {children}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Page header
// ---------------------------------------------------------------------------

export function PageHead({
  eyebrow,
  title,
  description,
  icon: Icon,
  badges,
  actions,
}: {
  eyebrow?: string
  title: string
  description?: ReactNode
  icon?: LucideIcon
  badges?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="nx-head">
      <div className="nx-head-copy">
        {(eyebrow || Icon) && (
          <span className="nx-eyebrow">
            {Icon && <Icon size={13} />}
            {eyebrow}
          </span>
        )}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {(badges || actions) && (
        <div className="nx-head-side">
          {badges && <div className="nx-head-badges">{badges}</div>}
          {actions && <div className="nx-head-actions">{actions}</div>}
        </div>
      )}
    </header>
  )
}

export function Pill({
  children,
  tone = 'neutral',
  dot = false,
  pulse = false,
}: {
  children: ReactNode
  tone?: ScoreTone
  dot?: boolean
  pulse?: boolean
}) {
  return (
    <span className={`nx-pill nx-pill-${tone}`}>
      {(dot || pulse) && <i className={pulse ? 'pulse' : undefined} aria-hidden="true" />}
      {children}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Custom form controls (no native select/checkbox)
// ---------------------------------------------------------------------------

export interface SelectOption {
  value: string
  label: string
  hint?: string
  disabled?: boolean
}

export function SelectControl({
  value,
  onChange,
  options,
  ariaLabel,
  disabled = false,
  placeholder = 'Select…',
  className = '',
}: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  ariaLabel: string
  disabled?: boolean
  placeholder?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const selected = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className={`nx-select ${open ? 'is-open' : ''} ${className}`} ref={rootRef}>
      <button
        type="button"
        className="nx-select-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span className={selected ? '' : 'is-placeholder'}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <ul className="nx-select-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((option) => (
            <li key={option.value} role="option" aria-selected={option.value === value}>
              <button
                type="button"
                className={`nx-select-opt${option.value === value ? ' is-active' : ''}`}
                disabled={option.disabled}
                onClick={() => {
                  onChange(option.value)
                  setOpen(false)
                }}
              >
                <span>
                  {option.label}
                  {option.hint && <small>{option.hint}</small>}
                </span>
                {option.value === value && <Check size={13} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  title?: string
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  disabled = false,
  className = '',
}: {
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
  ariaLabel: string
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={`nx-seg ${className}`} role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'is-active' : ''}
          aria-pressed={option.value === value}
          title={option.title}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  hint?: ReactNode
  disabled?: boolean
}) {
  return (
    <label className={`nx-toggle${disabled ? ' is-disabled' : ''}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : undefined}
        className={`nx-toggle-track${checked ? ' is-on' : ''}`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="nx-toggle-thumb" />
      </button>
      <span className="nx-toggle-copy">
        <span className="nx-toggle-label">{label}</span>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  )
}

export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: ReactNode
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`nx-field ${className}`}>
      <span className="nx-field-label">{label}</span>
      {children}
      {hint && <small className="nx-field-hint">{hint}</small>}
    </label>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="nx-spinner" role="status">
      <Loader2 size={16} className="spin" aria-hidden="true" /> {label}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Side panel / bottom sheet
// ---------------------------------------------------------------------------

export function SidePanel({
  open,
  onClose,
  kicker,
  title,
  subtitle,
  children,
  footer,
  width = 460,
}: {
  open: boolean
  onClose: () => void
  kicker?: string
  title: ReactNode
  subtitle?: ReactNode
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="nx-drawer-root">
      <div className="nx-drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        className="nx-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Details'}
        style={{ width: `min(${width}px, 100vw)` }}
      >
        <header className="nx-drawer-head">
          <div>
            {kicker && <span className="nx-eyebrow">{kicker}</span>}
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="nx-icon-btn" onClick={onClose} aria-label="Close panel">
            <X size={16} />
          </button>
        </header>
        <div className="nx-drawer-body">{children}</div>
        {footer && <footer className="nx-drawer-foot">{footer}</footer>}
      </aside>
    </div>
  )
}
