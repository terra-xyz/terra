import { useState } from 'react'
import { Link } from 'react-router-dom'

export default function RentingDashboardPage() {
  const [tab, setTab] = useState<'tenant' | 'landlord'>('tenant')

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">Renting & Leasing</h1>
        <p className="text-xs text-muted">Active leases, payments, expiry, renewal</p>
      </header>
      <div className="dm-row">
        <button className={`dm-chip ${tab === 'tenant' ? 'on' : ''}`} onClick={() => setTab('tenant')}>Tenant</button>
        <button className={`dm-chip ${tab === 'landlord' ? 'on' : ''}`} onClick={() => setTab('landlord')}>Landlord</button>
      </div>
      <div className="dm-panel text-xs text-muted">
        {tab === 'tenant' ? (
          <p>Active leases, payments, expiry dates, and renewal options for tenants.</p>
        ) : (
          <p>Portfolio overview, collections, and dispute initiation for landlords.</p>
        )}
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/renting/create">Create Lease →</Link>
    </div>
  )
}
