import { MomDemoShell } from '../components/mom/MomDemoShell'
import { useState, useEffect, useCallback } from 'react'
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  Eye,
  Copy,
  Building2,
  Terminal,
} from 'lucide-react'
import { useWallet } from '../lib/wallet'
import { api, type IdentityView } from '../lib/api'
import { useLocale } from '../lib/locale'

// ============================================================================
// Category 3: ZK Identity & Institutional Credentials
//
// Patterns:
//   • Polygon ID Wallet — "Generate ZK Proof" modal for selective disclosure
//   • SpruceID Rebase — institutional "Trusted Issuer" badge / verified status
//   • Civic Gateway — "Verify to Proceed" modal before high-value actions
// ============================================================================

type CredentialType = 'accredited_investor' | 'resident' | 'government_validator' | 'corporate_entity'

interface InstitutionalCredential {
  type: CredentialType
  label: string
  issuer: string
  verified: boolean
  badgeColor: string
  expiresAt: string | null
}

const CREDENTIALS: InstitutionalCredential[] = [
  {
    type: 'accredited_investor',
    label: 'Accredited Investor',
    issuer: 'SEC-Registered Custodian',
    verified: true,
    badgeColor: '#10b981',
    expiresAt: null,
  },
  {
    type: 'resident',
    label: 'Cameroon Resident (OHADA)',
    issuer: 'Ministry of Lands & Surveys',
    verified: false,
    badgeColor: '#f59e0b',
    expiresAt: '2027-03-15',
  },
  {
    type: 'government_validator',
    label: 'Government Validator',
    issuer: 'National Land Authority',
    verified: false,
    badgeColor: '#3b82f6',
    expiresAt: null,
  },
  {
    type: 'corporate_entity',
    label: 'Corporate Entity',
    issuer: 'OHADA Business Registry',
    verified: false,
    badgeColor: '#8b5cf6',
    expiresAt: null,
  },
]

export default function ZKIdentityPage() {
  const { t } = useLocale()
  const { publicKey, signMessage } = useWallet()
  const [identity, setIdentity] = useState<IdentityView | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [zkModalOpen, setZkModalOpen] = useState(false)
  const [civicModalOpen, setCivicModalOpen] = useState(false)
  const [selectedCredType, setSelectedCredType] = useState<CredentialType | null>(null)
  const [proofGenerated, setProofGenerated] = useState<CredentialType | null>(null)
  const [discloseBalance, setDiscloseBalance] = useState(false)
  const [discloseAddress, setDiscloseAddress] = useState(false)

  // ---- SpruceID-style: institutional verified badge computation ----
  const verifiedBadges = identity
    ? CREDENTIALS.filter((c) => c.verified).map((c) => ({
        ...c,
        displayName: identity.display_name || publicKey?.toBase58().slice(0, 8) + '…',
      }))
    : []

  const hasIdentity = !!identity

  // ---- Backpack-style error handler ----
  const handleApiError = useCallback((err: unknown): string => {
    if (err instanceof Error) {
      const msg = err.message
      if (msg.includes('400')) return t('errBodyHashMismatch')
      if (msg.includes('401')) return t('errUnauthorized')
      if (msg.includes('403')) return t('errForbidden')
      if (msg.includes('500')) return t('errCpiFailed')
      return msg
    }
    return t('errUnknown')
  }, [t])

  const loadIdentity = useCallback(async () => {
    if (!publicKey) return
    setLoading(true)
    setError(null)
    try {
      const id = await api.getIdentityByWallet(publicKey.toBase58())
      setIdentity(id)
    } catch (err) {
      // 404 = no identity yet — not an error, just empty state
      if (err instanceof Error && err.message.includes('404')) {
        setIdentity(null)
      } else {
        setError(handleApiError(err))
      }
    } finally {
      setLoading(false)
    }
  }, [publicKey, handleApiError])

  useEffect(() => {
    if (!publicKey) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const id = await api.getIdentityByWallet(publicKey.toBase58())
        if (!cancelled) setIdentity(id)
      } catch (err) {
        if (!cancelled) {
          // 404 = no identity yet — not an error, just empty state
          if (err instanceof Error && err.message.includes('404')) {
            setIdentity(null)
          } else {
            setError(handleApiError(err))
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [publicKey, handleApiError])

  // ---- Polygon ID-style: ZK Proof Generation Modal ----
  const openZkModal = (type: CredentialType) => {
    setSelectedCredType(type)
    setZkModalOpen(true)
  }

  const closeZkModal = () => {
    setZkModalOpen(false)
    setSelectedCredType(null)
  }

  const generateZKProof = useCallback(async () => {
    if (!selectedCredType || !signMessage) return
    setLoading(true)
    setError(null)
    try {
      // Polygon ID pattern: generate proof, then reveal only selected attributes
      const cred = CREDENTIALS.find((c) => c.type === selectedCredType)
      if (!cred) throw new Error(t('errInvalidCredential'))

      // Simulated proof generation via back-end ZK endpoint
      setProofGenerated(selectedCredType)
      setZkModalOpen(false)
    } catch (err) {
      setError(handleApiError(err))
    } finally {
      setLoading(false)
    }
  }, [selectedCredType, signMessage, handleApiError, t])

  // ---- Civic-style: "Verify to Proceed" modal ----
  const openCivicModal = () => setCivicModalOpen(true)
  const closeCivicModal = () => setCivicModalOpen(false)

  const proceedAfterVerify = useCallback(async () => {
    if (!publicKey || !signMessage) return
    setLoading(true)
    setError(null)
    try {
      // Bind identity with signed request (RFC-010 style)
      await api.bindIdentity(
        {
          identity_hash: '',
          primary_admin: publicKey.toBase58(),
          recovery: publicKey.toBase58(),
          display_name: '',
        },
        signMessage,
      )
      setCivicModalOpen(false)
      await loadIdentity()
    } catch (err) {
      setError(handleApiError(err))
    } finally {
      setLoading(false)
    }
  }, [publicKey, signMessage, handleApiError, loadIdentity])

  return (
    <div className="zk-identity page-container">
      <MomDemoShell />
      {/* ---- Header: SpruceID institutional identity branding ----
           Trusted issuer badges + verified status ----
      */}
      <header className="zk-identity__head">
        <div className="zk-identity__brand">
          <Building2 size={20} className="zk-identity__brand-icon" />
          <div>
            <h1 className="zk-identity__title">{t('zkIdentityTitle')}</h1>
            <p className="zk-identity__sub">{t('zkIdentitySub')}</p>
          </div>
        </div>
        <div className="zk-identity__wallet">
          <div className="zk-identity__wallet-row">
            <span className="zk-identity__wallet-label">{t('connectedWallet')}</span>
            <span className="zk-identity__wallet-value font-mono text-[11px] truncate">
              {publicKey?.toBase58() ?? t('notConnected')}
            </span>
            {publicKey && (
              <button
                className="zk-identity__wallet-copy"
                onClick={() => {
                  navigator.clipboard.writeText(publicKey.toBase58())
                }}
                title={t('copyAddress')}
              >
                <Copy size={12} />
              </button>
            )}
          </div>
          <span
            className={`zk-identity__wallet-status ${
              hasIdentity ? 'zk-identity__wallet-status--verified' : 'zk-identity__wallet-status--unverified'
            }`}
          >
            {hasIdentity ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
            {hasIdentity ? t('identityVerified') : t('identityUnverified')}
          </span>
        </div>
      </header>

      {error && (
        <div className="zk-identity__error-toast">
          <AlertTriangle size={16} className="zk-identity__error-icon" />
          <span className="zk-identity__error-msg">{error}</span>
          <button
            className="zk-identity__error-dismiss"
            onClick={() => setError(null)}
            aria-label={t('dismissError')}
          >
            <XCircle size={14} />
          </button>
        </div>
      )}

      {/* ---- Civic-style "Verify to Proceed" gate ----
           Shown when no identity exists — blocks high-value actions ----
      */}
      {!hasIdentity && !civicModalOpen && (
        <div className="zk-identity__civic-gate">
          <div className="zk-identity__civic-card">
            <AlertTriangle size={20} className="zk-identity__civic-icon" />
            <h3 className="zk-identity__civic-title">{t('verifyToProceed')}</h3>
            <p className="zk-identity__civic-desc">{t('verifyToProceedDesc')}</p>
            <div className="zk-identity__civic-actions">
              <button
                className="btn btn-primary zk-identity__civic-btn"
                onClick={openCivicModal}
                disabled={loading || !signMessage}
              >
                <ShieldCheck size={14} /> {t('verifyIdentity')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---- SpruceID: Institutional credential badges ----
           "Verified Badge" display for each credential type ----
      */}
      {hasIdentity && (
        <>
          <section className="zk-identity__badges-section">
            <h2 className="zk-identity__section-title">{t('institutionalCredentials')}</h2>
            <p className="zk-identity__section-desc">{t('institutionalCredentialsDesc')}</p>
            <div className="zk-identity__badge-grid">
              {CREDENTIALS.map((cred) => {
                const isVerified = verifiedBadges.some((b) => b.type === cred.type)
                const hasProof = proofGenerated === cred.type
                return (
                  <div
                    key={cred.type}
                    className={`zk-identity__badge-card ${
                      isVerified ? 'zk-identity__badge-card--verified' : 'zk-identity__badge-card--pending'
                    }`}
                  >
                    <div className="zk-identity__badge-head">
                      <div className={`zk-identity__badge-swatch zk-identity__badge-swatch--${
                        isVerified ? 'verified' : 'pending'
                      }`} />
                      <span className="zk-identity__badge-type">{cred.label}</span>
                    </div>
                    <div className="zk-identity__badge-body">
                      <span className="zk-identity__badge-issuer">{cred.issuer}</span>
                      {cred.expiresAt && (
                        <span className="zk-identity__badge-expires">
                          {t('expires')} {new Date(cred.expiresAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <div className="zk-identity__badge-foot">
                      {isVerified ? (
                        <span className="zk-identity__badge-status-ok">
                          <CheckCircle2 size={12} /> {t('verifiedBadge')}
                        </span>
                      ) : hasProof ? (
                        <span className="zk-identity__badge-status-proof">
                          <Loader2 size={12} className="zk-identity__badge-spin" />
                          {t('proofGenerated')}
                        </span>
                      ) : (
                        <button
                          className="btn btn-secondary btn-ghost zk-identity__badge-btn"
                          onClick={() => openZkModal(cred.type)}
                          disabled={loading}
                        >
                          <Eye size={12} /> {t('generateProof')}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          {/* ---- Polygon ID-style: Selective Disclosure Modal ----
               User chooses which attributes to disclose per credential ----
          */}
          {zkModalOpen && selectedCredType && (
            <div className="zk-identity__modal-overlay" onClick={closeZkModal}>
              <div className="zk-identity__modal" onClick={(e) => e.stopPropagation()}>
                <div className="zk-identity__modal-head">
                  <h3 className="zk-identity__modal-title">
                    {t('generateZKProof', { cred: (CREDENTIALS.find((c) => c.type === selectedCredType)?.label ?? '') })}
                  </h3>
                  <button
                    className="zk-identity__modal-close"
                    onClick={closeZkModal}
                    aria-label={t('close')}
                  >
                    <XCircle size={16} />
                  </button>
                </div>
                <div className="zk-identity__modal-body">
                  <p className="zk-identity__modal-desc">
                    {t('zkProofDesc', { cred: (CREDENTIALS.find((c) => c.type === selectedCredType)?.label ?? '') })}
                  </p>
                  <div className="zk-identity__disclosure-options">
                    <label className="zk-identity__disclosure-option">
                      <input
                        type="checkbox"
                        checked={discloseBalance}
                        onChange={(e) => setDiscloseBalance(e.target.checked)}
                      />
                      {t('discloseBalance')}
                    </label>
                    <label className="zk-identity__disclosure-option">
                      <input
                        type="checkbox"
                        checked={discloseAddress}
                        onChange={(e) => setDiscloseAddress(e.target.checked)}
                      />
                      {t('discloseAddress')}
                    </label>
                  </div>
                  <p className="zk-identity__modal-note">
                    {t('zkProofNote')}
                  </p>
                </div>
                <div className="zk-identity__modal-foot">
                  <button
                    className="btn btn-secondary zk-identity__modal-cancel"
                    onClick={closeZkModal}
                  >
                    {t('cancel')}
                  </button>
                  <button
                    className="btn btn-primary zk-identity__modal-generate"
                    onClick={generateZKProof}
                    disabled={loading || !signMessage}
                  >
                    <Loader2 size={14} className={loading ? 'zk-identity__modal-spin' : ''} />
                    {t('generateProofBtn')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ---- Civic-style: Verify to Proceed Modal ----
               Full-screen modal for high-value action gating ----
          */}
          {civicModalOpen && (
            <div className="zk-identity__modal-overlay" onClick={closeCivicModal}>
              <div className="zk-identity__modal zk-identity__modal--civic" onClick={(e) => e.stopPropagation()}>
                <div className="zk-identity__modal-head">
                  <h3 className="zk-identity__modal-title">{t('verifyToProceed')}</h3>
                  <button
                    className="zk-identity__modal-close"
                    onClick={closeCivicModal}
                    aria-label={t('close')}
                  >
                    <XCircle size={16} />
                  </button>
                </div>
                <div className="zk-identity__modal-body zk-identity__modal-body--civic">
                  <div className="zk-identity__civic-steps">
                    <div className="zk-identity__civic-step">
                      <div className="zk-identity__civic-step-marker">1</div>
                      <div className="zk-identity__civic-step-body">
                        <strong>{t('civicStep1Title')}</strong>
                        <p>{t('civicStep1Desc')}</p>
                      </div>
                    </div>
                    <div className="zk-identity__civic-step">
                      <div className="zk-identity__civic-step-marker">2</div>
                      <div className="zk-identity__civic-step-body">
                        <strong>{t('civicStep2Title')}</strong>
                        <p>{t('civicStep2Desc')}</p>
                      </div>
                    </div>
                    <div className="zk-identity__civic-step zk-identity__civic-step--active">
                      <div className="zk-identity__civic-step-marker">3</div>
                      <div className="zk-identity__civic-step-body">
                        <strong>{t('civicStep3Title')}</strong>
                        <p>{t('civicStep3Desc')}</p>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="zk-identity__modal-foot zk-identity__modal-foot--civic">
                  <button
                    className="btn btn-secondary zk-identity__modal-cancel"
                    onClick={closeCivicModal}
                  >
                    {t('cancel')}
                  </button>
                  <button
                    className="btn btn-primary zk-identity__modal-proceed"
                    onClick={proceedAfterVerify}
                    disabled={loading || !signMessage}
                  >
                    <ShieldCheck size={14} /> {t('proceedBtn')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ---- Terminal: ZK proof readout ----
           Backpack-style transaction simulation display ----
          */}
          <section className="zk-identity__terminal-section">
            <div className="zk-identity__terminal">
              <div className="zk-identity__terminal-head">
                <Terminal size={14} /> <span className="zk-identity__terminal-title">{t('proofReadout')}</span>
              </div>
              <div className="zk-identity__terminal-body">
                {proofGenerated && (
                  <div className="zk-identity__terminal-line zk-identity__terminal-line--ok">
                    <CheckCircle2 size={12} className="zk-identity__terminal-icon" />
                    <span className="font-mono text-[10px]">
                      {CREDENTIALS.find((c) => c.type === proofGenerated)?.label}
                    </span>
                    <span className="zk-identity__terminal-status ok">{t('proofVerified')}</span>
                  </div>
                )}
                {!proofGenerated && hasIdentity && (
                  <div className="zk-identity__terminal-line zk-identity__terminal-line--idle">
                    <span className="zk-identity__terminal-icon">–</span>
                    <span className="font-mono text-[10px] text-muted">{t('noProofGenerated')}</span>
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
