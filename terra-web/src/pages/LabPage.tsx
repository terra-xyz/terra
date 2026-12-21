import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  Gamepad2,
  Globe2,
  History,
  ShieldCheck,
} from 'lucide-react'
import GeometryVault from '../components/lab/GeometryVault'
import VerificationPipeline from '../components/lab/VerificationPipeline'
import CrossBorderGate from '../components/lab/CrossBorderGate'
import Playground from '../components/lab/Playground'
import { useLabVault } from '../lib/labStore'
import { useTxStore } from '../lib/txStore'
import {
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
} from '../components/ui/DesignKit'

const TABS = [
  {
    id: 'vault',
    label: 'Geometry Vault',
    hint: 'RFC-013 A+B',
    description: 'Anchor parcel geometry versions, enforce elevation guards and collect validator quorum.',
    icon: Boxes,
  },
  {
    id: 'pipeline',
    label: 'Verification pipeline',
    hint: 'claim → quorum → fact',
    description: 'Submit a claim, attach evidence, gather independent attestations and run a challenge vote.',
    icon: ClipboardCheck,
  },
  {
    id: 'crossborder',
    label: 'Cross-border gate',
    hint: 'RFC-012 Phase 10',
    description: 'Test route_task eligibility and auditable cross-border verification spans.',
    icon: Globe2,
  },
  {
    id: 'playground',
    label: 'State machines',
    hint: '8 protocol modules',
    description: 'Step routing, escrow, disputes, fraud, staking, devices, recovery and ZK proofs.',
    icon: Gamepad2,
  },
] as const

type TabId = (typeof TABS)[number]['id']
const TAB_IDS: TabId[] = ['vault', 'pipeline', 'crossborder', 'playground']

function initialTab(): TabId {
  const t = new URLSearchParams(window.location.search).get('tab')
  return (TAB_IDS as string[]).includes(t ?? '') ? (t as TabId) : 'vault'
}

export default function LabPage() {
  const versions = useLabVault((s) => s.versions)
  const verified = versions.filter((version) => version.verified).length
  const txs = useTxStore((s) => s.txs)
  const [tab, setTabState] = useState<TabId>(initialTab)
  const activeTab = TABS.find((item) => item.id === tab) ?? TABS[0]

  const setTab = (next: TabId) => {
    setTabState(next)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', next)
    window.history.replaceState(null, '', url)
  }

  return (
    <main className="nx-page labx-page">
      <PageHead
        eyebrow="Studio · interactive protocol lab"
        title="Terra Lab"
        icon={FlaskConical}
        description="Offline experiments that mirror the on-chain program one-to-one — same guard order, same error codes, same event names. No wallet, no API, no devnet required."
        badges={
          <>
            <Pill tone="info" dot>Offline simulation</Pill>
            <Pill tone="neutral">Mirrors program guards</Pill>
          </>
        }
        actions={
          <Link className="nx-btn nx-btn-secondary" to="/transactions">
            <History size={14} /> Activity feed
          </Link>
        }
      />

      <ScoreStrip label="Lab score">
        <ScoreCard
          label="Active experiment"
          value={activeTab.label}
          sub={activeTab.hint}
          icon={activeTab.icon}
          tone="accent"
          delay={0}
        />
        <ScoreCard
          label="Geometry versions"
          value={versions.length}
          sub={`${verified} verified by quorum`}
          icon={Boxes}
          tone={versions.length ? 'ok' : 'neutral'}
          progress={versions.length ? (verified / versions.length) * 100 : 0}
          delay={1}
        />
        <ScoreCard
          label="Demo transactions"
          value={txs.length}
          sub="Emitted to the activity feed"
          icon={ShieldCheck}
          tone="info"
          delay={2}
        />
        <ScoreCard
          label="Protocol playground"
          value="8"
          sub="State machines with exact TerraError codes"
          icon={Gamepad2}
          tone="warn"
          delay={3}
        />
      </ScoreStrip>

      <nav className="labx-tabs" aria-label="Lab experiments">
        {TABS.map(({ id, label, hint, description, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`labx-tab${tab === id ? ' is-active' : ''}`}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            <span className="labx-tab-icon"><Icon size={16} /></span>
            <span className="labx-tab-copy">
              <strong>{label}</strong>
              <small>{description}</small>
              <span className="labx-tab-hint">{hint}</span>
            </span>
          </button>
        ))}
      </nav>

      <section className="labx-stage" aria-label={`${activeTab.label} experiment`}>
        {tab === 'vault' && <GeometryVault />}
        {tab === 'pipeline' && <VerificationPipeline />}
        {tab === 'crossborder' && <CrossBorderGate />}
        {tab === 'playground' && <Playground />}
      </section>

      <footer className="labx-foot">
        <div className="labx-recent">
          <span className="labx-recent-label"><CheckCircle2 size={13} /> Recent demo transactions</span>
          {txs.length === 0 ? (
            <span className="nx-muted">No activity yet — run an experiment above.</span>
          ) : (
            txs.slice(0, 3).map((tx) => (
              <span className="labx-recent-item" key={tx.sig}>
                <i className={`labx-tx-dot ${tx.status}`} />
                <code>{tx.instruction}</code>
                <Pill tone={tx.status === 'confirmed' ? 'ok' : 'err'}>{tx.status}</Pill>
              </span>
            ))
          )}
          <Link className="labx-recent-link" to="/transactions">
            View all <ArrowUpRight size={12} />
          </Link>
        </div>
        <p className="labx-foot-note">
          Mirrors <span className="nx-mono">spatial_asset.rs</span>, <span className="nx-mono">verification/*</span>,{' '}
          <span className="nx-mono">routing.rs</span> and the playground modules. Error codes are exact{' '}
          <span className="nx-mono">6000 + variant index</span> values from <span className="nx-mono">TerraError</span>.
        </p>
      </footer>
    </main>
  )
}
