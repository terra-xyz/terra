import { useState } from 'react'
import { Link } from 'react-router-dom'

type Stage = 'idle' | 'quarantined' | 'processed' | 'confirmed' | 'rejected'

const TIER_ZERO_SAMPLE = `{
  "request_id": "…",
  "disclosure_tier": 0,
  "status": "confirmed",
  "keyed_commitment": "…",
  "ocr_commitment": "…",
  "attribute_commitments": {
    "full_name": "…",
    "birth_date": "…"
  },
  "confirmed_by_commitment": "…"
}`

export default function DocumentVerificationPage() {
  const [docType, setDocType] = useState<'passport' | 'id_card' | 'birth_certificate'>('passport')
  const [stage, setStage] = useState<Stage>('idle')
  const [fileLabel, setFileLabel] = useState<string | null>(null)

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">Document Verification</h1>
        <p className="text-xs text-muted">
          Secure ID-document intake (RFC-006 §1.B.6) — A0 needs no document
        </p>
      </header>
      <div className="dm-panel text-xs text-muted">
        <p>
          Reference lifecycle demo. The live API quarantines encrypted bytes and fails closed
          with 503 until an isolated sandbox processor (malware scan, CDR, OCR on the safe
          rendition) is deployed. No raw document bytes or OCR values are ever returned.
        </p>

        <div className="mb-3">
          <label className="text-xs text-muted block">Document type</label>
          <select
            className="dm-input"
            value={docType}
            onChange={(e) =>
              setDocType(e.target.value as 'passport' | 'id_card' | 'birth_certificate')
            }
          >
            <option value="passport">Passport</option>
            <option value="id_card">ID Card</option>
            <option value="birth_certificate">Birth Certificate</option>
          </select>
          <label className="text-xs text-muted block mt-2">File (PDF, JPEG or PNG)</label>
          <input
            type="file"
            className="dm-input"
            accept="application/pdf,image/jpeg,image/png"
            onChange={(e) => setFileLabel(e.target.files?.[0]?.name ?? null)}
          />
          <div className="flex flex-wrap gap-2 mt-2">
            <button
              type="button"
              className="btn btn-primary px-3 py-1.5"
              disabled={!fileLabel}
              onClick={() => setStage('quarantined')}
            >
              Upload for Review
            </button>
            <button
              type="button"
              className="btn btn-secondary px-3 py-1.5"
              disabled={stage !== 'quarantined'}
              onClick={() => setStage('processed')}
            >
              Process in sandbox
            </button>
            <button
              type="button"
              className="btn btn-secondary px-3 py-1.5"
              disabled={stage !== 'processed'}
              onClick={() => setStage('confirmed')}
            >
              Distinct validator confirms
            </button>
            <button
              type="button"
              className="btn btn-ghost px-3 py-1.5"
              disabled={stage !== 'quarantined' && stage !== 'processed'}
              onClick={() => setStage('rejected')}
            >
              Reject / purge
            </button>
          </div>
        </div>

        {stage === 'idle' && (
          <p>Choose a document to see the quarantine → process → confirm/reject flow.</p>
        )}
        {stage === 'quarantined' && (
          <p>
            Uploaded {fileLabel ? <strong>{fileLabel}</strong> : 'document'} ({docType}) into
            encrypted private quarantine with a TTL. Only ciphertext is stored; the API holds a
            wrapped key it never unwraps outside the sandbox boundary.
          </p>
        )}
        {stage === 'processed' && (
          <p>
            Sandbox scan passed, CDR safe rendition produced with a per-session forensic mark,
            and OCR extracted attributes. Status is <strong>processed</strong>; only attribute
            names and commitments are exposed. Waiting for a validator distinct from the
            uploader.
          </p>
        )}
        {stage === 'confirmed' && (
          <div>
            <p>
              Validator confirmed. Default disclosure is <strong>Tier 0</strong>: keyed attribute
              commitments only. Raw values are intentionally excluded from every public response.
            </p>
            <code className="block text-[11px] whitespace-pre-wrap">{TIER_ZERO_SAMPLE}</code>
          </div>
        )}
        {stage === 'rejected' && (
          <p>
            Rejected: exact ciphertext bytes were purged from storage and the wrapped key row was
            deleted (cryptographic erasure). A non-identifying audit line retains outcome
            <code>purged</code> or <code>key_destroyed</code>. No raw bytes remain.
          </p>
        )}

        <div className="flex gap-2 mt-3">
          <Link className="btn btn-secondary px-3 py-1.5" to="/identity/validators">
            Validator Queue →
          </Link>
          <Link className="btn btn-ghost px-3 py-1.5" to="/tdun">
            ← TDUN
          </Link>
        </div>
      </div>
    </div>
  )
}
