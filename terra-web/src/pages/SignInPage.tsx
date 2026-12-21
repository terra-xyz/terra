import { useCallback, useEffect, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { ed25519 } from '@noble/curves/ed25519'
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui'
import {
  CheckCircle2,
  KeyRound,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react'
import { API_BASE } from '../lib/constants'
import { api, type AuthStatusView, type AuthWhoamiView } from '../lib/api'
import { buildSignedHeaders, type MessageSigner } from '../lib/signedRequest'
import { activatePasskeySigner, clearPasskeySigner, useWallet } from '../lib/wallet'
import { useAppStore } from '../store/appStore'
import {
  AnimatedNumber,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
} from '../components/ui/DesignKit'

interface CheckResult {
  id: string
  label: string
  expected: string
  actual: string
  status: number | null
  ms: number
  passed: boolean
}

const DEMO_AUTH_STATUS: AuthStatusView = {
  protocol: 'ed25519-signed-request-v1',
  authority_configured: false,
  pq_configured: false,
  replay_window_secs: 60,
  replay_cache_size: 0,
  replay_cache_cap: 65_536,
  signed_payload_format: '{METHOD}\\n{PATH}\\n{SHA256_BODY_HEX}\\n{EPOCH_SECS}',
  required_headers: ['Authorization', 'x-timestamp', 'x-body-hash'],
  wallet_header: 'x-wallet',
}

function short(value: string, head = 12, tail = 6): string {
  if (!value) return '—'
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function verifyLocalSignedHeaders(
  method: string,
  path: string,
  body: string,
  headers: Record<string, string>,
  replaySet?: Set<string>,
): Promise<{ ok: boolean; status: number; error?: string; wallet?: string }> {
  const auth = headers.Authorization ?? ''
  if (!auth.startsWith('Signature ')) {
    return { ok: false, status: 401, error: 'missing Authorization header' }
  }
  const sigB64 = auth.slice('Signature '.length).trim()
  const sigBytes = base64ToBytes(sigB64)
  if (sigBytes.length !== 64) {
    return { ok: false, status: 401, error: 'Ed25519 signature must be 64 bytes' }
  }
  const ts = Number.parseInt(headers['x-timestamp'] ?? '', 10)
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isSafeInteger(ts) || Math.abs(now - ts) > 60) {
    return { ok: false, status: 401, error: 'timestamp outside ±60s window' }
  }
  const expectedHash = await sha256Hex(body)
  if ((headers['x-body-hash'] ?? '').toLowerCase() !== expectedHash) {
    return { ok: false, status: 401, error: 'body hash mismatch' }
  }
  const wallet = headers['x-wallet']
  if (!wallet) {
    return { ok: false, status: 401, error: 'missing x-wallet header' }
  }
  const pubBytes = new PublicKey(wallet).toBytes()
  const payload = new TextEncoder().encode(`${method.toUpperCase()}\n${path}\n${expectedHash}\n${ts}`)
  const valid = ed25519.verify(sigBytes, payload, pubBytes)
  if (!valid) {
    return { ok: false, status: 401, error: 'invalid signature' }
  }
  if (replaySet) {
    const key = `${sigB64}:${ts}`
    if (replaySet.has(key)) {
      return { ok: false, status: 401, error: 'replay: signature already used' }
    }
    replaySet.add(key)
  }
  return { ok: true, status: 200, wallet }
}

async function executeDemoAuthSelfTest(
  wallet: string,
  signMessage: MessageSigner,
  onResult: (result: CheckResult) => void,
): Promise<number> {
  const replaySet = new Set<string>()
  const records = new Map<
    string,
    { primary_admin: string; national_id: string | null; phone: string | null }
  >()

  // 1. Anonymous whoami (local verifier)
  {
    const t0 = performance.now()
    const check = await verifyLocalSignedHeaders('GET', '/api/v1/auth/whoami', '', {})
    onResult({
      id: 'whoami-anon',
      label: '[Demo] Anonymous GET /auth/whoami',
      expected: 'authenticated=false',
      actual: `authenticated=${String(check.ok)}`,
      status: 200,
      ms: Math.round(performance.now() - t0),
      passed: !check.ok,
    })
  }

  // 2. Signed whoami (real local Ed25519 verification)
  {
    const t0 = performance.now()
    const headers = await buildSignedHeaders('GET', '/auth/whoami', '', signMessage, wallet)
    const check = await verifyLocalSignedHeaders('GET', '/api/v1/auth/whoami', '', headers)
    onResult({
      id: 'whoami-signed',
      label: '[Demo] Signed GET /auth/whoami',
      expected: `verified wallet=${short(wallet, 8, 4)}`,
      actual: `auth=${String(check.ok)}, wallet=${check.wallet ? short(check.wallet, 8, 4) : 'null'}`,
      status: check.status,
      ms: Math.round(performance.now() - t0),
      passed: check.ok && check.wallet === wallet,
    })
  }

  // 3. Unsigned POST /identities fails closed
  {
    const t0 = performance.now()
    const check = await verifyLocalSignedHeaders('POST', '/api/v1/identities', '{}', {})
    onResult({
      id: 'unsigned-identities',
      label: '[Demo] Unsigned POST /identities',
      expected: '401 Unauthorized',
      actual: `${check.status}`,
      status: check.status,
      ms: Math.round(performance.now() - t0),
      passed: check.status === 401,
    })
  }

  // 4. Signed POST /identities succeeds & 5. replay is rejected
  const identityHash = await sha256Hex(`terra-auth-selftest:${wallet}`)
  const bindBody = JSON.stringify({
    identity_hash: identityHash,
    primary_admin: wallet,
    recovery: wallet,
    display_name: 'Demo Self-Test Holder',
    national_id: 'TEST-REDACTED-CHECK',
    phone: '+10000000000',
  })
  const bindHeaders = await buildSignedHeaders('POST', '/identities', bindBody, signMessage, wallet)
  {
    const t0 = performance.now()
    const check = await verifyLocalSignedHeaders(
      'POST',
      '/api/v1/identities',
      bindBody,
      bindHeaders,
      replaySet,
    )
    if (check.ok) {
      records.set(wallet, {
        primary_admin: wallet,
        national_id: 'TEST-REDACTED-CHECK',
        phone: '+10000000000',
      })
    }
    onResult({
      id: 'signed-bind',
      label: '[Demo] Signed POST /identities',
      expected: '201 Created (in-memory)',
      actual: check.ok ? '201' : `${check.status} (${check.error ?? 'failed'})`,
      status: check.ok ? 201 : check.status,
      ms: Math.round(performance.now() - t0),
      passed: check.ok,
    })
  }
  {
    const t0 = performance.now()
    const check = await verifyLocalSignedHeaders(
      'POST',
      '/api/v1/identities',
      bindBody,
      bindHeaders,
      replaySet,
    )
    onResult({
      id: 'replay-bind',
      label: '[Demo] Replayed POST /identities (same sig)',
      expected: '401 replay rejected',
      actual: `${check.status}${check.error ? ` (${check.error})` : ''}`,
      status: check.status,
      ms: Math.round(performance.now() - t0),
      passed: check.status === 401,
    })
  }

  // 6. Anonymous identity read redacts PII
  {
    const t0 = performance.now()
    const rec = records.get(wallet)
    const anonCheck = await verifyLocalSignedHeaders('GET', `/api/v1/identities/${wallet}`, '', {})
    const disclosed = anonCheck.ok && anonCheck.wallet === rec?.primary_admin
    const view = disclosed
      ? rec
      : { primary_admin: '', national_id: null, phone: null }
    onResult({
      id: 'pii-redacted',
      label: '[Demo] Anonymous GET /identities/:wallet',
      expected: '200, PII redacted',
      actual: `200, national_id=${String(view?.national_id)}, primary_admin=${view?.primary_admin === '' ? '""' : 'exposed'}`,
      status: 200,
      ms: Math.round(performance.now() - t0),
      passed: !disclosed && view?.primary_admin === '' && view.national_id === null,
    })
  }

  // 7. Owner-signed identity read discloses PII
  {
    const t0 = performance.now()
    const headers = await buildSignedHeaders('GET', `/identities/${wallet}`, '', signMessage, wallet)
    const ownerCheck = await verifyLocalSignedHeaders(
      'GET',
      `/api/v1/identities/${wallet}`,
      '',
      headers,
    )
    const rec = records.get(wallet)
    const disclosed = ownerCheck.ok && ownerCheck.wallet === rec?.primary_admin
    onResult({
      id: 'pii-disclosed',
      label: '[Demo] Owner-signed GET /identities/:wallet',
      expected: '200, PII disclosed to owner',
      actual: `200, national_id=${disclosed ? String(rec?.national_id) : 'null'}`,
      status: 200,
      ms: Math.round(performance.now() - t0),
      passed: disclosed && rec?.national_id === 'TEST-REDACTED-CHECK',
    })
  }

  // 8. Unsigned authority-gated PQ manifest route fails closed
  {
    const t0 = performance.now()
    const check = await verifyLocalSignedHeaders('POST', '/api/v1/manifests/signed/pq', '{}', {})
    onResult({
      id: 'pq-fail-closed',
      label: '[Demo] Unsigned POST /manifests/signed/pq',
      expected: '401 fail-closed',
      actual: `${check.status}`,
      status: check.status,
      ms: Math.round(performance.now() - t0),
      passed: check.status === 401,
    })
  }

  // 9. Unsigned parcel creation fails closed
  {
    const t0 = performance.now()
    const check = await verifyLocalSignedHeaders('POST', '/api/v1/parcels', '{}', {})
    onResult({
      id: 'unsigned-parcel',
      label: '[Demo] Unsigned POST /parcels',
      expected: '401 Unauthorized',
      actual: `${check.status}`,
      status: check.status,
      ms: Math.round(performance.now() - t0),
      passed: check.status === 401,
    })
  }

  return replaySet.size
}

async function executeLiveAuthSelfTest(
  wallet: string,
  signMessage: MessageSigner,
  onResult: (result: CheckResult) => void,
): Promise<void> {
  // 1. Anonymous whoami
  {
    const t0 = performance.now()
    const res = await fetch(`${API_BASE}/auth/whoami`)
    const body = (await res.json()) as AuthWhoamiView
    onResult({
      id: 'whoami-anon',
      label: 'Anonymous GET /auth/whoami',
      expected: '200, authenticated=false',
      actual: `${res.status}, authenticated=${String(body.authenticated)}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 200 && body.authenticated === false,
    })
  }

  // 2. Signed whoami
  {
    const t0 = performance.now()
    const headers = await buildSignedHeaders('GET', '/auth/whoami', '', signMessage, wallet)
    const res = await fetch(`${API_BASE}/auth/whoami`, { headers })
    const body = (await res.json()) as AuthWhoamiView
    onResult({
      id: 'whoami-signed',
      label: 'Signed GET /auth/whoami',
      expected: `200, wallet=${short(wallet, 8, 4)}`,
      actual: `${res.status}, auth=${String(body.authenticated)}, wallet=${body.wallet ? short(body.wallet, 8, 4) : 'null'}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 200 && body.authenticated === true && body.wallet === wallet,
    })
  }

  // 3. Unsigned POST /identities fails closed
  {
    const t0 = performance.now()
    const res = await fetch(`${API_BASE}/identities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    onResult({
      id: 'unsigned-identities',
      label: 'Unsigned POST /identities',
      expected: '401 Unauthorized',
      actual: `${res.status}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 401,
    })
  }

  // 4. Signed POST /identities succeeds & 5. replay is rejected
  const identityHash = await sha256Hex(`terra-auth-selftest:${wallet}`)
  const bindBody = JSON.stringify({
    identity_hash: identityHash,
    primary_admin: wallet,
    recovery: wallet,
    display_name: 'Self-Test Holder',
    national_id: 'TEST-REDACTED-CHECK',
    phone: '+10000000000',
  })
  const bindHeaders = await buildSignedHeaders('POST', '/identities', bindBody, signMessage, wallet)
  {
    const t0 = performance.now()
    const res = await fetch(`${API_BASE}/identities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...bindHeaders },
      body: bindBody,
    })
    onResult({
      id: 'signed-bind',
      label: 'Signed POST /identities',
      expected: '201 Created',
      actual: `${res.status}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 201,
    })
  }
  {
    const t0 = performance.now()
    const res = await fetch(`${API_BASE}/identities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...bindHeaders },
      body: bindBody,
    })
    const errBody = (await res.json().catch(() => ({}))) as { error?: string }
    onResult({
      id: 'replay-bind',
      label: 'Replayed POST /identities (same sig)',
      expected: '401 replay rejected',
      actual: `${res.status}${errBody.error ? ` (${errBody.error})` : ''}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 401,
    })
  }

  // 6. Anonymous identity read redacts PII
  {
    const t0 = performance.now()
    const res = await fetch(`${API_BASE}/identities/${wallet}`)
    const body = (await res.json()) as {
      primary_admin?: string
      national_id?: string | null
      phone?: string | null
    }
    const redacted = body.primary_admin === '' && body.national_id === null && body.phone === null
    onResult({
      id: 'pii-redacted',
      label: 'Anonymous GET /identities/:wallet',
      expected: '200, PII redacted',
      actual: `${res.status}, national_id=${String(body.national_id)}, primary_admin=${body.primary_admin === '' ? '""' : 'exposed'}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 200 && redacted,
    })
  }

  // 7. Owner-signed identity read discloses PII
  {
    const t0 = performance.now()
    const headers = await buildSignedHeaders('GET', `/identities/${wallet}`, '', signMessage, wallet)
    const res = await fetch(`${API_BASE}/identities/${wallet}`, { headers })
    const body = (await res.json()) as { primary_admin?: string; national_id?: string | null }
    const disclosed = body.primary_admin === wallet && body.national_id === 'TEST-REDACTED-CHECK'
    onResult({
      id: 'pii-disclosed',
      label: 'Owner-signed GET /identities/:wallet',
      expected: '200, PII disclosed to owner',
      actual: `${res.status}, national_id=${String(body.national_id)}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 200 && disclosed,
    })
  }

  // 8. Unsigned authority-gated PQ manifest route fails closed
  {
    const t0 = performance.now()
    const res = await fetch(`${API_BASE}/manifests/signed/pq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    onResult({
      id: 'pq-fail-closed',
      label: 'Unsigned POST /manifests/signed/pq',
      expected: '401 fail-closed',
      actual: `${res.status}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 401,
    })
  }

  // 9. Unsigned parcel creation fails closed
  {
    const t0 = performance.now()
    const res = await fetch(`${API_BASE}/parcels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    onResult({
      id: 'unsigned-parcel',
      label: 'Unsigned POST /parcels',
      expected: '401 Unauthorized',
      actual: `${res.status}`,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      passed: res.status === 401,
    })
  }
}

export default function SignInPage() {
  const { publicKey, walletName, isLocalSigner, signMessage, disconnect } = useWallet()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const demoMode = dataMode === 'demo'
  const wallet = publicKey ? publicKey.toBase58() : null

  const [liveStatus, setLiveStatus] = useState<AuthStatusView | null>(null)
  const [demoCacheSize, setDemoCacheSize] = useState(0)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [whoami, setWhoami] = useState<AuthWhoamiView | null>(null)
  const [whoamiError, setWhoamiError] = useState<string | null>(null)
  const [checkingWhoami, setCheckingWhoami] = useState(false)

  const [runningSuite, setRunningSuite] = useState(false)
  const [suiteResults, setSuiteResults] = useState<CheckResult[]>([])
  const [suiteError, setSuiteError] = useState<string | null>(null)

  const status: AuthStatusView | null = demoMode
    ? { ...DEMO_AUTH_STATUS, replay_cache_size: demoCacheSize }
    : liveStatus

  const loadStatus = useCallback(async () => {
    if (demoMode) {
      setStatusError(null)
      return
    }
    setStatusError(null)
    try {
      const s = await api.authStatus()
      setLiveStatus(s)
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : String(err))
    }
  }, [demoMode])

  useEffect(() => {
    if (demoMode) return
    let cancelled = false
    api
      .authStatus()
      .then((s) => {
        if (!cancelled) {
          setLiveStatus(s)
          setStatusError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setStatusError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      cancelled = true
    }
  }, [demoMode])

  const startTestSigner = () => {
    const seed = new Uint8Array(32)
    crypto.getRandomValues(seed)
    activatePasskeySigner(seed)
    seed.fill(0)
    setWhoami(null)
    setWhoamiError(null)
    setSuiteResults([])
  }

  const checkSignedWhoami = async () => {
    setWhoamiError(null)
    setCheckingWhoami(true)
    try {
      if (demoMode) {
        if (!wallet || !signMessage) {
          setWhoami({ authenticated: false, authority: false, wallet: null })
        } else {
          const headers = await buildSignedHeaders('GET', '/auth/whoami', '', signMessage, wallet)
          const verified = await verifyLocalSignedHeaders('GET', '/api/v1/auth/whoami', '', headers)
          setWhoami({
            authenticated: verified.ok,
            authority: false,
            wallet: verified.ok ? (verified.wallet ?? null) : null,
          })
        }
        return
      }
      const signer = wallet && signMessage ? { wallet, signMessage } : undefined
      const result = await api.authWhoami(signer)
      setWhoami(result)
    } catch (err) {
      setWhoamiError(err instanceof Error ? err.message : String(err))
    } finally {
      setCheckingWhoami(false)
    }
  }

  const runFullSuite = async () => {
    if (!wallet || !signMessage) {
      setSuiteError('Connect a wallet or start the in-memory test signer first.')
      return
    }
    setSuiteError(null)
    setSuiteResults([])
    setRunningSuite(true)

    try {
      const collected: CheckResult[] = []
      const onResult = (result: CheckResult) => {
        collected.push(result)
        setSuiteResults([...collected])
      }
      if (demoMode) {
        const cacheCount = await executeDemoAuthSelfTest(wallet, signMessage, onResult)
        setDemoCacheSize(cacheCount)
      } else {
        await executeLiveAuthSelfTest(wallet, signMessage, onResult)
        await loadStatus()
      }
    } catch (err) {
      setSuiteError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunningSuite(false)
    }
  }

  const passedCount = suiteResults.filter((r) => r.passed).length
  const totalChecks = suiteResults.length || 9
  const suiteProgress = suiteResults.length
    ? Math.round((passedCount / suiteResults.length) * 100)
    : runningSuite
      ? 35
      : 0
  const whoamiPassed = whoami?.authenticated === true

  const switchMode = () => {
    setDataMode(demoMode ? 'live' : 'demo')
    setWhoami(null)
    setWhoamiError(null)
    setSuiteResults([])
    setSuiteError(null)
  }

  return (
    <main className="nx-page sx-page">
      <PageHead
        eyebrow="Identity · passwordless sign-in"
        title="Sign in to Terra"
        icon={ShieldCheck}
        description="Terra uses wallet-signature authentication (Ed25519) — no passwords, no email codes. Sign a short request with your wallet; Terra checks the signature, timestamp and body hash before trusting the session."
        badges={
          <>
            <Pill tone={demoMode ? 'warn' : 'ok'} dot>
              {demoMode ? 'DEMO · local verify' : 'LIVE · server verify'}
            </Pill>
            <Pill tone="info">Ed25519 signed requests</Pill>
          </>
        }
        actions={
          <button type="button" className="nx-btn nx-btn-secondary" onClick={switchMode}>
            <RefreshCw size={14} /> Switch to {demoMode ? 'Live' : 'Demo'}
          </button>
        }
      />

      <ScoreStrip label="Sign-in score">
        <ScoreCard
          label="Session"
          value={wallet ? 'Connected' : 'Not signed in'}
          sub={wallet ? short(wallet, 12, 6) : 'Connect a wallet or use the test signer'}
          icon={Wallet}
          tone={wallet ? 'ok' : 'neutral'}
          progress={wallet ? 100 : 0}
          delay={0}
        />
        <ScoreCard
          label="Auth mode"
          value={demoMode ? 'Demo' : 'Live'}
          sub={demoMode ? 'In-browser cryptographic checks · zero API writes' : 'Verified by the Terra server API'}
          icon={ShieldCheck}
          tone={demoMode ? 'warn' : 'info'}
          delay={1}
        />
        <ScoreCard
          label="Whoami check"
          value={whoami ? (whoamiPassed ? 'Verified' : 'Anonymous') : 'Not tested'}
          sub={
            whoami
              ? `authenticated=${String(whoami.authenticated)} · authority=${String(whoami.authority)}`
              : 'Test a signed /auth/whoami request'
          }
          icon={CheckCircle2}
          tone={whoami ? (whoamiPassed ? 'ok' : 'warn') : 'neutral'}
          progress={whoami ? 100 : 0}
          delay={2}
        />
        <ScoreCard
          label="Auth self-test"
          value={
            suiteResults.length ? (
              <>
                <AnimatedNumber value={passedCount} /> <span className="dmx-dim">/ {suiteResults.length}</span>
              </>
            ) : (
              `${totalChecks} checks`
            )
          }
          sub={suiteResults.length ? 'Signature, replay, redaction & fail-closed' : 'Run on demand against the selected mode'}
          icon={KeyRound}
          tone={suiteResults.length ? (passedCount === suiteResults.length ? 'ok' : 'err') : 'accent'}
          progress={suiteProgress}
          delay={3}
        />
      </ScoreStrip>

      <div className="sx-grid">
        <div className="sx-col">
          <section className="nx-panel sx-card">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><KeyRound size={14} /> 1 · Sign in</span>
              <Pill tone={demoMode ? 'warn' : 'ok'}>
                {demoMode ? 'demo (in-browser)' : 'live (server API)'}
              </Pill>
            </div>
            <div className="nx-panel-body sx-form">
              {wallet ? (
                <div className="sx-session">
                  <span className="sx-session-mark"><Wallet size={20} /></span>
                  <div className="sx-session-copy">
                    <span className="nx-eyebrow">Signed in</span>
                    <strong>{walletName ?? 'Wallet'}</strong>
                    <code>{wallet}</code>
                  </div>
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary"
                    onClick={() => {
                      if (isLocalSigner) clearPasskeySigner()
                      else void disconnect()
                      setWhoami(null)
                    }}
                  >
                    Sign out
                  </button>
                </div>
              ) : (
                <div className="sx-options">
                  <article className="sx-option">
                    <span className="sx-option-icon"><Wallet size={19} /></span>
                    <div>
                      <h3>Connect a wallet</h3>
                      <p>Phantom, Backpack, Solflare or any Wallet Standard wallet. Your keys stay in the wallet.</p>
                    </div>
                    <WalletMultiButton className="wallet-connect">Connect wallet</WalletMultiButton>
                  </article>
                  <article className="sx-option">
                    <span className="sx-option-icon"><KeyRound size={19} /></span>
                    <div>
                      <h3>Ephemeral test signer</h3>
                      <p>Creates a fresh Ed25519 key in memory for this tab only — never saved to disk or storage.</p>
                    </div>
                    <button type="button" className="nx-btn nx-btn-secondary" onClick={startTestSigner}>
                      <KeyRound size={14} /> Use ephemeral test signer
                    </button>
                  </article>
                </div>
              )}
            </div>
          </section>

          <section className="nx-panel sx-card">
            <div className="nx-panel-head">
              <span className="nx-panel-title">
                <ShieldCheck size={14} /> 2 · {demoMode ? 'Local demo verifier status' : 'Server auth status'}
              </span>
              <div className="sx-card-actions">
                {!demoMode && (
                  <button type="button" className="nx-btn nx-btn-ghost nx-btn-sm" onClick={() => void loadStatus()}>
                    <RefreshCw size={13} /> Refresh
                  </button>
                )}
                <button
                  type="button"
                  className="nx-btn nx-btn-secondary nx-btn-sm"
                  disabled={checkingWhoami}
                  onClick={() => void checkSignedWhoami()}
                >
                  <ShieldCheck size={13} />
                  {checkingWhoami
                    ? 'Verifying…'
                    : demoMode
                      ? 'Test local whoami'
                      : 'Test /auth/whoami'}
                </button>
              </div>
            </div>
            <div className="nx-panel-body sx-form">
              {!demoMode && statusError && (
                <div className="nx-alert nx-alert-warn" role="status">
                  <ShieldAlert size={15} /> {statusError}
                </div>
              )}
              <div className="sx-facts">
                <div>
                  <span>Mode</span>
                  <strong>{demoMode ? 'demo (in-browser)' : 'live (server API)'}</strong>
                </div>
                <div>
                  <span>Protocol</span>
                  <strong>{status ? status.protocol : '…'}</strong>
                </div>
                <div>
                  <span>Authority key</span>
                  <strong className={status?.authority_configured ? 'ok' : 'warn'}>
                    {status ? (status.authority_configured ? 'configured' : 'unset (fail-closed)') : '…'}
                  </strong>
                </div>
                <div>
                  <span>PQ verifier</span>
                  <strong className={status?.pq_configured ? 'ok' : 'muted'}>
                    {status ? (status.pq_configured ? 'configured' : 'not configured') : '…'}
                  </strong>
                </div>
                <div>
                  <span>Replay window</span>
                  <strong>{status ? `±${status.replay_window_secs}s` : '…'}</strong>
                </div>
                <div>
                  <span>Replay cache</span>
                  <strong>{status ? `${status.replay_cache_size} / ${status.replay_cache_cap}` : '…'}</strong>
                </div>
              </div>
              {whoamiError && (
                <div className="nx-alert nx-alert-err" role="alert">
                  <XCircle size={15} /> {whoamiError}
                </div>
              )}
              {whoami && (
                <div className={`nx-alert ${whoami.authenticated ? 'nx-alert-ok' : 'nx-alert-warn'}`} role="status">
                  {whoami.authenticated ? <CheckCircle2 size={15} /> : <ShieldAlert size={15} />}
                  <span>
                    <strong>whoami response</strong> · authenticated={String(whoami.authenticated)} · authority=
                    {String(whoami.authority)} · wallet={whoami.wallet ? short(whoami.wallet, 12, 6) : 'null'}
                  </span>
                </div>
              )}
              {!whoami && !whoamiError && (
                <p className="nx-panel-note">
                  Check whether the current wallet is recognised as an authenticated signer. This is a read-only
                  request — no identity or chain write is made.
                </p>
              )}
            </div>
          </section>

          <section className="nx-panel sx-card">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Play size={14} /> 3 · End-to-end auth self-test</span>
              {suiteResults.length > 0 && (
                <Pill tone={passedCount === suiteResults.length ? 'ok' : 'err'}>
                  {passedCount} / {suiteResults.length} passed
                </Pill>
              )}
            </div>
            <div className="nx-panel-body sx-form">
              <p className="nx-panel-note">
                {demoMode
                  ? 'Runs all 9 cryptographic Ed25519 checks locally in memory — never touches the server API or database.'
                  : 'Tests anonymous rejection, signed verification, identity binding, replay rejection, unauthenticated PII redaction, owner-signed PII disclosure and fail-closed admin endpoints against the live backend.'}
              </p>
              <div className="sx-test-actions">
                <button
                  type="button"
                  className="nx-btn nx-btn-primary"
                  disabled={runningSuite || !wallet || !signMessage}
                  onClick={() => void runFullSuite()}
                >
                  <Play size={14} />
                  {runningSuite ? 'Running checks…' : `Run full ${demoMode ? 'demo' : 'live'} auth test`}
                </button>
                {!wallet && (
                  <span className="nx-panel-note">Sign in with a wallet or the ephemeral test signer first.</span>
                )}
                {suiteResults.length > 0 && (
                  <span className="sx-progress-label nx-mono">
                    <AnimatedNumber value={suiteProgress} suffix="%" />
                  </span>
                )}
              </div>
              <div className="sx-progress" aria-hidden="true">
                <i style={{ width: `${suiteProgress}%` }} />
              </div>
              {suiteError && (
                <div className="nx-alert nx-alert-err" role="alert">
                  <XCircle size={15} /> {suiteError}
                </div>
              )}
              {suiteResults.length > 0 ? (
                <div className="sx-check-grid">
                  {suiteResults.map((result) => (
                    <article key={result.id} className={`sx-check ${result.passed ? 'is-pass' : 'is-fail'}`}>
                      <div className="sx-check-head">
                        {result.passed ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                        <strong>{result.label.replace(/^\[Demo\]\s*/, '')}</strong>
                        <span className="nx-mono">{result.ms} ms</span>
                      </div>
                      <div className="sx-check-line">
                        <span>Expected</span>
                        <code>{result.expected}</code>
                      </div>
                      <div className="sx-check-line">
                        <span>Actual</span>
                        <code>{result.actual}</code>
                      </div>
                      <span className="sx-check-status">
                        {result.passed ? 'PASS' : 'FAIL'} {result.status !== null ? `· HTTP ${result.status}` : ''}
                      </span>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="sx-idle">
                  <ShieldCheck size={20} />
                  <span>No self-test has been run yet in this session.</span>
                </div>
              )}
            </div>
          </section>

        </div>

      </div>
    </main>
  )
}
