import { MomDemoShell } from '../components/mom/MomDemoShell'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui'
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FilePlus2,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  UserCheck,
  XCircle,
} from 'lucide-react'
import {
  addEvidenceOnChain,
  claimStatusLabel,
  claimStatusName,
  createClaimOnChain,
  evidenceTypeForFile,
  explorerAddressUrl,
  explorerTxUrl,
  fetchClaims,
  fetchClaimTransactions,
  fetchEnrichedClaim,
  fetchMyClaims,
  finalizeClaimOnChain,
  isClaimOpen,
  prepareClaimDraft,
  shortAddress,
  submitClaimReviewOnChain,
  validateClaimRing,
  type AttestationDecision,
  type AttestationRecord,
  type ClaimReviewRecord,
  type ClaimAccount,
  type EvidenceRecord,
} from '../lib/claims'
import {
  isPdfOrImage,
  resolveEvidenceUrl,
  uploadEvidenceBlob,
  type UploadedEvidence,
} from '../lib/evidenceUpload'
import { connection, useWallet } from '../lib/wallet'
import { useAppStore } from '../store/appStore'
import { useLocale } from '../lib/locale'
import { hexToBytes } from '../lib/codec'
import { PILOT_FOCUS } from '../lib/constants'
import type { DrawVertex } from '../components/map/TerraGlobe'
import ClaimEvidenceList from '../components/claims/ClaimEvidenceList'

const AtlasMap = lazy(() => import('../components/map/AtlasMap'))

const BOARD_MAP_FOCUS = {
  longitude: PILOT_FOCUS.longitude,
  latitude: PILOT_FOCUS.latitude,
  height: 2200,
  duration: 0,
}

interface ClaimDetail {
  claim: ClaimAccount
  evidence: EvidenceRecord[]
  attestations: AttestationRecord[]
  reviews: ClaimReviewRecord[]
  claimSignatures: string[]
}

interface CreatedClaim {
  claimAddress: string
  txSignature: string
  label: string
  region: string
  parcelAddress: string
}

interface UploadResult extends UploadedEvidence {
  evidenceAddress: string
  manifestAddress: string
  artifactAddress: string
  txSignature: string
}

interface ReviewResult {
  txSignature: string
  reviewAddress: string
  verified: boolean
  decision: AttestationDecision
  reason: string
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function ClaimsBoardPage() {
  const { t } = useLocale()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const { publicKey, send, connected, walletName } = useWallet()
  const wallet = publicKey?.toBase58() ?? null

  const [tab, setTab] = useState<'mine' | 'queue'>('mine')
  const [myClaims, setMyClaims] = useState<ClaimAccount[]>([])
  const [allClaims, setAllClaims] = useState<ClaimAccount[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [label, setLabel] = useState('')
  const [region, setRegion] = useState('CM')
  const [drawVertices, setDrawVertices] = useState<DrawVertex[]>([])
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [created, setCreated] = useState<CreatedClaim | null>(null)

  const [selectedAddress, setSelectedAddress] = useState<string | null>(null)
  const [detail, setDetail] = useState<ClaimDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploaded, setUploaded] = useState<UploadResult | null>(null)

  const [decision, setDecision] = useState<AttestationDecision>('approve')
  const [reason, setReason] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null)
  const [finalizing, setFinalizing] = useState(false)

  const load = useCallback(async () => {
    if (!publicKey || demoMode) return
    setLoading(true)
    setLoadError(null)
    try {
      const address = publicKey.toBase58()
      const [mine, all] = await Promise.all([
        fetchMyClaims(connection, address),
        fetchClaims(connection),
      ])
      setMyClaims(mine)
      setAllClaims(all)
    } catch (error) {
      setLoadError(errorText(error))
    } finally {
      setLoading(false)
    }
  }, [publicKey, demoMode])

  const loadDetail = useCallback(async (address: string) => {
    if (demoMode) return
    setDetailLoading(true)
    setDetailError(null)
    try {
      const enriched = await fetchEnrichedClaim(connection, address)
      if (!enriched) {
        setDetail(null)
        setDetailError('Claim account was not found at this address on devnet.')
        return
      }
      const signatures = await fetchClaimTransactions(connection, address, 6)
      setDetail({
        claim: enriched.claim,
        evidence: enriched.evidence,
        attestations: enriched.attestations,
        reviews: enriched.reviews,
        claimSignatures: signatures,
      })
    } catch (error) {
      setDetail(null)
      setDetailError(errorText(error))
    } finally {
      setDetailLoading(false)
    }
  }, [demoMode])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void load()
    })
    return () => {
      cancelled = true
    }
  }, [load])

  useEffect(() => {
    if (!selectedAddress) return
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void loadDetail(selectedAddress)
    })
    return () => {
      cancelled = true
    }
  }, [selectedAddress, loadDetail])

  const queue = useMemo(
    () => allClaims.filter((claim) => isClaimOpen(claim.status)),
    [allClaims],
  )

  const ring = useMemo(
    () => drawVertices.map((v) => [v.lon, v.lat] as [number, number]),
    [drawVertices],
  )
  const ringValidation = useMemo(() => validateClaimRing(ring), [ring])

  const onVertexAdd = useCallback((vertex: DrawVertex) => {
    setDrawVertices((prev) => (prev.length >= 24 ? prev : [...prev, vertex]))
  }, [])

  const selectClaim = useCallback((address: string) => {
    setSelectedAddress(address)
    setUploaded(null)
    setUploadError(null)
    setReviewResult(null)
    setReviewError(null)
    setReason('')
  }, [])

  const submitClaim = async (event: FormEvent) => {
    event.preventDefault()
    if (!publicKey) return
    setCreateError(null)
    setCreating(true)
    try {
      const draft = await prepareClaimDraft({ label, region, ring })
      const result = await createClaimOnChain(
        connection,
        { publicKey, send },
        draft,
      )
      setCreated({
        claimAddress: result.claimAddress,
        txSignature: result.txSignature,
        label: draft.label,
        region: draft.region,
        parcelAddress: draft.parcelAddress,
      })
      setShowCreate(false)
      setLabel('')
      setDrawVertices([])
      setTab('mine')
      selectClaim(result.claimAddress)
      await load()
    } catch (error) {
      setCreateError(errorText(error))
    } finally {
      setCreating(false)
    }
  }

  const handleUpload = async (file: File | null) => {
    if (!file || !publicKey || !detail) return
    setUploadError(null)
    setUploaded(null)
    if (!isPdfOrImage(file)) {
      setUploadError('Choose a photo (image) or a PDF document.')
      return
    }
    setUploading(true)
    try {
      const blob = await uploadEvidenceBlob(file)
      const hashBytes = Uint8Array.from(hexToBytes(blob.sha256Hex))
      const anchored = await addEvidenceOnChain(
        connection,
        { publicKey, send },
        {
          claimAddress: detail.claim.address,
          evidenceType: evidenceTypeForFile(file),
          contentHash: hashBytes,
          storageReference: blob.storageReference,
          observedAt: Math.floor(Date.now() / 1000),
        },
      )
      setUploaded({ ...blob, ...anchored })
      await load()
      await loadDetail(detail.claim.address)
    } catch (error) {
      setUploadError(errorText(error))
    } finally {
      setUploading(false)
    }
  }

  const submitReview = async (event: FormEvent) => {
    event.preventDefault()
    if (!publicKey || !detail) return
    setReviewError(null)
    setReviewResult(null)
    setReviewing(true)
    const trimmedReason = reason.trim()
    try {
      const result = await submitClaimReviewOnChain(
        connection,
        { publicKey, send },
        {
          claimAddress: detail.claim.address,
          decision,
          reason: trimmedReason,
        },
      )
      setReviewResult({
        txSignature: result.txSignature,
        reviewAddress: result.reviewAddress,
        verified: result.verified,
        decision,
        reason: trimmedReason,
      })
      setReason('')
      await load()
      await loadDetail(detail.claim.address)
    } catch (error) {
      setReviewError(errorText(error))
    } finally {
      setReviewing(false)
    }
  }

  const finalize = async () => {
    if (!publicKey || !detail) return
    setFinalizing(true)
    setReviewError(null)
    try {
      const txSignature = await finalizeClaimOnChain(
        connection,
        { publicKey, send },
        detail.claim.address,
      )
      setReviewResult({
        txSignature,
        reviewAddress: '',
        verified: true,
        decision: 'approve',
        reason: 'Quorum finalized',
      })
      await load()
      await loadDetail(detail.claim.address)
    } catch (error) {
      setReviewError(errorText(error))
    } finally {
      setFinalizing(false)
    }
  }

  if (demoMode) {
    return (
      <main className="claims-page page-container">
        <header className="claims-header">
          <div>
            <span className="welcome-section-kicker">{t('dataModeDemo')}</span>
            <h1>Claims board</h1>
          </div>
        </header>
        <section className="lab-card claims-demo-notice">
          <h2>Claims live on Solana devnet — switch to Live data</h2>
          <p>
            Demo mode is fully local and never queries the chain or the API. The
            claims board (My claims, Validator queue, Evidence upload and public
            parcel readback) runs only in Live data mode against the configured
            RPC.
          </p>
          <button type="button" className="btn btn-primary px-3 py-2" onClick={() => setDataMode('live')}>
            Switch to Live data
          </button>
        </section>
      </main>
    )
  }

  if (!connected || !publicKey) {
    return (
      <main className="claims-page page-container">
        <header className="claims-header">
          <div>
            <span className="welcome-section-kicker">Spatial record → evidence → independent validation</span>
            <h1>Claims board</h1>
            <p>Connect a devnet wallet to view your claims and the validator queue.</p>
          </div>
        </header>
        <section className="lab-card claims-connect-card">
          <ShieldCheck size={26} />
          <h2>Connect a wallet on Solana devnet</h2>
          <p>
            Phantom or any Wallet Standard wallet works. A fresh keypair starts
            with empty <strong>My claims</strong> and <strong>Validator queue</strong> views.
          </p>
          <WalletMultiButton className="wallet-connect">Connect wallet</WalletMultiButton>
        </section>
      </main>
    )
  }

  const isOwner = detail ? detail.claim.submittedBy === wallet : false
  const detailOpen = detail ? isClaimOpen(detail.claim.status) : false
  const existingReview = detail && wallet
    ? detail.reviews.find((r) => r.reviewer === wallet)
    : undefined
  const quorumReached = detail
    ? detail.claim.attestationCount >= detail.claim.requiredAttestations
    : false

  return (
    <main className="claims-page page-container">
      <MomDemoShell />
      <header className="claims-header">
        <div>
          <span className="welcome-section-kicker">
            Spatial record → evidence → independent validation
          </span>
          <h1>Claims board</h1>
          <p>
            Wallet {walletName ? `${walletName} · ` : ''}
            <span className="font-mono">{wallet ? shortAddress(wallet, 6, 5) : ''}</span> · devnet
          </p>
        </div>
        <div className="claims-header-actions">
          <button
            type="button"
            className="btn btn-secondary px-2 py-1.5 gap-1"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh
          </button>
          <button
            type="button"
            className="btn btn-primary px-3 py-1.5 gap-1"
            onClick={() => setShowCreate((open) => !open)}
          >
            <Plus size={14} /> {showCreate ? 'Close form' : 'Create claim'}
          </button>
        </div>
      </header>

      <nav className="claims-tabs" role="tablist" aria-label="Claims views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mine'}
          className={tab === 'mine' ? 'active' : ''}
          onClick={() => setTab('mine')}
        >
          <FileCheck2 size={15} /> My claims
          <span className="claims-tab-count">{myClaims.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'queue'}
          className={tab === 'queue' ? 'active' : ''}
          onClick={() => setTab('queue')}
        >
          <UserCheck size={15} /> Validator queue
          <span className="claims-tab-count">{queue.length}</span>
        </button>
      </nav>

      {loadError && (
        <div className="claims-error" role="alert">
          <XCircle size={14} /> Could not load claims from devnet: {loadError}
        </div>
      )}

      {created && (
        <section className="claims-success">
          <CheckCircle2 size={16} />
          <div>
            <strong>Claim created: {created.label} · {created.region}</strong>
            <div className="claims-success-lines">
              <span>
                Claim address <code>{created.claimAddress}</code>{' '}
                <a className="claim-link" href={explorerAddressUrl(created.claimAddress)} target="_blank" rel="noreferrer">
                  Explorer <ExternalLink size={11} />
                </a>
              </span>
              <span>
                Transaction <code>{shortAddress(created.txSignature, 10, 8)}</code>{' '}
                <a className="claim-link" href={explorerTxUrl(created.txSignature)} target="_blank" rel="noreferrer">
                  Explorer <ExternalLink size={11} />
                </a>
              </span>
            </div>
          </div>
        </section>
      )}

      {showCreate && (
        <section className="lab-card claims-create-card">
          <div className="claims-section-head">
            <div>
              <h2><FilePlus2 size={16} /> Create a claim</h2>
              <p>
                Click four (or more) parcel corners on the shared Atlas map,
                enter a label and a two-letter region. The claim and parcel are
                written to <code>terra_registry</code> on devnet.
              </p>
            </div>
          </div>
          <form className="claims-create-grid" onSubmit={(e) => void submitClaim(e)}>
            <div className="claims-map-wrap">
              <Suspense fallback={<div className="claims-map-loading">{t('loadingEllipsis')}</div>}>
                <AtlasMap
                  offChainParcels={[]}
                  roads={[]}
                  pois={[]}
                  buildings={[]}
                  plannedRoads={[]}
                  drawing
                  drawKind="parcel"
                  drawVertices={drawVertices}
                  drawValidity={ringValidation.ok ? 'valid' : ring.length >= 3 ? 'invalid' : 'draft'}
                  drawLabel={ring.length >= 2 ? `${ring.length} points` : null}
                  onDrawVertexAdd={onVertexAdd}
                  onDrawFinish={() => undefined}
                  onParcelClick={() => undefined}
                  viewMode="2d"
                  focus={BOARD_MAP_FOCUS}
                  basemap="imagery"
                  showLabels
                  graphicsTier="medium"
                  autoTier
                />
              </Suspense>
              <div className="claims-map-foot">
                <span>
                  <MapPin size={12} /> {drawVertices.length} points
                  {ring.length >= 3 && (
                    <span className={ringValidation.ok ? 'claim-check ok' : 'claim-check bad'}>
                      {ringValidation.ok ? 'valid polygon' : ringValidation.reason}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost px-2 py-1 text-[11px]"
                  onClick={() => setDrawVertices([])}
                  disabled={drawVertices.length === 0}
                >
                  Clear polygon
                </button>
              </div>
            </div>
            <div className="claims-create-fields">
              <label>
                <span>Parcel label</span>
                <input
                  className="text-input"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Soa Plot A-12"
                  maxLength={96}
                  required
                />
              </label>
              <label>
                <span>Region (2-letter code)</span>
                <input
                  className="text-input"
                  value={region}
                  onChange={(e) => setRegion(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2))}
                  placeholder="CM"
                  maxLength={2}
                  required
                />
              </label>
              <p className="claims-hint">
                The region is committed in the claim statement hash and in the
                parcel name; the current Claim account does not store a separate
                region field. Polygon coordinates are hashed into the parcel id
                and geometry hash.
              </p>
              {createError && <div className="claims-error"><XCircle size={13} /> {createError}</div>}
              <button
                type="submit"
                className="btn btn-primary px-3 py-2 gap-1"
                disabled={creating || !label.trim() || region.length !== 2 || !ringValidation.ok}
              >
                {creating ? <Loader2 size={14} className="spin" /> : <FilePlus2 size={14} />}
                {creating ? 'Writing claim to devnet…' : 'Write claim on devnet'}
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="claims-layout">
        <section className="claims-list-panel lab-card">
          {tab === 'mine' ? (
            <>
              <div className="claims-section-head">
                <h2><FileCheck2 size={16} /> My claims</h2>
                <span className="claims-count">{myClaims.length}</span>
              </div>
              {loading && myClaims.length === 0 ? (
                <div className="claims-empty"><Loader2 size={16} className="spin" /> Loading…</div>
              ) : myClaims.length === 0 ? (
                <div className="claims-empty">
                  <strong>No claims yet.</strong>
                  <p>Connect a fresh keypair, create a claim, and its address will appear here and resolve on Solana Explorer.</p>
                </div>
              ) : (
                <div className="claims-rows">
                  {myClaims.map((claim) => (
                    <button
                      key={claim.address}
                      type="button"
                      className={`claims-row ${selectedAddress === claim.address ? 'active' : ''}`}
                      onClick={() => selectClaim(claim.address)}
                    >
                      <span className="claims-row-main">
                        <strong>{shortAddress(claim.address, 8, 6)}</strong>
                        <small>{claim.evidenceCount} evidence · {claim.attestationCount}/{claim.requiredAttestations} attestations</small>
                      </span>
                      <span className={`claim-badge status-${claimStatusName(claim.status).toLowerCase()}`}>
                        {claimStatusLabel(claim.status)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="claims-section-head">
                <h2><UserCheck size={16} /> Validator queue</h2>
                <span className="claims-count">{queue.length}</span>
              </div>
              {loading && queue.length === 0 ? (
                <div className="claims-empty"><Loader2 size={16} className="spin" /> Loading…</div>
              ) : queue.length === 0 ? (
                <div className="claims-empty">
                  <strong>No open claims in the queue.</strong>
                  <p>Open claims from other wallets appear here with their evidence so independent validators can review them.</p>
                </div>
              ) : (
                <div className="claims-rows">
                  {queue.map((claim) => {
                    const own = claim.submittedBy === wallet
                    return (
                      <button
                        key={claim.address}
                        type="button"
                        className={`claims-row ${selectedAddress === claim.address ? 'active' : ''}`}
                        onClick={() => selectClaim(claim.address)}
                      >
                        <span className="claims-row-main">
                          <strong>{shortAddress(claim.address, 8, 6)}</strong>
                          <small>
                            {claim.evidenceCount} evidence · {claim.attestationCount}/{claim.requiredAttestations} approvals
                            {own ? ' · your claim (locked)' : ''}
                          </small>
                        </span>
                        <span className={`claim-badge status-${claimStatusName(claim.status).toLowerCase()}`}>
                          {claimStatusLabel(claim.status)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </section>

        <section className="claims-detail-panel lab-card">
          {!selectedAddress ? (
            <div className="claims-empty">
              <strong>Select a claim to inspect it.</strong>
              <p>Evidence URLs, hash re-checks, validator addresses, transaction signatures and quorum progress appear here.</p>
            </div>
          ) : detailLoading && !detail ? (
            <div className="claims-empty"><Loader2 size={16} className="spin" /> Loading claim…”</div>
          ) : detailError ? (
            <div className="claims-error" role="alert"><XCircle size={14} /> {detailError}</div>
          ) : detail ? (
            <div className="claims-detail">
              <div className="claims-section-head">
                <div>
                  <h2>Claim {shortAddress(detail.claim.address, 10, 6)}</h2>
                  <p className="claims-address-line">
                    <code>{detail.claim.address}</code>
                    <a className="claim-link" href={explorerAddressUrl(detail.claim.address)} target="_blank" rel="noreferrer">
                      Explorer <ExternalLink size={11} />
                    </a>
                  </p>
                </div>
                <span className={`claim-badge status-${claimStatusName(detail.claim.status).toLowerCase()}`}>
                  {claimStatusLabel(detail.claim.status)}
                </span>
              </div>

              <div className="claims-facts">
                <div><span>Submitter</span><code>{detail.claim.submittedBy}</code></div>
                <div><span>Parcel</span><code>{detail.claim.parcel}</code></div>
                <div><span>Statement hash</span><code>{Array.from(detail.claim.statementHash).map((b) => b.toString(16).padStart(2, '0')).join('')}</code></div>
                <div><span>Quorum</span><strong>{detail.claim.attestationCount} / {detail.claim.requiredAttestations} approvals</strong></div>
                <div><span>Claim type</span><strong>{detail.claim.claimType === 1 ? 'Boundary' : `Type ${detail.claim.claimType}`}</strong></div>
                <div><span>Versions</span><strong>{detail.claim.version}</strong></div>
              </div>

              <div className="claims-subsection">
                <div className="claims-subhead">
                  <h3>Evidence</h3>
                  <span>{detail.evidence.length} item{detail.evidence.length === 1 ? '' : 's'}</span>
                </div>
                <ClaimEvidenceList evidence={detail.evidence} />
                {uploaded && (
                  <div className="claims-upload-result">
                    <strong>Evidence anchored on-chain</strong>
                    <div>
                      SHA-256 <code>{uploaded.sha256Hex}</code>
                    </div>
                    <div>
                      URL{' '}
                      {resolveEvidenceUrl(uploaded.storageReference) ? (
                        <a className="claim-link" href={resolveEvidenceUrl(uploaded.storageReference) ?? '#'} target="_blank" rel="noreferrer">
                          {uploaded.url} <ExternalLink size={11} />
                        </a>
                      ) : (
                        <code>{uploaded.storageReference}</code>
                      )}
                    </div>
                    <div>
                      Evidence PDA <code>{uploaded.evidenceAddress}</code>{' '}
                      <a className="claim-link" href={explorerAddressUrl(uploaded.evidenceAddress)} target="_blank" rel="noreferrer">
                        Explorer <ExternalLink size={11} />
                      </a>
                    </div>
                    <div>
                      EvidenceManifest PDA <code>{uploaded.manifestAddress}</code>{' '}
                      <a className="claim-link" href={explorerAddressUrl(uploaded.manifestAddress)} target="_blank" rel="noreferrer">
                        Explorer <ExternalLink size={11} />
                      </a>
                    </div>
                    <div>
                      EvidenceArtifact PDA <code>{uploaded.artifactAddress}</code>{' '}
                      <a className="claim-link" href={explorerAddressUrl(uploaded.artifactAddress)} target="_blank" rel="noreferrer">
                        Explorer <ExternalLink size={11} />
                      </a>
                    </div>
                    <div>
                      Transaction <code>{shortAddress(uploaded.txSignature, 10, 8)}</code>{' '}
                      <a className="claim-link" href={explorerTxUrl(uploaded.txSignature)} target="_blank" rel="noreferrer">
                        Explorer <ExternalLink size={11} />
                      </a>
                    </div>
                    {uploaded.notice && <p className="claims-hint">{uploaded.notice}</p>}
                  </div>
                )}
                {isOwner && detailOpen && (
                  <div className="claims-upload-box">
                    <div>
                      <strong><Upload size={14} /> Add evidence</strong>
                      <p>Choose a photo or PDF. SHA-256 is computed in your browser, the blob is uploaded to the configured storage provider, then the hash + URL are written to the claim's Evidence, EvidenceManifest and EvidenceArtifact PDAs on devnet.</p>
                    </div>
                    <label className={`btn btn-secondary px-3 py-1.5 upload-label ${uploading ? 'disabled' : ''}`}>
                      {uploading ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                      {uploading ? 'Hashing, uploading & anchoring…' : 'Choose photo or PDF'}
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        disabled={uploading}
                        onChange={(e) => {
                          const file = e.target.files?.[0] ?? null
                          e.currentTarget.value = ''
                          void handleUpload(file)
                        }}
                      />
                    </label>
                    <p className="claims-hint">
                      Public storage providers are configured with <code>VITE_IPFS_API_URL</code>,{' '}
                      <code>VITE_ARWEAVE_UPLOAD_URL</code> or <code>VITE_EVIDENCE_UPLOAD_URL</code>.
                      Without one, the UI clearly labels the blob as a local browser preview.
                    </p>
                    {uploadError && <div className="claims-error" role="alert"><XCircle size={13} /> {uploadError}</div>}
                  </div>
                )}
                {!isOwner && (
                  <p className="claims-hint">Only the claim submitter can attach evidence to this claim.</p>
                )}
              </div>

              <div className="claims-subsection">
                <div className="claims-subhead">
                  <h3>Validators</h3>
                  <span>{detail.reviews.length} review{detail.reviews.length === 1 ? '' : 's'}</span>
                </div>
                {detail.reviews.length === 0 && detail.attestations.length === 0 ? (
                  <p className="claims-empty">No validator reviews yet.</p>
                ) : (
                  <div className="claims-validators">
                    {detail.reviews.map((review) => (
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
                          <code>{shortAddress(review.address, 8, 6)}</code>
                          <span>Reason</span>
                          <span>{review.reason}</span>
                        </div>
                        <div className="claims-validator-txs">
                          {review.signatures.length === 0 && <span className="claims-hint">No transaction signature indexed.</span>}
                          {review.signatures.map((sig) => (
                            <a key={sig} className="claim-link claim-tx-link" href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                              tx {shortAddress(sig, 8, 6)} <ExternalLink size={10} />
                            </a>
                          ))}
                        </div>
                      </article>
                    ))}
                    {detail.attestations.map((att) => (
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
                          <code>{shortAddress(att.address, 8, 6)}</code>
                          <span>{att.vcType}</span>
                        </div>
                        <div className="claims-validator-txs">
                          {att.signatures.length === 0 && <span className="claims-hint">No transaction signature indexed.</span>}
                          {att.signatures.map((sig) => (
                            <a key={sig} className="claim-link claim-tx-link" href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                              tx {shortAddress(sig, 8, 6)} <ExternalLink size={10} />
                            </a>
                          ))}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>

              {detailOpen && !isOwner && !existingReview && (
                <div className="claims-subsection claims-review-box">
                  <div className="claims-subhead">
                    <h3><ShieldCheck size={15} /> Review this claim</h3>
                    <span>{detail.claim.requiredAttestations} approvals needed for VERIFIED</span>
                  </div>
                  <form onSubmit={(e) => void submitReview(e)}>
                    <div className="claims-decision-row" role="group" aria-label="Review decision">
                      <button
                        type="button"
                        className={`btn ${decision === 'approve' ? 'btn-primary' : 'btn-secondary'} px-3 py-1.5`}
                        onClick={() => setDecision('approve')}
                        aria-pressed={decision === 'approve'}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className={`btn ${decision === 'reject' ? 'btn-danger' : 'btn-secondary'} px-3 py-1.5`}
                        onClick={() => setDecision('reject')}
                        aria-pressed={decision === 'reject'}
                      >
                        Reject
                      </button>
                    </div>
                    <label>
                      <span>Short reason</span>
                      <textarea
                        className="text-input claims-reason"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={128}
                        placeholder={decision === 'approve' ? 'Evidence matches the parcel polygon and label.' : 'Describe what does not match.'}
                        required
                      />
                    </label>
                    <p className="claims-hint">
                      The program records a ClaimReview PDA with your decision and short
                      reason. Approvals count toward quorum (2 distinct non-owner approvals
                      → VERIFIED); rejections are stored on-chain with their reason and
                      never count toward quorum. Owners cannot review their own claim.
                    </p>
                    <button type="submit" className="btn btn-primary px-3 py-2 gap-1" disabled={reviewing || !reason.trim()}>
                      {reviewing ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />}
                      {reviewing ? 'Writing review…' : decision === 'approve' ? 'Submit approval on devnet' : 'Submit rejection on devnet'}
                    </button>
                  </form>
                  {reviewError && <div className="claims-error" role="alert"><XCircle size={13} /> {reviewError}</div>}
                  {reviewResult && (
                    <div className="claims-upload-result">
                      <strong>Review submitted on-chain</strong>
                      <div>
                        Validator <code>{wallet}</code>
                      </div>
                      {reviewResult.reviewAddress && (
                        <div>
                          Review PDA <code>{reviewResult.reviewAddress}</code>
                        </div>
                      )}
                      <div>
                        Transaction <code>{shortAddress(reviewResult.txSignature, 10, 8)}</code>{' '}
                        <a className="claim-link" href={explorerTxUrl(reviewResult.txSignature)} target="_blank" rel="noreferrer">
                          Explorer <ExternalLink size={11} />
                        </a>
                      </div>
                      <div>
                        Quorum {reviewResult.verified ? 'reached — claim VERIFIED' : 'still pending'}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {detailOpen && isOwner && (
                <div className="claims-subsection claims-owner-lock">
                  <ShieldCheck size={15} />
                  <span>
                    <strong>Owner cannot review their own claim.</strong> The program
                    rejects self-review on-chain (and the UI disables the form for the
                    owner wallet).
                  </span>
                </div>
              )}

              {detailOpen && existingReview && (
                <div className="claims-subsection claims-owner-lock">
                  <CheckCircle2 size={15} />
                  <span>
                    <strong>This wallet has already reviewed this claim.</strong>{' '}
                    Review {shortAddress(existingReview.address, 8, 6)} —{' '}
                    {existingReview.decision === 0 ? 'approve' : 'reject'}:{' '}
                    {existingReview.reason}
                  </span>
                </div>
              )}

              {detailOpen && quorumReached && detail.claim.status !== 2 && (
                <div className="claims-subsection">
                  <button
                    type="button"
                    className="btn btn-primary px-3 py-2 gap-1"
                    onClick={() => void finalize()}
                    disabled={finalizing}
                  >
                    {finalizing ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}
                    Finalize quorum → VERIFIED
                  </button>
                </div>
              )}

              <div className="claims-subsection">
                <div className="claims-subhead"><h3>Transactions</h3></div>
                <div className="claims-tx-list">
                  {detail.claimSignatures.length === 0 && <span className="claims-hint">No claim transactions indexed yet.</span>}
                  {detail.claimSignatures.map((sig) => (
                    <a key={sig} className="claim-link claim-tx-link" href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                      {shortAddress(sig, 14, 8)} <ExternalLink size={10} />
                    </a>
                  ))}
                </div>
                <p className="claims-hint">
                  Public read-only page:{' '}
                  <Link className="claim-link" to={`/parcel/${detail.claim.address}`}>
                    /parcel/{shortAddress(detail.claim.address, 8, 6)} <ArrowRight size={11} />
                  </Link>
                </p>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <p className="claims-footnote">
        <FileCheck2 size={12} /> Every transaction links to Solana Explorer. Program accounts: Claim, Evidence, EvidenceManifest, EvidenceArtifact, Observation, VerificationAttestation, ClaimReview.
      </p>
    </main>
  )
}
