import { useState } from 'react'
import { CheckCircle2, ExternalLink, FileText, Image as ImageIcon, RefreshCw, XCircle } from 'lucide-react'
import {
  evidenceTypeLabel,
  explorerAddressUrl,
  explorerTxUrl,
  shortAddress,
  type EvidenceRecord,
} from '../../lib/claims'
import {
  resolveEvidenceUrl,
  verifyEvidenceHash,
  type EvidenceHashCheck,
} from '../../lib/evidenceUpload'

interface Props {
  evidence: EvidenceRecord[]
  emptyText?: string
}

export default function ClaimEvidenceList({ evidence, emptyText }: Props) {
  const [checks, setChecks] = useState<Record<string, EvidenceHashCheck | 'checking'>>({})

  if (evidence.length === 0) {
    return <p className="claims-empty">{emptyText ?? 'No evidence attached yet.'}</p>
  }

  const runCheck = async (item: EvidenceRecord) => {
    setChecks((prev) => ({ ...prev, [item.address]: 'checking' }))
    const result = await verifyEvidenceHash(item.storageReference, item.contentHashHex)
    setChecks((prev) => ({ ...prev, [item.address]: result }))
  }

  return (
    <div className="claim-evidence-list">
      {evidence.map((item) => {
        const url = resolveEvidenceUrl(item.storageReference)
        const check = checks[item.address]
        const Icon = item.evidenceType === 1 ? ImageIcon : FileText
        const localPreview = item.storageReference.startsWith('local://')
        const providerLabel = localPreview
          ? 'Local preview — not publicly resolvable'
          : item.storageReference.startsWith('ipfs://')
            ? 'IPFS'
            : item.storageReference.startsWith('ar://')
              ? 'Arweave'
              : item.storageReference.startsWith('https://') || item.storageReference.startsWith('http://')
                ? 'Public URL'
                : null
        return (
          <article key={item.address} className="claim-evidence-item">
            <div className="claim-evidence-head">
              <span className="claim-badge claim-badge-muted">
                <Icon size={12} /> {evidenceTypeLabel(item.evidenceType)}
              </span>
              <span className="claim-badge claim-badge-muted">#{item.nonce}</span>
              {item.createdAt > 0 && (
                <span className="claim-meta">{new Date(item.createdAt * 1000).toLocaleString()}</span>
              )}
              <a
                className="claim-link"
                href={explorerAddressUrl(item.address)}
                target="_blank"
                rel="noreferrer"
                title="Evidence PDA on Solana Explorer"
              >
                {shortAddress(item.address)} <ExternalLink size={11} />
              </a>
              {item.manifestAddress && (
                <a
                  className="claim-link"
                  href={explorerAddressUrl(item.manifestAddress)}
                  target="_blank"
                  rel="noreferrer"
                  title="EvidenceManifest PDA on Solana Explorer"
                >
                  Manifest {shortAddress(item.manifestAddress)} <ExternalLink size={11} />
                </a>
              )}
              {item.artifactAddress && (
                <a
                  className="claim-link"
                  href={explorerAddressUrl(item.artifactAddress)}
                  target="_blank"
                  rel="noreferrer"
                  title="EvidenceArtifact PDA on Solana Explorer"
                >
                  Artifact {shortAddress(item.artifactAddress)} <ExternalLink size={11} />
                </a>
              )}
              {!item.manifestAddress && (
                <span className="claim-badge claim-badge-muted" title="Legacy claim-bound Evidence PDA without a claim EvidenceManifest PDAs">
                  Legacy Evidence PDA
                </span>
              )}
            </div>
            <div className="claim-field">
              <span className="claim-field-label">SHA-256</span>
              <code className="claim-hash" title={item.contentHashHex}>{item.contentHashHex}</code>
            </div>
            <div className="claim-field">
              <span className="claim-field-label">Storage URL</span>
              <span className="claim-url-row">
                <code className="claim-url" title={item.storageReference}>{item.storageReference}</code>
                {url && (
                  <a className="claim-link" href={url} target="_blank" rel="noreferrer">
                    open <ExternalLink size={11} />
                  </a>
                )}
              </span>
              {providerLabel && (
                <span className="claim-badge claim-badge-muted">{providerLabel}</span>
              )}
            </div>
            <div className="claim-evidence-actions">
              <button
                type="button"
                className="btn btn-secondary px-2 py-1 text-[11px] gap-1"
                onClick={() => void runCheck(item)}
                disabled={check === 'checking'}
              >
                <RefreshCw size={12} className={check === 'checking' ? 'spin' : ''} />
                {check === 'checking' ? 'Re-checking…' : 'Re-check hash'}
              </button>
              {check && check !== 'checking' && (
                <span className={`claim-check ${check.ok ? 'ok' : 'bad'}`}>
                  {check.ok ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                  {check.message}
                </span>
              )}
              {item.signatures.map((signature) => (
                <a
                  key={signature}
                  className="claim-link claim-tx-link"
                  href={explorerTxUrl(signature)}
                  target="_blank"
                  rel="noreferrer"
                  title={signature}
                >
                  tx {shortAddress(signature, 6, 4)} <ExternalLink size={10} />
                </a>
              ))}
            </div>
          </article>
        )
      })}
    </div>
  )
}
