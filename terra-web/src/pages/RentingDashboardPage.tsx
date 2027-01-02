import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Fingerprint,
  MapPin,
  Plus,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { api, type Escrow } from '../lib/api'
import { useWallet } from '../lib/wallet'
import { useAppStore } from '../store/appStore'
import { useLocale } from '../lib/locale'

type Tab = 'tenant' | 'landlord'

type EscrowStatusLabel = Record<Escrow['status'], { label: string; tone: string }>

const STATUS_LABELS: EscrowStatusLabel = {
  created: { label: 'Created', tone: 'info' },
  deposited: { label: 'Deposit Locked', tone: 'warn' },
  accepted: { label: 'Accepted', tone: 'info' },
  settled: { label: 'Settled', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'mut' },
  disputed: { label: 'Disputed', tone: 'err' },
}

function shortAddress(address: string): string {
  if (!address) return '—'
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

function fmtLamports(lamports: number): string {
  return (lamports / 1_000_000_000).toFixed(4) + ' SOL'
}

export default function RentingDashboardPage() {
  const { t } = useLocale()
  const { publicKey, signMessage, connected } = useWallet()
  const address = publicKey?.toBase58() ?? null
  const dataMode = useAppStore((s) => s.dataMode)

  const [tab, setTab] = useState<Tab>('tenant')
  const [escrows, setEscrows] = useState<Escrow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [createModal, setCreateModal] = useState(false)

  // Create lease form state
  const [parcelId, setParcelId] = useState('')
  const [counterparty, setCounterparty] = useState('')
  const [amount, setAmount] = useState('')
  const [termDays, setTermDays] = useState('30')

  const loadEscrows = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await api.listEscrows()
      const filtered = address
        ? list.filter((e) => e.buyer === address || e.seller === address)
        : list
      setEscrows(filtered)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load leases')
    } finally {
      setLoading(false)
    }
  }, [address])

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- loadEscrows toggles loading state before async fetch; setStates inside async callbacks are fine */
    void loadEscrows()
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [loadEscrows, dataMode])

  const myEscrows = useMemo(
    () =>
      escrows.filter((e) => e.buyer === address || e.seller === address),
    [escrows, address],
  )

  const tenantEscrows = myEscrows.filter((e) => e.buyer === address)
  const landlordEscrows = myEscrows.filter((e) => e.seller === address)

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!publicKey || !signMessage) {
      setError('Connect a wallet with message signing to create a lease.')
      return
    }
    if (!parcelId || !counterparty || !amount) {
      setError('Parcel, counterparty and amount are required.')
      return
    }
    setCreating(true)
    setError(null)
    try {
      await api.createEscrow(
        {
          parcel_id: parcelId,
          seller: counterparty,
          buyer: publicKey.toBase58(),
          amount: Number(amount),
          term_days: Number(termDays),
        },
        { wallet: publicKey.toBase58(), signMessage },
      )
      setCreateModal(false)
      setParcelId('')
      setCounterparty('')
      setAmount('')
      setTermDays('30')
      await loadEscrows()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create lease')
    } finally {
      setCreating(false)
    }
  }

  const handleDeposit = async (escrow: Escrow) => {
    if (!publicKey || !signMessage) {
      setError('Connect a wallet to deposit.')
      return
    }
    setError(null)
    try {
      await api.depositEscrow(
        escrow.id,
        { escrow_id: escrow.id, buyer: publicKey.toBase58(), deposit_amount: escrow.amount },
        { wallet: publicKey.toBase58(), signMessage },
      )
      await loadEscrows()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to deposit')
    }
  }

  const handleAccept = async (escrow: Escrow) => {
    if (!publicKey || !signMessage) {
      setError('Connect a wallet to accept.')
      return
    }
    setError(null)
    try {
      await api.acceptEscrow(escrow.id, escrow.seller, {
        wallet: publicKey.toBase58(),
        signMessage,
      })
      await loadEscrows()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to accept lease')
    }
  }

  const handleSettle = async (escrow: Escrow) => {
    if (!publicKey || !signMessage) {
      setError('Connect a wallet to settle.')
      return
    }
    setError(null)
    try {
      await api.settleEscrow(escrow.id, publicKey.toBase58(), {
        wallet: publicKey.toBase58(),
        signMessage,
      })
      await loadEscrows()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to settle lease')
    }
  }

  const handleCancel = async (escrow: Escrow) => {
    if (!publicKey || !signMessage) {
      setError('Connect a wallet to cancel.')
      return
    }
    setError(null)
    try {
      await api.cancelEscrow(escrow.id, publicKey.toBase58(), escrow.buyer, {
        wallet: publicKey.toBase58(),
        signMessage,
      })
      await loadEscrows()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel lease')
    }
  }

  const handleDispute = async (escrow: Escrow) => {
    if (!publicKey || !signMessage) {
      setError('Connect a wallet to file a dispute.')
      return
    }
    setError(null)
    try {
      await api.disputeEscrow(escrow.id, {
        case_hash: '',
        required: 2,
        validators: [],
        filer: publicKey.toBase58(),
      }, {
        wallet: publicKey.toBase58(),
        signMessage,
      })
      await loadEscrows()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to file dispute')
    }
  }

  const statusLabel = (status: Escrow['status']) =>
    STATUS_LABELS[status] ?? { label: status, tone: 'mut' }

  const canAct = (escrow: Escrow): 'buyer' | 'seller' | 'either' | 'none' => {
    if (!address) return 'none'
    if (escrow.buyer === address && escrow.seller === address) return 'either'
    if (escrow.buyer === address) return 'buyer'
    if (escrow.seller === address) return 'seller'
    return 'none'
  }

  return (
    <div className="st-page renting-page">
      <header className="land-head">
        <div className="min-w-0">
          <h1 className="land-title">
            <Building2 size={18} /> {t('rentingTitle')}
          </h1>
          <p className="text-xs text-muted">
            {t('rentingSubtitle')}
          </p>
        </div>
        <div className="land-badges">
          <span className={`lab-badge ${dataMode === 'live' ? 'lab-badge-ok' : 'lab-badge-warn'}`}>
            {dataMode === 'live' ? 'LIVE' : 'DEMO'}
          </span>
        </div>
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

      <div className="dm-row">
        <button
          className={`dm-chip ${tab === 'tenant' ? 'on' : ''}`}
          onClick={() => setTab('tenant')}
        >
          <MapPin size={13} /> {t('rentingTabTenant')}
        </button>
        <button
          className={`dm-chip ${tab === 'landlord' ? 'on' : ''}`}
          onClick={() => setTab('landlord')}
        >
          <Building2 size={13} /> {t('rentingTabLandlord')}
        </button>
        {connected && (
          <button
            className="btn btn-secondary btn-p-2"
            onClick={() => setCreateModal(true)}
          >
            <Plus size={13} /> {t('rentingCreateLease')}
          </button>
        )}
      </div>

      <div className="dm-panel space-y-3">
        <div className="dm-panel-head">
          <span className="dm-panel-kicker">
            {tab === 'tenant' ? t('rentingActiveLeases') : t('rentingPortfolio')}
          </span>
          {loading ? (
            <span className="text-xs text-muted">Loading…</span>
          ) : (
            <span className="text-xs text-muted font-mono">
              {myEscrows.length} {t('rentingLeasesCount')}
            </span>
          )}
        </div>

        {loading && !error && (
          <div className="dm-panel text-xs text-muted text-center py-8">
            <Clock size={16} className="mb-2 opacity-50" />
            <p>{t('rentingLoading')}</p>
          </div>
        )}

        {!loading && myEscrows.length === 0 && (
          <div className="dm-panel text-xs text-muted text-center py-8 text-center">
            <Building2 size={24} className="mb-3 opacity-50" />
            <p>{tab === 'tenant' ? t('rentingNoLeasesTenant') : t('rentingNoLeasesLandlord')}</p>
            {connected && (
              <button
                className="btn btn-secondary btn-p-2 mt-3"
                onClick={() => setCreateModal(true)}
              >
                <Plus size={13} /> {t('rentingCreateLease')}
              </button>
            )}
          </div>
        )}

        {!loading && myEscrows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b">
                  <th className="text-left pb-2 font-mono">{t('rentingColId')}</th>
                  <th className="text-left pb-2">{t('rentingColParcel')}</th>
                  <th className="text-left pb-2">{t('rentingColCounterparty')}</th>
                  <th className="text-right pb-2">{t('rentingColAmount')}</th>
                  <th className="text-center pb-2">{t('rentingColTermDays')}</th>
                  <th className="text-left pb-2">{t('rentingColStatus')}</th>
                  <th className="text-left pb-2">{t('rentingColAction')}</th>
                </tr>
              </thead>
              <tbody>
                {(tab === 'tenant' ? tenantEscrows : landlordEscrows).map((escrow) => {
                  const label = statusLabel(escrow.status)
                  const role = canAct(escrow)
                  return (
                    <tr key={escrow.id} className="border-b hover:bg-muted/20">
                      <td className="pb-2 font-mono">
                        <span title={escrow.id}>{shortAddress(escrow.id)}</span>
                      </td>
                      <td className="pb-2">
                        <div className="flex items-center gap-2">
                          <MapPin size={12} className="text-muted" />
                          <span className="font-medium">{escrow.parcel_id}</span>
                        </div>
                      </td>
                      <td className="pb-2">
                        <div className="flex items-center gap-2">
                          <Fingerprint size={12} className="text-muted" />
                          <span className="font-mono text-[10px] truncate" title={
                            escrow.buyer === address ? escrow.seller : escrow.buyer
                          }>
                            {shortAddress(escrow.buyer === address ? escrow.seller : escrow.buyer)}
                          </span>
                        </div>
                      </td>
                      <td className="pb-2 text-right font-mono">
                        {fmtLamports(escrow.amount)}
                      </td>
                      <td className="pb-2 text-center text-[10px]">
                        {escrow.term_days > 0 ? `${escrow.term_days} d` : '—'}
                      </td>
                      <td className="pb-2">
                        <span className={`lab-badge lab-badge-${label.tone}`}>
                          {label.label}
                        </span>
                      </td>
                      <td className="pb-2">
                        <div className="flex gap-1">
                          {role !== 'none' && escrow.status === 'created' && (
                            <button
                              className="btn btn-ghost btn-p-1 text-[10px]"
                              onClick={() => handleDeposit(escrow)}
                              disabled={escrow.buyer !== address}
                              title={escrow.buyer !== address ? 'Seller only' : 'Deposit'}
                            >
                              <DollarSign size={11} /> {t('rentingActionDeposit')}
                            </button>
                          )}
                          {role !== 'none' && escrow.status === 'deposited' && (
                            <button
                              className="btn btn-ghost btn-p-1 text-[10px]"
                              onClick={() => handleAccept(escrow)}
                              disabled={escrow.seller !== address}
                              title={escrow.seller !== address ? 'Seller only' : 'Accept'}
                            >
                              <CheckCircle2 size={11} /> {t('rentingActionAccept')}
                            </button>
                          )}
                          {role !== 'none' && escrow.status === 'accepted' && (
                            <button
                              className="btn btn-ghost btn-p-1 text-[10px]"
                              onClick={() => handleSettle(escrow)}
                              disabled={escrow.buyer !== address}
                              title={escrow.buyer !== address ? 'Buyer only' : 'Settle'}
                            >
                              <ArrowRight size={11} /> {t('rentingActionSettle')}
                            </button>
                          )}
                          {role !== 'none' && escrow.status === 'created' && (
                            <button
                              className="btn btn-ghost btn-p-1 text-[10px] text-red-600"
                              onClick={() => handleCancel(escrow)}
                              disabled={escrow.buyer !== address}
                              title={escrow.buyer !== address ? 'Buyer only' : 'Cancel'}
                            >
                              <XCircle size={11} /> {t('rentingActionCancel')}
                            </button>
                          )}
                          {escrow.status === 'accepted' && (
                            <button
                              className="btn btn-ghost btn-p-1 text-[10px] text-amber-600"
                              onClick={() => handleDispute(escrow)}
                              title={t('rentingActionDispute')}
                            >
                              <ShieldCheck size={11} /> {t('rentingActionDispute')}
                            </button>
                          )}
                          <Link
                            to={`/escrow-flow`}
                            className="btn btn-ghost btn-p-1 text-[10px]"
                            title={t('rentingActionViewFlow')}
                          >
                            <ExternalLink size={11} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Lease Modal */}
      {createModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setCreateModal(false)} />
          <div className="bg-surface border border-border rounded-2xl p-6 max-w-md w-full mx-4 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">{t('rentingCreateTitle')}</h2>
              <button
                className="btn btn-ghost btn-p-1"
                onClick={() => setCreateModal(false)}
                aria-label={t('close')}
              >
                <XCircle size={16} />
              </button>
            </div>
            <p className="text-xs text-muted mb-6">
              {t('rentingCreateDesc')}
            </p>
            <form className="space-y-4" onSubmit={handleCreate}>
              <div className="space-y-2">
                <label className="text-xs text-muted block font-medium">
                  {t('rentingFieldParcel')}
                </label>
                <input
                  className="input w-full"
                  placeholder="e.g. 5TCC6Ruf…"
                  value={parcelId}
                  onChange={(e) => setParcelId(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs text-muted block font-medium">
                  {t('rentingFieldCounterparty')}
                </label>
                <input
                  className="input w-full"
                  placeholder="Counterparty wallet (base58)"
                  value={counterparty}
                  onChange={(e) => setCounterparty(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs text-muted block font-medium">
                  {t('rentingFieldAmount')}
                </label>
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
                <label className="text-xs text-muted block font-medium">
                  {t('rentingFieldTermDays')}
                </label>
                <input
                  className="input w-full"
                  type="number"
                  min="1"
                  value={termDays}
                  onChange={(e) => setTermDays(e.target.value)}
                />
              </div>
              <div className="flex gap-3 pt-4">
                <button
                  type="button"
                  className="btn btn-ghost flex-1"
                  onClick={() => setCreateModal(false)}
                  disabled={creating}
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  className="btn btn-primary flex-1"
                  disabled={creating || !parcelId || !counterparty || !amount}
                >
                  {creating ? <Clock size={13} /> : ''} {t('rentingBtnCreate')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
