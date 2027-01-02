// /sign-in — unified TDUN identity page.
//
// Auth rule (unchanged): the caller signs a short Ed25519 request with their
// wallet over `{METHOD}\n{PATH}\n{SHA256_BODY}\n{TIMESTAMP}`; the server checks
// signature, ±60s timestamp window, body hash and replay. No password, email
// code or seed phrase is ever collected by the page.
//
// Identity assurance levels (TDUN standard):
//   A0 — Existence: wallet-connected, no document required, unconditional.
//   A1 — Community: independent introducer roots + community attestation.
//   A2 — Documented: birth-certificate OCR extract confirmed by validator +
//        physical-evidence validator quorum.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicKey } from '@solana/web3.js'
import { ed25519 } from '@noble/curves/ed25519'
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui'
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  LogIn,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react'
import { buildSignedHeaders } from '../lib/signedRequest'
import { activatePasskeySigner, clearPasskeySigner, useWallet } from '../lib/wallet'
import TerraLogo from '../components/brand/TerraLogo'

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

async function verifyLocalSignedWhoami(
  wallet: string,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<boolean> {
  const headers = await buildSignedHeaders('GET', '/auth/whoami', '', signMessage, wallet)
  const auth = headers.Authorization ?? ''
  if (!auth.startsWith('Signature ')) return false
  const sigBytes = base64ToBytes(auth.slice('Signature '.length).trim())
  if (sigBytes.length !== 64) return false
  const ts = Number.parseInt(headers['x-timestamp'] ?? '', 10)
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isSafeInteger(ts) || Math.abs(now - ts) > 60) return false
  const bodyHash = await sha256Hex('')
  if ((headers['x-body-hash'] ?? '').toLowerCase() !== bodyHash) return false
  try {
    const pubBytes = new PublicKey(wallet).toBytes()
    const payload = new TextEncoder().encode(`GET\n/api/v1/auth/whoami\n${bodyHash}\n${ts}`)
    return ed25519.verify(sigBytes, payload, pubBytes)
  } catch {
    return false
  }
}

const ASSURANCE_LEVELS: { id: 'A0' | 'A1' | 'A2'; label: string; desc: string }[] = [
  {
    id: 'A0',
    label: 'A0 — Existence',
    desc: 'Wallet-connected identity. No document required. Unconditional.',
  },
  {
    id: 'A1',
    label: 'A1 — Community',
    desc: 'Independent introducer roots + community attestation.',
  },
  {
    id: 'A2',
    label: 'A2 — Documented',
    desc: 'Birth-certificate OCR extract confirmed by validator + physical-evidence quorum.',
  },
]

export default function SignInPage() {
  const { publicKey, walletName, isLocalSigner, signMessage, disconnect } = useWallet()
  const wallet = publicKey ? publicKey.toBase58() : null
  const [checking, setChecking] = useState(false)
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [assuranceLevel, setAssuranceLevel] = useState<'A0' | 'A1' | 'A2' | null>(null)

  useEffect(() => {
    let cancelled = false
    if (!wallet || !signMessage) {
      queueMicrotask(() => {
        if (cancelled) return
        setSignedIn(null)
        setError(null)
        setChecking(false)
        setAssuranceLevel(null)
      })
      return () => {
        cancelled = true
      }
    }
    const signer = signMessage
    const run = async () => {
      try {
        const ok = await verifyLocalSignedWhoami(wallet, signer)
        if (cancelled) return
        setSignedIn(ok)
        if (!ok) {
          setError('The local signature check failed.')
          setAssuranceLevel('A0')
        } else {
          // Determine assurance level from local verification context.
          // A0 = wallet connected (always), A1/A2 require TDUN attestation.
          setAssuranceLevel('A0')
        }
      } catch (err) {
        if (cancelled) return
        setSignedIn(false)
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled) setChecking(false)
      }
    }
    queueMicrotask(() => {
      if (cancelled) return
      setChecking(true)
      setError(null)
    })
    void run()
    return () => {
      cancelled = true
    }
  }, [wallet, signMessage])

  const startTestSigner = () => {
    const seed = new Uint8Array(32)
    crypto.getRandomValues(seed)
    activatePasskeySigner(seed)
    seed.fill(0)
  }

  const signOut = () => {
    if (isLocalSigner) clearPasskeySigner()
    else void disconnect()
    setSignedIn(null)
    setError(null)
    setAssuranceLevel(null)
  }

  return (
    <main className="si-page">
      <div className="si-wrap">
        <section className="si-card">
          <div className="si-mark">
            <TerraLogo size={38} />
          </div>
          <h1 className="si-title">Sign in to Terra</h1>
          <p className="si-lede">
            Welcome back. Sign in with your wallet — no passwords, no email codes.
          </p>

          {wallet ? (
            <div className="si-session">
              <div className="si-session-row">
                <span className="si-session-icon" aria-hidden="true">
                  <Wallet size={20} />
                </span>
                <div className="si-session-copy">
                  <span className="si-kicker">Connected wallet</span>
                  <strong>{walletName ?? 'Wallet'}</strong>
                  <code>{wallet}</code>
                </div>
              </div>
              <div
                className={`si-status${checking ? '' : signedIn ? ' is-ok' : ' is-err'}`}
                role="status"
              >
                {checking ? (
                  <>Verifying your signed request…</>
                ) : signedIn ? (
                  <>
                    <CheckCircle2 size={15} /> Signed in successfully
                  </>
                ) : (
                  <>
                    <XCircle size={15} /> {error ?? 'Sign-in could not be verified.'}
                  </>
                )}
              </div>
              <div className="si-assurance">
                <span className="si-assurance-label">Identity assurance level:</span>
                <div className="si-assurance-levels">
                  {ASSURANCE_LEVELS.map((level) => (
                    <button
                      key={level.id}
                      type="button"
                      className={`si-assurance-btn${assuranceLevel === level.id ? ' active' : ''}`}
                      aria-pressed={assuranceLevel === level.id}
                      disabled={!signedIn}
                    >
                      <span className="si-assurance-id">{level.id}</span>
                      <span className="si-assurance-label-text">{level.label}</span>
                    </button>
                  ))}
                </div>
                <p className="si-assurance-desc">
                  {ASSURANCE_LEVELS.find((l) => l.id === assuranceLevel)?.desc ||
                    'Connect your wallet to see your identity assurance level.'}
                </p>
              </div>
              <button type="button" className="si-btn si-btn-secondary" onClick={signOut}>
                Sign out
              </button>
            </div>
          ) : (
            <>
              <WalletMultiButton className="si-wallet-btn">
                <Wallet size={16} /> Sign in with wallet
              </WalletMultiButton>
              <div className="si-or">
                <span>or</span>
              </div>
              <button
                type="button"
                className="si-btn si-btn-secondary"
                onClick={startTestSigner}
              >
                <KeyRound size={15} /> Try a temporary test signer
              </button>
              <p className="si-already">
                Already have an account? Connect the wallet you registered with.
              </p>
            </>
          )}

          <div className="si-rules">
            <h2>
              <ShieldCheck size={15} /> How Terra sign-in works
            </h2>
            <ul>
              <li>You sign a short request with your wallet (Ed25519).</li>
              <li>Terra checks the signature, timestamp window (±60 s) and body hash.</li>
              <li>No password, email code or seed phrase is ever sent to Terra.</li>
            </ul>
          </div>

          <div className="si-links">
            <Link to="/tdun" className="si-link">
              <LogIn size={15} /> New to Terra? Create an identity in TDUN <ArrowRight size={14} />
            </Link>
            <Link to="/passkey" className="si-link si-link-muted">
              <KeyRound size={14} /> Set up passkey wallet custody <ArrowRight size={14} />
            </Link>
          </div>
        </section>
      </div>
    </main>
  )
}
