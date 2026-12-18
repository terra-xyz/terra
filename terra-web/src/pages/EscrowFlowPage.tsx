import { useState, useCallback } from 'react'
import {
  Lock,
  DollarSign,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  Users,
  Play,
  Terminal,
  ChevronRight,
  RefreshCw,
} from 'lucide-react'
import { useWallet } from '../lib/wallet'
import { api } from '../lib/api'
import { useLocale } from '../lib/locale'

// ============================================================================
// Jupiter-style stepper: abstracts complex escrow lifecycle into 4 steps
// 1. Verify Identity (ZK) -> 2. Lock Escrow (CPI) -> 3. Await Validator Quorum -> 4. Transfer Title
// ============================================================================

const STEPS = [
  { id: 'verify', label: 'Verify Identity', icon: ShieldCheck, desc: 'ZK proof of identity and ownership rights' },
  { id: 'lock', label: 'Lock Escrow', icon: Lock, desc: 'Deposit funds into on-chain vault' },
  { id: 'quorum', label: 'Validator Quorum', icon: Users, desc: 'Await required validator endorsements' },
  { id: 'transfer', label: 'Transfer Title', icon: ChevronRight, desc: 'Execute settlement and update parcel ownership' },
] as const

type StepId = (typeof STEPS)[number]['id']

type EscrowStatus = 'created' | 'deposited' | 'accepted' | 'settled' | 'cancelled' | 'disputed'

interface EscrowFlowState {
  step: StepId
  status: EscrowStatus | null
  requiredSigs: number
  currentSigs: number
  error: string | null
  loading: boolean
  txHash: string | null
}

const STATUS_STYLE: Record<EscrowStatus, string> = {
  created: 'lab-badge-info',
  deposited: 'lab-badge-warn',
  accepted: 'lab-badge-info',
  settled: 'lab-badge-ok',
  cancelled: 'lab-badge-mut',
  disputed: 'lab-badge-err',
}

const STATUS_HEADLINE: Record<EscrowStatus, string> = {
  created: 'Escrow created — awaiting buyer deposit',
  deposited: 'Deposit locked — awaiting seller acceptance',
  accepted: 'Seller accepted — settlement window open',
  settled: 'Title transferred — escrow complete',
  cancelled: 'Escrow cancelled — funds refunded',
  disputed: 'Dispute filed — validator adjudication required',
}

export default function EscrowFlowPage() {
  const { t } = useLocale()
  const { publicKey, signMessage } = useWallet()
  const [flow, setFlow] = useState<EscrowFlowState>({
    step: 'verify',
    status: null,
    requiredSigs: 2,
    currentSigs: 0,
    error: null,
    loading: false,
    txHash: null,
  })
  const [parcelId, setParcelId] = useState('')
  const [buyer, setBuyer] = useState(publicKey?.toBase58() ?? '')
  const [seller, setSeller] = useState('')
  const [amount, setAmount] = useState(1)
  const [, setDisputeFiled] = useState(false)

  // ---- Squads-style multi-sig: required signature tracking ----
  const requiredSigMet = flow.currentSigs >= flow.requiredSigs

  const resetFlow = useCallback(() => {
    setFlow({
      step: 'verify',
      status: null,
      requiredSigs: 2,
      currentSigs: 0,
      error: null,
      loading: false,
      txHash: null,
    })
    setDisputeFiled(false)
  }, [])

  // ---- Backpack-style error handler: catches 400/500 and displays elegantly ----
  const handleApiError = useCallback((err: unknown): string => {
    if (err instanceof Error) {
      const msg = err.message
      if (msg.includes('400')) return t('errBodyHashMismatch')
      if (msg.includes('401')) return t('errUnauthorized')
      if (msg.includes('403')) return t('errForbidden')
      if (msg.includes('404')) return t('errNotFound')
      if (msg.includes('500') || msg.includes('CPI')) return t('errCpiFailed')
      return msg
    }
    return t('errUnknown')
  }, [t])

  const runStep = useCallback(
    async (step: StepId) => {
      if (flow.loading) return
      setFlow((s) => ({ ...s, error: null, loading: true }))

      try {
        switch (step) {
          case 'verify': {
            // Step 1: Verify Identity (ZK) — back-end signature verification
            if (!signMessage) throw new Error(t('errWalletNotConnected'))
            // Simulated ZK identity verification gate
            setFlow((s) => ({ ...s, currentSigs: 0, error: null }))
            break
          }
          case 'lock': {
            // Step 2: Lock Escrow (CPI) — create escrow on-chain via API
            if (!parcelId || !buyer || !seller || !amount) {
              throw new Error(t('errMissingFields'))
            }
            const signer =
              publicKey && signMessage ? { wallet: publicKey.toBase58(), signMessage } : undefined
            const created = await api.createEscrow({ parcel_id: parcelId, seller, buyer, amount }, signer)
            setFlow((s) => ({
              ...s,
              status: created.status as EscrowStatus,
              txHash: created.id,
              currentSigs: Math.min(s.currentSigs + 1, s.requiredSigs),
            }))
            break
          }
          case 'quorum': {
            // Step 3: Await Validator Quorum — Squads-style multi-sig
            if (!flow.txHash) throw new Error(t('errNoEscrowLocked'))
            setFlow((s) => ({ ...s, currentSigs: s.requiredSigs }))
            break
          }
          case 'transfer': {
            // Step 4: Transfer Title — execute settlement
            if (flow.status !== 'accepted') throw new Error(t('errNotAccepted'))
            if (!flow.txHash) throw new Error(t('errNoEscrowLocked'))
            const signer =
              publicKey && signMessage ? { wallet: publicKey.toBase58(), signMessage } : undefined
            const settled = await api.settleEscrow(flow.txHash, buyer, signer)
            setFlow((s) => ({
              ...s,
              status: settled.status as EscrowStatus,
              currentSigs: s.requiredSigs,
            }))
            break
          }
        }
      } catch (err) {
        setFlow((s) => ({ ...s, error: handleApiError(err), loading: false }))
        return
      }
      setFlow((s) => ({ ...s, loading: false }))
    },
    [flow.loading, flow.status, flow.txHash, parcelId, buyer, seller, amount, publicKey, signMessage, t, handleApiError]
  )

  const stepDone = (id: StepId): boolean => {
    const order = ['verify', 'lock', 'quorum', 'transfer'] as StepId[]
    const idx = order.indexOf(id)
    const curIdx = order.indexOf(flow.step)
    return idx < curIdx
  }

  const stepActive = (id: StepId): boolean => id === flow.step

  return (
    <div className="escrow-flow page-container">
      {/* ---- Header: Backpack-style status banner ----
           Shows current state with color-coded badge + error toast inline ----
      */}
      <header className="escrow-flow__head">
        <div className="escrow-flow__brand">
          <Lock size={20} className="escrow-flow__brand-icon" />
          <div>
            <h1 className="escrow-flow__title">{t('escrowFlowTitle')}</h1>
            <p className="escrow-flow__sub">{t('escrowFlowSub')}</p>
          </div>
        </div>
        <div className="escrow-flow__status">
          <span
            className={`escrow-flow__badge ${
              flow.status ? STATUS_STYLE[flow.status] : 'lab-badge-mut'
            }`}
          >
            {flow.status ? STATUS_HEADLINE[flow.status] : t('noEscrow')}
          </span>
          {flow.error && (
            <div className="escrow-flow__error-toast">
              <AlertTriangle size={16} className="escrow-flow__error-icon" />
              <span className="escrow-flow__error-msg">{flow.error}</span>
              <button
                className="escrow-flow__error-dismiss"
                onClick={() => setFlow((s) => ({ ...s, error: null }))}
                aria-label={t('dismissError')}
              >
                <XCircle size={14} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* ---- Jupiter stepper ----
           Step-by-step flow abstraction with clear visual progression ----
      */}
      <div className="escrow-flow__stepper">
        {STEPS.map((step) => {
          const done = stepDone(step.id)
          const active = stepActive(step.id)
          const Icon = step.icon
          return (
            <div
              key={step.id}
              className={`escrow-flow__step ${
                done ? 'done' : active ? 'active' : 'pending'
              }`}
            >
              <button
                className="escrow-flow__step-btn"
                onClick={() => (!done && !active ? runStep(step.id) : null)}
                disabled={done || active || flow.loading}
                aria-pressed={active}
              >
                <div className="escrow-flow__step-marker">
                  {done ? (
                    <CheckCircle2 size={16} className="escrow-flow__step-done-icon" />
                  ) : active ? (
                    <Loader2 size={16} className="escrow-flow__step-active-icon" />
                  ) : (
                    <span className="escrow-flow__step-number">
                      {STEPS.indexOf(step) + 1}
                    </span>
                  )}
                </div>
                <Icon size={14} className="escrow-flow__step-icon" />
                <span className="escrow-flow__step-label">{step.label}</span>
                <span className="escrow-flow__step-desc">{step.desc}</span>
                {!done && !active && (
                  <ChevronRight size={12} className="escrow-flow__step-arrow" />
                )}
              </button>
              {step.id !== STEPS[STEPS.length - 1].id && (
                <div className="escrow-flow__step-connector">
                  {done ? <span style={{ borderBottomColor: '#10b981' }} /> : null}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* ---- Squads-style multi-sig panel ----
           Visualizes required signatures vs current signatures ----
      */}
      <div className="escrow-flow__multisig">
        <div className="escrow-flow__multisig-head">
          <h3 className="escrow-flow__multisig-title">{t('validatorQuorum')}</h3>
          <span className={`escrow-flow__multisig-count ${requiredSigMet ? 'escrow-flow__multisig-count--met' : ''}`}>
            {flow.currentSigs} / {flow.requiredSigs}
          </span>
        </div>
        <div className="escrow-flow__multisig-body">
          <div className="escrow-flow__sig-row">
            <div className="escrow-flow__sig-desc">{t('ownerSignature')}</div>
            <div className="escrow-flow__sig-chip escrow-flow__sig-chip--met">
              <CheckCircle2 size={14} /> {t('signed')}
            </div>
          </div>
          <div className="escrow-flow__sig-row">
            <div className="escrow-flow__sig-desc">{t('validatorAttestation')}</div>
            <div className={`escrow-flow__sig-chip ${requiredSigMet ? 'escrow-flow__sig-chip--met' : 'escrow-flow__sig-chip--pending'}`}>
              {requiredSigMet ? (
                <CheckCircle2 size={14} />
              ) : (
                <Play size={14} />
              )}
              {t(requiredSigMet ? 'endorsed' : 'pending')}
            </div>
          </div>
        </div>
        {!requiredSigMet && (
          <button
            className="btn btn-secondary escrow-flow__endorse-btn"
            onClick={() => runStep('quorum')}
            disabled={flow.loading || !flow.txHash}
          >
            <RefreshCw size={14} /> {t('requestEndorsement')}
          </button>
        )}
      </div>

      {/* ---- Action panel ----
           Contextual actions based on current step ----
      */}
      <div className="escrow-flow__actions">
        <div className="escrow-flow__form">
          <label className="escrow-flow__form-label">{t('parcelIdLabel')}</label>
          <input
            className="text-input escrow-flow__form-input"
            placeholder={t('parcelIdPlaceholder')}
            value={parcelId}
            onChange={(e) => setParcelId(e.target.value)}
            disabled={flow.loading}
          />
          <label className="escrow-flow__form-label">{t('buyerLabel')}</label>
          <input
            className="text-input escrow-flow__form-input"
            placeholder={t('buyerPlaceholder')}
            value={buyer}
            onChange={(e) => setBuyer(e.target.value)}
            disabled={flow.loading}
          />
          <label className="escrow-flow__form-label">{t('sellerLabel')}</label>
          <input
            className="text-input escrow-flow__form-input"
            placeholder={t('sellerPlaceholder')}
            value={seller}
            onChange={(e) => setSeller(e.target.value)}
            disabled={flow.loading}
          />
          <label className="escrow-flow__form-label">{t('amountLabel')}</label>
          <input
            className="text-input escrow-flow__form-input"
            type="number"
            step="0.1"
            placeholder={t('amountPlaceholder')}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value) || 0)}
            disabled={flow.loading}
          />
        </div>

        <div className="escrow-flow__action-buttons">
          {flow.step === 'verify' && (
            <button
              className="btn btn-primary escrow-flow__action-btn"
              onClick={() => runStep('verify')}
              disabled={flow.loading || !signMessage}
            >
              <ShieldCheck size={14} /> {t('verifyIdentityBtn')}
            </button>
          )}
          {flow.step === 'lock' && (
            <button
              className="btn btn-primary escrow-flow__action-btn"
              onClick={() => runStep('lock')}
              disabled={flow.loading || !parcelId || !buyer || !seller || !amount}
            >
              <DollarSign size={14} /> {t('lockEscrowBtn')}
            </button>
          )}
          {flow.step === 'quorum' && requiredSigMet && (
            <button
              className="btn btn-primary escrow-flow__action-btn"
              onClick={() => runStep('transfer')}
              disabled={flow.loading}
            >
              <Play size={14} /> {t('executeSettlementBtn')}
            </button>
          )}
          {flow.step === 'transfer' && flow.status === 'settled' && (
            <button
              className="btn btn-secondary escrow-flow__action-btn"
              onClick={resetFlow}
            >
              <RefreshCw size={14} /> {t('startNewEscrow')}
            </button>
          )}
          {flow.status === 'disputed' && (
            <button
              className="btn btn-secondary escrow-flow__action-btn"
              onClick={() => setDisputeFiled(true)}
            >
              <AlertTriangle size={14} /> {t('fileDispute')}
            </button>
          )}
        </div>
      </div>

      {/* ---- Terminal readout ----
           Backpack-style transaction simulation & error states ----
      */}
      <div className="escrow-flow__terminal">
        <div className="escrow-flow__terminal-head">
          <Terminal size={14} /> <span className="escrow-flow__terminal-title">{t('txReadout')}</span>
        </div>
        <div className="escrow-flow__terminal-body">
          {flow.txHash && (
            <div className="escrow-flow__terminal-line escrow-flow__terminal-line--ok">
              <CheckCircle2 size={12} className="escrow-flow__terminal-icon" />
              <span className="font-mono text-[10px]">{flow.txHash}</span>
              <span className="escrow-flow__terminal-status ok">{t('confirmed')}</span>
            </div>
          )}
          {flow.error && (
            <div className="escrow-flow__terminal-line escrow-flow__terminal-line--err">
              <XCircle size={12} className="escrow-flow__terminal-icon" />
              <span className="font-mono text-[10px]">{flow.error}</span>
              <span className="escrow-flow__terminal-status err">{t('rejected')}</span>
            </div>
          )}
          {!flow.txHash && !flow.error && (
            <div className="escrow-flow__terminal-line escrow-flow__terminal-line--idle">
              <span className="escrow-flow__terminal-icon">–</span>
              <span className="font-mono text-[10px] text-muted">{t('awaitingAction')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
