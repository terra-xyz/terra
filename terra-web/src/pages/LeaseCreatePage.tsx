import { useState } from 'react'
import { Link } from 'react-router-dom'

export default function LeaseCreatePage() {
  const [threshold, setThreshold] = useState(2)

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">Create Lease</h1>
        <p className="text-xs text-muted">Multi-sig transaction builder for lease agreements</p>
      </header>
      <div className="dm-panel">
        <label className="text-xs text-muted">Threshold signatures: {threshold}</label>
        <input type="range" min={1} max={5} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
        <p className="text-xs text-muted mt-2">
          Escrow deposit/settle/cancel flows for lease security deposits.
          Lease card generator produces printable/verifiable lease proof cards.
        </p>
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/renting">← Dashboard</Link>
    </div>
  )
}
