import { Link } from 'react-router-dom'

export default function TDUNPage() {

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">TDUN Identity</h1>
        <p className="text-xs text-muted">Federated uniqueness + threshold composition</p>
      </header>
      <div className="dm-panel text-xs text-muted">
        <p>TDUN composition: federated uniqueness + threshold modes.</p>
        <p>Hybrid validator registry: on-chain AuthorityRegistry + off-chain validator profiles.</p>
        <p>ZK identity integration: Groth16 proof generation for ownership without revealing docs.</p>
        <p><strong>Assurance level:</strong> A0 — unconditional. No document requirements. Pure federated uniqueness composition.</p>
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/tdun/verify/demo">Verify →</Link>
    </div>
  )
}
