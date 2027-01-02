import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  XCircle,
} from 'lucide-react'
import { api, type CreateEscrowInput } from '../lib/api'
import { useWallet } from '../lib/wallet'
import { useAppStore } from '../store/appStore'
import { useLocale, type TranslationKey } from '../lib/locale'

export default function LeaseCreatePage() {
  const { t } = useLocale()
  const navigate = useNavigate()
  const { publicKey, signMessage } = useWallet()
  const dataMode = useAppStore((s) => s.dataMode)

  const [step, setStep] = useState<'parcel' | 'parties' | 'terms' | 'review' | 'complete'>('parcel')
  const [parcelId, setParcelId] = useState('')
  const [seller, setSeller] = useState('')
  const [buyer, setBuyer] = useState(publicKey?.toBase58() ?? '')
  const [amount, setAmount] = useState('')
  const [termDays, setTermDays] = useState('30')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [txHash, setTxHash] = useState<string | null>(null)

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!publicKey || !signMessage) {
      setError('Connect a wallet with message signing to create a lease.')
      return
    }
    if (!parcelId || !seller || !buyer || !amount) {
      setError('Parcel, seller, buyer and amount are required.')
      return
    }
    setCreating(true)
    setError(null)
    try {
      const input: CreateEscrowInput = {
        parcel_id: parcelId,
        seller,
        buyer,
        amount: Number(amount),
        term_days: Number(termDays),
      }
      const escrow = await api.createEscrow(input, {
        wallet: publicKey.toBase58(),
        signMessage,
      })
      setTxHash(escrow.id)
      setStep('complete')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create lease')
    } finally {
      setCreating(false)
    }
  }

  const canProceed = (): boolean => {
    switch (step) {
      case 'parcel': return Boolean(parcelId)
      case 'parties': return Boolean(seller && buyer)
      case 'terms': return Boolean(amount && termDays)
      default: return true
    }
  }

  return (
    <div className="st-page lease-create-page">
      <header className="land-head">
        <div className="min-w-0">
          <h1 className="land-title">
            <Building2 size={18} /> {t('rentingCreateTitle')}
          </h1>
          <p className="text-xs text-muted">
            {t('rentingCreateDesc')}
          </p>
        </div>
        <Link to="/renting" className="btn btn-ghost btn-p-2">
          <ArrowLeft size={13} /> {t('rentingBackToDashboard')}
        </Link>
      </header>

      {error && (
        <div className="dm-panel text-xs text-red-600 flex items-center gap-2 mb-4">
          <XCircle size={14} /> {error}
          <button
            className="ml-auto btn btn-ghost btn-p-1"
            onClick={() => setError(null)}
            aria-label={t('dismissError')}
          >
            <XCircle size={12} />
          </button>
        </div>
      )}

      {/* Step indicator */}
      <div className="dm-panel space-y-4 mb-6">
        <div className="flex items-center justify-between text-xs font-mono text-muted mb-2">
          <span>{t('rentingStep')} {['parcel', 'parties', 'terms', 'review', 'complete'].indexOf(step) + 1}/5</span>
        </div>
        <div className="flex gap-2">
          {['parcel', 'parties', 'terms', 'review', 'complete'].map((s) => {
            const active = s === step
            const done = ['parcel', 'parties', 'terms', 'review', 'complete'].indexOf(s) < ['parcel', 'parties', 'terms', 'review', 'complete'].indexOf(step)
            return (
              <div
                key={s}
                className={`flex-1 px-3 py-2 rounded-lg text-center text-xs font-medium transition-all ${
                  done ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : active ? 'bg-accent text-ink border border-accent' : 'bg-muted/30 text-muted border border-muted/20'
                }`}
              >
                {done ? <CheckCircle2 size={12} className="mb-1" /> : <Calendar size={12} className="mb-1 opacity-50" />}
                <div>{t(`rentingStep${s.charAt(0).toUpperCase() + s.slice(1)}` as TranslationKey)}</div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Step content */}
      <div className="space-y-6">
        {/* Step 1: Parcel */}
        {step === 'parcel' && (
          <div className="dm-panel space-y-4">
            <h3 className="text-sm font-semibold">{t('rentingStepParcel')}</h3>
            <p className="text-xs text-muted">{t('rentingStepParcelDesc')}</p>
            <div className="space-y-2">
              <label className="text-xs text-muted block font-medium">{t('rentingFieldParcel')}</label>
              <input
                className="input w-full"
                placeholder="e.g. 5TCC6Ruf…"
                value={parcelId}
                onChange={(e) => setParcelId(e.target.value)}
              />
            </div>
            <div className="flex gap-3">
              <button
                className="btn btn-ghost flex-1"
                onClick={() => navigate('/atlas')}
                disabled={creating}
              >
                <MapPin size={13} /> {t('rentingBtnPickFromMap')}
              </button>
              <button
                className="btn btn-primary flex-1"
                onClick={() => setStep('parties')}
                disabled={creating || !canProceed()}
              >
                {t('rentingBtnNext')}
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Parties */}
        {step === 'parties' && (
          <div className="dm-panel space-y-4">
            <h3 className="text-sm font-semibold">{t('rentingStepParties')}</h3>
            <p className="text-xs text-muted">{t('rentingStepPartiesDesc')}</p>
            <div className="space-y-2">
              <label className="text-xs text-muted block font-medium">{t('rentingFieldSeller')}</label>
              <input
                className="input w-full"
                placeholder="Seller wallet (base58)"
                value={seller}
                onChange={(e) => setSeller(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs text-muted block font-medium">{t('rentingFieldBuyer')}</label>
              <input
                className="input w-full"
                placeholder="Buyer wallet (base58)"
                value={buyer}
                onChange={(e) => setBuyer(e.target.value)}
              />
            </div>
            <div className="flex gap-3">
              <button
                className="btn btn-ghost flex-1"
                onClick={() => setStep('parcel')}
                disabled={creating}
              >
                <ArrowLeft size={13} /> {t('rentingBtnBack')}
              </button>
              <button
                className="btn btn-primary flex-1"
                onClick={() => setStep('terms')}
                disabled={creating || !canProceed()}
              >
                {t('rentingBtnNext')}
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Terms */}
        {step === 'terms' && (
          <div className="dm-panel space-y-4">
            <h3 className="text-sm font-semibold">{t('rentingStepTerms')}</h3>
            <p className="text-xs text-muted">{t('rentingStepTermsDesc')}</p>
            <div className="space-y-2">
              <label className="text-xs text-muted block font-medium">{t('rentingFieldAmount')}</label>
              <div className="flex items-center gap-2">
                <input
                  className="input w-full"
                  type="number"
                  step="0.0001"
                  min="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                <span className="text-xs text-muted">SOL</span>
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-xs text-muted block font-medium">{t('rentingFieldTermDays')}</label>
              <input
                className="input w-full"
                type="number"
                min="1"
                value={termDays}
                onChange={(e) => setTermDays(e.target.value)}
              />
            </div>
            <div className="flex gap-3">
              <button
                className="btn btn-ghost flex-1"
                onClick={() => setStep('parties')}
                disabled={creating}
              >
                <ArrowLeft size={13} /> {t('rentingBtnBack')}
              </button>
              <button
                className="btn btn-primary flex-1"
                onClick={() => setStep('review')}
                disabled={creating || !canProceed()}
              >
                {t('rentingBtnNext')}
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Review */}
        {step === 'review' && (
          <div className="dm-panel space-y-4">
            <h3 className="text-sm font-semibold">{t('rentingStepReview')}</h3>
            <p className="text-xs text-muted">{t('rentingStepReviewDesc')}</p>
            <div className="space-y-3">
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingColParcel')}</span>
                <span className="font-mono">{parcelId}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingFieldSeller')}</span>
                <span className="font-mono text-[10px] truncate" title={seller}>{seller}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingFieldBuyer')}</span>
                <span className="font-mono text-[10px] truncate" title={buyer}>{buyer}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingFieldAmount')}</span>
                <span className="font-mono">{amount} SOL</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingFieldTermDays')}</span>
                <span>{termDays} {t('rentingDays')}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingDataMode')}</span>
                <span className={`lab-badge ${dataMode === 'live' ? 'lab-badge-ok' : 'lab-badge-warn'}`}>
                  {dataMode === 'live' ? 'LIVE' : 'DEMO'}
                </span>
              </div>
            </div>
            <div className="flex gap-3">
              <button
                className="btn btn-ghost flex-1"
                onClick={() => setStep('terms')}
                disabled={creating}
              >
                <ArrowLeft size={13} /> {t('rentingBtnBack')}
              </button>
              <button
                className="btn btn-primary flex-1"
                onClick={handleCreate}
                disabled={creating || !publicKey || !signMessage}
              >
                {creating ? <Clock size={13} /> : ''} {t('rentingBtnCreateLease')}
              </button>
            </div>
          </div>
        )}

        {/* Step 5: Complete */}
        {step === 'complete' && (
          <div className="dm-panel space-y-4 text-center">
            <div className="flex justify-center">
              <CheckCircle2 size={48} className="text-emerald-600" />
            </div>
            <h3 className="text-sm font-semibold">{t('rentingStepComplete')}</h3>
            <p className="text-xs text-muted">{t('rentingStepCompleteDesc')}</p>
            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingColId')}</span>
                <span className="font-mono text-[10px] truncate" title={txHash ?? undefined}>{txHash ?? '—'}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingFieldParcel')}</span>
                <span className="font-mono text-[10px]">{parcelId}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{t('rentingFieldAmount')}</span>
                <span className="font-mono">{amount} SOL</span>
              </div>
            </div>
            <div className="flex gap-3 justify-center">
              <button
                className="btn btn-secondary"
                onClick={() => navigate('/renting')}
              >
                {t('rentingBtnViewDashboard')}
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setStep('parcel')
                  setParcelId('')
                  setSeller('')
                  setBuyer(publicKey?.toBase58() ?? '')
                  setAmount('')
                  setTxHash(null)
                }}
              >
                {t('rentingBtnCreateAnother')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}