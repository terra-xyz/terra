import { MomDemoShell } from '../components/mom/MomDemoShell'
import { useEffect, useState, useCallback } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Users,
  Gavel,
  Clock,
  Play,
} from 'lucide-react'
import { api } from '../lib/api'
import { useLocale } from '../lib/locale'
// Category 4: Governance & Dispute Resolution
//
// Pattern: Tally (DAO governance UI)
//   • "Voting Power" — validator weight display
//   • "Quorum Progress" — filled arc showing % of required endorsements
//   • "Delegation" — who has endorsed / who still needs to endorse
// Applied to: disputes.rs (file, adjudicate, execute) + authority_registry.rs (endorse validator)
// ============================================================================

type DisputeStatus = 'filed' | 'frozen' | 'adjudicated' | 'cancelled'

interface DisputeCardData {
  id: string
  parcelId: string
  filedBy: string
  caseHash: string
  status: DisputeStatus
  required: number
  count: number
  validators: string[]
  filedAt: string
  frozenAt: string | null
  adjudicatedAt: string | null
  outcome: string | null
  newOwner: string | null
}

const STATUS_LABEL: Record<DisputeStatus, string> = {
  filed: 'Filed',
  frozen: 'Frozen',
  adjudicated: 'Adjudicated',
  cancelled: 'Cancelled',
}

const STATUS_STYLE: Record<DisputeStatus, string> = {
  filed: 'lab-badge-warn',
  frozen: 'lab-badge-info',
  adjudicated: 'lab-badge-ok',
  cancelled: 'lab-badge-mut',
}

const OUTCOME_LABEL: Record<string, string> = {
  owner_wins: 'Owner wins',
  owner_loses: 'Owner loses',
}

export default function DisputeGovernancePage() {
  const { t } = useLocale()
  const [disputes, setDisputes] = useState<DisputeCardData[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedDispute, setSelectedDispute] = useState<DisputeCardData | null>(null)
  const [adjudicateModalOpen, setAdjudicateModalOpen] = useState(false)
  const [adjudicateOutcome, setAdjudicateOutcome] = useState<'owner_wins' | 'owner_loses'>('owner_wins')
  const [newOwner, setNewOwner] = useState('')

  const loadDisputes = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await api.listDisputes()
      setDisputes(list.map((d) => ({
        id: d.id,
        parcelId: d.parcel_id,
        filedBy: d.filed_by,
        caseHash: d.case_hash,
        status: d.status as DisputeCardData['status'],
        required: d.required,
        count: d.count,
        validators: d.validators,
        filedAt: d.filed_at,
        frozenAt: d.frozen_at,
        adjudicatedAt: d.adjudicated_at,
        outcome: d.outcome,
        newOwner: d.new_owner,
      })))
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message.includes('404') ? t('noDisputes') : err.message)
      } else {
        setError(t('errUnknown'))
      }
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const list = await api.listDisputes()
        if (!cancelled) {
          setDisputes(list.map((d) => ({
            id: d.id,
            parcelId: d.parcel_id,
            filedBy: d.filed_by,
            caseHash: d.case_hash,
            status: d.status as DisputeCardData['status'],
            required: d.required,
            count: d.count,
            validators: d.validators,
            filedAt: d.filed_at,
            frozenAt: d.frozen_at,
            adjudicatedAt: d.adjudicated_at,
            outcome: d.outcome,
            newOwner: d.new_owner,
          })))
        }
      } catch (err) {
        if (!cancelled) {
          if (err instanceof Error) {
            setError(err.message.includes('404') ? t('noDisputes') : err.message)
          } else {
            setError(t('errUnknown'))
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [t])

  // ---- Tally-style quorum progress: % of required endorsements met ----
  const quorumPct = (d: DisputeCardData): number => {
    if (d.required <= 0) return 100
    return Math.min(100, Math.round((d.count / d.required) * 100))
  }

  const quorumMet = (d: DisputeCardData): boolean => d.count >= d.required

  const handleApiError = useCallback((err: unknown): string => {
    if (err instanceof Error) {
      const msg = err.message
      if (msg.includes('400')) return t('errBodyHashMismatch')
      if (msg.includes('401')) return t('errUnauthorized')
      if (msg.includes('403')) return t('errForbidden')
      if (msg.includes('404')) return t('errNotFound')
      if (msg.includes('500')) return t('errCpiFailed')
      return msg
    }
    return t('errUnknown')
  }, [t])

  const openAdjudicate = (d: DisputeCardData) => {
    setSelectedDispute(d)
    setAdjudicateOutcome('owner_wins')
    setNewOwner('')
    setAdjudicateModalOpen(true)
  }

  const closeAdjudicate = () => {
    setAdjudicateModalOpen(false)
    setSelectedDispute(null)
  }

  const runAdjudicate = useCallback(async () => {
    if (!selectedDispute) return
    setLoading(true)
    setError(null)
    try {
      await api.adjudicateDispute(selectedDispute.id, {
        outcome: adjudicateOutcome,
        new_owner: newOwner || undefined,
        authority: '', // filled by back-end signer
      })
      closeAdjudicate()
      await loadDisputes()
    } catch (err) {
      setError(handleApiError(err))
    } finally {
      setLoading(false)
    }
  }, [selectedDispute, adjudicateOutcome, newOwner, handleApiError, loadDisputes])

  return (
    <div className="dispute-governance page-container">
      <MomDemoShell />
      {/* ---- Header: Tally-style governance branding ----
           Voting power + quorum summary ----
      */}
      <header className="dispute-governance__head">
        <div className="dispute-governance__brand">
          <Gavel size={20} className="dispute-governance__brand-icon" />
          <div>
            <h1 className="dispute-governance__title">{t('disputeGovernanceTitle')}</h1>
            <p className="dispute-governance__sub">{t('disputeGovernanceSub')}</p>
          </div>
        </div>
        <div className="dispute-governance__summary">
          <div className="dispute-governance__stat">
            <span className="dispute-governance__stat-value">{disputes.length}</span>
            <span className="dispute-governance__stat-label">{t('totalDisputes')}</span>
          </div>
          <div className="dispute-governance__stat">
            <span className="dispute-governance__stat-value dispute-governance__stat-value--open">
              {disputes.filter((d) => d.status === 'filed').length}
            </span>
            <span className="dispute-governance__stat-label">{t('openDisputes')}</span>
          </div>
          <div className="dispute-governance__stat">
            <span className="dispute-governance__stat-value dispute-governance__stat-value--quorum">
              {disputes.filter(quorumMet).length}
            </span>
            <span className="dispute-governance__stat-label">{t('quorumMet')}</span>
          </div>
        </div>
      </header>

      {error && (
        <div className="dispute-governance__error-toast">
          <AlertTriangle size={16} className="dispute-governance__error-icon" />
          <span className="dispute-governance__error-msg">{error}</span>
          <button
            className="dispute-governance__error-dismiss"
            onClick={() => setError(null)}
            aria-label={t('dismissError')}
          >
            <XCircle size={14} />
          </button>
        </div>
      )}

      {/* ---- Tally-style dispute list ----
           Each dispute shows voting power, quorum progress, delegation status ----
      */}
      <section className="dispute-governance__list-section">
        <h2 className="dispute-governance__section-title">{t('activeDisputes')}</h2>
        <div className="dispute-governance__list">
          {disputes.length === 0 ? (
            <div className="dispute-governance__empty">
              <Clock size={24} className="dispute-governance__empty-icon" />
              <p className="dispute-governance__empty-text">{t('noActiveDisputes')}</p>
            </div>
          ) : (
            disputes.map((d) => (
              <div
                key={d.id}
                className={`dispute-governance__card ${quorumMet(d) ? 'dispute-governance__card--quorum-met' : ''}`}
              >
                <div className="dispute-governance__card-head">
                  <div className="dispute-governance__card-id">
                    <span className="font-mono text-[10px]">{d.id.slice(0, 12)}…</span>
                  </div>
                  <span
                    className={`dispute-governance__card-status ${STATUS_STYLE[d.status]}`}
                  >
                    {STATUS_LABEL[d.status]}
                  </span>
                </div>
                <div className="dispute-governance__card-body">
                  <div className="dispute-governance__card-field">
                    <span className="dispute-governance__card-field-label">{t('parcelId')}</span>
                    <span className="font-mono text-[10px] truncate">{d.parcelId}</span>
                  </div>
                  <div className="dispute-governance__card-field">
                    <span className="dispute-governance__card-field-label">{t('filedBy')}</span>
                    <span className="font-mono text-[10px] truncate">{d.filedBy}</span>
                  </div>
                  <div className="dispute-governance__card-field">
                    <span className="dispute-governance__card-field-label">{t('caseHash')}</span>
                    <span className="font-mono text-[9px] truncate">{d.caseHash}</span>
                  </div>
                </div>

                {/* ---- Quorum progress bar (Tally-style) ----
                     Visual arc showing % of required validator endorsements ----
                */}
                <div className="dispute-governance__quorum">
                  <div className="dispute-governance__quorum-head">
                    <span className="dispute-governance__quorum-label">{t('validatorEndorsements')}</span>
                    <span className="dispute-governance__quorum-value">
                      {d.count} / {d.required}
                    </span>
                  </div>
                  <div className="dispute-governance__quorum-track">
                    <div
                      className={`dispute-governance__quorum-fill ${
                        quorumMet(d) ? 'dispute-governance__quorum-fill--met' : ''
                      }`}
                      style={{ width: `${quorumPct(d)}%` }}
                    />
                  </div>
                  <div className="dispute-governance__quorum-delegation">
                    {d.validators.map((v, i) => (
                      <span
                        key={i}
                        className={`dispute-governance__validator-chip ${
                          i < d.count ? 'dispute-governance__validator-chip--endorsed' : 'dispute-governance__validator-chip--pending'
                        }`}
                      >
                        {v.slice(0, 6)}…
                      </span>
                    ))}
                  </div>
                </div>

                {/* ---- Action buttons ----
                     Contextual actions per dispute status ----
                */}
                <div className="dispute-governance__card-actions">
                  {d.status === 'filed' && quorumMet(d) && (
                    <button
                      className="btn btn-primary dispute-governance__card-btn"
                      onClick={() => openAdjudicate(d)}
                    >
                      <Play size={14} /> {t('adjudicateBtn')}
                    </button>
                  )}
                  {d.status === 'filed' && !quorumMet(d) && (
                    <button
                      className="btn btn-secondary dispute-governance__card-btn"
                      disabled
                    >
                      <Users size={14} /> {t('awaitingQuorum')}
                    </button>
                  )}
                  {d.status === 'adjudicated' && d.outcome && (
                    <span className="dispute-governance__card-outcome">
                      <CheckCircle2 size={12} className="dispute-governance__card-outcome-icon" />
                      {OUTCOME_LABEL[d.outcome]}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* ---- Tally-style adjudication modal ----
           Voting outcome selection with delegation context ----
      */}
      {adjudicateModalOpen && selectedDispute && (
        <div className="dispute-governance__modal-overlay" onClick={closeAdjudicate}>
          <div
            className="dispute-governance__modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dispute-governance__modal-head">
              <h3 className="dispute-governance__modal-title">{t('adjudicateDisputeTitle')}</h3>
              <span className="font-mono text-[10px] text-muted">{selectedDispute.id.slice(0, 16)}…</span>
              <button
                className="dispute-governance__modal-close"
                onClick={closeAdjudicate}
                aria-label={t('close')}
              >
                <XCircle size={16} />
              </button>
            </div>
            <div className="dispute-governance__modal-body">
              <div className="dispute-governance__modal-field">
                <label className="dispute-governance__modal-field-label">{t('disputeOutcome')}</label>
                <div className="dispute-governance__outcome-options">
                  <label className="dispute-governance__outcome-option">
                    <input
                      type="radio"
                      name="outcome"
                      value="owner_wins"
                      checked={adjudicateOutcome === 'owner_wins'}
                      onChange={() => setAdjudicateOutcome('owner_wins')}
                    />
                    <span className="dispute-governance__outcome-label">
                      {OUTCOME_LABEL.owner_wins}
                    </span>
                  </label>
                  <label className="dispute-governance__outcome-option">
                    <input
                      type="radio"
                      name="outcome"
                      value="owner_loses"
                      checked={adjudicateOutcome === 'owner_loses'}
                      onChange={() => setAdjudicateOutcome('owner_loses')}
                    />
                    <span className="dispute-governance__outcome-label">
                      {OUTCOME_LABEL.owner_loses}
                    </span>
                  </label>
                </div>
              </div>
              {adjudicateOutcome === 'owner_loses' && (
                <div className="dispute-governance__modal-field">
                  <label className="dispute-governance__modal-field-label">{t('newOwnerLabel')}</label>
                  <input
                    className="text-input dispute-governance__modal-input"
                    placeholder={t('newOwnerPlaceholder')}
                    value={newOwner}
                    onChange={(e) => setNewOwner(e.target.value)}
                  />
                </div>
              )}
              <div className="dispute-governance__quorum">
                <div className="dispute-governance__quorum-head">
                  <span className="dispute-governance__quorum-label">{t('currentQuorum')}</span>
                  <span className="dispute-governance__quorum-value">
                    {selectedDispute.count} / {selectedDispute.required}
                  </span>
                </div>
                <div className="dispute-governance__quorum-track">
                  <div
                    className="dispute-governance__quorum-fill"
                    style={{ width: `${quorumPct(selectedDispute)}%` }}
                  />
                </div>
              </div>
            </div>
            <div className="dispute-governance__modal-foot">
              <button
                className="btn btn-secondary dispute-governance__modal-cancel"
                onClick={closeAdjudicate}
              >
                {t('cancel')}
              </button>
              <button
                className="btn btn-primary dispute-governance__modal-adjudicate"
                onClick={runAdjudicate}
                disabled={loading || (adjudicateOutcome === 'owner_loses' && !newOwner)}
              >
                <Gavel size={14} /> {t('executeJudgmentBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
