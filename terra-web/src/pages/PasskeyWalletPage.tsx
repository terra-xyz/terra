import { MomDemoShell } from '../components/mom/MomDemoShell'
import { useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, Copy, Download, Fingerprint, KeyRound, RefreshCw, ShieldAlert, XCircle } from 'lucide-react'
import { useLocale } from '../lib/locale'
import { activatePasskeySigner, clearPasskeySigner, useWallet } from '../lib/wallet'
import {
  createRecoveryOnlyWallet,
  parsePrfWalletBundleJson,
  recoverWalletSeedFromJson,
  type RecoveryOnlyWallet,
} from '../lib/custodyWorkspace'
import {
  createPrfProtectedWalletWithRecovery,
  detectWebAuthnPrf,
  unlockPrfProtectedWallet,
  walletPublicKeyHex,
  type PrfProtectedWalletWithRecovery,
  type WebAuthnPrfCapabilities,
} from '../lib/walletKey'

function short(value: string, head = 16, tail = 8): string {
  if (!value) return '—'
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
}

function downloadJson(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function BundleTools({ content, filename }: { content: string; filename: string }) {
  const { t } = useLocale()
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard?.writeText(content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="pq-actions">
      <button className="btn btn-ghost" type="button" onClick={() => void copy()} disabled={!content}>
        {copied ? <CheckCircle2 size={13} /> : <Copy size={13} />} {copied ? t('offlineCopied') : t('offlineCopy')}
      </button>
      <button className="btn btn-ghost" type="button" onClick={() => downloadJson(filename, content)} disabled={!content}>
        <Download size={13} /> {t('offlineDownload')}
      </button>
    </div>
  )
}

export default function PasskeyWalletPage() {
  const { t } = useLocale()
  const { publicKey: activePublicKey, isLocalSigner } = useWallet()
  const [caps, setCaps] = useState<WebAuthnPrfCapabilities | null>(null)

  const [passkeyName, setPasskeyName] = useState('terra-passkey')
  const [displayName, setDisplayName] = useState('Terra holder')
  const [recoverySecret, setRecoverySecret] = useState('')
  const [recoveryConfirm, setRecoveryConfirm] = useState('')
  const [creating, setCreating] = useState(false)
  const [prfWallet, setPrfWallet] = useState<PrfProtectedWalletWithRecovery | null>(null)
  const [prfBundleJson, setPrfBundleJson] = useState('')
  const [prfError, setPrfError] = useState<string | null>(null)

  const [unlockBundleJson, setUnlockBundleJson] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [unlockedPublicKey, setUnlockedPublicKey] = useState('')
  const [unlockError, setUnlockError] = useState<string | null>(null)

  const [fallbackSecret, setFallbackSecret] = useState('')
  const [fallbackConfirm, setFallbackConfirm] = useState('')
  const [fallbackBusy, setFallbackBusy] = useState(false)
  const [fallbackWallet, setFallbackWallet] = useState<RecoveryOnlyWallet | null>(null)
  const [fallbackError, setFallbackError] = useState<string | null>(null)

  const [recoverEnvelopeJson, setRecoverEnvelopeJson] = useState('')
  const [recoverSecret, setRecoverSecret] = useState('')
  const [recoverBusy, setRecoverBusy] = useState(false)
  const [recoveredKey, setRecoveredKey] = useState<RecoveryOnlyWallet['publicKeyHex'] | null>(null)
  const [recoverError, setRecoverError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void detectWebAuthnPrf().then((result) => {
      if (!cancelled) setCaps(result)
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function createPasskeyWallet(event: FormEvent) {
    event.preventDefault()
    setPrfError(null)
    setUnlockError(null)
    setUnlockedPublicKey('')
    if (!recoverySecret) {
      setPrfError(t('custodyRecoveryRequired'))
      return
    }
    if (recoverySecret !== recoveryConfirm) {
      setPrfError(t('custodyRecoveryMismatch'))
      return
    }
    setCreating(true)
    try {
      const wallet = await createPrfProtectedWalletWithRecovery({
        rp: { name: 'Terra' },
        user: {
          name: passkeyName.trim() || 'terra-passkey',
          displayName: displayName.trim() || 'Terra holder',
        },
        recoverySecret,
      })
      setPrfWallet(wallet)
      activatePasskeySigner(wallet.seed)
      const bundle = {
        credentialIdHex: wallet.credentialIdHex,
        publicKeyHex: wallet.publicKeyHex,
        envelope: wallet.envelope,
        recoveryEnvelope: wallet.recoveryEnvelope,
      }
      setPrfBundleJson(JSON.stringify(bundle, null, 2))
      setUnlockBundleJson(JSON.stringify(bundle, null, 2))
    } catch (err) {
      setPrfError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreating(false)
    }
  }

  async function unlockPasskeyWallet() {
    setUnlockError(null)
    setUnlockedPublicKey('')
    const parsed = parsePrfWalletBundleJson(unlockBundleJson)
    if (!parsed.ok) {
      setUnlockError(parsed.error)
      return
    }
    setUnlocking(true)
    try {
      const seed = await unlockPrfProtectedWallet({
        credentialIdHex: parsed.value.credentialIdHex,
        envelope: parsed.value.envelope,
      })
      const publicKeyHex = walletPublicKeyHex(seed)
      if (publicKeyHex !== parsed.value.publicKeyHex) {
        throw new Error(t('custodyUnlockMismatch'))
      }
      activatePasskeySigner(seed)
      setUnlockedPublicKey(publicKeyHex)
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : String(err))
    } finally {
      setUnlocking(false)
    }
  }

  async function createFallbackWallet(event: FormEvent) {
    event.preventDefault()
    setFallbackError(null)
    setFallbackWallet(null)
    if (!fallbackSecret) {
      setFallbackError(t('custodyRecoveryRequired'))
      return
    }
    if (fallbackSecret !== fallbackConfirm) {
      setFallbackError(t('custodyRecoveryMismatch'))
      return
    }
    setFallbackBusy(true)
    try {
      const wallet = await createRecoveryOnlyWallet(fallbackSecret)
      setFallbackWallet(wallet)
      setRecoverEnvelopeJson(wallet.envelopeJson)
    } catch (err) {
      setFallbackError(err instanceof Error ? err.message : String(err))
    } finally {
      setFallbackBusy(false)
    }
  }

  async function recoverFallbackWallet() {
    setRecoverError(null)
    setRecoveredKey(null)
    if (!recoverSecret) {
      setRecoverError(t('custodyRecoveryRequired'))
      return
    }
    setRecoverBusy(true)
    try {
      const seed = await recoverWalletSeedFromJson(recoverEnvelopeJson, recoverSecret)
      activatePasskeySigner(seed)
      setRecoveredKey(walletPublicKeyHex(seed))
    } catch (err) {
      setRecoverError(err instanceof Error ? err.message : String(err))
    } finally {
      setRecoverBusy(false)
    }
  }

  return (
    <div className="st-page pq-page">
      <MomDemoShell />
      <header className="land-head">
        <div className="min-w-0">
          <h1 className="land-title">
            <Fingerprint size={18} /> {t('custodyTitle')}
          </h1>
          <p className="pq-intro">{t('custodyIntro')}</p>
        </div>
        <div className="land-badges">
          <span className="pq-check">
            <ShieldAlert size={12} /> {t('custodyLocalOnly')}
          </span>
        </div>
      </header>

      <div className="pq-alert">
        <ShieldAlert size={14} /> {t('custodyDemoNote')}
      </div>

      {isLocalSigner && activePublicKey ? (
        <div className="pq-alert ok" role="status">
          <CheckCircle2 size={14} /> {t('custodyActiveSigner')} {short(activePublicKey.toBase58(), 12, 6)}
          <button className="btn btn-ghost" type="button" onClick={() => clearPasskeySigner()}>
            {t('disconnectWallet')}
          </button>
        </div>
      ) : (
        <p className="pq-note">{t('custodyConnectHint')}</p>
      )}

      <section className="pq-section">
        <div className="pq-subhead">{t('custodyCapabilitiesHeading')}</div>
        <dl className="pq-facts">
          <div>
            <dt>{t('custodyWebAuthn')}</dt>
            <dd>{caps ? (caps.webAuthn ? t('offlineYes') : t('offlineNo')) : '…'}</dd>
          </div>
          <div>
            <dt>{t('custodyPlatformAuthenticator')}</dt>
            <dd>{caps ? (caps.platformAuthenticator ? t('offlineYes') : t('offlineNo')) : '…'}</dd>
          </div>
          <div>
            <dt>{t('custodyPrfSupported')}</dt>
            <dd>
              {caps
                ? caps.prf === true
                  ? t('offlineYes')
                  : caps.prf === false
                    ? t('offlineNo')
                    : t('custodyUnknown')
                : '…'}
            </dd>
          </div>
        </dl>
        {caps && (!caps.webAuthn || caps.prf === false) && (
          <p className="pq-note">{t('custodyFallbackHint')}</p>
        )}
      </section>

      <form className="pq-section" onSubmit={(event) => void createPasskeyWallet(event)}>
        <div className="pq-subhead">{t('custodyCreateHeading')}</div>
        <div className="pq-grid">
          <label className="pq-field">
            <span className="pq-label">{t('custodyPasskeyName')}</span>
            <input className="text-input" value={passkeyName} onChange={(e) => setPasskeyName(e.target.value)} />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('custodyDisplayName')}</span>
            <input className="text-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('custodyRecoverySecret')}</span>
            <input
              className="text-input"
              type="password"
              value={recoverySecret}
              onChange={(e) => setRecoverySecret(e.target.value)}
              autoComplete="new-password"
              placeholder={t('custodyRecoveryPlaceholder')}
            />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('custodyRecoveryConfirm')}</span>
            <input
              className="text-input"
              type="password"
              value={recoveryConfirm}
              onChange={(e) => setRecoveryConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </label>
        </div>
        <div className="pq-actions">
          <button className="btn btn-primary" type="submit" disabled={creating}>
            {creating ? <RefreshCw size={13} /> : <Fingerprint size={13} />}{' '}
            {creating ? t('custodyCreating') : t('custodyCreate')}
          </button>
        </div>
        {prfError && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {prfError}
          </div>
        )}
        {prfWallet && (
          <>
            <div className="pq-alert ok" role="status">
              <CheckCircle2 size={14} /> {t('custodyCreated')}
            </div>
            <dl className="pq-facts">
              <div>
                <dt>{t('custodyPublicKey')}</dt>
                <dd title={prfWallet.publicKeyHex}>{short(prfWallet.publicKeyHex, 18, 10)}</dd>
              </div>
              <div>
                <dt>{t('custodyCredentialId')}</dt>
                <dd title={prfWallet.credentialIdHex}>{short(prfWallet.credentialIdHex, 18, 10)}</dd>
              </div>
              <div>
                <dt>{t('custodyRecoveryEnvelope')}</dt>
                <dd>{prfWallet.recoveryEnvelope.scheme}</dd>
              </div>
            </dl>
            <p className="pq-note">{t('custodySeedNotShown')}</p>
          </>
        )}
      </form>

      <section className="pq-section">
        <div className="pq-subhead">{t('custodyBundleHeading')}</div>
        <textarea
          className="pq-key-input offline-json"
          aria-label={t('custodyBundleHeading')}
          value={prfBundleJson}
          spellCheck={false}
          onChange={(e) => setPrfBundleJson(e.target.value)}
        />
        <BundleTools content={prfBundleJson} filename="terra-passkey-wallet-bundle.json" />
      </section>

      <section className="pq-section">
        <div className="pq-subhead">{t('custodyUnlockHeading')}</div>
        <textarea
          className="pq-key-input offline-json"
          aria-label={t('custodyUnlockBundle')}
          placeholder={t('custodyUnlockPlaceholder')}
          value={unlockBundleJson}
          spellCheck={false}
          onChange={(e) => setUnlockBundleJson(e.target.value)}
        />
        <div className="pq-actions">
          <button className="btn btn-primary" type="button" onClick={() => void unlockPasskeyWallet()} disabled={unlocking}>
            {unlocking ? <RefreshCw size={13} /> : <KeyRound size={13} />}{' '}
            {unlocking ? t('custodyUnlocking') : t('custodyUnlock')}
          </button>
        </div>
        {unlockError && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {unlockError}
          </div>
        )}
        {unlockedPublicKey && (
          <>
            <div className="pq-alert ok" role="status">
              <CheckCircle2 size={14} /> {t('custodyUnlocked')}
            </div>
            <dl className="pq-facts">
              <div>
                <dt>{t('custodyPublicKey')}</dt>
                <dd title={unlockedPublicKey}>{short(unlockedPublicKey, 18, 10)}</dd>
              </div>
            </dl>
          </>
        )}
      </section>

      <form className="pq-section" onSubmit={(event) => void createFallbackWallet(event)}>
        <div className="pq-subhead">{t('custodyFallbackHeading')}</div>
        <p className="pq-note">{t('custodyFallbackNote')}</p>
        <div className="pq-grid">
          <label className="pq-field">
            <span className="pq-label">{t('custodyRecoverySecret')}</span>
            <input
              className="text-input"
              type="password"
              value={fallbackSecret}
              onChange={(e) => setFallbackSecret(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          <label className="pq-field">
            <span className="pq-label">{t('custodyRecoveryConfirm')}</span>
            <input
              className="text-input"
              type="password"
              value={fallbackConfirm}
              onChange={(e) => setFallbackConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </label>
        </div>
        <div className="pq-actions">
          <button className="btn btn-primary" type="submit" disabled={fallbackBusy}>
            {fallbackBusy ? <RefreshCw size={13} /> : <KeyRound size={13} />}{' '}
            {fallbackBusy ? t('custodyCreating') : t('custodyCreateFallback')}
          </button>
        </div>
        {fallbackError && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {fallbackError}
          </div>
        )}
        {fallbackWallet && (
          <>
            <div className="pq-alert ok" role="status">
              <CheckCircle2 size={14} /> {t('custodyFallbackCreated')}
            </div>
            <dl className="pq-facts">
              <div>
                <dt>{t('custodyPublicKey')}</dt>
                <dd title={fallbackWallet.publicKeyHex}>{short(fallbackWallet.publicKeyHex, 18, 10)}</dd>
              </div>
            </dl>
          </>
        )}
      </form>

      <section className="pq-section">
        <div className="pq-subhead">{t('custodyRecoverHeading')}</div>
        <textarea
          className="pq-key-input offline-json"
          aria-label={t('custodyRecoveryEnvelopeJson')}
          value={recoverEnvelopeJson}
          spellCheck={false}
          onChange={(e) => setRecoverEnvelopeJson(e.target.value)}
        />
        <div className="pq-grid">
          <label className="pq-field">
            <span className="pq-label">{t('custodyRecoverySecret')}</span>
            <input
              className="text-input"
              type="password"
              value={recoverSecret}
              onChange={(e) => setRecoverSecret(e.target.value)}
              autoComplete="off"
            />
          </label>
        </div>
        <div className="pq-actions">
          <button className="btn btn-primary" type="button" onClick={() => void recoverFallbackWallet()} disabled={recoverBusy}>
            {recoverBusy ? <RefreshCw size={13} /> : <KeyRound size={13} />}{' '}
            {recoverBusy ? t('custodyUnlocking') : t('custodyRecover')}
          </button>
        </div>
        {recoverError && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {recoverError}
          </div>
        )}
        {recoveredKey && (
          <>
            <div className="pq-alert ok" role="status">
              <CheckCircle2 size={14} /> {t('custodyRecovered')}
            </div>
            <dl className="pq-facts">
              <div>
                <dt>{t('custodyPublicKey')}</dt>
                <dd title={recoveredKey}>{short(recoveredKey, 18, 10)}</dd>
              </div>
            </dl>
          </>
        )}
      </section>

      <p className="pq-note">{t('custodyNoNetwork')}</p>
    </div>
  )
}
