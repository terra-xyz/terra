import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Gamepad2 } from 'lucide-react'
import RoutingPanel from './playground/RoutingPanel'
import EscrowPanel from './playground/EscrowPanel'
import DisputePanel from './playground/DisputePanel'
import FraudPanel from './playground/FraudPanel'
import StakingPanel from './playground/StakingPanel'
import DevicePanel from './playground/DevicePanel'
import RecoveryPanel from './playground/RecoveryPanel'
import ZkPanel from './playground/ZkPanel'

const SUBS = [
  { id: 'routing', label: 'Routing', hint: 'routing.rs' },
  { id: 'escrow', label: 'Escrow', hint: 'escrow.rs' },
  { id: 'disputes', label: 'Disputes', hint: 'dispute.rs' },
  { id: 'fraud', label: 'Fraud', hint: 'fraud_governance.rs' },
  { id: 'staking', label: 'Staking', hint: 'staking.rs' },
  { id: 'devices', label: 'Devices', hint: 'device_identity.rs' },
  { id: 'recovery', label: 'Recovery', hint: 'recovery.rs' },
  { id: 'zk', label: 'ZK proofs', hint: 'zk/mod.rs' },
] as const

type SubId = (typeof SUBS)[number]['id']
const SUB_IDS: SubId[] = SUBS.map((s) => s.id)

function initialSub(): SubId {
  const pt = new URLSearchParams(window.location.search).get('pt')
  return (SUB_IDS as string[]).includes(pt ?? '') ? (pt as SubId) : 'routing'
}

export default function Playground() {
  const [sub, setSubState] = useState<SubId>(initialSub)
  const setSub = (id: SubId) => {
    setSubState(id)
    // Deep link: /lab?tab=playground&pt=escrow
    const url = new URL(window.location.href)
    url.searchParams.set('pt', id)
    window.history.replaceState(null, '', url)
  }

  return (
    <div className="lab-body">
      <div className="nx-panel labx-card">
        <div className="nx-panel-head">
          <span className="nx-panel-title"><Gamepad2 size={14} /> Protocol playground</span>
          <span className="lab-badge lab-badge-warn">DEMO</span>
        </div>
        <div className="nx-panel-body">
          <p className="nx-panel-note">
            Each module mirrors one on-chain state machine: same transitions, same guard order and exact{' '}
            <span className="font-mono">TerraError</span> codes. Actions emit demo transactions to{' '}
            <Link to="/transactions">Transactions</Link>; time-locked guards use the per-panel simulated clock.
          </p>
        </div>
      </div>

      <nav className="pg-tabs" aria-label="Playground modules">
        {SUBS.map((s) => (
          <button
            key={s.id}
            className={`pg-tab ${sub === s.id ? 'active' : ''}`}
            onClick={() => setSub(s.id)}
          >
            {s.label}
            <span className="pg-tab-hint">{s.hint}</span>
          </button>
        ))}
      </nav>

      <div className="mt-3">
        {sub === 'routing' && <RoutingPanel />}
        {sub === 'escrow' && <EscrowPanel />}
        {sub === 'disputes' && <DisputePanel />}
        {sub === 'fraud' && <FraudPanel />}
        {sub === 'staking' && <StakingPanel />}
        {sub === 'devices' && <DevicePanel />}
        {sub === 'recovery' && <RecoveryPanel />}
        {sub === 'zk' && <ZkPanel />}
      </div>
    </div>
  )
}
