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
        <p>
          • Distinct-caller confirmation required: validator ≠ uploader
          • Tier 0 disclosure defaults: keyed attribute commitments only
          • Failed AA (`not_aa_verified`) → reject; no raw OCR values disclosed
          • Residual sybil multiplier applies per-session, not identity-wide
        </p>

        {/* Pending documents awaiting validator confirmation */}
        <div className="pending-queue">
          <h3 className="text-sm font-medium mb-2">Pending Confirmations</h3>
          <ul className="space-y-2">
            <li className="p-2 border rounded text-[11px]">
              <span className="font-medium">Doc 1a2b3c4d</span>
              <span className="text-muted">uploaded by wallet-1 • quarantined • 2026-12-20</span>
              <button className="btn btn-ghost text-[10px] px-2 py-1">
                Confirm
              </button>
              <button className="btn btn-ghost text-[10px] px-2 py-1 ml-1">
                Reject
              </button>
            </li>
            <li className="p-2 border rounded text-[11px]">
              <span className="font-medium">Doc 5e6f7g8h</span>
              <span className="text-muted">uploaded by wallet-2 • quarantined • 2026-12-21</span>
              <button className="btn btn-ghost text-[10px] px-2 py-1">
                Confirm
              </button>
              <button className="btn btn-ghost text-[10px] px-2 py-1 ml-1">
                Reject
              </button>
            </li>
          </ul>
        </div>

        {/* Active confirmed disclosures (Tier 0) */}
        <div className="confirmed-queue" style={{ marginTop: '2rem' }}>
          <h3 className="text-sm font-medium mb-2">Recently Confirmed (Tier 0)</h3>
          <ul className="space-y-2">
            <li className="p-2 border rounded text-[11px]">
              <span className="font-medium">Doc 1a2b3c4d — confirmed</span>
              <span className="text-muted text-[10px]">Tier 0 · attribute commitments keyed · validator‑derived</span>
            </li>
            <li className="p-2 border rounded text-[11px]">
              <span className="font-medium">Doc 5e6f7g8h — confirmed</span>
              <span className="text-muted text-[10px]">Tier 0 · attribute commitments keyed · validator‑derived</span>
            </li>
          </ul>
        </div>

        <Link className="btn btn-secondary px-3 py-1.5" to="/tdun">← TDUN</Link>
        <Link className="btn btn-secondary px-3 py-1.5 ml-2" to="/identity/verify">← Verify →</Link>
      </div>
    </div>
  )
}
