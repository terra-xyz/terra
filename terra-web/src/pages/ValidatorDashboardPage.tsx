import { Link } from 'react-router-dom'

export default function ValidatorDashboardPage() {

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">Validator Dashboard</h1>
        <p className="text-xs text-muted">Document verification review queue</p>
      </header>
      <div className="dm-panel text-xs text-muted">
        <p>Document verification queue: approve/reject, attestation signing.</p>
        <p>Hybrid validator registry: on-chain AuthorityRegistry + off-chain validator profiles.</p>
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/identity/verify">← Verify</Link>
    </div>
  )
}
