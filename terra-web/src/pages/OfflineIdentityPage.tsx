import { useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, Copy, Download, RefreshCw, ShieldAlert, WifiOff, XCircle } from 'lucide-react'
import {
  DEFAULT_STATUS_MAX_AGE_SECS,
  mergeOfflineSyncQueues,
  verifyOfflinePresentation,
  type OfflinePresentation,
  type OfflineSensitivity,
  type OfflineSyncMergeResult,
  type OfflineVerifyResult,
} from '../lib/offlineBundle'
import { api, type OfflineSyncBatchResponse, type OfflineSyncRow } from '../lib/api'
import { useLocale } from '../lib/locale'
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

function short(value: string, head = 14, tail = 8): string {
  if (!value) return '—'
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
}

export default function OfflineIdentityPage() {
  const { t } = useLocale()
  const { publicKey, signMessage } = useWallet()
  const dataMode = useAppStore((state) => state.dataMode)
  const demoMode = dataMode === 'demo'
  const [issuer, setIssuer] = useState('Pilot University')
  const [domain, setDomain] = useState('pilot-campus')
  const [jurisdiction, setJurisdiction] = useState('CM')
  const [assurance, setAssurance] = useState('A2')
  const [scopeHex, setScopeHex] = useState('')
  const [expiresHours, setExpiresHours] = useState('168')

  const [presentationJson, setPresentationJson] = useState('')
  const [presentationHash, setPresentationHash] = useState('')
  const [issuerKey, setIssuerKey] = useState('')
  const [holderKey, setHolderKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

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

  const [syncBusy, setSyncBusy] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [syncResult, setSyncResult] = useState<OfflineSyncBatchResponse | null>(null)
  const [serverQueue, setServerQueue] = useState<OfflineSyncRow[] | null>(null)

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
    const presentation: OfflinePresentation = parsed.value
    const offset = Number(timeOffset)
    setVerifyResult(
      verifyOfflinePresentation(presentation, {
        nowSeconds: presentation.timestamp + (Number.isFinite(offset) ? offset : 0),
        sensitivity,
        requireActiveIssuer,
        seenNonces: checkReplay ? new Set([presentation.nonceHex]) : undefined,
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
      setSyncError(t('offlineSyncDemoDisabled'))
      return
    }
    if (!publicKey || !signMessage) {
      setSyncError(t('offlineSyncConnectWallet'))
      return
    }
    const parsed = parseOfflineSyncQueueJson(localQueue)
    if (!parsed.ok) {
      setSyncError(parsed.error)
      return
    }
    const items = offlineSyncItemsToInputs(parsed.value)
    if (items.length === 0) {
      setSyncError(t('offlineSyncEmpty'))
      return
    }
    setSyncBusy(true)
    try {
      setSyncResult(
        await api.offlineSync({ wallet: publicKey.toBase58(), items }, signMessage),
      )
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
      setSyncError(t('offlineSyncDemoDisabled'))
      return
    }
    if (!publicKey || !signMessage) {
      setSyncError(t('offlineSyncConnectWallet'))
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

  return (
    <div className="st-page pq-page">
      <header className="land-head">
        <div className="min-w-0">
          <h1 className="land-title">
            <WifiOff size={18} /> {t('offlineTitle')}
          </h1>
          <p className="pq-intro">{t('offlineIntro')}</p>
        </div>
        <div className="land-badges">
          <span className="pq-check"><ShieldAlert size={12} /> {t('offlineLocalOnly')}</span>
        </div>
      </header>

      <div className="pq-alert">
        <ShieldAlert size={14} /> {t('offlineDemoNote')}
      </div>

      <form className="pq-section" onSubmit={(event) => void generate(event)}>
        <div className="pq-subhead">{t('offlineIssueHeading')}</div>
        <div className="pq-grid">
          <label className="pq-field">
            <span className="pq-label">{t('offlineIssuer')}</span>
            <input className="text-input" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('offlineDomain')}</span>
            <input className="text-input" value={domain} onChange={(e) => setDomain(e.target.value)} />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('offlineJurisdiction')}</span>
            <input className="text-input" value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)} />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('offlineAssurance')}</span>
            <select className="text-input" value={assurance} onChange={(e) => setAssurance(e.target.value)}>
              <option value="A0">A0</option>
              <option value="A1">A1</option>
              <option value="A2">A2</option>
              <option value="A3">A3</option>
            </select>
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('offlineScopeHex')}</span>
            <input
              className="text-input"
              value={scopeHex}
              placeholder={t('offlineScopePlaceholder')}
              onChange={(e) => setScopeHex(e.target.value)}
            />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('offlineExpiresHours')}</span>
            <input
              className="text-input"
              type="number"
              min={1}
              value={expiresHours}
              onChange={(e) => setExpiresHours(e.target.value)}
            />
          </label>
        </div>
        <div className="pq-actions">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            <RefreshCw size={13} /> {busy ? t('offlineGenerating') : t('offlineGenerate')}
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void copyPresentation()}>
            {copied ? <CheckCircle2 size={13} /> : <Copy size={13} />} {copied ? t('offlineCopied') : t('offlineCopy')}
          </button>
          <button className="btn btn-ghost" type="button" onClick={downloadPresentation}>
            <Download size={13} /> {t('offlineDownload')}
          </button>
        </div>
        {error && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {error}
          </div>
        )}
        <dl className="pq-facts">
          <div>
            <dt>{t('offlineHash')}</dt>
            <dd title={presentationHash}>{short(presentationHash, 18, 10)}</dd>
          </div>
          <div>
            <dt>{t('offlineIssuerKey')}</dt>
            <dd title={issuerKey}>{short(issuerKey, 18, 10)}</dd>
          </div>
          <div>
            <dt>{t('offlineHolderKey')}</dt>
            <dd title={holderKey}>{short(holderKey, 18, 10)}</dd>
          </div>
        </dl>
      </form>

      <div className="pq-grid">
        <section className="pq-section">
          <div className="pq-subhead">{t('offlinePresentationJson')}</div>
          <textarea
            className="pq-key-input offline-json"
            aria-label={t('offlinePresentationJson')}
            value={presentationJson}
            spellCheck={false}
            onChange={(e) => setPresentationJson(e.target.value)}
          />
        </section>

        <section className="pq-section">
          <div className="pq-subhead">{t('offlineVerifyHeading')}</div>
          <div className="pq-grid">
            <label className="pq-field">
              <span className="pq-label">{t('offlineSensitivity')}</span>
              <select
                className="text-input"
                value={sensitivity}
                onChange={(e) => setSensitivity(e.target.value as OfflineSensitivity)}
              >
                {(['low', 'medium', 'high'] as const).map((level) => (
                  <option key={level} value={level}>
                    {t(`offlineSensitivity_${level}` as 'offlineSensitivity_low')} · {DEFAULT_STATUS_MAX_AGE_SECS[level]}s
                  </option>
                ))}
              </select>
            </label>
            <label className="pq-field">
              <span className="pq-label">{t('offlineTimeOffset')}</span>
              <input
                className="text-input"
                type="number"
                value={timeOffset}
                onChange={(e) => setTimeOffset(e.target.value)}
              />
            </label>
          </div>
          <label className="pq-check">
            <input
              type="checkbox"
              checked={requireActiveIssuer}
              onChange={(e) => setRequireActiveIssuer(e.target.checked)}
            />{' '}
            {t('offlineRequireActiveIssuer')}
          </label>
          <label className="pq-check">
            <input type="checkbox" checked={checkReplay} onChange={(e) => setCheckReplay(e.target.checked)} />{' '}
            {t('offlineReplayCheck')}
          </label>
          <div className="pq-actions">
            <button className="btn btn-primary" type="button" onClick={verify}>
              <CheckCircle2 size={13} /> {t('offlineVerify')}
            </button>
          </div>
          {verifyError && (
            <div className="pq-alert err" role="alert">
              <XCircle size={14} /> {verifyError}
            </div>
          )}
          {verifyResult && (
            <>
              <div className={`pq-alert ${verifyResult.valid ? 'ok' : 'err'}`} role="status">
                {verifyResult.valid ? <CheckCircle2 size={14} /> : <XCircle size={14} />}{' '}
                {verifyResult.valid ? t('offlineValid') : t('offlineInvalid')}
              </div>
              <dl className="pq-facts">
                <div>
                  <dt>{t('offlineCredentialValid')}</dt>
                  <dd>{verifyResult.credentialValid ? t('offlineYes') : t('offlineNo')}</dd>
                </div>
                <div>
                  <dt>{t('offlineStatusFresh')}</dt>
                  <dd>{verifyResult.statusFresh ? t('offlineYes') : t('offlineNo')}</dd>
                </div>
                <div>
                  <dt>{t('offlineIssuerStatus')}</dt>
                  <dd>{verifyResult.issuerStatus}</dd>
                </div>
                <div>
                  <dt>{t('offlineRevoked')}</dt>
                  <dd>{verifyResult.revoked ? t('offlineYes') : t('offlineNo')}</dd>
                </div>
              </dl>
              {verifyResult.reasons.length > 0 && (
                <ul className="offline-reasons">
                  {verifyResult.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      </div>

      <section className="pq-section">
        <div className="pq-subhead">{t('offlineQueueHeading')}</div>
        <div className="pq-grid">
          <label className="pq-field">
            <span className="pq-label">{t('offlineLocalQueue')}</span>
            <textarea
              className="pq-key-input offline-json"
              value={localQueue}
              spellCheck={false}
              onChange={(e) => setLocalQueue(e.target.value)}
            />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('offlineRemoteQueue')}</span>
            <textarea
              className="pq-key-input offline-json"
              value={remoteQueue}
              spellCheck={false}
              onChange={(e) => setRemoteQueue(e.target.value)}
            />
          </label>
        </div>
        <div className="pq-actions">
          <button className="btn btn-primary" type="button" onClick={mergeQueues}>
            <CheckCircle2 size={13} /> {t('offlineMerge')}
          </button>
          <button className="btn btn-ghost" type="button" onClick={loadConflictExample}>
            <RefreshCw size={13} /> {t('offlineLoadExample')}
          </button>
        </div>
        {mergeError && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {mergeError}
          </div>
        )}
        {mergeResult && (
          <>
            <div className={`pq-alert ${mergeResult.conflictsDetected > 0 ? 'err' : 'ok'}`} role="status">
              {mergeResult.conflictsDetected > 0 ? <ShieldAlert size={14} /> : <CheckCircle2 size={14} />}{' '}
              {mergeResult.conflictsDetected} {t('offlineConflicts')}
            </div>
            <pre className="offline-pre">{JSON.stringify(mergeResult.merged, null, 2)}</pre>
          </>
        )}
      </section>

      <section className="pq-section">
        <div className="pq-subhead">{t('offlineLiveSyncHeading')}</div>
        <p className="pq-note">{t('offlineLiveSyncNote')}</p>
        {demoMode && <p className="pq-note">{t('offlineSyncDemoDisabled')}</p>}
        {!demoMode && !publicKey && <p className="pq-note">{t('offlineSyncConnectWallet')}</p>}
        <div className="pq-actions">
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => void pushLocalQueue()}
            disabled={syncBusy || demoMode || !publicKey || !signMessage}
          >
            {syncBusy ? <RefreshCw size={13} /> : <CheckCircle2 size={13} />}{' '}
            {t('offlineSyncPush')}
          </button>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => void fetchServerQueue()}
            disabled={syncBusy || demoMode || !publicKey || !signMessage}
          >
            <RefreshCw size={13} /> {t('offlineSyncFetch')}
          </button>
        </div>
        {syncError && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {syncError}
          </div>
        )}
        {syncResult && (
          <>
            <div
              className={`pq-alert ${syncResult.conflicts.length > 0 ? 'err' : 'ok'}`}
              role="status"
            >
              {syncResult.conflicts.length > 0 ? (
                <ShieldAlert size={14} />
              ) : (
                <CheckCircle2 size={14} />
              )}{' '}
              {syncResult.accepted.length} {t('offlineSyncAccepted')} ·{' '}
              {syncResult.conflicts.length} {t('offlineSyncServerConflicts')}
            </div>
            <pre className="offline-pre">{JSON.stringify(syncResult, null, 2)}</pre>
          </>
        )}
        {serverQueue && (
          <>
            <div className="pq-alert">
              <CheckCircle2 size={14} /> {serverQueue.length} {t('offlineSyncServerRows')}
            </div>
            <pre className="offline-pre">{JSON.stringify(serverQueue, null, 2)}</pre>
          </>
        )}
      </section>

      <p className="pq-note">{t('offlineNoNetwork')}</p>
    </div>
  )
}
