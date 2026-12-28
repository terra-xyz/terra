// Evidence drawer: slides over the atlas/demo pages showing the claim's
// chain-anchored evidence records (hashes, manifests, artifacts, storage).
// Live mode reads the ClaimBundle from RPC; demo mode is explicitly labelled
// and never pretends fixture data is chain state.
import { useEffect, useState } from 'react'
import { ExternalLink, FileSearch, Loader2, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  explorerAddressUrl,
  fetchClaimBundle,
  shortAddress,
  type EvidenceRecord,
} from '../../lib/claims'
import { connection } from '../../lib/wallet'
import ClaimEvidenceList from '../claims/ClaimEvidenceList'

export interface EvidenceDrawerProps {
  open: boolean
  onClose: () => void
  claimAddress: string | null
  demoMode?: boolean
  openDataMode?: boolean
  title?: string
}

export default function EvidenceDrawer({
  open,
  onClose,
  claimAddress,
  demoMode = false,
  openDataMode = false,
  title,
}: EvidenceDrawerProps) {
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (demoMode || openDataMode || !claimAddress) {
        setEvidence([])
        setError(null)
        setLoading(false)
        return
      }
      setLoading(true)
      setError(null)
      fetchClaimBundle(connection, claimAddress)
        .then((bundle) => {
          if (cancelled) return
          setEvidence(bundle?.evidence ?? [])
          if (!bundle) setError('No Claim account at this address.')
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, claimAddress, demoMode, openDataMode])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="evidence-drawer-root">
      <div className="evidence-drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        className="evidence-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title ?? 'Evidence drawer'}
      >
        <header className="evidence-drawer-head">
          <div>
            <span className="evidence-drawer-kicker">
              {openDataMode ? 'External observation' : demoMode ? 'Demo fixture' : 'Anchored evidence'}
            </span>
            <h2>
              <FileSearch size={16} />{' '}
              {title ?? (openDataMode ? 'Open-data record' : demoMode ? 'Demo parcel' : 'Parcel evidence')}
            </h2>
            {claimAddress && (
              <p className="evidence-drawer-addr">
                <code>{shortAddress(claimAddress, 10, 6)}</code>
                {!demoMode && !openDataMode && (
                  <a
                    className="claim-link"
                    href={explorerAddressUrl(claimAddress)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Explorer <ExternalLink size={10} />
                  </a>
                )}
              </p>
            )}
          </div>
          <button type="button" className="evidence-drawer-close" onClick={onClose} aria-label="Close evidence drawer">
            <X size={16} />
          </button>
        </header>

        <div className="evidence-drawer-body">
          {demoMode ? (
            <div className="evidence-drawer-demo">
              <p>
                Demo mode is fully local — this parcel uses the bundled sample fixture and no
                on-chain evidence records exist for it.
              </p>
              <p className="text-xs text-muted">
                Switch to Live data to read Evidence, EvidenceManifest and EvidenceArtifact
                accounts directly from the Solana RPC.
              </p>
              {claimAddress ? (
                <Link className="btn btn-secondary px-3 py-1.5" to={`/parcel/${claimAddress}`} onClick={onClose}>
                  Open public record
                </Link>
              ) : null}
            </div>
          ) : openDataMode ? (
            <div className="evidence-drawer-demo">
              <p>
                Open-data mode shows read-only external observations (source geometry and
                provenance are listed in the parcel panel). No Terra claim, evidence manifest,
                or on-chain record is created for these parcels.
              </p>
              <p className="text-xs text-muted">
                Payload digests prove response integrity only — never ownership, legal
                attachment, or physical accuracy.
              </p>
            </div>
          ) : !claimAddress ? (
            <p className="claims-empty">Select a parcel linked to an on-chain claim to inspect its evidence.</p>
          ) : loading ? (
            <div className="claims-empty">
              <Loader2 size={16} className="spin" /> Reading evidence from chain…
            </div>
          ) : error ? (
            <div className="evidence-drawer-error" role="alert">
              <strong>Evidence could not be loaded</strong>
              <p>{error}</p>
            </div>
          ) : (
            <>
              <div className="evidence-drawer-actions">
                <Link className="claim-link" to={`/parcel/${claimAddress}`} onClick={onClose}>
                  Open full public record <ExternalLink size={11} />
                </Link>
              </div>
              <ClaimEvidenceList
                evidence={evidence}
                emptyText="No evidence has been anchored for this claim yet."
              />
            </>
          )}
        </div>
      </aside>
    </div>
  )
}
