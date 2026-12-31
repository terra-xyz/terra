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
  fetchClaimBundle,
  fetchClaims,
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
import VerificationSummaryCard from '../components/verification/VerificationSummaryCard'
import {
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
  Segmented,
} from '../components/ui/DesignKit'
import { DEMO_PARCELS } from '../lib/demoData'
import {
  demoStateForAddress,
  demoVerificationSummary,
  deriveFromClaimBundle,
} from '../lib/verificationState'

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
  parcelStatus: number | null
  observationsCount: number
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
  const demoOpenMode = dataMode === 'demo-open'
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
    if (!publicKey || demoMode || demoOpenMode) return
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
  }, [publicKey, demoMode, demoOpenMode])

  const loadDetail = useCallback(async (address: string) => {
    if (demoMode) return
    setDetailLoading(true)
    setDetailError(null)
    try {
      const bundle = await fetchClaimBundle(connection, address)
      if (!bundle) {
        setDetail(null)
        setDetailError('Claim account was not found at this address on devnet.')
        return
      }
      setDetail({
        claim: bundle.claim,
        evidence: bundle.evidence,
        attestations: bundle.attestations,
        reviews: bundle.reviews,
        claimSignatures:
          bundle.signatures.find((entry) => entry.address === address)?.signatures ?? [],
        parcelStatus: bundle.parcel?.status ?? null,
        observationsCount: bundle.observations.length,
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

  const detailSummary = useMemo(() => {
    if (!detail) return null
    return deriveFromClaimBundle({
      claim: detail.claim,
      parcel: detail.parcelStatus != null ? { status: detail.parcelStatus } : null,
      evidence: detail.evidence,
      observations: Array.from({ length: detail.observationsCount }, () => null),
      attestations: detail.attestations,
      reviews: detail.reviews,
    }).summary
  }, [detail])

  const demoSummary = useMemo(() => {
    const sample = DEMO_PARCELS[0]
    if (!sample) return null
    return demoVerificationSummary(demoStateForAddress(sample.id), {
      claimAddress: sample.id,
      geometryVersion: 0,
    })
  }, [])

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
      <main className="nx-page clm-page">
        <PageHead
          eyebrow="Verify · claims board"
          title="Claims board"
          icon={FileCheck2}
          description="Claims move from a spatial record to anchored evidence and independent validator review. Demo mode shows the local fixture only — no chain or API calls are made."
          badges={<Pill tone="warn" dot>{t('dataModeDemo')}</Pill>}
        />
        {demoSummary && (
          <ScoreStrip label="Demo claims score">
            <ScoreCard
              label="Fixture state"
              value={demoSummary.state}
              sub={demoSummary.accuracyClass}
              icon={ShieldCheck}
              tone="warn"
              progress={70}
              delay={0}
            />
            <ScoreCard
              label="Evidence"
              value={demoSummary.evidenceCount}
              sub="demo fixture items — not chain state"
              icon={Upload}
              tone="info"
              delay={1}
            />
            <ScoreCard
              label="Quorum"
              value={`${demoSummary.attestationCount} / ${demoSummary.requiredApprovals}`}
              sub="independent demo approvals"
              icon={UserCheck}
              tone="ok"
              delay={2}
            />
            <ScoreCard
              label="Live mode"
              value="Required"
              sub="Chain reads need Live data and a wallet"
              icon={MapPin}
              tone="neutral"
              delay={3}
            />
          </ScoreStrip>
        )}
        <div className="clm-grid-2">
          {demoSummary && (
            <section className="nx-panel clm-card">
              <div className="nx-panel-head">
                <span className="nx-panel-title"><ShieldCheck size={14} /> Demo verification summary</span>
                <Pill tone="warn">not chain state</Pill>
              </div>
              <div className="nx-panel-body">
                <VerificationSummaryCard
                  summary={demoSummary}
                  parcelName={DEMO_PARCELS[0]?.name ?? 'Demo parcel fixture'}
                  demoMode
                />
              </div>
            </section>
          )}
          <section className="nx-panel clm-card clm-demo-cta">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><FilePlus2 size={14} /> Claims live on Solana devnet</span>
            </div>
            <div className="nx-panel-body">
              <p className="nx-panel-note">
                Demo mode is fully local and never queries the chain or the API. The claims board — My claims,
                Validator queue, evidence upload and public parcel readback — runs in Live data mode against the
                configured devnet RPC.
              </p>
              <button type="button" className="nx-btn nx-btn-primary" onClick={() => setDataMode('live')}>
                <ShieldCheck size={14} /> Switch to Live data
              </button>
            </div>
          </section>
        </div>
      </main>
    )
  }

  if (!connected || !publicKey) {
    return (
      <main className="nx-page clm-page">
        <PageHead
          eyebrow="Verify · claims board"
          title="Claims board"
          icon={FileCheck2}
          description="Spatial record → anchored evidence → independent validator quorum. Connect a devnet wallet to view your claims and the validator queue."
          badges={
            <>
              <Pill tone="warn" dot>Wallet not connected</Pill>
              <Pill tone="info">Solana devnet</Pill>
            </>
          }
        />
        <ScoreStrip label="Claims overview">
          <ScoreCard label="My claims" value="—" sub="Connect a wallet to load" icon={FileCheck2} tone="neutral" delay={0} />
          <ScoreCard label="Validator queue" value="—" sub="Open claims awaiting review" icon={UserCheck} tone="neutral" delay={1} />
          <ScoreCard label="Quorum rule" value="2 / 2" sub="Distinct non-submitter approvals" icon={ShieldCheck} tone="info" delay={2} />
          <ScoreCard label="Network" value="Devnet" sub="Public RPC readback" icon={MapPin} tone="accent" delay={3} />
        </ScoreStrip>
        <section className="nx-panel clm-connect-card">
          <div className="nx-panel-body">
            <span className="clm-connect-icon"><ShieldCheck size={24} /></span>
            <h2>Connect a wallet on Solana devnet</h2>
            <p>
              Phantom or any Wallet Standard wallet works. A fresh keypair starts with empty{' '}
              <strong>My claims</strong> and <strong>Validator queue</strong> views.
            </p>
            <WalletMultiButton className="wallet-connect">Connect wallet</WalletMultiButton>
          </div>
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
  const selectedStatus = detail ? claimStatusName(detail.claim.status) : null

  return (
    <main className="nx-page clm-page">
      <PageHead
        eyebrow="Verify · claims board"
        title="Claims board"
        icon={FileCheck2}
        description="Submit a claim, attach anchored evidence and collect independent validator reviews. Approval quorum is two distinct non-submitter wallets."
        badges={
          <>
            <Pill tone="ok" dot>{walletName ? `${walletName} · ` : ''}{wallet ? shortAddress(wallet, 6, 5) : 'connected'}</Pill>
            <Pill tone="info">Solana devnet</Pill>
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="nx-btn nx-btn-secondary"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              className="nx-btn nx-btn-primary"
              onClick={() => setShowCreate((open) => !open)}
            >
              <Plus size={14} /> {showCreate ? 'Close form' : 'Create claim'}
            </button>
          </>
        }
      />

      <ScoreStrip label="Claims board score">
        <ScoreCard
          label="My claims"
          value={myClaims.length}
          sub="Submitted by this wallet"
          icon={FileCheck2}
          tone="accent"
          delay={0}
        />
        <ScoreCard
          label="Validator queue"
          value={queue.length}
          sub="Open claims awaiting review"
          icon={UserCheck}
          tone="info"
          delay={1}
        />
        <ScoreCard
          label="Selected quorum"
          value={detail ? `${detail.claim.attestationCount} / ${detail.claim.requiredAttestations}` : '—'}
          sub={detail ? claimStatusLabel(detail.claim.status) : 'Select a claim to inspect'}
          icon={ShieldCheck}
          tone={quorumReached ? 'ok' : detail ? 'warn' : 'neutral'}
          progress={detail ? Math.min(100, (detail.claim.attestationCount / Math.max(1, detail.claim.requiredAttestations)) * 100) : 0}
          delay={2}
        />
        <ScoreCard
          label="Anchored evidence"
          value={detail ? detail.evidence.length : '—'}
          sub={detail ? `${detail.reviews.length} review(s) · ${detail.observationsCount} observation(s)` : 'Evidence + reviews for selection'}
          icon={Upload}
          tone={detail ? (detail.evidence.length ? 'ok' : 'neutral') : 'neutral'}
          delay={3}
        />
      </ScoreStrip>

      <nav className="clm-tabs" aria-label="Claims views">
        <button
          type="button"
          className={`clm-tab${tab === 'mine' ? ' is-active' : ''}`}
          aria-pressed={tab === 'mine'}
          onClick={() => setTab('mine')}
        >
          <span className="clm-tab-icon"><FileCheck2 size={15} /></span>
          <span className="clm-tab-copy"><strong>My claims</strong><small>Your submitted claims</small></span>
          <span className="clm-tab-count">{myClaims.length}</span>
        </button>
        <button
          type="button"
          className={`clm-tab${tab === 'queue' ? ' is-active' : ''}`}
          aria-pressed={tab === 'queue'}
          onClick={() => setTab('queue')}
        >
          <span className="clm-tab-icon"><UserCheck size={15} /></span>
          <span className="clm-tab-copy"><strong>Validator queue</strong><small>Open claims for review</small></span>
          <span className="clm-tab-count">{queue.length}</span>
        </button>
      </nav>

      {loadError && (
        <div className="nx-alert nx-alert-err clm-alert" role="alert">
          <XCircle size={15} /> Could not load claims from devnet: {loadError}
        </div>
      )}

      {created && (
        <section className="nx-alert nx-alert-ok clm-alert clm-created" role="status">
          <CheckCircle2 size={16} />
          <div>
            <strong>Claim created: {created.label} · {created.region}</strong>
            <div className="clm-inline-links">
              <span>
                Claim address <code>{created.claimAddress}</code>{' '}
                <a href={explorerAddressUrl(created.claimAddress)} target="_blank" rel="noreferrer">
                  Explorer <ExternalLink size={10} />
                </a>
              </span>
              <span>
                Transaction <code>{shortAddress(created.txSignature, 10, 8)}</code>{' '}
                <a href={explorerTxUrl(created.txSignature)} target="_blank" rel="noreferrer">
                  Explorer <ExternalLink size={10} />
                </a>
              </span>
            </div>
          </div>
        </section>
      )}

      {showCreate && (
        <section className="nx-panel clm-create-card">
          <div className="nx-panel-head">
            <span className="nx-panel-title"><FilePlus2 size={14} /> Create a claim</span>
            <Pill tone="info">terra_registry · devnet</Pill>
          </div>
          <div className="nx-panel-body">
            <p className="nx-panel-note clm-create-intro">
              Click four or more parcel corners on the shared Atlas map, enter a label and a two-letter region.
              The claim and parcel are written to <span className="nx-mono">terra_registry</span> on devnet.
            </p>
            <form className="clm-create-grid" onSubmit={(e) => void submitClaim(e)}>
              <div className="clm-map-wrap">
                <Suspense fallback={<div className="clm-map-loading"><Loader2 size={16} className="spin" /> Loading map…</div>}>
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
                <div className="clm-map-foot">
                  <span>
                    <MapPin size={12} /> {drawVertices.length} points
                    {ring.length >= 3 && (
                      <span className={ringValidation.ok ? 'clm-check ok' : 'clm-check bad'}>
                        {ringValidation.ok ? 'valid polygon' : ringValidation.reason}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost nx-btn-sm"
                    onClick={() => setDrawVertices([])}
                    disabled={drawVertices.length === 0}
                  >
                    Clear polygon
                  </button>
                </div>
              </div>
              <div className="clm-create-fields">
                <label className="nx-field">
                  <span className="nx-field-label">Parcel label</span>
                  <input
                    className="nx-input"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="e.g. Soa Plot A-12"
                    maxLength={96}
                    required
                  />
                </label>
                <label className="nx-field">
                  <span className="nx-field-label">Region (2-letter code)</span>
                  <input
                    className="nx-input nx-input-mono"
                    value={region}
                    onChange={(e) => setRegion(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2))}
                    placeholder="CM"
                    maxLength={2}
                    required
                  />
                </label>
                <p className="nx-panel-note">
                  The region is committed in the claim statement hash and parcel name. Polygon coordinates are
                  hashed into the parcel id and geometry hash.
                </p>
                {createError && <div className="nx-alert nx-alert-err" role="alert"><XCircle size={14} /> {createError}</div>}
                <button
                  type="submit"
                  className="nx-btn nx-btn-primary"
                  disabled={creating || !label.trim() || region.length !== 2 || !ringValidation.ok}
                >
                  {creating ? <Loader2 size={14} className="spin" /> : <FilePlus2 size={14} />}
                  {creating ? 'Writing claim to devnet…' : 'Write claim on devnet'}
                </button>
              </div>
            </form>
          </div>
        </section>
      )}

      <div className="clm-layout">
        <section className="nx-panel clm-list-panel">
          <div className="nx-panel-head">
            <span className="nx-panel-title">
              {tab === 'mine' ? <><FileCheck2 size={14} /> My claims</> : <><UserCheck size={14} /> Validator queue</>}
            </span>
            <span className="nx-pill nx-pill-neutral">{tab === 'mine' ? myClaims.length : queue.length}</span>
          </div>
          <div className="nx-panel-body clm-list-body">
            {tab === 'mine' ? (
              loading && myClaims.length === 0 ? (
                <div className="nx-empty"><Loader2 size={18} className="spin" /> Loading…</div>
              ) : myClaims.length === 0 ? (
                <div className="nx-empty">
                  <FileCheck2 size={22} />
                  <strong>No claims yet.</strong>
                  <p>Connect a fresh keypair, create a claim, and its address will appear here.</p>
                </div>
              ) : (
                <div className="clm-rows">
                  {myClaims.map((claim) => (
                    <button
                      key={claim.address}
                      type="button"
                      className={`clm-row${selectedAddress === claim.address ? ' is-active' : ''}`}
                      onClick={() => selectClaim(claim.address)}
                    >
                      <span className="clm-row-main">
                        <strong>{shortAddress(claim.address, 8, 6)}</strong>
                        <small>{claim.evidenceCount} evidence · {claim.attestationCount}/{claim.requiredAttestations} attestations</small>
                      </span>
                      <Pill tone={claim.status === 2 ? 'ok' : claim.status === 3 ? 'err' : 'info'}>
                        {claimStatusLabel(claim.status)}
                      </Pill>
                    </button>
                  ))}
                </div>
              )
            ) : loading && queue.length === 0 ? (
              <div className="nx-empty"><Loader2 size={18} className="spin" /> Loading…</div>
            ) : queue.length === 0 ? (
              <div className="nx-empty">
                <UserCheck size={22} />
                <strong>No open claims in the queue.</strong>
                <p>Open claims from other wallets appear here with their evidence for independent review.</p>
              </div>
            ) : (
              <div className="clm-rows">
                {queue.map((claim) => {
                  const own = claim.submittedBy === wallet
                  return (
                    <button
                      key={claim.address}
                      type="button"
                      className={`clm-row${selectedAddress === claim.address ? ' is-active' : ''}`}
                      onClick={() => selectClaim(claim.address)}
                    >
                      <span className="clm-row-main">
                        <strong>{shortAddress(claim.address, 8, 6)}</strong>
                        <small>
                          {claim.evidenceCount} evidence · {claim.attestationCount}/{claim.requiredAttestations} approvals
                          {own ? ' · your claim' : ''}
                        </small>
                      </span>
                      <Pill tone={claim.status === 2 ? 'ok' : 'info'}>{claimStatusLabel(claim.status)}</Pill>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </section>

        <section className="nx-panel clm-detail-panel">
          {!selectedAddress ? (
            <div className="nx-empty clm-detail-empty">
              <ShieldCheck size={24} />
              <strong>Select a claim to inspect it.</strong>
              <p>Evidence URLs, hash re-checks, validator addresses, transaction signatures and quorum progress appear here.</p>
            </div>
          ) : detailLoading && !detail ? (
            <div className="nx-empty"><Loader2 size={18} className="spin" /> Loading claim…</div>
          ) : detailError ? (
            <div className="nx-panel-body">
              <div className="nx-alert nx-alert-err" role="alert"><XCircle size={14} /> {detailError}</div>
            </div>
          ) : detail ? (
            <div className="clm-detail">
              <div className="nx-panel-head clm-detail-head">
                <div>
                  <span className="nx-eyebrow">Claim record</span>
                  <h2>Claim {shortAddress(detail.claim.address, 10, 6)}</h2>
                  <p className="clm-address-line">
                    <code>{detail.claim.address}</code>
                    <a href={explorerAddressUrl(detail.claim.address)} target="_blank" rel="noreferrer">
                      Explorer <ExternalLink size={10} />
                    </a>
                    <Link to={`/parcel/${detail.claim.address}`}>
                      Public record <ArrowRight size={11} />
                    </Link>
                  </p>
                </div>
                <Pill tone={detail.claim.status === 2 ? 'ok' : detail.claim.status === 3 ? 'err' : detail.claim.status === 4 ? 'warn' : 'info'}>
                  {selectedStatus ? claimStatusLabel(detail.claim.status) : ''}
                </Pill>
              </div>
              <div className="clm-detail-body">
                {detailSummary && (
                  <div className="clm-summary-wrap">
                    <VerificationSummaryCard summary={detailSummary} compact />
                  </div>
                )}

                <div className="clm-facts">
                  <div><span>Submitter</span><code>{detail.claim.submittedBy}</code></div>
                  <div><span>Parcel</span><code>{detail.claim.parcel}</code></div>
                  <div><span>Statement hash</span><code>{Array.from(detail.claim.statementHash).map((b) => b.toString(16).padStart(2, '0')).join('')}</code></div>
                  <div><span>Quorum</span><strong>{detail.claim.attestationCount} / {detail.claim.requiredAttestations} approvals</strong></div>
                  <div><span>Claim type</span><strong>{detail.claim.claimType === 1 ? 'Boundary' : `Type ${detail.claim.claimType}`}</strong></div>
                  <div><span>Version</span><strong>v{detail.claim.version}</strong></div>
                </div>

                <section className="clm-sub">
                  <div className="clm-subhead">
                    <h3>Evidence</h3>
                    <span>{detail.evidence.length} item{detail.evidence.length === 1 ? '' : 's'}</span>
                  </div>
                  <ClaimEvidenceList evidence={detail.evidence} />
                  {uploaded && (
                    <div className="clm-upload-result">
                      <strong>Evidence anchored on-chain</strong>
                      <div>SHA-256 <code>{uploaded.sha256Hex}</code></div>
                      <div>
                        URL{' '}
                        {resolveEvidenceUrl(uploaded.storageReference) ? (
                          <a href={resolveEvidenceUrl(uploaded.storageReference) ?? '#'} target="_blank" rel="noreferrer">
                            {uploaded.url} <ExternalLink size={10} />
                          </a>
                        ) : (
                          <code>{uploaded.storageReference}</code>
                        )}
                      </div>
                      <div>Evidence PDA <code>{uploaded.evidenceAddress}</code></div>
                      <div>EvidenceManifest PDA <code>{uploaded.manifestAddress}</code></div>
                      <div>EvidenceArtifact PDA <code>{uploaded.artifactAddress}</code></div>
                      <div>
                        Transaction <code>{shortAddress(uploaded.txSignature, 10, 8)}</code>{' '}
                        <a href={explorerTxUrl(uploaded.txSignature)} target="_blank" rel="noreferrer">
                          Explorer <ExternalLink size={10} />
                        </a>
                      </div>
                      {uploaded.notice && <p className="nx-panel-note">{uploaded.notice}</p>}
                    </div>
                  )}
                  {isOwner && detailOpen && (
                    <div className="clm-upload-box">
                      <div>
                        <strong><Upload size={14} /> Add evidence</strong>
                        <p>
                          Choose a photo or PDF. SHA-256 is computed in your browser, then the hash + URL are
                          written to the claim's Evidence, EvidenceManifest and EvidenceArtifact PDAs.
                        </p>
                      </div>
                      <label className={`nx-btn nx-btn-secondary clm-upload-label${uploading ? ' is-disabled' : ''}`}>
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
                      <p className="nx-panel-note">
                        Storage providers are configured with <span className="nx-mono">VITE_IPFS_API_URL</span>,{' '}
                        <span className="nx-mono">VITE_ARWEAVE_UPLOAD_URL</span> or{' '}
                        <span className="nx-mono">VITE_EVIDENCE_UPLOAD_URL</span>. Otherwise the blob stays a
                        local preview and is labelled “Local preview — not publicly resolvable” (never presented
                        as durable or public).
                      </p>
                      {uploadError && <div className="nx-alert nx-alert-err" role="alert"><XCircle size={14} /> {uploadError}</div>}
                    </div>
                  )}
                  {!isOwner && <p className="nx-panel-note">Only the claim submitter can attach evidence to this claim.</p>}
                </section>

                <section className="clm-sub">
                  <div className="clm-subhead">
                    <h3>Validators</h3>
                    <span>{detail.reviews.length} review{detail.reviews.length === 1 ? '' : 's'}</span>
                  </div>
                  {detail.reviews.length === 0 && detail.attestations.length === 0 ? (
                    <p className="nx-panel-note">No validator reviews yet.</p>
                  ) : (
                    <div className="clm-validators">
                      {detail.reviews.map((review) => (
                        <article key={review.address} className="clm-validator-row">
                          <div className="clm-validator-id">
                            <strong>Validator review</strong>
                            <code>{review.reviewer}</code>
                          </div>
                          <Pill tone={review.decision === 0 ? 'ok' : 'err'}>
                            {review.decision === 0 ? 'Approve' : 'Reject'}
                          </Pill>
                          <p>{review.reason || 'No reason recorded.'}</p>
                          <div className="clm-inline-links">
                            <a href={explorerAddressUrl(review.reviewer)} target="_blank" rel="noreferrer">
                              Explorer <ExternalLink size={10} />
                            </a>
                            {review.signatures.map((sig) => (
                              <a key={sig} href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                                tx {shortAddress(sig, 8, 6)} <ExternalLink size={10} />
                              </a>
                            ))}
                          </div>
                        </article>
                      ))}
                      {detail.attestations.map((att) => (
                        <article key={att.address} className="clm-validator-row">
                          <div className="clm-validator-id">
                            <strong>Legacy VC validator</strong>
                            <code>{att.validator}</code>
                          </div>
                          <Pill tone="info">{att.vcType}</Pill>
                          <div className="clm-inline-links">
                            <a href={explorerAddressUrl(att.validator)} target="_blank" rel="noreferrer">
                              Explorer <ExternalLink size={10} />
                            </a>
                            {att.signatures.map((sig) => (
                              <a key={sig} href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                                tx {shortAddress(sig, 8, 6)} <ExternalLink size={10} />
                              </a>
                            ))}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>

                {detailOpen && !isOwner && !existingReview && (
                  <section className="clm-sub clm-review-box">
                    <div className="clm-subhead">
                      <h3><ShieldCheck size={15} /> Review this claim</h3>
                      <span>{detail.claim.requiredAttestations} approvals needed for VERIFIED</span>
                    </div>
                    <form onSubmit={(e) => void submitReview(e)} className="clm-review-form">
                      <div className="clm-field">
                        <span className="nx-field-label">Decision</span>
                        <Segmented
                          ariaLabel="Review decision"
                          value={decision}
                          onChange={(value) => setDecision(value)}
                          options={[
                            { value: 'approve', label: 'Approve' },
                            { value: 'reject', label: 'Reject' },
                          ]}
                        />
                      </div>
                      <label className="nx-field">
                        <span className="nx-field-label">Short reason</span>
                        <textarea
                          className="nx-textarea clm-reason"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          maxLength={128}
                          placeholder={decision === 'approve' ? 'Evidence matches the parcel polygon and label.' : 'Describe what does not match.'}
                          required
                        />
                      </label>
                      <p className="nx-panel-note">
                        Approvals count toward quorum (2 distinct non-owner approvals → VERIFIED);
                        rejections are stored on-chain with their reason and never count toward quorum.
                        Owners cannot review their own claim. This 2-approval quorum is the lightweight,
                        permissionless ClaimReview path; staked/reputation/anti-collusion validator routing
                        (routing.rs, staking.rs) is the separate higher-assurance path used by the vGIS PoC.
                      </p>
                      <button
                        type="submit"
                        className="nx-btn nx-btn-primary"
                        disabled={reviewing || !reason.trim()}
                      >
                        {reviewing ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />}
                        {reviewing
                          ? 'Writing review…'
                          : decision === 'approve'
                            ? 'Submit approval on devnet'
                            : 'Submit rejection on devnet'}
                      </button>
                    </form>
                    {reviewError && <div className="nx-alert nx-alert-err" role="alert"><XCircle size={14} /> {reviewError}</div>}
                    {reviewResult && (
                      <div className="clm-upload-result">
                        <strong>Review submitted on-chain</strong>
                        <div>Validator <code>{wallet}</code></div>
                        {reviewResult.reviewAddress && <div>Review PDA <code>{reviewResult.reviewAddress}</code></div>}
                        <div>
                          Transaction <code>{shortAddress(reviewResult.txSignature, 10, 8)}</code>{' '}
                          <a href={explorerTxUrl(reviewResult.txSignature)} target="_blank" rel="noreferrer">
                            Explorer <ExternalLink size={10} />
                          </a>
                        </div>
                        <div>Quorum {reviewResult.verified ? 'reached — claim VERIFIED' : 'still pending'}</div>
                      </div>
                    )}
                  </section>
                )}

                {detailOpen && isOwner && (
                  <div className="nx-alert nx-alert-info">
                    <ShieldCheck size={15} />
                    <span><strong>Owner cannot review their own claim.</strong> The program rejects self-review on-chain.</span>
                  </div>
                )}

                {detailOpen && existingReview && (
                  <div className="nx-alert nx-alert-ok">
                    <CheckCircle2 size={15} />
                    <span>
                      <strong>This wallet has already reviewed this claim.</strong> Review{' '}
                      {shortAddress(existingReview.address, 8, 6)} —{' '}
                      {existingReview.decision === 0 ? 'approve' : 'reject'}: {existingReview.reason}
                    </span>
                  </div>
                )}

                {detailOpen && quorumReached && detail.claim.status !== 2 && (
                  <button
                    type="button"
                    className="nx-btn nx-btn-primary"
                    onClick={() => void finalize()}
                    disabled={finalizing}
                  >
                    {finalizing ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}
                    Finalize quorum → VERIFIED
                  </button>
                )}

                <section className="clm-sub">
                  <div className="clm-subhead"><h3>Transactions</h3></div>
                  <div className="clm-inline-links">
                    {detail.claimSignatures.length === 0 && <span className="nx-panel-note">No claim transactions indexed yet.</span>}
                    {detail.claimSignatures.map((sig) => (
                      <a key={sig} href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                        {shortAddress(sig, 14, 8)} <ExternalLink size={10} />
                      </a>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <footer className="clm-foot">
        <FileCheck2 size={12} />
        <p>
          Every transaction links to Solana Explorer. Program accounts: Claim, Evidence, EvidenceManifest,
          EvidenceArtifact, Observation, VerificationAttestation, ClaimReview. Devnet beta — soak running,
          capped value, no token, no privacy claims (BETA_PRIVACY_CLAIMS=false).
        </p>
      </footer>
    </main>
  )
}
