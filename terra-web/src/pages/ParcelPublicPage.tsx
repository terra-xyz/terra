import { MomDemoShell } from '../components/mom/MomDemoShell'
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import {
  claimStatusLabel,
  claimStatusName,
  claimTxExplorerLinks,
  explorerAddressUrl,
  explorerTxUrl,
  fetchClaimBundle,
  rpcLabel,
  shortAddress,
  type ClaimBundle,
} from '../lib/claims'
import { connection } from '../lib/wallet'
import { useAppStore } from '../store/appStore'
import ClaimEvidenceList from '../components/claims/ClaimEvidenceList'

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function ParcelPublicPage() {
  const { address = '' } = useParams<{ address: string }>()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const [bundle, setBundle] = useState<ClaimBundle | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [verifiedAt, setVerifiedAt] = useState<number | null>(null)

  const load = useCallback(async () => {
    if (demoMode) return
    if (!address) {
      setError('No claim address in the URL.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const result = await fetchClaimBundle(connection, address)
      if (!result) {
        setBundle(null)
        setError('No Claim account exists at this address on the configured cluster.')
      } else {
        setBundle(result)
      }
      setVerifiedAt(Date.now())
    } catch (err) {
      setBundle(null)
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [address, demoMode])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void load()
    })
    return () => {
      cancelled = true
    }
  }, [load])

  if (demoMode) {
    return (
      <main className="parcel-public page-container">
        <header className="claims-header">
          <div>
            <span className="welcome-section-kicker">Public readback</span>
            <h1>Parcel claim</h1>
          </div>
        </header>
        <section className="lab-card claims-demo-notice">
          <h2>Public claim readback uses Live data mode</h2>
          <p>
            Demo mode is fully local and does not query the chain. Switch to Live
            data to inspect on-chain claims, evidence hashes and validator transactions
            without connecting a wallet.
          </p>
          <button type="button" className="btn btn-primary px-3 py-2" onClick={() => setDataMode('live')}>
            Switch to Live data
          </button>
        </section>
      </main>
    )
  }

  if (loading && !bundle) {
    return (
      <main className="parcel-public page-container">
        <div className="claims-empty"><Loader2 size={18} className="spin" /> Loading public claim record…</div>
      </main>
    )
  }

  if (error || !bundle) {
    return (
      <main className="parcel-public page-container">
        <header className="claims-header">
          <div>
            <Link className="claim-link" to="/claims"><ArrowLeft size={13} /> Claims board</Link>
            <span className="welcome-section-kicker">Public readback · no wallet required</span>
            <h1>Parcel claim</h1>
          </div>
        </header>
        <section className="lab-card claims-connect-card">
          <XCircle size={26} />
          <h2>Claim could not be loaded</h2>
          <p>{error ?? 'Unknown error.'}</p>
          <p className="claims-address-line">
            <code>{address}</code>
            {address && (
              <a className="claim-link" href={explorerAddressUrl(address)} target="_blank" rel="noreferrer">
                Check on Explorer <ExternalLink size={11} />
              </a>
            )}
          </p>
          <button type="button" className="btn btn-secondary px-3 py-2 gap-1" onClick={() => void load()}>
            <RefreshCw size={14} /> Retry
          </button>
        </section>
      </main>
    )
  }

  const { claim, parcel, evidence, attestations, reviews } = bundle
  const txLinks = claimTxExplorerLinks(bundle)
  const quorumProgress = Math.min(100, Math.round((claim.attestationCount / Math.max(1, claim.requiredAttestations)) * 100))

  return (
    <main className="parcel-public page-container">
      <MomDemoShell />
      <header className="claims-header">
        <div>
          <Link className="claim-link" to="/claims"><ArrowLeft size={13} /> Claims board</Link>
          <span className="welcome-section-kicker">Public readback · no wallet required</span>
          <h1>{parcel?.name || `Claim ${shortAddress(claim.address, 8, 6)}`}</h1>
          <p className="claims-address-line">
            <code>{claim.address}</code>
            <a className="claim-link" href={explorerAddressUrl(claim.address)} target="_blank" rel="noreferrer">
              Solana Explorer <ExternalLink size={11} />
            </a>
          </p>
        </div>
        <div className="claims-header-actions">
          <span className={`claim-badge status-${claimStatusName(claim.status).toLowerCase()}`}>
            {claimStatusLabel(claim.status)}
          </span>
          <button type="button" className="btn btn-secondary px-2 py-1.5 gap-1" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </header>

      <section className="lab-card parcel-public-summary">
        <div className="claims-section-head">
          <div>
            <h2><FileCheck2 size={16} /> Claim record</h2>
            <p>
              Read directly from the Solana RPC at <code>{rpcLabel()}</code>
              {verifiedAt ? ` · refreshed ${new Date(verifiedAt).toLocaleTimeString()}` : ''}.
            </p>
          </div>
          <span className="claim-badge claim-badge-muted">{claim.version ? `v${claim.version}` : 'v1'}</span>
        </div>
        <div className="claims-facts">
          <div><span>Parcel name</span><strong>{parcel?.name ?? 'Unavailable'}</strong></div>
          <div><span>Parcel address</span><code>{claim.parcel}</code></div>
          <div><span>Submitter</span><code>{claim.submittedBy}</code></div>
          <div><span>Claim type</span><strong>{claim.claimType === 1 ? 'Boundary' : `Type ${claim.claimType}`}</strong></div>
          <div><span>Statement hash</span><code>{Array.from(claim.statementHash).map((b) => b.toString(16).padStart(2, '0')).join('')}</code></div>
          <div><span>Geometry hash</span><code>{parcel ? Array.from(parcel.geometryHash).map((b) => b.toString(16).padStart(2, '0')).join('') : '—'}</code></div>
          <div><span>Created</span><strong>{claim.createdAt ? new Date(claim.createdAt * 1000).toLocaleString() : '—'}</strong></div>
          <div><span>Updated</span><strong>{claim.updatedAt ? new Date(claim.updatedAt * 1000).toLocaleString() : '—'}</strong></div>
          <div><span>Evidence items</span><strong>{claim.evidenceCount}</strong></div>
          <div><span>Attestations</span><strong>{claim.attestationCount} / {claim.requiredAttestations}</strong></div>
        </div>
        <div className="claims-quorum">
          <div className="claims-quorum-bar"><span style={{ width: `${quorumProgress}%` }} /></div>
          <span>
            {claim.status === 2 ? (
              <><CheckCircle2 size={13} /> VERIFIED at {claim.attestationCount} approvals from distinct non-owner validators</>
            ) : (
              <><ShieldCheck size={13} /> {claimStatusLabel(claim.status)} — {claim.attestationCount} of {claim.requiredAttestations} required approvals</>
            )}
          </span>
        </div>
      </section>

      <section className="lab-card parcel-public-section">
        <div className="claims-section-head">
          <h2>Evidence ({evidence.length})</h2>
          <span className="claims-hint">Each item shows the on-chain SHA-256, storage URL and a live hash re-check.</span>
        </div>
        <ClaimEvidenceList evidence={evidence} emptyText="No evidence has been anchored for this claim yet." />
      </section>

      <section className="lab-card parcel-public-section">
        <div className="claims-section-head">
          <h2>Validators ({reviews.length + attestations.length})</h2>
          <span className="claims-hint">Distinct validator addresses with on-chain decision/reason and transaction signature.</span>
        </div>
        {reviews.length === 0 && attestations.length === 0 ? (
          <p className="claims-empty">No validators have reviewed this claim yet.</p>
        ) : (
          <div className="claims-validators">
            {reviews.map((review) => (
              <article key={review.address} className="claims-validator-row">
                <div>
                  <strong>Validator</strong>
                  <code>{review.reviewer}</code>
                  <a className="claim-link" href={explorerAddressUrl(review.reviewer)} target="_blank" rel="noreferrer">
                    Explorer <ExternalLink size={11} />
                  </a>
                  <span className={`claim-badge ${review.decision === 0 ? 'status-verified' : 'status-rejected'}`}>
                    {review.decision === 0 ? 'Approve' : 'Reject'}
                  </span>
                </div>
                <div>
                  <span>Review PDA</span>
                  <code>{review.address}</code>
                  <span>Reason</span>
                  <span>{review.reason}</span>
                </div>
                <div className="claims-validator-txs">
                  {review.signatures.length === 0 && <span className="claims-hint">No transaction signature returned by RPC.</span>}
                  {review.signatures.map((signature) => (
                    <a key={signature} className="claim-link claim-tx-link" href={explorerTxUrl(signature)} target="_blank" rel="noreferrer">
                      tx {shortAddress(signature, 10, 8)} <ExternalLink size={10} />
                    </a>
                  ))}
                </div>
              </article>
            ))}
            {attestations.map((att) => (
              <article key={att.address} className="claims-validator-row">
                <div>
                  <strong>Legacy VC validator</strong>
                  <code>{att.validator}</code>
                  <a className="claim-link" href={explorerAddressUrl(att.validator)} target="_blank" rel="noreferrer">
                    Explorer <ExternalLink size={11} />
                  </a>
                </div>
                <div>
                  <span>Attestation PDA</span>
                  <code>{att.address}</code>
                  <span>{att.vcType}</span>
                </div>
                <div className="claims-validator-txs">
                  {att.signatures.length === 0 && <span className="claims-hint">No transaction signature returned by RPC.</span>}
                  {att.signatures.map((signature) => (
                    <a key={signature} className="claim-link claim-tx-link" href={explorerTxUrl(signature)} target="_blank" rel="noreferrer">
                      tx {shortAddress(signature, 10, 8)} <ExternalLink size={10} />
                    </a>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="lab-card parcel-public-section">
        <div className="claims-section-head">
          <h2>Transaction history ({txLinks.length})</h2>
          <span className="claims-hint">Every claim, evidence and review transaction indexed for this record.</span>
        </div>
        {txLinks.length === 0 ? (
          <p className="claims-empty">RPC returned no transaction history for these accounts yet.</p>
        ) : (
          <div className="claims-tx-list">
            {txLinks.map(({ signature, url }) => (
              <a key={signature} className="claim-link claim-tx-link" href={url} target="_blank" rel="noreferrer">
                {signature} <ExternalLink size={11} />
              </a>
            ))}
          </div>
        )}
      </section>

      <p className="claims-footnote">
        <ShieldCheck size={12} /> Public verification page — no wallet, no API session. Data is decoded
        from program accounts on {rpcLabel()} and independently re-checkable.
      </p>
    </main>
  )
}
