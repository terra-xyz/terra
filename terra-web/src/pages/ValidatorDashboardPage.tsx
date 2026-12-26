import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import {
  confirmDocument,
  DocumentApiError,
  listDocumentQueue,
  rejectDocument,
  type DocumentQueueItemView,
  type TierZeroDisclosure,
} from '../lib/documents'
import { useWallet } from '../lib/wallet'
import type { WalletRequestSigner } from '../lib/signedRequest'

function describeError(error: unknown): string {
  if (error instanceof DocumentApiError) {
    if (error.status === 403) {
      return `${error.message} — Validation requires a caller distinct from the uploader.`
    }
    if (error.status === 409) {
      return `${error.message} — The request state changed or is not ready for this action.`
    }
    if (error.status === 404) {
      return `${error.message} — The request was purged or expired.`
    }
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}

export default function ValidatorDashboardPage() {
  const { publicKey, signMessage, connected } = useWallet()
  const [queue, setQueue] = useState<DocumentQueueItemView[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [acting, setActing] = useState<string | null>(null)
  const [disclosure, setDisclosure] = useState<TierZeroDisclosure | null>(null)
  const [purgedId, setPurgedId] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const signer: WalletRequestSigner | null =
    publicKey && signMessage
      ? { wallet: publicKey.toBase58(), signMessage }
      : null

  const refresh = useCallback(async (s: WalletRequestSigner) => {
    setLoading(true)
    setError(null)
    try {
      setQueue(await listDocumentQueue(s))
    } catch (err) {
      setQueue(null)
      setError(describeError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!publicKey || !signMessage) return
    const timer = window.setTimeout(() => {
      void refresh({ wallet: publicKey.toBase58(), signMessage })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [publicKey, signMessage, attempt, refresh])

  async function handleConfirm(item: DocumentQueueItemView) {
    if (!signer) return
    setActing(item.id)
    setError(null)
    setDisclosure(null)
    setPurgedId(null)
    try {
      const result = await confirmDocument(item.id, signer)
      setDisclosure(result)
      setQueue((current) => (current ? current.filter((row) => row.id !== item.id) : current))
    } catch (err) {
      setError(describeError(err))
    } finally {
      setActing(null)
    }
  }

  async function handleReject(item: DocumentQueueItemView) {
    if (!signer) return
    setActing(item.id)
    setError(null)
    setDisclosure(null)
    try {
      const receipt = await rejectDocument(item.id, signer)
      setPurgedId(receipt.id)
      setQueue((current) => (current ? current.filter((row) => row.id !== item.id) : current))
    } catch (err) {
      setError(describeError(err))
    } finally {
      setActing(null)
    }
  }

  return (
    <div className="st-page space-y-4">
      <header className="land-head">
        <h1 className="land-title">Validator Dashboard</h1>
        <p className="text-xs text-muted">
          Document verification review queue · signed live API
        </p>
      </header>

      <div className="dm-panel text-xs text-muted space-y-2">
        <p>
          The queue reads processed, unexpired document requests from the signed
          API. Distinct-caller confirmation is enforced server-side: the validator
          wallet must differ from the uploader. Confirming returns only Tier 0
          keyed attribute commitments — never raw OCR values.
        </p>
        <p>
          {connected && signer
            ? `Validator wallet: ${publicKey?.toBase58()}`
            : 'Connect a wallet with message signing to load the validator queue.'}
        </p>
      </div>

      <section className="dm-panel space-y-3" aria-label="Pending validator confirmations">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Pending confirmations</h2>
          <button
            type="button"
            className="btn btn-ghost px-2.5 py-1.5 text-[11px]"
            disabled={!signer || loading}
            onClick={() => setAttempt((value) => value + 1)}
          >
            {loading ? <Loader2 size={12} /> : <RefreshCw size={12} />}
            Refresh queue
          </button>
        </div>

        {error && (
          <div className="rounded border border-red-300 p-2 text-xs text-red-700 flex items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!signer && (
          <p className="text-xs text-muted">
            No signed queue request is made without a connected wallet.
          </p>
        )}

        {signer && loading && queue === null && (
          <p className="text-xs text-muted">Loading signed queue…</p>
        )}

        {signer && !loading && queue !== null && queue.length === 0 && (
          <p className="text-xs text-muted">
            No processed document requests are awaiting validator confirmation.
          </p>
        )}

        {signer && queue !== null && queue.length > 0 && (
          <ul className="space-y-2">
            {queue.map((item) => {
              const busy = acting === item.id
              return (
                <li key={item.id} className="rounded border p-2 text-[11px] space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">Request {item.id}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded border">
                      {item.status}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded border">
                      {item.content_type} · {item.size_bytes} bytes · {item.page_count} page(s)
                    </span>
                  </div>
                  <div className="grid gap-1 sm:grid-cols-2 text-muted">
                    <div>
                      uploader commitment: <code>{item.uploaded_by_commitment}</code>
                    </div>
                    <div>
                      keyed commitment: <code>{item.keyed_commitment}</code>
                    </div>
                    <div>
                      scan: {item.scan_passed ? 'passed' : 'not passed'}
                      {item.scan_engine ? ` (${item.scan_engine})` : ''} · CDR:{' '}
                      {item.cdr_applied ? 'applied' : 'not applied'}
                    </div>
                    <div>
                      OCR attribute names:{' '}
                      {item.ocr_attributes.length > 0
                        ? item.ocr_attributes.join(', ')
                        : 'none'}
                    </div>
                    <div>expires: {new Date(item.expires_at).toLocaleString()}</div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      className="btn btn-secondary px-2.5 py-1 text-[11px]"
                      disabled={busy}
                      onClick={() => void handleConfirm(item)}
                    >
                      {busy ? <Loader2 size={12} /> : null}
                      Confirm (Tier 0)
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost px-2.5 py-1 text-[11px]"
                      disabled={busy}
                      onClick={() => void handleReject(item)}
                    >
                      Reject / purge
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {disclosure && (
          <div className="rounded border p-2 text-xs space-y-1">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldCheck size={14} className="text-emerald-700" />
              Confirmed · Tier {disclosure.disclosure_tier}
            </div>
            <div>
              request_id: <code>{disclosure.request_id}</code>
            </div>
            <div>confirmed_at: {new Date(disclosure.confirmed_at).toLocaleString()}</div>
            <pre className="text-[10px] whitespace-pre-wrap overflow-x-auto">
              {JSON.stringify(disclosure.attribute_commitments, null, 2)}
            </pre>
          </div>
        )}

        {purgedId && (
          <p className="text-xs text-muted">
            Request {purgedId} rejected: exact ciphertext bytes purged and wrapped key
            destroyed; only a non-identifying audit line remains.
          </p>
        )}

        <p className="text-[10px] text-muted">
          • Distinct-caller confirmation required: validator ≠ uploader
          <br />
          • Tier 0 disclosure defaults: keyed attribute commitments only
          <br />
          • Failed AA (`not_aa_verified`) or failed checks fail closed; no raw OCR
          values disclosed
          <br />• Residual sybil multiplier applies per-session, not identity-wide
        </p>
      </section>

      <div className="flex flex-wrap gap-2">
        <Link className="btn btn-secondary px-3 py-1.5 text-xs" to="/identity/verify">
          Document intake →
        </Link>
        <Link className="btn btn-ghost px-3 py-1.5 text-xs" to="/tdun">
          ← TDUN
        </Link>
      </div>
    </div>
  )
}
