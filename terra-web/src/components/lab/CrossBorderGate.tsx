import { useState } from 'react'
import { CheckCircle2, Globe2, Radio, RotateCcw, XCircle } from 'lucide-react'
import { reportTx } from '../../lib/txStore'
import { Field, Pill, ScoreCard, ScoreStrip, SelectControl } from '../ui/DesignKit'

type Country = 'none' | 'CM' | 'NG' | 'GH' | 'KE'
type BindingState = 'none' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED'

const COUNTRY_LABEL: Record<Country, string> = {
  none: 'Undeclared [0,0]',
  CM: 'CM — Cameroon',
  NG: 'NG — Nigeria',
  GH: 'GH — Ghana',
  KE: 'KE — Kenya',
}

const BINDING_LABEL: Record<BindingState, string> = {
  none: 'No binding presented',
  ACTIVE: 'ACTIVE (unexpired)',
  SUSPENDED: 'SUSPENDED',
  REVOKED: 'REVOKED',
  EXPIRED: 'ACTIVE but expired',
}

const bytesOf = (c: Country): [number, number] =>
  c === 'none' ? [0, 0] : [c.charCodeAt(0), c.charCodeAt(1)]

const hexBytes = (b: [number, number]) =>
  `[${b[0]}, ${b[1]}] = 0x${b[0].toString(16).padStart(2, '0')}${b[1].toString(16).padStart(2, '0')}`

const pairKey = (a: [number, number], b: [number, number]): string => {
  const [min, max] = a <= b ? [a, b] : [b, a]
  return `${String.fromCharCode(min[0], min[1])}↔${String.fromCharCode(max[0], max[1])}`
}

interface Gate {
  label: string
  state: 'pass' | 'fail' | 'skip'
  detail: string
}

interface Verdict {
  ok: boolean
  headline: string
  gates: Gate[]
}

function routeVerdict(req: Country, home: Country, binding: BindingState): Verdict {
  const required = bytesOf(req)
  const homeB = bytesOf(home)
  const gates: Gate[] = []
  const needJuris = required[0] !== 0 || required[1] !== 0
  if (!needJuris) {
    gates.push({ label: 'requirement.jurisdiction', state: 'pass', detail: '[0,0] — no constraint, binding slot ignored' })
    return { ok: true, headline: 'Eligible — candidate routed', gates }
  }
  gates.push({ label: 'requirement.jurisdiction', state: 'pass', detail: hexBytes(required) })
  if (homeB[0] === 0 && homeB[1] === 0) {
    gates.push({
      label: 'passes_jurisdiction (profile)',
      state: 'fail',
      detail: 'profile.jurisdiction = [0,0] → false (undeclared home jurisdiction)',
    })
    return { ok: false, headline: 'Not eligible — filtered out of route_task', gates }
  }
  if (homeB[0] === required[0] && homeB[1] === required[1]) {
    gates.push({
      label: 'passes_jurisdiction (same country)',
      state: 'pass',
      detail: `${hexBytes(homeB)} matches requirement → no binding needed`,
    })
    gates.push({ label: 'binding_slot_ok', state: 'skip', detail: 'candidate is in-country' })
    return { ok: true, headline: 'Eligible — candidate routed', gates }
  }
  gates.push({
    label: 'passes_jurisdiction (foreign)',
    state: 'fail',
    detail: `${hexBytes(homeB)} ≠ ${hexBytes(required)} → needs binding_ok`,
  })
  if (binding === 'none') {
    gates.push({
      label: 'binding_slot_ok',
      state: 'fail',
      detail: 'no CrossBorderBinding account for the ordered pair → soft-fail',
    })
    return { ok: false, headline: 'Not eligible — filtered out of route_task', gates }
  }
  gates.push({
    label: 'binding pair',
    state: 'pass',
    detail: `ordered pair ${pairKey(homeB, required)} (lexicographic min,max)`,
  })
  if (binding === 'ACTIVE') {
    gates.push({
      label: 'binding.status / expiry',
      state: 'pass',
      detail: 'ACTIVE and expires_at > now → binding_slot_ok = true',
    })
    return { ok: true, headline: 'Eligible — candidate routed', gates }
  }
  gates.push({
    label: 'binding.status / expiry',
    state: 'fail',
    detail:
      binding === 'EXPIRED'
        ? 'binding_is_expired(expires_at, now) → true → soft-fail'
        : `binding.status = ${binding} ≠ ACTIVE → soft-fail`,
  })
  return { ok: false, headline: 'Not eligible — filtered out of route_task', gates }
}

function spanVerdict(req: Country, home: Country, binding: BindingState): Verdict {
  const required = bytesOf(req)
  const homeB = bytesOf(home)
  const gates: Gate[] = []
  const undeclared = (homeB[0] === 0 && homeB[1] === 0) || (required[0] === 0 && required[1] === 0)
  if (undeclared) {
    gates.push({
      label: 'home / required declared',
      state: 'fail',
      detail: 'UndeclaredJurisdiction (6230): home or required is [0,0]',
    })
    return { ok: false, headline: 'Rejected — UndeclaredJurisdiction (6230)', gates }
  }
  gates.push({ label: 'home / required declared', state: 'pass', detail: `${hexBytes(homeB)} vs ${hexBytes(required)}` })
  if (homeB[0] === required[0] && homeB[1] === required[1]) {
    gates.push({ label: 'home ≠ required', state: 'fail', detail: 'SameJurisdiction (6227): span must cross a border' })
    return { ok: false, headline: 'Rejected — SameJurisdiction (6227)', gates }
  }
  gates.push({ label: 'home ≠ required', state: 'pass', detail: 'cross-border span' })
  if (binding === 'none') {
    gates.push({
      label: 'binding PDA key',
      state: 'fail',
      detail: `JurisdictionMismatch (6228): expected ["cross_border_binding", min, max] for ${pairKey(homeB, required)}`,
    })
    return { ok: false, headline: 'Rejected — JurisdictionMismatch (6228)', gates }
  }
  gates.push({
    label: 'binding PDA key',
    state: 'pass',
    detail: `["cross_border_binding", …] for ${pairKey(homeB, required)}`,
  })
  if (binding !== 'ACTIVE' && binding !== 'EXPIRED') {
    gates.push({
      label: 'binding.status == ACTIVE',
      state: 'fail',
      detail: `BindingRevoked (6089): binding.status = ${binding} (any non-ACTIVE status maps here)`,
    })
    return { ok: false, headline: 'Rejected — BindingRevoked (6089)', gates }
  }
  gates.push({ label: 'binding.status == ACTIVE', state: 'pass', detail: 'ACTIVE' })
  if (binding === 'EXPIRED') {
    gates.push({
      label: 'expires_at > now',
      state: 'fail',
      detail: 'BindingExpired (6090): binding_is_expired(expires_at, now)',
    })
    return { ok: false, headline: 'Rejected — BindingExpired (6090)', gates }
  }
  gates.push({ label: 'expires_at > now', state: 'pass', detail: 'not expired' })
  return { ok: true, headline: 'Recorded — CrossBorderVerificationRecorded', gates }
}

const PRESETS: { label: string; req: Country; home: Country; binding: BindingState }[] = [
  { label: 'Home-country validator', req: 'CM', home: 'CM', binding: 'none' },
  { label: 'Valid cross-border', req: 'CM', home: 'NG', binding: 'ACTIVE' },
  { label: 'Suspended binding', req: 'CM', home: 'NG', binding: 'SUSPENDED' },
  { label: 'Expired binding', req: 'CM', home: 'NG', binding: 'EXPIRED' },
]

function VerdictCard({ title, verdict }: { title: string; verdict: Verdict }) {
  return (
    <section className={`nx-panel labx-verdict ${verdict.ok ? 'is-ok' : 'is-bad'}`}>
      <div className="nx-panel-head">
        <span className="nx-panel-title">{title}</span>
        <Pill tone={verdict.ok ? 'ok' : 'err'}>{verdict.ok ? 'PASS' : 'FAIL'}</Pill>
      </div>
      <div className="nx-panel-body">
        <p className="labx-verdict-headline">
          {verdict.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
          {verdict.headline}
        </p>
        <ol className="labx-gates">
          {verdict.gates.map((gate, index) => (
            <li key={index} className={`gate-${gate.state}`}>
              <span className="labx-gate-mark">
                {gate.state === 'pass' ? '✓' : gate.state === 'fail' ? '✗' : '–'}
              </span>
              <span className="labx-gate-copy">
                <code>{gate.label}</code>
                <small>{gate.detail}</small>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

export default function CrossBorderGate() {
  const [req, setReq] = useState<Country>('CM')
  const [home, setHome] = useState<Country>('NG')
  const [binding, setBinding] = useState<BindingState>('ACTIVE')

  const route = routeVerdict(req, home, binding)
  const span = spanVerdict(req, home, binding)

  const countryOptions = (Object.keys(COUNTRY_LABEL) as Country[]).map((code) => ({
    value: code,
    label: COUNTRY_LABEL[code],
  }))
  const bindingOptions = (Object.keys(BINDING_LABEL) as BindingState[]).map((state) => ({
    value: state,
    label: BINDING_LABEL[state],
  }))

  return (
    <div className="labx-cross">
      <ScoreStrip label="Cross-border gate score">
        <ScoreCard
          label="Route eligibility"
          value={route.ok ? 'Eligible' : 'Filtered'}
          sub={`${req} requirement · ${home} home`}
          icon={CheckCircle2}
          tone={route.ok ? 'ok' : 'err'}
          progress={route.ok ? 100 : 0}
          delay={0}
        />
        <ScoreCard
          label="Span record"
          value={span.ok ? 'Recorded' : 'Rejected'}
          sub={span.headline}
          icon={Globe2}
          tone={span.ok ? 'ok' : 'err'}
          progress={span.ok ? 100 : 0}
          delay={1}
        />
        <ScoreCard
          label="Binding pair"
          value={pairKey(bytesOf(req), bytesOf(home))}
          sub={BINDING_LABEL[binding]}
          icon={Radio}
          tone={binding === 'ACTIVE' ? 'ok' : binding === 'none' ? 'neutral' : 'warn'}
          delay={2}
        />
      </ScoreStrip>

      <section className="nx-panel labx-card">
        <div className="nx-panel-head">
          <span className="nx-panel-title">Task requirement → validator profile → binding</span>
          <button
            type="button"
            className="nx-btn nx-btn-ghost nx-btn-sm"
            onClick={() => {
              setReq('CM')
              setHome('NG')
              setBinding('ACTIVE')
            }}
          >
            <RotateCcw size={13} /> Reset
          </button>
        </div>
        <div className="nx-panel-body labx-form">
          <div className="labx-field-grid labx-field-grid--three">
            <Field label="Task requirement jurisdiction">
              <SelectControl ariaLabel="Requirement jurisdiction" value={req} onChange={(v) => setReq(v as Country)} options={countryOptions} />
            </Field>
            <Field label="Validator home jurisdiction">
              <SelectControl ariaLabel="Home jurisdiction" value={home} onChange={(v) => setHome(v as Country)} options={countryOptions} />
            </Field>
            <Field label="CrossBorderBinding for ordered pair">
              <SelectControl ariaLabel="Binding status" value={binding} onChange={(v) => setBinding(v as BindingState)} options={bindingOptions} />
            </Field>
          </div>
          <div className="labx-preset-row">
            <span className="nx-muted">Presets</span>
            {PRESETS.map((preset) => {
              const active = preset.req === req && preset.home === home && preset.binding === binding
              return (
                <button
                  key={preset.label}
                  type="button"
                  className={`labx-chip${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setReq(preset.req)
                    setHome(preset.home)
                    setBinding(preset.binding)
                  }}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
          <p className="nx-panel-note">
            Binding PDA seeds are <span className="nx-mono">[&quot;cross_border_binding&quot;, min, max]</span>, ordered
            lexicographically — CM↔NG is one binding regardless of travel direction.
          </p>
        </div>
      </section>

      <div className="labx-verdict-grid">
        <VerdictCard title="route_task — candidate eligibility" verdict={route} />
        <VerdictCard title="record_cross_border_verification — auditable span" verdict={span} />
      </div>

      <section className="nx-panel labx-broadcast">
        <div>
          <strong>Broadcast the span record to the demo chain</strong>
          <p>{span.ok ? 'All guards pass — transaction confirms.' : 'Current inputs fail the first guard above.'}</p>
        </div>
        <button
          type="button"
          className="nx-btn nx-btn-primary"
          onClick={() =>
            reportTx(
              'record_cross_border_verification',
              span.ok,
              span.ok
                ? `CrossBorderVerificationRecorded — ${req} ⇄ ${home} binding=${binding}`
                : span.headline,
            )
          }
        >
          <Radio size={14} /> Sign &amp; send
        </button>
      </section>
    </div>
  )
}
