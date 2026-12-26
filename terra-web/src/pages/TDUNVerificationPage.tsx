import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import AccuracyDisclosurePanel from '../components/verification/AccuracyDisclosurePanel'
import {
  getPublicAttestation,
  verifyPublicAttestationRecord,
  type PublicAttestationRecord,
  type PublicAttestationVerification,
} from '../lib/publicAttestation'

type LoadState =
  | { kind: 'missing' }
  | { kind: 'found'; record: PublicAttestationRecord; verification: PublicAttestationVerification }

function fmtTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString()
}

export default function TDUNVerificationPage() {
  const { id } = useParams()
  const [state, setState] = useState<LoadState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!id) {
        if (!cancelled) {
          setError(null)
          setState({ kind: 'missing' })
        }
        return
      }
      try {
        const record = getPublicAttestation(id)
        if (!record) {
          if (!cancelled) {
            setError(null)
            setState({ kind: 'missing' })
          }
          return
        }
        const verification = await verifyPublicAttestationRecord(record)
        if (!cancelled) {
          setError(null)
          setState({ kind: 'found', record, verification })
        }
      } catch (err) {
        if (!cancelled) {
          setState(null)
          setError(err instanceof Error ? err.message : String(err))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id, attempt])

  return (
    <div className="st-page space-y-4">
      <header className="land-head">
        <h1 className="land-title">TDUN Verification: {id}</h1>
        <p className="text-xs text-muted">
          Browser-local public attestation verification · real Ed25519 signature,
          digest, validity window, issuer status and revocation checks
        </p>
      </header>

      <div className="dm-panel text-xs text-muted space-y-2">
        <p>
          Terra provides persistent identity and increasingly strong personhood
          assurance. It does not claim mathematically perfect one-human-one-identity
          enforcement. Raw attribute values are never displayed; only authorized
          attribute <em>names</em> and verification outcomes are shown.
        </p>
        <p className="text-[10px]">
          This page reads the browser-local reference store on this device. It is not
          an on-chain registry or production credential wallet.
        </p>
      </div>

      {error && (
        <div className="dm-panel text-xs text-red-600 flex items-center gap-2">
          <ShieldAlert size={14} /> {error}
        </div>
      )}

      {!error && state === null && (
        <div className="dm-panel text-xs text-muted">Loading stored attestation…</div>
      )}

      {!error && state?.kind === 'missing' && (
        <div className="dm-panel text-xs space-y-2">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert size={14} className="text-amber-600" />
            No stored signed attestation for this id
          </div>
          <p className="text-muted">
            Publish a signed synthetic demo attestation from the federated issuer lab
            on the TDUN page, then open its verification link. Nothing is fabricated
            here: a missing record fails closed.
          </p>
          <Link className="btn btn-secondary px-3 py-1.5 text-xs" to="/tdun">
            ← TDUN labs
          </Link>
        </div>
      )}

      {!error && state?.kind === 'found' && (
        <>
          <section className="dm-panel space-y-3" aria-label="Attestation verification result">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                {state.verification.accepted ? (
                  <CheckCircle2 size={18} className="text-emerald-700 mt-0.5" />
                ) : (
                  <ShieldAlert size={18} className="text-red-600 mt-0.5" />
                )}
                <div>
                  <h2 className="text-sm font-semibold">
                    {state.verification.accepted
                      ? 'Attestation accepted'
                      : 'Attestation rejected'}
                  </h2>
                  <p className="text-[11px] text-muted">
                    id: <code>{state.verification.id}</code>
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost px-2.5 py-1.5 text-[11px]"
                onClick={() => setAttempt((value) => value + 1)}
              >
                <RefreshCw size={12} /> Re-verify
              </button>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-[11px]">
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Signature</div>
                <div className="font-medium">
                  {state.verification.signatureValid ? 'valid Ed25519' : 'invalid'}
                </div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Record digest</div>
                <div className="font-medium">
                  {state.verification.digestMatches ? 'matches id' : 'mismatch'}
                </div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Issuer status</div>
                <div className="font-medium">{state.verification.issuerStatus}</div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Assurance / evidence</div>
                <div className="font-medium">
                  {state.verification.assurance} · {state.verification.evidenceType}
                </div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Issuer</div>
                <div className="font-medium">
                  {state.verification.issuerId}
                  {state.verification.jurisdiction
                    ? ` · ${state.verification.jurisdiction}`
                    : ''}
                </div>
                <div className="text-muted break-all">
                  {state.verification.issuerDomain}
                </div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Scope</div>
                <div className="font-medium">{state.verification.scope}</div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Issued</div>
                <div className="font-medium">{fmtTime(state.verification.issuedAt)}</div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase text-muted">Expires</div>
                <div className="font-medium">{fmtTime(state.verification.expiresAt)}</div>
              </div>
            </div>

            {state.verification.flags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {state.verification.flags.map((flag) => (
                  <span key={flag} className="text-[10px] px-1.5 py-0.5 rounded border">
                    {flag}
                  </span>
                ))}
              </div>
            )}

            {state.verification.reasons.length > 0 && (
              <ul className="text-[11px] text-red-600 space-y-1">
                {state.verification.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}

            <div className="text-[11px]">
              <div className="font-medium mb-1">
                Authorized attribute names (values never displayed)
              </div>
              {state.verification.attributeNames.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {state.verification.attributeNames.map((name) => (
                    <span key={name} className="text-[10px] px-1.5 py-0.5 rounded border">
                      {name}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-muted">none</span>
              )}
            </div>

            {state.verification.documentDedupKeyHex && (
              <p className="text-[10px] text-muted break-all">
                Document dedup key (correlation handle, not identity):{' '}
                {state.verification.documentDedupKeyHex}
              </p>
            )}

            <details className="text-[10px] text-muted">
              <summary className="cursor-pointer">
                Stored verification snapshot (synthetic demo attributes are not shown)
              </summary>
              <pre className="overflow-x-auto mt-1">
                {JSON.stringify(
                  {
                    version: state.record.version,
                    publishedAt: state.record.publishedAt,
                    issuerSnapshot: state.record.issuerSnapshot,
                  },
                  null,
                  2,
                )}
              </pre>
            </details>
          </section>

          <AccuracyDisclosurePanel />

          <Link className="btn btn-secondary px-3 py-1.5 text-xs inline-flex" to="/tdun">
            <ShieldCheck size={12} /> ← TDUN labs
          </Link>
        </>
      )}
    </div>
  )
}
