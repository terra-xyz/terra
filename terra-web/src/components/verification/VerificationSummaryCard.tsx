// Parcel verification summary card used on the atlas panel and public parcel
// readback page. Every field comes from chain-truth derivation (or a clearly
// labelled demo fixture) — no UI heuristics.
import { Link } from 'react-router-dom'
import {
  ExternalLink,
  FileSearch,
  Gauge,
  History,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { VERIFICATION_STATE_COLORS } from '../../lib/api'
import type { ParcelVerificationSummary } from '../../lib/verificationState'

export interface VerificationSummaryCardProps {
  summary: ParcelVerificationSummary
  parcelName?: string
  demoMode?: boolean
  openDataMode?: boolean
  onOpenEvidence?: () => void
  onShare?: () => void
  onSnapshot?: () => void
  sharing?: boolean
  snapshotBusy?: boolean
  compact?: boolean
}

export default function VerificationSummaryCard({
  summary,
  parcelName,
  demoMode = false,
  openDataMode = false,
  onOpenEvidence,
  onShare,
  onSnapshot,
  sharing = false,
  snapshotBusy = false,
  compact = false,
}: VerificationSummaryCardProps) {
  const style = VERIFICATION_STATE_COLORS[summary.state]
  const lastAttestation =
    summary.lastAttestationAt != null
      ? new Date(summary.lastAttestationAt * 1000).toLocaleString()
      : '—'
  const quorum =
    summary.state === 'validator-verified'
      ? `${Math.max(summary.requiredApprovals, summary.attestationCount)}/${summary.requiredApprovals} approvals`
      : summary.attestationCount > 0
        ? `${summary.attestationCount}/${summary.requiredApprovals} approvals`
        : `0/${summary.requiredApprovals} approvals`
  const parcelHref = summary.claimAddress ? `/parcel/${summary.claimAddress}` : null

  return (
    <section
      className={`verif-summary${compact ? ' is-compact' : ''}`}
      style={{ ['--vs-color' as string]: style.outline, ['--vs-fill' as string]: style.fill }}
      aria-label="Verification summary"
    >
      <header className="verif-summary-head">
        <div className="verif-summary-title">
          <span
            className={`verif-summary-dot${style.dashed ? ' is-dashed' : ''}`}
            aria-hidden="true"
          />
          <div>
            <span className="verif-summary-eyebrow">Verification state</span>
            <strong className="verif-summary-state">{style.label}</strong>
          </div>
        </div>
        {demoMode && <span className="verif-summary-demo">demo fixture — not chain state</span>}
        {openDataMode && (
          <span className="verif-summary-demo">open-data observation — not Terra-verified</span>
        )}
      </header>

      {parcelName && <p className="verif-summary-parcel">{parcelName}</p>}

      <dl className="verif-summary-grid">
        <div>
          <dt><FileSearch size={11} /> Evidence</dt>
          <dd>{summary.evidenceCount} item(s)</dd>
        </div>
        <div>
          <dt><Users size={11} /> Validator quorum</dt>
          <dd>{quorum}</dd>
        </div>
        <div>
          <dt><ShieldCheck size={11} /> Last attestation</dt>
          <dd>{lastAttestation}</dd>
        </div>
        <div>
          <dt><History size={11} /> Geometry version</dt>
          <dd>{summary.geometryVersion != null ? `v${summary.geometryVersion}` : '—'}</dd>
        </div>
        <div>
          <dt><Gauge size={11} /> Accuracy class</dt>
          <dd title={summary.accuracyLabel}>{summary.accuracyClass}</dd>
        </div>
        <div>
          <dt>Parcel status</dt>
          <dd>{summary.parcelStatus}</dd>
        </div>
      </dl>

      {!compact && summary.reasons.length > 0 && (
        <ul className="verif-summary-reasons">
          {summary.reasons.slice(0, 3).map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}

      <div className="verif-summary-actions">
        {onOpenEvidence && (
          <button type="button" className="btn btn-secondary px-2 py-1 text-[11px]" onClick={onOpenEvidence}>
            <FileSearch size={12} /> Evidence
          </button>
        )}
        {onSnapshot && (
          <button
            type="button"
            className="btn btn-secondary px-2 py-1 text-[11px]"
            onClick={onSnapshot}
            disabled={snapshotBusy}
          >
            {snapshotBusy ? 'Capturing…' : 'Proof snapshot'}
          </button>
        )}
        {onShare && (
          <button type="button" className="btn btn-secondary px-2 py-1 text-[11px]" onClick={onShare} disabled={sharing}>
            {sharing ? 'Sharing…' : 'Share card'}
          </button>
        )}
        {parcelHref && (
          <Link className="btn btn-ghost px-2 py-1 text-[11px]" to={parcelHref}>
            Public record <ExternalLink size={11} />
          </Link>
        )}
      </div>
    </section>
  )
}
