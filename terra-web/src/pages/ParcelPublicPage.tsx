import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  Fingerprint,
  Hash,
  History,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  Share2,
  ShieldCheck,
  Users,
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
import {
  demoStateForAddress,
  demoVerificationSummary,
  deriveFromClaimBundle,
} from '../lib/verificationState'
import {
  buildProofCardModel,
  downloadBlob,
  drawProofCard,
  proofCardBlob,
  proofCardFilename,
  proofCardText,
  shareProofCard,
} from '../lib/proofSnapshot'
import { DEMO_PARCELS } from '../lib/demoData'
import { api, parseGeoJSON } from '../lib/api'
import { VERIFICATION_STATE_COLORS, type VerificationState } from '../lib/api'
import { polygonAreaM2, polygonPerimeterM, type LonLat } from '../lib/geo'
import {
  AnimatedNumber,
  Pill,
  ScoreCard,
  ScoreStrip,
  SidePanel,
} from '../components/ui/DesignKit'

type MetricId = 'verification' | 'quorum' | 'evidence' | 'validators' | 'geometry' | 'claim' | 'transactions'

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function hex(bytes: Uint8Array | undefined): string {
  if (!bytes) return '—'
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function ringFromGeometryJson(geometry: string | null | undefined): LonLat[] {
  if (!geometry) return []
  const geo = parseGeoJSON<{ type: string; coordinates: number[][][] }>(geometry)
  if (!geo || geo.type !== 'Polygon' || !geo.coordinates[0]) return []
  return geo.coordinates[0].map(([lon, lat]) => [lon, lat] as LonLat)
}

function demoRingForAddress(address: string): LonLat[] {
  const parcel = DEMO_PARCELS.find((item) => item.id === address) ?? DEMO_PARCELS[0]
  return ringFromGeometryJson(parcel?.geometry)
}

/** Indicative UI score derived strictly from the on-chain verification state. */
const STATE_SCORE: Record<VerificationState, number> = {
  'validator-verified': 100,
  'evidence-backed': 68,
  observed: 42,
  superseded: 45,
  disputed: 32,
  frozen: 18,
  estimated: 15,
}

const PILOT_PARCEL_ADDRESS = '5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK'

export default function ParcelPublicPage() {
  const { address = '' } = useParams<{ address: string }>()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const openDataParcels = useAppStore((s) => s.openDataParcels)
  const localParcels = useAppStore((s) => s.localParcels)
  const demoMode = dataMode === 'demo'
  const demoOpenMode = dataMode === 'demo-open'
  const simulatedMode = demoMode || demoOpenMode
  const [bundle, setBundle] = useState<ClaimBundle | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [verifiedAt, setVerifiedAt] = useState<number | null>(null)
  const [selectedMetric, setSelectedMetric] = useState<MetricId | null>(null)
  const [cardOpen, setCardOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [addressCopied, setAddressCopied] = useState(false)
  const [cardLinkCopied, setCardLinkCopied] = useState(false)
  const [staticCardAvailable, setStaticCardAvailable] = useState(false)
  const [liveRing, setLiveRing] = useState<LonLat[] | null>(null)
  const [previewCapturedAt, setPreviewCapturedAt] = useState(() => Math.floor(Date.now() / 1000))
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const load = useCallback(async () => {
    if (demoMode) return
    if (demoOpenMode) {
      const { ensureOpenDataLoaded } = await import('../lib/openData/sessionAssets')
      await ensureOpenDataLoaded().catch(() => {
        /* fallback to illustrative summary */
      })
      return
    }
    if (!address) {
      setError('No claim address in the URL.')
      return
    }
    setLoading(true)
    setError(null)
    setLiveRing(null)
    try {
      const result = await fetchClaimBundle(connection, address)
      if (!result) {
        setBundle(null)
        setError('No Claim account exists at this address on the configured cluster.')
      } else {
        setBundle(result)
        // Optional: resolve the parcel polygon from the public off-chain
        // directory (by linked on-chain parcel PDA or claim address) so the
        // card always shows the land geometry when the API exposes it.
        try {
          const parcels = await api.listParcels()
          const match = parcels.find(
            (item) =>
              item.onchain_id === result.claim.parcel ||
              item.id === result.claim.parcel ||
              item.onchain_id === address ||
              item.id === address,
          )
          setLiveRing(ringFromGeometryJson(match?.geometry))
        } catch {
          setLiveRing(null)
        }
      }
      setVerifiedAt(Date.now())
    } catch (err) {
      setBundle(null)
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [address, demoMode, demoOpenMode])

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
    if (!exportNote) return
    const timer = window.setTimeout(() => setExportNote(null), 4500)
    return () => window.clearTimeout(timer)
  }, [exportNote])

  const bundleSummary = useMemo(
    () => (bundle ? deriveFromClaimBundle(bundle).summary : null),
    [bundle],
  )

  const openDataParcel = useMemo(() => {
    if (!demoOpenMode) return null
    return (
      openDataParcels.find((p) => p.id === address) ??
      localParcels.find((p) => p.id === address) ??
      null
    )
  }, [demoOpenMode, openDataParcels, localParcels, address])

  const demoParcelName = demoOpenMode
    ? openDataParcel?.name ?? `Open-data parcel ${shortAddress(address, 8, 6)}`
    : DEMO_PARCELS.find((parcel) => parcel.id === address)?.name ??
      (address === PILOT_PARCEL_ADDRESS ? 'Soa Pilot Parcel' : 'Demo parcel fixture')
  const demoSummary = useMemo(
    () =>
      demoVerificationSummary(demoOpenMode ? 'estimated' : demoStateForAddress(address || 'demo'), {
        claimAddress: address || null,
        geometryVersion: 1,
      }),
    [address, demoOpenMode],
  )
  const activeSummary = simulatedMode ? demoSummary : bundleSummary
  const activeParcelName = simulatedMode
    ? demoParcelName
    : bundle?.parcel?.name ?? (bundle ? `Claim ${shortAddress(bundle.claim.address, 8, 6)}` : undefined)

  const demoRing = useMemo(() => {
    if (demoOpenMode) return ringFromGeometryJson(openDataParcel?.geometry) ?? []
    return demoMode ? demoRingForAddress(address) : []
  }, [address, demoMode, demoOpenMode, openDataParcel])
  const txLinks = useMemo(() => (bundle ? claimTxExplorerLinks(bundle) : []), [bundle])
  const reviews = bundle?.reviews ?? []
  const attestations = bundle?.attestations ?? []
  const evidence = bundle?.evidence ?? []
  const claim = bundle?.claim ?? null
  const parcel = bundle?.parcel ?? null
  const validatorsCount = reviews.length + attestations.length
  const stateStyle = activeSummary ? VERIFICATION_STATE_COLORS[activeSummary.state] : VERIFICATION_STATE_COLORS.estimated
  const quorumProgress = activeSummary
    ? Math.min(100, Math.round((activeSummary.attestationCount / Math.max(1, activeSummary.requiredApprovals)) * 100))
    : 0
  const score = activeSummary ? STATE_SCORE[activeSummary.state] : 0
  const evidenceProgress = activeSummary ? Math.min(100, Math.round((activeSummary.evidenceCount / 3) * 100)) : 0
  const validatorProgress = activeSummary ? Math.min(100, Math.round((validatorsCount / 3) * 100)) : 0
  const claimStatusIndex = claim ? claim.status : 0
  const displayAddress = address || activeSummary?.claimAddress || 'demo-parcel'
  const basePath = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  const publicParcelUrl = `${window.location.origin}${basePath}/parcel/${encodeURIComponent(displayAddress)}/`
  const staticCardUrl = `${publicParcelUrl}card.png`

  const statementHashHex = hex(claim?.statementHash)
  const geometryHashHex = hex(parcel?.geometryHash)
  const cardRing = simulatedMode ? demoRing : liveRing
  const cardAreaM2 = useMemo(
    () => (cardRing && cardRing.length >= 3 ? polygonAreaM2(cardRing) : null),
    [cardRing],
  )
  const cardPerimeterM = useMemo(
    () => (cardRing && cardRing.length >= 3 ? polygonPerimeterM(cardRing) : null),
    [cardRing],
  )
  const cardGeometryHash = demoOpenMode ? 'OPEN-DATA-OBS' : demoMode ? 'DEMO-FIXTURE' : geometryHashHex

  const previewModel = useMemo(() => {
    if (!activeSummary) return null
    return buildProofCardModel({
      parcelName: activeParcelName ?? 'Parcel claim',
      parcelId: displayAddress,
      state: activeSummary.state,
      quorum: `${activeSummary.attestationCount}/${activeSummary.requiredApprovals}`,
      evidenceCount: activeSummary.evidenceCount,
      geometryVersion: activeSummary.geometryVersion ?? 1,
      accuracyClass: activeSummary.accuracyClass,
      network: demoMode ? 'Demo mode · local fixture' : 'Solana devnet',
      capturedAt: previewCapturedAt,
      link: publicParcelUrl,
      areaM2: cardAreaM2,
      perimeterM: cardPerimeterM,
      geometryHash: cardGeometryHash,
    })
  }, [
    activeParcelName,
    activeSummary,
    cardAreaM2,
    cardGeometryHash,
    cardPerimeterM,
    demoMode,
    displayAddress,
    previewCapturedAt,
    publicParcelUrl,
  ])

  useEffect(() => {
    if (!cardOpen || !previewModel || !previewCanvasRef.current) return
    drawProofCard(previewCanvasRef.current, previewModel, {
      ring: cardRing && cardRing.length >= 3 ? cardRing : null,
    })
  }, [cardOpen, cardRing, previewModel])

  // A prerendered static OG card exists for parcels that have a build-time
  // share page (currently the pilot parcel). Detect it so we can offer a direct
  // card image link + download alongside the client-generated PNG.
  useEffect(() => {
    let cancelled = false
    const check = async () => {
      if (!displayAddress || displayAddress === 'demo-parcel') {
        setStaticCardAvailable(false)
        return
      }
      try {
        const res = await fetch(staticCardUrl, { method: 'HEAD' })
        const type = res.headers.get('content-type') ?? ''
        if (!cancelled) setStaticCardAvailable(res.ok && type.startsWith('image/'))
      } catch {
        if (!cancelled) setStaticCardAvailable(false)
      }
    }
    void check()
    return () => {
      cancelled = true
    }
  }, [displayAddress, staticCardUrl])

  const openCardPreview = () => {
    setPreviewCapturedAt(Math.floor(Date.now() / 1000))
    setCardOpen(true)
  }

  const exportProof = useCallback(
    async (share: boolean, capturedAt = Math.floor(Date.now() / 1000)) => {
      if (!activeSummary) return
      setExporting(true)
      try {
        const model = buildProofCardModel({
          parcelName: activeParcelName ?? 'Parcel claim',
          parcelId: displayAddress,
          state: activeSummary.state,
          quorum: `${activeSummary.attestationCount}/${activeSummary.requiredApprovals}`,
          evidenceCount: activeSummary.evidenceCount,
          geometryVersion: activeSummary.geometryVersion ?? 1,
          accuracyClass: activeSummary.accuracyClass,
          network: demoMode ? 'Demo mode · local fixture' : 'Solana devnet',
          capturedAt,
          link: publicParcelUrl,
          areaM2: cardAreaM2,
          perimeterM: cardPerimeterM,
          geometryHash: cardGeometryHash,
        })
        const blob = await proofCardBlob(model, { ring: cardRing && cardRing.length >= 3 ? cardRing : null })
        const filename = proofCardFilename(displayAddress || 'parcel', capturedAt)
        if (share) {
          const outcome = await shareProofCard(blob, filename, proofCardText(model), publicParcelUrl)
          setExportNote(
            outcome === 'shared'
              ? 'Land card shared.'
              : outcome === 'cancelled'
                ? 'Share cancelled.'
                : 'Land card downloaded.',
          )
        } else {
          downloadBlob(blob, filename)
          setExportNote('Land card downloaded (PNG).')
        }
      } catch (err) {
        setExportNote(errorText(err))
      } finally {
        setExporting(false)
      }
    },
    [
      activeParcelName,
      activeSummary,
      cardAreaM2,
      cardGeometryHash,
      cardPerimeterM,
      cardRing,
      demoMode,
      displayAddress,
      publicParcelUrl,
    ],
  )

  const copyAddress = async () => {
    try {
      await navigator.clipboard?.writeText(displayAddress)
      setAddressCopied(true)
      window.setTimeout(() => setAddressCopied(false), 1400)
    } catch {
      setAddressCopied(false)
    }
  }

  const copyCardLink = async () => {
    try {
      await navigator.clipboard?.writeText(publicParcelUrl)
      setCardLinkCopied(true)
      window.setTimeout(() => setCardLinkCopied(false), 1400)
    } catch {
      setCardLinkCopied(false)
    }
  }

  const staticCardFilename = `terra-parcel-card-${(displayAddress || 'parcel').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'parcel'}.png`

  if (!simulatedMode && loading && !bundle) {
    return (
      <main className="nx-page parcelx-page">
        <div className="nx-panel nx-panel-body nx-empty">
          <Loader2 size={20} className="spin" />
          Loading public claim record…
        </div>
      </main>
    )
  }

  if (!simulatedMode && (error || !bundle || !activeSummary)) {
    return (
      <main className="nx-page parcelx-page">
        <header className="parcelx-topbar">
          <Link className="nx-btn nx-btn-ghost nx-btn-sm" to="/claims">
            <ArrowLeft size={14} /> Claims board
          </Link>
        </header>
        <section className="nx-panel nx-panel-body nx-empty">
          <XCircle size={28} />
          <h2>Claim could not be loaded</h2>
          <p>{error ?? 'Unknown error.'}</p>
          <p className="nx-mono nx-wrap-any">{address}</p>
          <div className="offx-actions">
            <button type="button" className="nx-btn nx-btn-secondary" onClick={() => void load()}>
              <RefreshCw size={14} /> Retry
            </button>
            {address && (
              <a className="nx-btn nx-btn-ghost" href={explorerAddressUrl(address)} target="_blank" rel="noreferrer">
                Check on Explorer <ExternalLink size={12} />
              </a>
            )}
          </div>
        </section>
      </main>
    )
  }

  const summary = activeSummary!

  const renderMetricDetail = () => {
    if (!selectedMetric) return null
    if (demoMode) {
      return (
        <div className="parcelx-detail-stack">
          <div className="nx-alert nx-alert-warn">
            <ShieldCheck size={15} />
            <span>
              This is a local demo fixture — not chain state. Switch to Live data to inspect on-chain claim records.
            </span>
          </div>
          {selectedMetric === 'verification' && (
            <div className="parcelx-detail-block">
              <span className="parcelx-detail-label">State</span>
              <strong style={{ color: stateStyle.fill }}>{stateStyle.label}</strong>
              <p>{summary.accuracyLabel}</p>
              <ul className="parcelx-reasons">{summary.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
            </div>
          )}
          {(selectedMetric === 'quorum' || selectedMetric === 'validators') && (
            <div className="parcelx-detail-block">
              <span className="parcelx-detail-label">Quorum fixture</span>
              <strong>{summary.attestationCount} / {summary.requiredApprovals} approvals</strong>
              <p>Demo validators and approval counts are synthetic placeholders for the scoring interface.</p>
            </div>
          )}
          <button type="button" className="nx-btn nx-btn-primary" onClick={() => setDataMode('live')}>
            Switch to Live data
          </button>
        </div>
      )
    }

    if (selectedMetric === 'verification') {
      return (
        <div className="parcelx-detail-stack">
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Verification state</span>
            <strong style={{ color: stateStyle.fill }}>{stateStyle.label}</strong>
            <p>{summary.accuracyLabel}</p>
          </div>
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Why this state</span>
            <ul className="parcelx-reasons">
              {summary.reasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          </div>
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">State index</span>
            <div className="parcelx-big-score"><AnimatedNumber value={score} /> <small>/ 100 indicative UI index</small></div>
            <p>Derived directly from the on-chain verification state, never a probability or a cadastral guarantee.</p>
          </div>
        </div>
      )
    }

    if (selectedMetric === 'quorum') {
      return (
        <div className="parcelx-detail-stack">
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Independent approvals</span>
            <div className="parcelx-big-score">
              <AnimatedNumber value={summary.attestationCount} /> <small>/ {summary.requiredApprovals} required</small>
            </div>
            <div className="parcelx-bar"><i style={{ width: `${quorumProgress}%` }} /></div>
          </div>
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Validation rule</span>
            <p>
              Quorum requires distinct non-submitter <span className="nx-mono">ClaimReview</span> approvals
              (decision 0). Owner self-reviews and rejections never count toward quorum.
            </p>
          </div>
          {reviews.length > 0 && (
            <div className="parcelx-detail-block">
              <span className="parcelx-detail-label">Claim reviews ({reviews.length})</span>
              <div className="parcelx-list">
                {reviews.map((review) => (
                  <div key={review.address} className="parcelx-list-row">
                    <div>
                      <strong>{review.decision === 0 ? 'Approve' : 'Reject'}</strong>
                      <code title={review.reviewer}>{shortAddress(review.reviewer, 10, 6)}</code>
                    </div>
                    <Pill tone={review.decision === 0 ? 'ok' : 'err'}>
                      {review.decision === 0 ? 'approve' : 'reject'}
                    </Pill>
                    <p>{review.reason || 'No reason recorded.'}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          {attestations.length > 0 && (
            <div className="parcelx-detail-block">
              <span className="parcelx-detail-label">Legacy attestations ({attestations.length})</span>
              <div className="parcelx-list">
                {attestations.map((att) => (
                  <div key={att.address} className="parcelx-list-row">
                    <div>
                      <strong>{att.vcType}</strong>
                      <code title={att.validator}>{shortAddress(att.validator, 10, 6)}</code>
                    </div>
                    <Pill tone="info">attested</Pill>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )
    }

    if (selectedMetric === 'evidence') {
      return (
        <div className="parcelx-detail-stack">
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Evidence summary</span>
            <strong>{evidence.length} item(s) · {summary.manifestCount} manifest(s) · {summary.artifactCount} artifact(s)</strong>
            <p>Each anchor carries an on-chain SHA-256 digest, storage reference and live hash re-check.</p>
          </div>
          <ClaimEvidenceList evidence={evidence} emptyText="No evidence has been anchored for this claim yet." />
        </div>
      )
    }

    if (selectedMetric === 'validators') {
      return (
        <div className="parcelx-detail-stack">
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Validators involved</span>
            <div className="parcelx-big-score"><AnimatedNumber value={validatorsCount} /> <small>review / attestation records</small></div>
          </div>
          {validatorsCount === 0 && <p className="nx-panel-note">No validators have reviewed this claim yet.</p>}
          {reviews.map((review) => (
            <article key={review.address} className="parcelx-list-row">
              <div>
                <strong>Claim reviewer</strong>
                <code title={review.reviewer}>{review.reviewer}</code>
                <small>Review PDA · {shortAddress(review.address, 10, 6)}</small>
              </div>
              <Pill tone={review.decision === 0 ? 'ok' : 'err'}>
                {review.decision === 0 ? 'approve' : 'reject'}
              </Pill>
              <p>Reason: {review.reason || '—'}</p>
              <div className="parcelx-link-row">
                <a className="parcelx-inline-link" href={explorerAddressUrl(review.reviewer)} target="_blank" rel="noreferrer">
                  Explorer <ExternalLink size={10} />
                </a>
                {review.signatures.map((sig) => (
                  <a key={sig} className="parcelx-inline-link" href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                    tx {shortAddress(sig, 6, 4)} <ExternalLink size={10} />
                  </a>
                ))}
              </div>
            </article>
          ))}
          {attestations.map((att) => (
            <article key={att.address} className="parcelx-list-row">
              <div>
                <strong>Legacy VC validator</strong>
                <code title={att.validator}>{att.validator}</code>
                <small>Attestation PDA · {shortAddress(att.address, 10, 6)}</small>
              </div>
              <Pill tone="info">{att.vcType}</Pill>
              <div className="parcelx-link-row">
                <a className="parcelx-inline-link" href={explorerAddressUrl(att.validator)} target="_blank" rel="noreferrer">
                  Explorer <ExternalLink size={10} />
                </a>
                {att.signatures.map((sig) => (
                  <a key={sig} className="parcelx-inline-link" href={explorerTxUrl(sig)} target="_blank" rel="noreferrer">
                    tx {shortAddress(sig, 6, 4)} <ExternalLink size={10} />
                  </a>
                ))}
              </div>
            </article>
          ))}
        </div>
      )
    }

    if (selectedMetric === 'geometry') {
      return (
        <div className="parcelx-detail-stack">
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Geometry version hash</span>
            <code className="nx-code">{geometryHashHex}</code>
            <p>Verification state is keyed to the geometry version hash, not the parcel id.</p>
          </div>
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Statement hash</span>
            <code className="nx-code">{statementHashHex}</code>
          </div>
          <dl className="nx-kv">
            <dt>Parcel account</dt>
            <dd><code>{claim?.parcel ?? '—'}</code></dd>
            <dt>Parcel status</dt>
            <dd>{parcel ? parcel.status : '—'}</dd>
            <dt>Geometry version</dt>
            <dd>v{summary.geometryVersion ?? 1}</dd>
            <dt>Accuracy class</dt>
            <dd>{summary.accuracyLabel}</dd>
          </dl>
          {claim?.parcel && (
            <a className="nx-btn nx-btn-secondary" href={explorerAddressUrl(claim.parcel)} target="_blank" rel="noreferrer">
              Open parcel account <ExternalLink size={12} />
            </a>
          )}
        </div>
      )
    }

    if (selectedMetric === 'claim') {
      return (
        <div className="parcelx-detail-stack">
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Claim lifecycle</span>
            <strong>{claim ? claimStatusLabel(claim.status) : '—'}</strong>
            <p>
              {claim ? `Status code ${claim.status} · ${claimStatusName(claim.status)}` : 'No claim data.'}
            </p>
          </div>
          <dl className="nx-kv">
            <dt>Claim address</dt>
            <dd><code>{claim?.address ?? displayAddress}</code></dd>
            <dt>Submitter</dt>
            <dd><code>{claim?.submittedBy ?? '—'}</code></dd>
            <dt>Claim type</dt>
            <dd>{claim ? (claim.claimType === 1 ? 'Boundary' : `Type ${claim.claimType}`) : '—'}</dd>
            <dt>Version</dt>
            <dd>v{claim?.version ?? 1}</dd>
            <dt>Created</dt>
            <dd>{claim?.createdAt ? new Date(claim.createdAt * 1000).toLocaleString() : '—'}</dd>
            <dt>Updated</dt>
            <dd>{claim?.updatedAt ? new Date(claim.updatedAt * 1000).toLocaleString() : '—'}</dd>
            <dt>Evidence count</dt>
            <dd>{claim?.evidenceCount ?? 0}</dd>
            <dt>Observations</dt>
            <dd>{claim?.observationCount ?? 0}</dd>
            <dt>Attestations</dt>
            <dd>{claim?.attestationCount ?? 0} / {claim?.requiredAttestations ?? summary.requiredApprovals}</dd>
          </dl>
        </div>
      )
    }

    if (selectedMetric === 'transactions') {
      return (
        <div className="parcelx-detail-stack">
          <div className="parcelx-detail-block">
            <span className="parcelx-detail-label">Indexed transactions</span>
            <div className="parcelx-big-score"><AnimatedNumber value={txLinks.length} /> <small>unique signatures</small></div>
            <p>Every claim, evidence and review transaction indexed for this record.</p>
          </div>
          {txLinks.length === 0 ? (
            <p className="nx-panel-note">RPC returned no transaction history for these accounts yet.</p>
          ) : (
            <div className="parcelx-tx-list">
              {txLinks.map(({ signature, url }) => (
                <a key={signature} className="parcelx-tx-row" href={url} target="_blank" rel="noreferrer">
                  <code>{signature}</code>
                  <ExternalLink size={11} />
                </a>
              ))}
            </div>
          )}
        </div>
      )
    }
    return null
  }

  const metricTitle: Record<MetricId, string> = {
    verification: 'Verification state',
    quorum: 'Quorum score',
    evidence: 'Anchored evidence',
    validators: 'Validators',
    geometry: 'Geometry & hashes',
    claim: 'Claim record',
    transactions: 'Transactions',
  }

  return (
    <main className="nx-page parcelx-page parcel-public">
      <header className="parcelx-head">
        <div className="parcelx-head-copy">
          <div className="parcelx-crumbs">
            <Link className="parcelx-back" to="/claims"><ArrowLeft size={13} /> Claims board</Link>
            <span>/</span>
            <span>{demoMode ? 'Demo fixture · public scoring view' : 'Public readback · no wallet required'}</span>
          </div>
          <div className="parcelx-title-row">
            <h1>{activeParcelName ?? 'Parcel claim'}</h1>
            <span className="parcelx-state-chip" style={{ color: stateStyle.fill, borderColor: stateStyle.outline }}>
              <i style={{ background: stateStyle.fill }} />
              {stateStyle.label}
            </span>
          </div>
          <div className="parcelx-address-row">
            <code title={displayAddress}>{displayAddress}</code>
            <button type="button" className="parcelx-mini-btn" onClick={() => void copyAddress()} aria-label="Copy address">
              {addressCopied ? <CheckCircle2 size={12} /> : <Copy size={12} />} {addressCopied ? 'Copied' : 'Copy'}
            </button>
            {!demoMode && (
              <a
                className="parcelx-mini-btn"
                href={explorerAddressUrl(displayAddress)}
                target="_blank"
                rel="noreferrer"
              >
                Explorer <ExternalLink size={11} />
              </a>
            )}
            <span className="parcelx-refresh-note">
              {demoMode
                ? 'Local fixture'
                : `${rpcLabel()}${verifiedAt ? ` · refreshed ${new Date(verifiedAt).toLocaleTimeString()}` : ''}`}
            </span>
          </div>
          <div className="parcelx-card-link-row" aria-label="Public parcel card link and downloads">
            <span className="parcelx-card-link-label">Parcel card link</span>
            <input
              className="parcelx-card-link-input"
              readOnly
              value={publicParcelUrl}
              aria-label="Public parcel card link"
              onFocus={(event) => event.currentTarget.select()}
            />
            <button type="button" className="parcelx-mini-btn" onClick={() => void copyCardLink()}>
              {cardLinkCopied ? <CheckCircle2 size={12} /> : <Copy size={12} />} {cardLinkCopied ? 'Copied' : 'Copy link'}
            </button>
            <button
              type="button"
              className="parcelx-mini-btn"
              onClick={() => void exportProof(false)}
              disabled={exporting}
              title="Download the generated parcel card PNG"
            >
              <Download size={12} /> {exporting ? 'Exporting…' : 'Download card PNG'}
            </button>
            {staticCardAvailable && (
              <>
                <a className="parcelx-mini-btn" href={publicParcelUrl} target="_blank" rel="noreferrer">
                  Open card page <ExternalLink size={11} />
                </a>
                <a className="parcelx-mini-btn" href={staticCardUrl} target="_blank" rel="noreferrer">
                  Card image <ExternalLink size={11} />
                </a>
                <a className="parcelx-mini-btn" href={staticCardUrl} download={staticCardFilename}>
                  <Download size={12} /> Static card PNG
                </a>
              </>
            )}
          </div>
        </div>
        <div className="parcelx-head-actions">
          <button type="button" className="nx-btn nx-btn-primary nx-btn-lg parcelx-card-cta" onClick={openCardPreview}>
            <CreditCard size={16} /> Generate land card
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-secondary"
            onClick={() => void exportProof(false)}
            disabled={exporting}
            title="Download the PNG proof snapshot"
          >
            <Download size={14} /> Proof PNG
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-secondary"
            onClick={() => void exportProof(true)}
            disabled={exporting}
          >
            <Share2 size={14} /> Share
          </button>
          <button type="button" className="nx-btn nx-btn-secondary" onClick={() => window.print()} title="Print or save as PDF">
            <Printer size={14} /> Print / PDF
          </button>
          {!demoMode && (
            <button
              type="button"
              className="nx-icon-btn"
              onClick={() => void load()}
              disabled={loading}
              aria-label="Refresh claim record"
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
            </button>
          )}
        </div>
      </header>

      {exportNote && (
        <div className="nx-alert nx-alert-info parcelx-note" role="status">
          <CheckCircle2 size={14} /> {exportNote}
        </div>
      )}

      <ScoreStrip className="parcelx-scoreboard" label="Parcel attributes">
        <ScoreCard
          label="Verification state"
          value={stateStyle.label}
          sub={summary.accuracyLabel}
          icon={ShieldCheck}
          tone={
            summary.state === 'validator-verified'
              ? 'ok'
              : summary.state === 'disputed' || summary.state === 'frozen'
                ? 'err'
                : summary.state === 'evidence-backed' || summary.state === 'observed'
                  ? 'info'
                  : 'warn'
          }
          progress={score}
          onClick={() => setSelectedMetric('verification')}
          active={selectedMetric === 'verification'}
          delay={0}
        />
        <ScoreCard
          label="Quorum score"
          value={
            <>
              <AnimatedNumber value={summary.attestationCount} />{' '}
              <span className="dmx-dim">/ {summary.requiredApprovals}</span>
            </>
          }
          sub="Independent non-submitter approvals"
          icon={BadgeCheck}
          tone={quorumProgress >= 100 ? 'ok' : 'warn'}
          progress={quorumProgress}
          onClick={() => setSelectedMetric('quorum')}
          active={selectedMetric === 'quorum'}
          delay={1}
        />
        <ScoreCard
          label="Evidence"
          value={<AnimatedNumber value={evidence.length} />}
          sub={`${summary.manifestCount} manifest(s) · ${summary.artifactCount} artifact(s)`}
          icon={FileText}
          tone={evidence.length ? 'info' : 'neutral'}
          progress={evidenceProgress}
          onClick={() => setSelectedMetric('evidence')}
          active={selectedMetric === 'evidence'}
          delay={2}
        />
        <ScoreCard
          label="Validators"
          value={<AnimatedNumber value={validatorsCount} />}
          sub="Review + attestation records"
          icon={Users}
          tone={validatorsCount ? 'ok' : 'neutral'}
          progress={validatorProgress}
          onClick={() => setSelectedMetric('validators')}
          active={selectedMetric === 'validators'}
          delay={3}
        />
        <ScoreCard
          label="Geometry version"
          value={`v${summary.geometryVersion ?? 1}`}
          sub={dmxShort(geometryHashHex)}
          icon={Layers}
          tone="accent"
          onClick={() => setSelectedMetric('geometry')}
          active={selectedMetric === 'geometry'}
          delay={4}
        />
        <ScoreCard
          label="Claim record"
          value={demoMode ? summary.parcelStatus : claimStatusLabel(claim?.status ?? 0)}
          sub={claim ? `updated ${claim.updatedAt ? new Date(claim.updatedAt * 1000).toLocaleDateString() : '—'}` : 'demo fixture'}
          icon={FileCheck2}
          tone={claim?.status === 2 ? 'ok' : 'info'}
          onClick={() => setSelectedMetric('claim')}
          active={selectedMetric === 'claim'}
          delay={5}
        />
        <ScoreCard
          label="Transactions"
          value={<AnimatedNumber value={txLinks.length} />}
          sub="Explorer signatures for this record"
          icon={History}
          tone="neutral"
          onClick={() => setSelectedMetric('transactions')}
          active={selectedMetric === 'transactions'}
          delay={6}
        />
      </ScoreStrip>

      <div className="parcelx-body">
        <section className="nx-panel parcelx-overview">
          <div className="nx-panel-head">
            <span className="nx-panel-title"><Fingerprint size={14} /> Parcel scorecard</span>
            <Pill tone={summary.state === 'validator-verified' ? 'ok' : 'info'}>
              {demoMode ? 'Demo fixture' : 'Chain-truth derived'}
            </Pill>
          </div>
          <div className="nx-panel-body parcelx-overview-body">
            <div className="parcelx-hero">
              <div
                className="parcelx-ring"
                style={{ '--px-pct': `${score * 3.6}deg`, '--px-color': stateStyle.fill } as CSSProperties}
              >
                <svg viewBox="0 0 140 140" aria-hidden="true">
                  <circle cx="70" cy="70" r="58" className="parcelx-ring-track" />
                  <circle cx="70" cy="70" r="58" className="parcelx-ring-value" />
                </svg>
                <div className="parcelx-ring-copy">
                  <strong><AnimatedNumber value={score} /></strong>
                  <span>state score</span>
                </div>
              </div>
              <div className="parcelx-hero-copy">
                <span className="nx-eyebrow">Verification profile</span>
                <h2>{stateStyle.label}</h2>
                <p>{summary.accuracyLabel}. Select any attribute card or a bar below to inspect its source record in the side panel.</p>
                <div className="parcelx-hero-pills">
                  <Pill tone={quorumProgress >= 100 ? 'ok' : 'warn'} dot>
                    Quorum {summary.attestationCount}/{summary.requiredApprovals}
                  </Pill>
                  <Pill tone={evidence.length ? 'info' : 'neutral'}>
                    {evidence.length} evidence item(s)
                  </Pill>
                  <Pill tone="neutral">{validatorsCount} validator record(s)</Pill>
                </div>
              </div>
            </div>

            <div className="parcelx-bars">
              <button type="button" className="parcelx-bar-row" onClick={() => setSelectedMetric('quorum')}>
                <span>Quorum progress</span>
                <div className="parcelx-bar"><i style={{ width: `${quorumProgress}%` }} /></div>
                <strong>{quorumProgress}%</strong>
              </button>
              <button type="button" className="parcelx-bar-row" onClick={() => setSelectedMetric('evidence')}>
                <span>Evidence coverage</span>
                <div className="parcelx-bar"><i style={{ width: `${evidenceProgress}%` }} /></div>
                <strong>{evidence.length} item(s)</strong>
              </button>
              <button type="button" className="parcelx-bar-row" onClick={() => setSelectedMetric('validators')}>
                <span>Validator participation</span>
                <div className="parcelx-bar"><i style={{ width: `${validatorProgress}%` }} /></div>
                <strong>{validatorsCount} record(s)</strong>
              </button>
              <button type="button" className="parcelx-bar-row" onClick={() => setSelectedMetric('verification')}>
                <span>Verification index</span>
                <div className="parcelx-bar"><i style={{ width: `${score}%`, background: stateStyle.fill }} /></div>
                <strong>{score} / 100</strong>
              </button>
            </div>

            <div className="parcelx-lifecycle">
              <div className="parcelx-lifecycle-head">
                <span className="nx-eyebrow">Claim lifecycle</span>
                {claim && <Pill tone={claim.status === 2 ? 'ok' : claim.status === 3 ? 'err' : claim.status === 4 ? 'warn' : 'info'}>
                  {claimStatusName(claim.status)}
                </Pill>}
              </div>
              {demoMode ? (
                <div className="nx-alert nx-alert-warn">
                  <ShieldCheck size={14} />
                  <span>Demo mode uses a local sample fixture. Switch to Live data for the on-chain lifecycle.</span>
                </div>
              ) : (
                <div className="parcelx-steps">
                  {[
                    { index: 0, label: 'Submitted' },
                    { index: 1, label: 'Under verification' },
                    { index: 2, label: 'Verified' },
                  ].map((stage, index) => {
                    const reached = claimStatusIndex >= stage.index && claimStatusIndex <= 2
                    const current = claimStatusIndex === stage.index
                    return (
                      <div key={stage.index} className={`parcelx-step${reached ? ' is-reached' : ''}${current ? ' is-current' : ''}`}>
                        <span className="parcelx-step-dot">{reached ? '✓' : index + 1}</span>
                        <span>{stage.label}</span>
                        {index < 2 && <ChevronRight size={14} className="parcelx-step-arrow" />}
                      </div>
                    )
                  })}
                  {(claimStatusIndex === 3 || claimStatusIndex === 4) && (
                    <div className={`parcelx-step is-branch is-current${claimStatusIndex === 3 ? ' is-reached' : ''}`}>
                      <span className="parcelx-step-dot">{claimStatusIndex === 3 ? '✗' : '!'}</span>
                      <span>{claimStatusIndex === 3 ? 'Rejected' : 'Challenged'}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="parcelx-reasons-block">
              <span className="nx-eyebrow">Chain-truth reasons</span>
              <ul className="parcelx-reasons">
                {summary.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            </div>

            <div className="parcelx-cta-row">
              <div>
                <strong>Need a shareable record?</strong>
                <p>Preview the land card first — it summarises the parcel state, quorum, evidence and geometry hash.</p>
              </div>
              <button type="button" className="nx-btn nx-btn-primary" onClick={openCardPreview}>
                <CreditCard size={15} /> Preview &amp; generate land card
              </button>
            </div>
          </div>
        </section>

        <aside className="parcelx-side">
          <section className="nx-panel parcelx-mini-panel">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Hash size={14} /> Stat detail</span>
            </div>
            <div className="nx-panel-body">
              <div className="parcelx-side-hint">
                <span className="parcelx-side-hint-icon"><BadgeCheck size={18} /></span>
                <strong>Select a statistic</strong>
                <p>Click any score card or bar to open its evidence, validators, hashes or chain metadata in the side panel.</p>
              </div>
              <div className="parcelx-side-facts">
                <div><span>Parcel</span><strong>{activeParcelName ?? 'Parcel claim'}</strong></div>
                <div><span>Address</span><code>{shortAddress(displayAddress, 10, 6)}</code></div>
                <div><span>State</span><strong style={{ color: stateStyle.fill }}>{stateStyle.label}</strong></div>
                <div><span>Accuracy</span><strong>{summary.accuracyClass}</strong></div>
                <div><span>Last attestation</span><strong>{summary.lastAttestationAt ? new Date(summary.lastAttestationAt * 1000).toLocaleString() : '—'}</strong></div>
                <div><span>Geometry</span><strong>v{summary.geometryVersion ?? 1}</strong></div>
              </div>
            </div>
          </section>

          <section className="nx-panel parcelx-generate-card">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><CreditCard size={14} /> Land card</span>
              <Pill tone="info">PNG · 1200 × 630</Pill>
            </div>
            <div className="nx-panel-body">
              <p className="nx-panel-note">
                Generate a shareable land card with this parcel's verification state, quorum, evidence count,
                geometry hash and accuracy class. You can preview it before downloading.
              </p>
              <div className="parcelx-card-link-row">
                <input
                  className="parcelx-card-link-input"
                  readOnly
                  value={publicParcelUrl}
                  aria-label="Public parcel card link"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button type="button" className="parcelx-mini-btn" onClick={() => void copyCardLink()}>
                  {cardLinkCopied ? <CheckCircle2 size={12} /> : <Copy size={12} />} {cardLinkCopied ? 'Copied' : 'Copy link'}
                </button>
                <button
                  type="button"
                  className="parcelx-mini-btn"
                  onClick={() => void exportProof(false)}
                  disabled={exporting}
                >
                  <Download size={12} /> {exporting ? 'Exporting…' : 'Download PNG'}
                </button>
              </div>
              {staticCardAvailable && (
                <div className="parcelx-card-static-links">
                  <a className="parcelx-mini-btn" href={publicParcelUrl} target="_blank" rel="noreferrer">
                    Open card page <ExternalLink size={11} />
                  </a>
                  <a className="parcelx-mini-btn" href={staticCardUrl} download={staticCardFilename}>
                    <Download size={12} /> Download static card PNG
                  </a>
                </div>
              )}
              <button type="button" className="nx-btn nx-btn-primary parcelx-wide-btn" onClick={openCardPreview}>
                <CreditCard size={15} /> Generate land card
              </button>
              <div className="parcelx-generate-hints">
                <span><CheckCircle2 size={12} /> Overview before export</span>
                <span><CheckCircle2 size={12} /> Web Share API fallback</span>
                <span><Printer size={12} /> Print / PDF available</span>
              </div>
            </div>
          </section>
        </aside>
      </div>

      <EvidenceDrawerMetric
        open={selectedMetric !== null}
        onClose={() => setSelectedMetric(null)}
        title={selectedMetric ? metricTitle[selectedMetric] : ''}
        subtitle={activeParcelName}
      >
        {renderMetricDetail()}
      </EvidenceDrawerMetric>

      <SidePanel
        open={cardOpen}
        onClose={() => setCardOpen(false)}
        kicker="Land card preview"
        title={activeParcelName ?? 'Parcel claim'}
        subtitle={displayAddress}
        width={640}
        footer={
          <>
            <button
              type="button"
              className="nx-btn nx-btn-primary"
              onClick={() => void exportProof(false, previewCapturedAt)}
              disabled={exporting}
            >
              <Download size={14} /> {exporting ? 'Exporting…' : 'Download PNG'}
            </button>
            <button
              type="button"
              className="nx-btn nx-btn-secondary"
              onClick={() => void exportProof(true, previewCapturedAt)}
              disabled={exporting}
            >
              <Share2 size={14} /> Share card
            </button>
            <button type="button" className="nx-btn nx-btn-secondary" onClick={() => window.print()}>
              <Printer size={14} /> Print / PDF
            </button>
          </>
        }
      >
        <div className="parcelx-card-link-row">
          <input
            className="parcelx-card-link-input"
            readOnly
            value={publicParcelUrl}
            aria-label="Public parcel card link"
            onFocus={(event) => event.currentTarget.select()}
          />
          <button type="button" className="parcelx-mini-btn" onClick={() => void copyCardLink()}>
            {cardLinkCopied ? <CheckCircle2 size={12} /> : <Copy size={12} />} {cardLinkCopied ? 'Copied' : 'Copy link'}
          </button>
          <a className="parcelx-mini-btn" href={publicParcelUrl} target="_blank" rel="noreferrer">
            Open card page <ExternalLink size={11} />
          </a>
          {staticCardAvailable && (
            <a className="parcelx-mini-btn" href={staticCardUrl} download={staticCardFilename}>
              <Download size={12} /> Static card PNG
            </a>
          )}
        </div>
        <div className="parcelx-card-preview">
          <canvas ref={previewCanvasRef} aria-label="Land card preview" />
          <span className="parcelx-preview-badge">Preview only — generate to download the PNG</span>
        </div>
        <div className="parcelx-preview-facts">
          <div><span>State</span><strong style={{ color: stateStyle.fill }}>{stateStyle.label}</strong></div>
          <div><span>Quorum</span><strong>{summary.attestationCount} / {summary.requiredApprovals}</strong></div>
          <div><span>Evidence</span><strong>{evidence.length} item(s)</strong></div>
          <div><span>Geometry</span><strong>v{summary.geometryVersion ?? 1}</strong></div>
          <div><span>Accuracy</span><strong>{summary.accuracyLabel}</strong></div>
          <div><span>Network</span><strong>{demoMode ? 'Demo fixture' : 'Solana devnet'}</strong></div>
        </div>
        {exportNote && (
          <div className="nx-alert nx-alert-info" role="status">
            <CheckCircle2 size={14} /> {exportNote}
          </div>
        )}
      </SidePanel>
    </main>
  )
}

function dmxShort(value: string): string {
  if (!value || value === '—') return 'hash unavailable'
  return `${value.slice(0, 10)}…${value.slice(-6)}`
}

/** Uses the shared SidePanel but keeps the public parcel detail semantics explicit. */
function EvidenceDrawerMetric({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
}) {
  return (
    <SidePanel open={open} onClose={onClose} kicker="Parcel attribute detail" title={title} subtitle={subtitle}>
      {children}
    </SidePanel>
  )
}
