import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'

export default function TDUNVerificationPage() {
  const { id } = useParams()
  const [status, setStatus] = useState<'pending' | 'confirmed' | 'failed'>('pending')

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">TDUN Verification: {id}</h1>
        <p className="text-xs text-muted">Public verification page with attestation badges</p>
      </header>
      <div className="dm-panel text-xs text-muted">
        <p>
          Terra provides persistent identity and increasingly strong personhood assurance. It
          does not claim mathematically perfect one-human-one-identity enforcement.
        </p>
        {status === 'pending' && (
          <p>
            Pending validator confirmation. Awaiting a distinct-validator signature (validator ≠
            uploader). No raw OCR values are exposed.
          </p>
        )}
        {status === 'confirmed' && (
          <div>
            <p>
              Confirmed with Tier 0 disclosure: keyed attribute commitments only, plus a
              validator-derived <code>confirmed_by_commitment</code>. Raw values never leave the
              API.
            </p>
            <code className="block text-[11px]">
              {`{
  "disclosure_tier": 0,
  "status": "confirmed",
  "keyed_commitment": "…",
  "attribute_commitments": { "full_name": "…", "birth_date": "…" },
  "confirmed_by_commitment": "…"
}`}
            </code>
          </div>
        )}
        {status === 'failed' && (
          <p>
            Rejected: failed Active Authentication, stale/mismatched DG2 face-match, or
            forged/expired document. Quarantine bytes are purged and the wrapped key is
            destroyed.
          </p>
        )}
        <div className="flex gap-2 mt-2">
          <button className="btn btn-ghost px-2 py-1 text-[11px]" onClick={() => setStatus('pending')}>
            Pending
          </button>
          <button
            className="btn btn-ghost px-2 py-1 text-[11px]"
            onClick={() => setStatus('confirmed')}
          >
            Confirmed (Tier 0)
          </button>
          <button className="btn btn-ghost px-2 py-1 text-[11px]" onClick={() => setStatus('failed')}>
            Failed AA / rejected
          </button>
        </div>
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/tdun">
        ← TDUN
      </Link>
    </div>
  )
}
