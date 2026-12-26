import { useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, FileLock2, Loader2, ShieldCheck } from 'lucide-react'
import EvidenceAccessPolicyPanel from '../components/verification/EvidenceAccessPolicyPanel'
import {
  confirmDocument,
  DocumentApiError,
  getDocument,
  processDocument,
  rejectDocument,
  uploadDocument,
  type DocumentRequestView,
  type PurgeReceipt,
  type TierZeroDisclosure,
} from '../lib/documents'
import { useWallet } from '../lib/wallet'
import type { WalletRequestSigner } from '../lib/signedRequest'

type Busy = 'upload' | 'process' | 'confirm' | 'reject' | 'refresh' | null

function describeError(error: unknown): string {
  if (error instanceof DocumentApiError) {
    if (error.status === 503) {
      return `${error.message} — Document processing fails closed: encrypted bytes stay quarantined until rejected or TTL expiry, and the request keeps the quarantined status.`
    }
    if (error.status === 403) {
      return `${error.message} — Distinct-caller confirmation requires a validator wallet different from the uploader.`
    }
    if (error.status === 404) {
      return `${error.message} — The request does not exist (purged, expired, or never uploaded).`
    }
    if (error.status === 401) {
      return `${error.message} — Connect a wallet whose signature the intake API can verify.`
    }
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}

export default function DocumentVerificationPage() {
  const { publicKey, signMessage, connected } = useWallet()
  const [file, setFile] = useState<File | null>(null)
  const [doc, setDoc] = useState<DocumentRequestView | null>(null)
  const [disclosure, setDisclosure] = useState<TierZeroDisclosure | null>(null)
  const [receipt, setReceipt] = useState<PurgeReceipt | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)

  const signer: WalletRequestSigner | null =
    publicKey && signMessage
      ? { wallet: publicKey.toBase58(), signMessage }
      : null

  async function run(action: Busy, fn: (s: WalletRequestSigner) => Promise<void>) {
    if (!signer) {
      setError('Connect a wallet with message signing to use the signed document-intake API.')
      return
    }
    setBusy(action)
    setError(null)
    try {
      await fn(signer)
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(null)
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0] ?? null
    setFile(next)
    setError(null)
  }

  async function handleUpload() {
    if (!file) return
    await run('upload', async (s) => {
      setDisclosure(null)
      setReceipt(null)
      const uploaded = await uploadDocument(file, s)
      setDoc(uploaded)
      setFile(null)
    })
  }

  async function handleProcess() {
    if (!doc || !signer) return
    await run('process', async (s) => {
      try {
        const processed = await processDocument(doc.id, s)
        setDoc(processed)
      } catch (err) {
        if (err instanceof DocumentApiError && err.status === 503) {
          // Re-read metadata so the UI reflects the server's current state.
          try {
            setDoc(await getDocument(doc.id, s))
          } catch {
            /* keep the last known metadata; surface original error below */
          }
        }
        throw err
      }
    })
  }

  async function handleConfirm() {
    if (!doc || !signer) return
    await run('confirm', async (s) => {
      const result = await confirmDocument(doc.id, s)
      setDisclosure(result)
      setDoc(await getDocument(doc.id, s))
    })
  }

  async function handleReject() {
    if (!doc || !signer) return
    await run('reject', async (s) => {
      const result = await rejectDocument(doc.id, s)
      setReceipt(result)
      setDisclosure(null)
      setDoc(null)
    })
  }

  async function handleRefresh() {
    if (!doc || !signer) return
    await run('refresh', async (s) => {
      setDoc(await getDocument(doc.id, s))
    })
  }

  return (
    <div className="st-page space-y-4">
      <header className="land-head">
        <h1 className="land-title">Document Verification</h1>
        <p className="text-xs text-muted">
          Secure ID-document intake (RFC-006 §1.B.6) — A0 needs no document
        </p>
      </header>

      <div className="dm-panel text-xs text-muted space-y-2">
        <p>
          Every action below calls the live signed document-intake API. Encrypted
          bytes enter private quarantine with a TTL; only ciphertext and a wrapped
          key are stored. No raw document bytes, storage refs, wrapped keys or OCR
          values are ever returned, and there is no raw-bytes route.
        </p>
        <p>
          The production default processor fails closed with <strong>503</strong>{' '}
          until a real isolated sandbox (malware scan, CDR, OCR on the safe
          rendition) is deployed. A validator distinct from the uploader must
          confirm; confirmed disclosure is Tier 0 keyed attribute commitments only.
        </p>
      </div>

      <section className="dm-panel space-y-3" aria-label="Document intake actions">
        <div className="flex items-start gap-2">
          <FileLock2 size={16} className="mt-0.5 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold">Signed intake lifecycle</h2>
            <p className="text-[11px] text-muted">
              {connected && signer
                ? `Signing wallet: ${publicKey?.toBase58()}`
                : 'No wallet with message signing is connected.'}
            </p>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 text-xs">
          <label className="text-muted block">
            File (PDF, JPEG or PNG)
            <input
              type="file"
              className="dm-input mt-1"
              accept="application/pdf,image/jpeg,image/png"
              onChange={onFileChange}
            />
            <span className="text-[10px] text-muted block mt-1">
              {file
                ? `${file.name} · ${file.type || 'unknown type'} · ${file.size} bytes`
                : 'No file selected'}
            </span>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <button
              type="button"
              className="btn btn-primary px-3 py-1.5 text-xs"
              disabled={!file || busy !== null || !signer}
              onClick={() => void handleUpload()}
            >
              {busy === 'upload' ? <Loader2 size={12} /> : null}
              Upload for Review
            </button>
            <button
              type="button"
              className="btn btn-secondary px-3 py-1.5 text-xs"
              disabled={!doc || busy !== null || !signer}
              onClick={() => void handleRefresh()}
            >
              Refresh metadata
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded border border-red-300 p-2 text-xs text-red-700 flex items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {doc && (
          <div className="rounded border p-2 text-xs space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">
                Request {doc.id}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded border">
                status: {doc.status}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded border">
                {doc.content_type} · {doc.size_bytes} bytes · {doc.page_count} page(s)
              </span>
            </div>
            <div className="grid gap-1 sm:grid-cols-2 text-[11px]">
              <div>
                keyed commitment: <code>{doc.keyed_commitment}</code>
              </div>
              <div>
                uploader commitment: <code>{doc.uploaded_by_commitment}</code>
              </div>
              <div>forensic session: {doc.forensic_session}</div>
              <div>
                scan: {doc.scan_passed === null ? 'not run' : doc.scan_passed ? 'passed' : 'failed'}
                {doc.scan_engine ? ` (${doc.scan_engine})` : ''} · CDR:{' '}
                {doc.cdr_applied ? 'applied' : 'not applied'}
              </div>
              <div>
                OCR attribute names:{' '}
                {doc.ocr_attributes.length > 0 ? doc.ocr_attributes.join(', ') : 'none yet'}
              </div>
              <div>expires: {new Date(doc.expires_at).toLocaleString()}</div>
              {doc.confirmed_by_commitment && (
                <div className="sm:col-span-2">
                  confirmed by commitment: <code>{doc.confirmed_by_commitment}</code>
                  {doc.confirmed_at
                    ? ` at ${new Date(doc.confirmed_at).toLocaleString()}`
                    : ''}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-secondary px-3 py-1.5 text-xs"
                disabled={doc.status !== 'quarantined' || busy !== null || !signer}
                onClick={() => void handleProcess()}
              >
                {busy === 'process' ? <Loader2 size={12} /> : null}
                Process in sandbox
              </button>
              <button
                type="button"
                className="btn btn-secondary px-3 py-1.5 text-xs"
                disabled={doc.status !== 'processed' || busy !== null || !signer}
                onClick={() => void handleConfirm()}
              >
                {busy === 'confirm' ? <Loader2 size={12} /> : null}
                Distinct validator confirms
              </button>
              <button
                type="button"
                className="btn btn-ghost px-3 py-1.5 text-xs"
                disabled={
                  (doc.status !== 'quarantined' && doc.status !== 'processed') ||
                  busy !== null ||
                  !signer
                }
                onClick={() => void handleReject()}
              >
                {busy === 'reject' ? <Loader2 size={12} /> : null}
                Reject / purge
              </button>
            </div>
            <p className="text-[10px] text-muted">
              Processing is uploader-only; confirmation requires a distinct validator
              wallet (use another wallet or the validator queue with a second signer).
            </p>
          </div>
        )}

        {doc && doc.status === 'quarantined' && (
          <p className="text-[11px] text-muted">
            Quarantined: only encrypted ciphertext and a wrapped key exist. Awaiting
            an isolated sandbox processor; the default fails closed with 503.
          </p>
        )}
        {doc && doc.status === 'processed' && (
          <p className="text-[11px] text-muted">
            Processed: scan passed and CDR safe rendition produced with a per-session
            forensic mark. Waiting for a distinct validator to confirm.
          </p>
        )}

        {disclosure && (
          <div className="rounded border p-2 text-xs space-y-1">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldCheck size={14} className="text-emerald-700" />
              Confirmed · Tier {disclosure.disclosure_tier}{' '}
              {disclosure.status === 'confirmed' ? '' : `(${disclosure.status})`}
            </div>
            <div>
              request_id: <code>{disclosure.request_id}</code>
            </div>
            <div>
              keyed_commitment: <code>{disclosure.keyed_commitment}</code>
            </div>
            {disclosure.ocr_commitment && (
              <div>
                ocr_commitment: <code>{disclosure.ocr_commitment}</code>
              </div>
            )}
            <div>confirmed_at: {new Date(disclosure.confirmed_at).toLocaleString()}</div>
            <div>attribute_commitments (keyed, never raw values):</div>
            <pre className="text-[10px] whitespace-pre-wrap overflow-x-auto">
              {JSON.stringify(disclosure.attribute_commitments, null, 2)}
            </pre>
          </div>
        )}

        {receipt && (
          <div className="rounded border p-2 text-xs space-y-1">
            <div className="font-semibold">Rejected / purged</div>
            <p className="text-muted">
              Request {receipt.id} — storage_purged: {String(receipt.storage_purged)} ·
              key_destroyed: {String(receipt.key_destroyed)}. Exact stored ciphertext
              bytes were purged and the wrapped-key row was deleted; only a
              non-identifying audit line remains.
            </p>
          </div>
        )}
      </section>

      <EvidenceAccessPolicyPanel />

      <div className="flex flex-wrap gap-2">
        <Link className="btn btn-secondary px-3 py-1.5 text-xs" to="/identity/validators">
          Validator Queue →
        </Link>
        <Link className="btn btn-ghost px-3 py-1.5 text-xs" to="/tdun">
          ← TDUN
        </Link>
      </div>
    </div>
  )
}
