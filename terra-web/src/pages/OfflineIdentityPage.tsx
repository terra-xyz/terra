import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileJson,
  Layers,
  Link2,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  XCircle,
} from 'lucide-react'
import {
  CACHED_VISUALIZATION_BADGE,
  DEFAULT_STATUS_MAX_AGE_SECS,
  createOfflineVerificationPack,
  mergeOfflineSyncQueues,
  offlinePackFreshness,
  verifyOfflinePresentation,
  type OfflinePackFreshness,
  type OfflinePresentation,
  type OfflineSensitivity,
  type OfflineSyncMergeResult,
  type OfflineVerificationPack,
  type OfflineVerifyResult,
} from '../lib/offlineBundle'
import { api, type OfflineSyncBatchResponse, type OfflineSyncRow } from '../lib/api'
import { useWallet } from '../lib/wallet'
import { useAppStore } from '../store/appStore'
import {
  createOfflineDemoPresentation,
  mergeOfflineQueueJson,
  offlineConflictExample,
  offlineSyncItemsToInputs,
  offlineSyncRowsToItems,
  parseOfflinePresentationJson,
  parseOfflineSyncQueueJson,
} from '../lib/offlineWorkspace'
import {
  AnimatedNumber,
  Field,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
  Segmented,
  Toggle,
} from '../components/ui/DesignKit'

const STEPS = [
  { id: 'issue', label: 'Issue credential', hint: 'Build a signed offline presentation', icon: ShieldCheck },
  { id: 'verify', label: 'Verify locally', hint: 'Check signature, freshness and replay', icon: CheckCircle2 },
  { id: 'sync', label: 'Sync queue', hint: 'Merge offline edits without overwrites', icon: Link2 },
  { id: 'pack', label: 'Offline pack', hint: 'Cache a visualization with a TTL', icon: PackageCheck },
] as const

type StepId = (typeof STEPS)[number]['id']

function short(value: string, head = 14, tail = 8): string {
  if (!value) return '—'
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
}

export default function OfflineIdentityPage() {
  const { publicKey, signMessage } = useWallet()
  const dataMode = useAppStore((state) => state.dataMode)
  const demoMode = dataMode === 'demo'
  const [step, setStep] = useState<StepId>('issue')
  const [issuer, setIssuer] = useState('Pilot University')
  const [domain, setDomain] = useState('pilot-campus')
  const [jurisdiction, setJurisdiction] = useState('CM')
  const [assurance, setAssurance] = useState<'A0' | 'A1' | 'A2' | 'A3'>('A2')
  const [scopeHex, setScopeHex] = useState('')
  const [expiresHours, setExpiresHours] = useState('168')

  const [presentationJson, setPresentationJson] = useState('')
  const [presentationHash, setPresentationHash] = useState('')
  const [issuerKey, setIssuerKey] = useState('')
  const [holderKey, setHolderKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [showIssueJson, setShowIssueJson] = useState(false)

  const [sensitivity, setSensitivity] = useState<OfflineSensitivity>('high')
  const [timeOffset, setTimeOffset] = useState('0')
  const [requireActiveIssuer, setRequireActiveIssuer] = useState(false)
  const [checkReplay, setCheckReplay] = useState(false)
  const [verifyResult, setVerifyResult] = useState<OfflineVerifyResult | null>(null)
  const [verifyError, setVerifyError] = useState<string | null>(null)

  const [localQueue, setLocalQueue] = useState(() => offlineConflictExample().localJson)
  const [remoteQueue, setRemoteQueue] = useState(() => offlineConflictExample().remoteJson)
  const [mergeResult, setMergeResult] = useState<OfflineSyncMergeResult | null>(null)
  const [mergeError, setMergeError] = useState<string | null>(null)
  const [showQueueJson, setShowQueueJson] = useState(false)

  const [syncBusy, setSyncBusy] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [syncResult, setSyncResult] = useState<OfflineSyncBatchResponse | null>(null)
  const [serverQueue, setServerQueue] = useState<OfflineSyncRow[] | null>(null)

  const [offlinePack, setOfflinePack] = useState<OfflineVerificationPack | null>(null)
  const [packFreshness, setPackFreshness] = useState<OfflinePackFreshness | null>(null)
  const [packBusy, setPackBusy] = useState(false)
  const [packError, setPackError] = useState<string | null>(null)
  const [showPackJson, setShowPackJson] = useState(false)

  useEffect(() => {
    let cancelled = false
    void createOfflineDemoPresentation()
      .then((demo) => {
        if (cancelled) return
        setPresentationJson(demo.presentationJson)
        setPresentationHash(demo.presentationHashHex)
        setIssuerKey(demo.issuerPublicKeyHex)
        setHolderKey(demo.holderPublicKeyHex)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const parsedPresentation = useMemo(() => parseOfflinePresentationJson(presentationJson), [presentationJson])
  const presentation = parsedPresentation.ok ? parsedPresentation.value : null
  const claims = presentation?.credential.claims ?? null

  const localParsed = useMemo(() => parseOfflineSyncQueueJson(localQueue), [localQueue])
  const remoteParsed = useMemo(() => parseOfflineSyncQueueJson(remoteQueue), [remoteQueue])

  const expiryLabel = claims ? new Date(claims.expiresAt * 1000).toLocaleString() : '—'
  const issuedLabel = claims ? new Date(claims.issuedAt * 1000).toLocaleString() : '—'
  const ttlSeconds = DEFAULT_STATUS_MAX_AGE_SECS[sensitivity]

  async function generate(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setVerifyResult(null)
    setVerifyError(null)
    setCopied(false)
    try {
      const demo = await createOfflineDemoPresentation({
        issuer,
        domain,
        jurisdiction,
        assurance,
        scopeHex: scopeHex.trim() || undefined,
        expiresInHours: Number(expiresHours) || 168,
      })
      setPresentationJson(demo.presentationJson)
      setPresentationHash(demo.presentationHashHex)
      setIssuerKey(demo.issuerPublicKeyHex)
      setHolderKey(demo.holderPublicKeyHex)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  function verify() {
    setVerifyError(null)
    setVerifyResult(null)
    const parsed = parseOfflinePresentationJson(presentationJson)
    if (!parsed.ok) {
      setVerifyError(parsed.error)
      return
    }
    const presentationValue: OfflinePresentation = parsed.value
    const offset = Number(timeOffset)
    setVerifyResult(
      verifyOfflinePresentation(presentationValue, {
        nowSeconds: presentationValue.timestamp + (Number.isFinite(offset) ? offset : 0),
        sensitivity,
        requireActiveIssuer,
        seenNonces: checkReplay ? new Set([presentationValue.nonceHex]) : undefined,
      }),
    )
  }

  function loadConflictExample() {
    const example = offlineConflictExample()
    setLocalQueue(example.localJson)
    setRemoteQueue(example.remoteJson)
    setMergeResult(null)
    setMergeError(null)
  }

  function mergeQueues() {
    setMergeError(null)
    setMergeResult(null)
    const result = mergeOfflineQueueJson(localQueue, remoteQueue)
    if (!result.ok) {
      setMergeError(result.error)
      return
    }
    setMergeResult(result.value)
  }

  async function pushLocalQueue() {
    setSyncError(null)
    setSyncResult(null)
    if (demoMode) {
      setSyncError('Live sync is disabled in Demo data mode (no API calls).')
      return
    }
    if (!publicKey || !signMessage) {
      setSyncError('Connect a wallet to sign and submit the offline sync queue.')
      return
    }
    const parsed = parseOfflineSyncQueueJson(localQueue)
    if (!parsed.ok) {
      setSyncError(parsed.error)
      return
    }
    const items = offlineSyncItemsToInputs(parsed.value)
    if (items.length === 0) {
      setSyncError('The local queue is empty; nothing to push.')
      return
    }
    setSyncBusy(true)
    try {
      setSyncResult(await api.offlineSync({ wallet: publicKey.toBase58(), items }, signMessage))
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : String(err))
    } finally {
      setSyncBusy(false)
    }
  }

  async function fetchServerQueue() {
    setSyncError(null)
    setServerQueue(null)
    if (demoMode) {
      setSyncError('Live sync is disabled in Demo data mode (no API calls).')
      return
    }
    if (!publicKey || !signMessage) {
      setSyncError('Connect a wallet to sign and submit the offline sync queue.')
      return
    }
    setSyncBusy(true)
    try {
      const rows = await api.offlineSyncQueue(publicKey.toBase58(), {
        wallet: publicKey.toBase58(),
        signMessage,
      })
      setServerQueue(rows)
      const mapped = offlineSyncRowsToItems(rows)
      setRemoteQueue(JSON.stringify(mapped, null, 2))
      const local = parseOfflineSyncQueueJson(localQueue)
      if (local.ok) {
        setMergeError(null)
        setMergeResult(mergeOfflineSyncQueues(local.value, mapped))
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : String(err))
    } finally {
      setSyncBusy(false)
    }
  }

  async function copyPresentation() {
    try {
      await navigator.clipboard?.writeText(presentationJson)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }

  function downloadPresentation() {
    const blob = new Blob([presentationJson], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'terra-offline-presentation.json'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  async function assembleOfflinePack() {
    setPackBusy(true)
    setPackError(null)
    try {
      const capturedAt = Math.floor(Date.now() / 1000)
      const pack = await createOfflineVerificationPack({
        parcelId: 'pilot-parcel-cached-preview',
        parcelName: 'Pilot parcel (cached preview)',
        geometryVersionHash: presentationHash || '0000000000000000',
        manifest: {
          presentationHash: presentationHash || null,
          issuer,
          domain,
          jurisdiction,
          scopeHex: scopeHex.trim() || null,
          demo: demoMode,
        },
        capturedAt,
        sensitivity,
        state: 'estimated',
        provenance: demoMode ? 'demo' : 'live-cache',
        presentationHash: presentationHash || null,
      })
      setOfflinePack(pack)
      setPackFreshness(offlinePackFreshness(pack, capturedAt))
    } catch (err) {
      setPackError(err instanceof Error ? err.message : String(err))
    } finally {
      setPackBusy(false)
    }
  }

  function recheckOfflinePack() {
    if (!offlinePack) return
    setPackFreshness(offlinePackFreshness(offlinePack, Math.floor(Date.now() / 1000)))
  }

  const queueColumns = [
    { title: 'Local queue', parsed: localParsed, json: localQueue, setJson: setLocalQueue },
    { title: 'Remote queue', parsed: remoteParsed, json: remoteQueue, setJson: setRemoteQueue },
  ] as const

  return (
    <main className="nx-page offx-page">
      <PageHead
        eyebrow="Identity · offline-first"
        title="Offline identity workspace"
        icon={WifiOff}
        description="Issue and verify RFC-006 offline presentations locally, reconcile sync queues without silent overwrites, and assemble cached verification packs. Everything stays in this browser unless you press a live sync button."
        badges={
          <>
            <Pill tone="ok" dot>Local only · no network calls</Pill>
            <Pill tone="warn">Reference workspace</Pill>
          </>
        }
      />

      <ScoreStrip label="Offline workspace score">
        <ScoreCard
          label="Credential"
          value={claims ? claims.issuer : '—'}
          sub={presentationHash ? `hash ${short(presentationHash, 10, 6)}` : 'Generating local fixture…'}
          icon={ShieldCheck}
          tone={presentation ? 'ok' : 'neutral'}
          progress={presentation ? 100 : 30}
          delay={0}
        />
        <ScoreCard
          label="Local verification"
          value={verifyResult ? (verifyResult.valid ? 'Valid' : 'Invalid') : 'Not run'}
          sub={`${sensitivity} sensitivity · TTL ${ttlSeconds}s`}
          icon={CheckCircle2}
          tone={verifyResult ? (verifyResult.valid ? 'ok' : 'err') : 'neutral'}
          delay={1}
        />
        <ScoreCard
          label="Sync queue"
          value={
            <>
              <AnimatedNumber value={localParsed.ok ? localParsed.value.length : 0} />{' '}
              <span className="dmx-dim">local items</span>
            </>
          }
          sub={mergeResult ? `${mergeResult.conflictsDetected} conflict(s) detected` : 'Merge keeps both versions'}
          icon={Link2}
          tone={mergeResult ? (mergeResult.conflictsDetected ? 'warn' : 'ok') : 'neutral'}
          delay={2}
        />
        <ScoreCard
          label="Offline pack"
          value={offlinePack ? (packFreshness?.fresh ? 'Fresh' : 'Expired') : 'Not assembled'}
          sub={offlinePack ? `TTL ${offlinePack.ttlSeconds}s` : 'Cached visualization, never verified geometry'}
          icon={PackageCheck}
          tone={offlinePack ? (packFreshness?.fresh ? 'ok' : 'warn') : 'neutral'}
          delay={3}
        />
      </ScoreStrip>

      <div className="offx-alert-strip">
        <ShieldAlert size={15} />
        <span>
          Keys are generated in this browser for testing only. Never paste real secret material — no API or chain
          writes happen during issuance and verification.
        </span>
      </div>

      <nav className="offx-step-nav" aria-label="Offline workspace steps">
        {STEPS.map(({ id, label, hint, icon: Icon }, index) => (
          <button
            key={id}
            type="button"
            className={`offx-step-tab${step === id ? ' is-active' : ''}`}
            aria-pressed={step === id}
            onClick={() => setStep(id)}
          >
            <span className="offx-step-index">{String(index + 1).padStart(2, '0')}</span>
            <span className="offx-step-copy">
              <strong><Icon size={13} /> {label}</strong>
              <small>{hint}</small>
            </span>
            <ArrowRight size={14} className="offx-step-arrow" />
          </button>
        ))}
      </nav>

      {step === 'issue' && (
        <div className="offx-two">
          <form className="nx-panel" onSubmit={(event) => void generate(event)}>
            <div className="nx-panel-head">
              <span className="nx-panel-title"><ShieldCheck size={14} /> 1 · Issue credential &amp; presentation</span>
              <Pill tone="neutral">RFC-006 local signer</Pill>
            </div>
            <div className="nx-panel-body offx-form">
              <div className="offx-field-grid">
                <Field label="Issuer" hint="Displayed on the credential card">
                  <input className="nx-input" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
                </Field>
                <Field label="Domain">
                  <input className="nx-input" value={domain} onChange={(e) => setDomain(e.target.value)} />
                </Field>
                <Field label="Jurisdiction">
                  <input
                    className="nx-input"
                    value={jurisdiction}
                    maxLength={4}
                    onChange={(e) => setJurisdiction(e.target.value.toUpperCase())}
                  />
                </Field>
                <Field label="Assurance level">
                  <Segmented
                    ariaLabel="Assurance level"
                    value={assurance}
                    onChange={setAssurance}
                    options={['A0', 'A1', 'A2', 'A3'].map((level) => ({
                      value: level as 'A0' | 'A1' | 'A2' | 'A3',
                      label: level,
                    }))}
                  />
                </Field>
                <Field label="Scope (hex)" hint="Leave blank to generate a random 32-byte scope">
                  <input
                    className="nx-input nx-input-mono"
                    value={scopeHex}
                    placeholder="Random 32-byte hex if empty"
                    onChange={(e) => setScopeHex(e.target.value)}
                  />
                </Field>
                <Field label="Expires in (hours)">
                  <input
                    className="nx-input"
                    type="number"
                    min={1}
                    value={expiresHours}
                    onChange={(e) => setExpiresHours(e.target.value)}
                  />
                </Field>
              </div>
              <div className="offx-actions">
                <button className="nx-btn nx-btn-primary" type="submit" disabled={busy}>
                  <RefreshCw size={14} className={busy ? 'spin' : ''} />
                  {busy ? 'Generating…' : 'Generate offline presentation'}
                </button>
                <button className="nx-btn nx-btn-secondary" type="button" onClick={() => void copyPresentation()}>
                  {copied ? <CheckCircle2 size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy JSON'}
                </button>
                <button className="nx-btn nx-btn-secondary" type="button" onClick={downloadPresentation}>
                  <Download size={14} /> Download JSON
                </button>
              </div>
              {error && (
                <div className="nx-alert nx-alert-err" role="alert">
                  <XCircle size={15} /> {error}
                </div>
              )}
            </div>
          </form>

          <section className="nx-panel offx-pass-panel">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Layers size={14} /> Credential pass preview</span>
              <Toggle
                checked={showIssueJson}
                onChange={setShowIssueJson}
                label="JSON mode"
              />
            </div>
            <div className="nx-panel-body offx-form">
              {showIssueJson ? (
                <>
                  <Field label="Presentation JSON (editable)" hint="Edits are used directly by the verifier.">
                    <textarea
                      className="nx-textarea offx-json"
                      aria-label="Presentation JSON"
                      value={presentationJson}
                      spellCheck={false}
                      onChange={(e) => setPresentationJson(e.target.value)}
                    />
                  </Field>
                  {!parsedPresentation.ok && (
                    <div className="nx-alert nx-alert-warn">
                      <ShieldAlert size={14} /> {parsedPresentation.error}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="offx-pass">
                    <div className="offx-pass-top">
                      <span className="offx-pass-kicker">Offline verifiable credential</span>
                      <Pill tone="ok" dot>signed locally</Pill>
                    </div>
                    <div className="offx-pass-issuer">
                      <span className="offx-pass-mark">{claims?.issuer?.slice(0, 2).toUpperCase() ?? 'TR'}</span>
                      <div>
                        <strong>{claims?.issuer ?? 'Awaiting credential'}</strong>
                        <small>{claims?.domain ?? domain} · {claims?.jurisdiction ?? jurisdiction}</small>
                      </div>
                      <span className="offx-pass-assurance">{claims?.assurance ?? assurance}</span>
                    </div>
                    <dl className="offx-pass-grid">
                      <div><dt>Issued</dt><dd>{issuedLabel}</dd></div>
                      <div><dt>Expires</dt><dd>{expiryLabel}</dd></div>
                      <div><dt>Scope</dt><dd className="nx-mono">{short(claims?.scopeHex ?? '', 18, 8)}</dd></div>
                      <div><dt>Nonce</dt><dd className="nx-mono">{short(presentation?.nonceHex ?? '', 14, 6)}</dd></div>
                    </dl>
                  </div>
                  <dl className="offx-key-list">
                    <div>
                      <dt>Presentation hash</dt>
                      <dd title={presentationHash}>{short(presentationHash, 22, 10)}</dd>
                    </div>
                    <div>
                      <dt>Issuer public key</dt>
                      <dd title={issuerKey}>{short(issuerKey, 22, 10)}</dd>
                    </div>
                    <div>
                      <dt>Holder public key</dt>
                      <dd title={holderKey}>{short(holderKey, 22, 10)}</dd>
                    </div>
                  </dl>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {step === 'verify' && (
        <div className="offx-two">
          <section className="nx-panel">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><CheckCircle2 size={14} /> 2 · Verify locally</span>
              <Pill tone="info">No network needed</Pill>
            </div>
            <div className="nx-panel-body offx-form">
              <Field label="Status freshness sensitivity" hint={`Cached status list TTL: ${ttlSeconds} seconds`}>
                <Segmented
                  ariaLabel="Sensitivity"
                  value={sensitivity}
                  onChange={setSensitivity}
                  options={(['low', 'medium', 'high'] as const).map((level) => ({
                    value: level,
                    label: `${level} · ${DEFAULT_STATUS_MAX_AGE_SECS[level]}s`,
                  }))}
                />
              </Field>
              <Field label="Time offset from presentation timestamp (seconds)" hint="Positive values simulate an older cached snapshot.">
                <input
                  className="nx-input nx-input-mono"
                  type="number"
                  value={timeOffset}
                  onChange={(e) => setTimeOffset(e.target.value)}
                />
              </Field>
              <div className="offx-time-chips">
                {[
                  { label: 'Now', value: '0' },
                  { label: '+1 hour', value: '3600' },
                  { label: '+24 hours', value: '86400' },
                  { label: '+8 days', value: '691200' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`labx-chip${timeOffset === preset.value ? ' is-active' : ''}`}
                    onClick={() => setTimeOffset(preset.value)}
                  >
                    <Clock size={11} /> {preset.label}
                  </button>
                ))}
              </div>
              <div className="offx-toggles">
                <Toggle
                  checked={requireActiveIssuer}
                  onChange={setRequireActiveIssuer}
                  label="Require an active issuer key"
                  hint="Reject suspended or revoked issuer snapshots."
                />
                <Toggle
                  checked={checkReplay}
                  onChange={setCheckReplay}
                  label="Treat this nonce as already seen"
                  hint="Simulates replay protection failure."
                />
              </div>
              <div className="offx-actions">
                <button className="nx-btn nx-btn-primary" type="button" onClick={verify}>
                  <ShieldCheck size={14} /> Verify offline presentation
                </button>
              </div>
              {verifyError && (
                <div className="nx-alert nx-alert-err" role="alert">
                  <XCircle size={15} /> {verifyError}
                </div>
              )}
            </div>
          </section>

          <section className={`nx-panel offx-verify-result${verifyResult ? (verifyResult.valid ? ' is-ok' : ' is-bad') : ''}`}>
            <div className="nx-panel-head">
              <span className="nx-panel-title">Verification result</span>
              {verifyResult && (
                <Pill tone={verifyResult.valid ? 'ok' : 'err'}>
                  {verifyResult.valid ? 'VALID' : 'INVALID'}
                </Pill>
              )}
            </div>
            <div className="nx-panel-body offx-form">
              {!verifyResult ? (
                <div className="nx-empty">
                  <ShieldCheck size={22} />
                  Run the local verifier to check the holder signature, issuer credential signature, status-list
                  freshness and replay policy.
                </div>
              ) : (
                <>
                  <div className={`offx-verdict ${verifyResult.valid ? 'ok' : 'bad'}`}>
                    {verifyResult.valid ? <CheckCircle2 size={22} /> : <XCircle size={22} />}
                    <div>
                      <strong>{verifyResult.valid ? 'Valid offline presentation' : 'Presentation rejected'}</strong>
                      <small>
                        Checked at sensitivity {sensitivity} with TTL {ttlSeconds}s.
                      </small>
                    </div>
                  </div>
                  <div className="offx-verdict-grid">
                    <div className={verifyResult.credentialValid ? 'ok' : 'bad'}>
                      <span>Credential signature</span>
                      <strong>{verifyResult.credentialValid ? 'Valid' : 'Invalid'}</strong>
                    </div>
                    <div className={verifyResult.statusFresh ? 'ok' : 'bad'}>
                      <span>Status snapshot</span>
                      <strong>{verifyResult.statusFresh ? 'Fresh' : 'Stale'}</strong>
                    </div>
                    <div className={verifyResult.issuerStatus === 'active' ? 'ok' : 'bad'}>
                      <span>Issuer status</span>
                      <strong>{verifyResult.issuerStatus}</strong>
                    </div>
                    <div className={verifyResult.revoked ? 'bad' : 'ok'}>
                      <span>Revocation</span>
                      <strong>{verifyResult.revoked ? 'Revoked' : 'Not revoked'}</strong>
                    </div>
                  </div>
                  {verifyResult.reasons.length > 0 && (
                    <ul className="offx-reasons">
                      {verifyResult.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {step === 'sync' && (
        <div className="offx-stack">
          <section className="nx-panel">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Link2 size={14} /> 3 · Offline sync queue merge</span>
              <Toggle checked={showQueueJson} onChange={setShowQueueJson} label="JSON mode" />
            </div>
            <div className="nx-panel-body offx-form">
              <p className="nx-panel-note">
                Local and server queues are append-only. The merge deduplicates identical items and flags conflicts
                without overwriting either version.
              </p>
              {showQueueJson ? (
                <div className="offx-two offx-two--even">
                  {queueColumns.map(({ title, json, setJson }) => (
                    <Field key={title} label={title}>
                      <textarea
                        className="nx-textarea offx-json"
                        value={json}
                        spellCheck={false}
                        aria-label={title}
                        onChange={(e) => setJson(e.target.value)}
                      />
                    </Field>
                  ))}
                </div>
              ) : (
                <div className="offx-two offx-two--even">
                  {queueColumns.map(({ title, parsed }) => (
                    <div className="offx-queue-card" key={title}>
                      <div className="offx-queue-card-head">
                        <strong>{title}</strong>
                        <Pill tone={parsed.ok ? 'info' : 'err'}>
                          {parsed.ok ? `${parsed.value.length} item(s)` : 'invalid JSON'}
                        </Pill>
                      </div>
                      {!parsed.ok ? (
                        <p className="offx-queue-error">{parsed.error} — enable JSON mode to repair.</p>
                      ) : parsed.value.length === 0 ? (
                        <p className="offx-queue-error">Queue is empty.</p>
                      ) : (
                        <div className="offx-queue-list">
                          {parsed.value.map((item) => (
                            <div key={item.id} className="offx-queue-item">
                              <span className="offx-queue-dot" />
                              <div>
                                <strong>{item.kind} · nonce {item.nonceHex}</strong>
                                <small>
                                  device #{item.deviceCounter} · {item.status}
                                  {item.conflictReason ? ` · ${item.conflictReason}` : ''}
                                </small>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="offx-actions">
                <button className="nx-btn nx-btn-primary" type="button" onClick={mergeQueues}>
                  <Link2 size={14} /> Merge queues
                </button>
                <button className="nx-btn nx-btn-secondary" type="button" onClick={loadConflictExample}>
                  <RefreshCw size={14} /> Load conflict example
                </button>
              </div>
              {mergeError && (
                <div className="nx-alert nx-alert-err" role="alert">
                  <XCircle size={15} /> {mergeError}
                </div>
              )}
              {mergeResult && (
                <div className={`nx-alert ${mergeResult.conflictsDetected > 0 ? 'nx-alert-warn' : 'nx-alert-ok'}`} role="status">
                  {mergeResult.conflictsDetected > 0 ? <ShieldAlert size={15} /> : <CheckCircle2 size={15} />}
                  <span>
                    {mergeResult.conflictsDetected} conflict(s) detected · {mergeResult.merged.length} merged item(s).
                    Conflicts stay visible for dispute resolution.
                  </span>
                </div>
              )}
              {mergeResult && (
                <div className="offx-merge-grid">
                  {mergeResult.merged.map((item) => (
                    <div key={`${item.id}-${item.nonceHex}`} className={`offx-merge-item${item.status === 'conflict' ? ' conflict' : ''}`}>
                      <strong>{item.kind} · {item.nonceHex}</strong>
                      <small>device #{item.deviceCounter} · {item.status}</small>
                      {item.conflictReason && <small className="offx-conflict-reason">{item.conflictReason}</small>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="nx-panel">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><ShieldCheck size={14} /> Live sync queue — signed API</span>
              {demoMode && <Pill tone="warn">disabled in Demo data</Pill>}
            </div>
            <div className="nx-panel-body offx-form">
              <p className="nx-panel-note">
                Push the local queue to <span className="nx-mono">POST /api/v1/offline/sync</span> with a wallet
                signature, or fetch the mirrored server queue. Conflicts are preserved for dispute review.
              </p>
              {demoMode && (
                <div className="nx-alert nx-alert-warn">
                  <ShieldAlert size={15} /> Live sync needs Live data mode so no API call is attempted in Demo mode.
                </div>
              )}
              {!demoMode && !publicKey && (
                <div className="nx-alert nx-alert-info">
                  <ShieldAlert size={15} /> Connect a wallet to sign and submit the offline sync queue.
                </div>
              )}
              <div className="offx-actions">
                <button
                  className="nx-btn nx-btn-primary"
                  type="button"
                  onClick={() => void pushLocalQueue()}
                  disabled={syncBusy || demoMode || !publicKey || !signMessage}
                >
                  <CheckCircle2 size={14} /> Push local queue online
                </button>
                <button
                  className="nx-btn nx-btn-secondary"
                  type="button"
                  onClick={() => void fetchServerQueue()}
                  disabled={syncBusy || demoMode || !publicKey || !signMessage}
                >
                  <RefreshCw size={14} className={syncBusy ? 'spin' : ''} /> Fetch server queue
                </button>
              </div>
              {syncError && (
                <div className="nx-alert nx-alert-err" role="alert">
                  <XCircle size={15} /> {syncError}
                </div>
              )}
              {syncResult && (
                <>
                  <div className={`nx-alert ${syncResult.conflicts.length > 0 ? 'nx-alert-warn' : 'nx-alert-ok'}`} role="status">
                    {syncResult.conflicts.length > 0 ? <ShieldAlert size={15} /> : <CheckCircle2 size={15} />}
                    <span>
                      {syncResult.accepted.length} accepted/duplicate · {syncResult.conflicts.length} server conflict(s).
                    </span>
                  </div>
                  <pre className="nx-code">{JSON.stringify(syncResult, null, 2)}</pre>
                </>
              )}
              {serverQueue && (
                <>
                  <div className="nx-alert nx-alert-info">
                    <CheckCircle2 size={15} /> {serverQueue.length} server queue row(s) mirrored.
                  </div>
                  <pre className="nx-code">{JSON.stringify(serverQueue, null, 2)}</pre>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {step === 'pack' && (
        <div className="offx-two">
          <section className="nx-panel">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><PackageCheck size={14} /> 4 · Offline verification pack</span>
              <Pill tone="warn">cached visualization</Pill>
            </div>
            <div className="nx-panel-body offx-form">
              <p className="nx-panel-note">
                Bundle a parcel visualization with its manifest hash and a freshness TTL. Cached geometry is never
                presented as verified: every render carries the cached-visualization badge and expires on the
                sensitivity TTL.
              </p>
              <dl className="offx-key-list">
                <div><dt>Parcel</dt><dd>Pilot parcel (cached preview)</dd></div>
                <div><dt>Manifest hash source</dt><dd>{presentationHash ? short(presentationHash, 18, 8) : '—'}</dd></div>
                <div><dt>Sensitivity</dt><dd>{sensitivity} · TTL {ttlSeconds}s</dd></div>
                <div><dt>Provenance</dt><dd>{demoMode ? 'Demo fixture' : 'Live cache'}</dd></div>
              </dl>
              <div className="offx-actions">
                <button
                  className="nx-btn nx-btn-primary"
                  type="button"
                  onClick={() => void assembleOfflinePack()}
                  disabled={packBusy}
                >
                  {packBusy ? <RefreshCw size={14} className="spin" /> : <Download size={14} />}
                  Assemble offline pack
                </button>
                {offlinePack && (
                  <button className="nx-btn nx-btn-secondary" type="button" onClick={recheckOfflinePack}>
                    <RefreshCw size={14} /> Recheck TTL
                  </button>
                )}
              </div>
              {packError && (
                <div className="nx-alert nx-alert-err" role="alert">
                  <XCircle size={15} /> {packError}
                </div>
              )}
            </div>
          </section>

          <section className="nx-panel">
            <div className="nx-panel-head">
              <span className="nx-panel-title">Pack manifest</span>
              <Toggle checked={showPackJson} onChange={setShowPackJson} label="JSON mode" />
            </div>
            <div className="nx-panel-body offx-form">
              {!offlinePack || !packFreshness ? (
                <div className="nx-empty">
                  <PackageCheck size={22} />
                  Assemble a pack to generate its manifest hash, geometry version hash and TTL.
                </div>
              ) : showPackJson ? (
                <pre className="nx-code">{JSON.stringify(offlinePack, null, 2)}</pre>
              ) : (
                <>
                  <div className="offline-pack-badge">{CACHED_VISUALIZATION_BADGE}</div>
                  <div className={`offx-pack ${packFreshness.fresh ? 'fresh' : 'expired'}`}>
                    <div className="offx-pack-head">
                      <strong>{offlinePack.parcelName}</strong>
                      <Pill tone={packFreshness.fresh ? 'ok' : 'warn'}>
                        {packFreshness.fresh ? 'Fresh' : 'Expired'}
                      </Pill>
                    </div>
                    <div className="offx-pack-ttl">
                      <div className="offx-pack-bar">
                        <i
                          style={{
                            width: `${Math.max(
                              0,
                              Math.min(100, (packFreshness.ageSeconds / Math.max(1, offlinePack.ttlSeconds)) * 100),
                            )}%`,
                          }}
                        />
                      </div>
                      <span>
                        {packFreshness.fresh
                          ? `${packFreshness.ageSeconds}s / ${offlinePack.ttlSeconds}s TTL`
                          : `Expired · stale by ${Math.max(0, packFreshness.ageSeconds - offlinePack.ttlSeconds)}s`}
                      </span>
                    </div>
                  </div>
                  <dl className="offx-key-list">
                    <div><dt>Manifest SHA-256</dt><dd className="nx-mono">{offlinePack.manifestHash}</dd></div>
                    <div><dt>Geometry version hash</dt><dd className="nx-mono">{offlinePack.geometryVersionHash}</dd></div>
                    <div><dt>Provenance</dt><dd>{offlinePack.provenance === 'demo' ? 'Demo fixture' : 'Live cache'}</dd></div>
                    <div><dt>State</dt><dd>{offlinePack.state} · cached, not re-verified</dd></div>
                  </dl>
                  {packFreshness.reason && (
                    <p className="offline-pack-warning">{packFreshness.reason}</p>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      )}

      <footer className="offx-foot">
        <FileJson size={13} />
        Local presentation and verification run fully in this browser. Live sync calls the API only when you press
        a live sync button in Live data mode.
      </footer>
    </main>
  )
}
