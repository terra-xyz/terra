import { useParams } from 'react-router-dom'
import { Link } from 'react-router-dom'

export default function TDUNVerificationPage() {
  const { id } = useParams()

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">TDUN Verification: {id}</h1>
        <p className="text-xs text-muted">Public verification page with attestation badges</p>
      </header>
      <div className="dm-panel text-xs text-muted">
        <p>Identity verification status with attestation badges.</p>
        <p>Public verification page — no wallet required.</p>
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/tdun">← TDUN</Link>
    </div>
  )
}
