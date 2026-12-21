import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Connection } from '@solana/web3.js'
import {
  Activity,
  ChevronDown,
  Coins,
  ExternalLink,
  Gauge,
  Layers,
  ListChecks,
  Radio,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import type { DemoTx } from '../lib/txStore'
import { reportTx, useTxStore } from '../lib/txStore'
import {
  useLabVault,
  GEOMETRY_SOURCES,
  SPATIAL_DIMENSIONS,
  MAX_GEOMETRY_VERSIONS,
} from '../lib/labStore'
import { TERRA_RPC_URL } from '../lib/constants'
import { api } from '../lib/api'
import { useWallet } from '../lib/wallet'
import IsoLandSkeleton from '../components/lab/IsoLandSkeleton'
import SettlementCenter from '../components/settlement/SettlementCenter'
import { useLocale, type TranslationKey } from '../lib/locale'
import {
  AnimatedNumber,
  Field,
  PageHead,
  Pill,
  ScoreCard,
  ScoreStrip,
  Segmented,
  SelectControl,
  Toggle,
} from '../components/ui/DesignKit'

const COMPOSE: Array<{ id: string; label: string; fail: { code: string | null; name: string } | null }> = [
  { id: 'init_spatial_asset', label: 'init_spatial_asset', fail: { code: '6231', name: 'InvalidSpatialDimension' } },
  { id: 'append_geometry_version', label: 'append_geometry_version', fail: { code: '6002', name: 'EmptyGeometryHash' } },
  { id: 'verify_geometry_version', label: 'verify_geometry_version', fail: { code: '6236', name: 'GeometryAlreadyVerified' } },
  { id: 'submit_claim_observation', label: 'submit_claim_observation', fail: { code: '6131', name: 'InvalidClaimStatus' } },
  { id: 'verify_claim', label: 'verify_claim', fail: { code: '6137', name: 'QuorumNotReached' } },
  { id: 'record_cross_border_verification', label: 'record_cross_border_verification', fail: { code: '6227', name: 'SameJurisdiction' } },
  { id: 'transfer_rights', label: 'transfer_rights', fail: { code: null, name: 'BlockhashNotFound' } },
]

type StatusFilter = 'all' | 'confirmed' | 'failed'
type Phase = 'signing' | 'broadcasting' | 'confirming' | null
type Probe = 'checking' | 'online' | 'offline'

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'failed', label: 'Failed' },
]

const FILTER_KEYS: Record<StatusFilter, TranslationKey> = {
  all: 'txFilterAll',
  confirmed: 'txFilterConfirmed',
  failed: 'txFilterFailed',
}

const PHASE_KEYS: Record<'signing' | 'broadcasting' | 'confirming', TranslationKey> = {
  signing: 'phaseSigning',
  broadcasting: 'phaseBroadcasting',
  confirming: 'phaseConfirming',
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ])
}

function shortSig(sig: string) {
  return sig.length > 12 ? `${sig.slice(0, 4)}…${sig.slice(-4)}` : sig
}

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string

function timeAgo(at: number, t: Translate) {
  const s = Math.max(1, Math.floor((Date.now() - at) / 1000))
  if (s < 60) return t('agoSeconds', { n: s })
  const m = Math.floor(s / 60)
  if (m < 60) return t('agoMinutes', { n: m })
  const h = Math.floor(m / 60)
  if (h < 24) return t('agoHours', { n: h })
  return t('agoDays', { n: Math.floor(h / 24) })
}

function fmtIso(iso: string | null): string {
  if (!iso) return '—'
  return iso.replace('T', ' ').slice(0, 19) + ' UTC'
}

function durationBetween(a: string, b: string): string {
  const ms = new Date(b).getTime() - new Date(a).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ''
  const s = Math.round(ms / 1000)
  if (s < 60) return `+${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `+${m}m ${s % 60}s`
  return `+${Math.floor(m / 60)}h ${m % 60}m`
}

function isLogError(line: string) {
  return /Error|failed|simulation/i.test(line) && !/success/i.test(line)
}

function LiveStatus({ sig }: { sig: string }) {
  const { t } = useLocale()
  const [status, setStatus] = useState<string>(() => t('liveChecking'))
  useEffect(() => {
    let cancel = false
    void (async () => {
      try {
        const conn = new Connection(TERRA_RPC_URL, 'confirmed')
        const result = await withTimeout(
          conn.getSignatureStatuses([sig], { searchTransactionHistory: true }),
          5000,
        )
        if (cancel) return
        const entry = result.value[0]
        if (!entry) setStatus(t('liveNotFound'))
        else if (entry.err) setStatus(t('liveFailed'))
        else setStatus(t('liveDevnetStatus', { status: entry.confirmationStatus ?? 'confirmed' }))
      } catch {
        if (!cancel) setStatus(t('liveUnreachable'))
      }
    })()
    return () => {
      cancel = true
    }
  }, [sig, t])
  return <span className="tx2-live-status">{t('devnetStatusPrefix')}{status}</span>
}

function StatusPills() {
  const { t } = useLocale()
  const { publicKey } = useWallet()
  const [apiSt, setApiSt] = useState<Probe>('checking')
  const [apiCount, setApiCount] = useState<number | null>(null)
  const [rpcSt, setRpcSt] = useState<Probe>('checking')
  const [slot, setSlot] = useState<number | null>(null)

  useEffect(() => {
    let cancel = false
    const probe = async () => {
      try {
        const parcels = await withTimeout(api.listParcels(), 5000)
        if (cancel) return
        setApiSt('online')
        setApiCount(parcels.length)
      } catch {
        if (!cancel) setApiSt('offline')
      }
      try {
        const conn = new Connection(TERRA_RPC_URL, 'confirmed')
        const currentSlot = await withTimeout(conn.getSlot('confirmed'), 5000)
        if (cancel) return
        setRpcSt('online')
        setSlot(currentSlot)
      } catch {
        if (!cancel) setRpcSt('offline')
      }
    }
    void probe()
    const timer = setInterval(() => void probe(), 20000)
    return () => {
      cancel = true
      clearInterval(timer)
    }
  }, [])

  return (
    <div className="tx2-pills">
      <span className={`tx2-pill probe-${apiSt}`} title={t('offChainFeedTitle')}>
        <i aria-hidden="true" />
        {apiSt === 'checking'
          ? t('checkingValidatorApi')
          : apiSt === 'online'
            ? t('validatorApiLive', { n: apiCount ?? 0 })
            : t('apiOfflineDemoMode')}
      </span>
      <span className={`tx2-pill probe-${rpcSt}`} title={t('devnetRpcTitle')}>
        <i aria-hidden="true" />
        {rpcSt === 'checking'
          ? t('checkingDevnet')
          : rpcSt === 'online'
            ? t('devnetSlot', { slot: slot ?? 0 })
            : t('rpcUnreachable')}
      </span>
      <span className={`tx2-pill ${publicKey ? 'probe-online' : ''}`} title={t('terraWalletTitle')}>
        <i aria-hidden="true" />
        {publicKey ? t('terraWalletShort', { sig: shortSig(publicKey.toBase58()) }) : t('noWalletDemoSigner')}
      </span>
    </div>
  )
}

function TxDetail({ tx }: { tx: DemoTx }) {
  const { t } = useLocale()
  return (
    <div className="tx2-detail">
      <div className="tx2-meta-grid">
        <div>
          <span className="tx2-meta-label">{t('txSignature')}</span>
          <code>{tx.sig}</code>
        </div>
        <div>
          <span className="tx2-meta-label">{t('txBlockTime')}</span>
          <code>{new Date(tx.blockTime).toISOString().replace('.000Z', 'Z')}</code>
        </div>
        <div>
          <span className="tx2-meta-label">{t('txSlotLabel')}</span>
          <code>{tx.slot}</code>
        </div>
        <div>
          <span className="tx2-meta-label">{t('txFeeCompute')}</span>
          <code>{tx.feeLamports} lamports · {tx.computeUnits} CU</code>
        </div>
        <div>
          <span className="tx2-meta-label">{t('txSource')}</span>
          <code>{tx.source === 'wallet' ? t('walletSigned') : t('demoSimulated')}</code>
        </div>
      </div>

      {tx.source === 'wallet' && (
        <div className="tx2-live">
          <Pill tone="info">{t('txLiveDevnet')}</Pill>
          <a
            className="tx2-inline-link"
            href={`https://explorer.solana.com/tx/${tx.sig}?cluster=devnet`}
            target="_blank"
            rel="noreferrer"
          >
            {t('viewOnExplorer')} <ExternalLink size={11} />
          </a>
          <LiveStatus sig={tx.sig} />
        </div>
      )}

      {tx.error && (
        <div className="tx2-error-card">
          <strong>{tx.error.name}{tx.error.code ? ` (${tx.error.code})` : ''}</strong>
          <span>{tx.summary}</span>
        </div>
      )}

      <div className="tx2-section-label">{t('txAccounts')}</div>
      <div className="tx2-accts">
        {tx.accounts.map((account, index) => (
          <div className="tx2-acct" key={account.pubkey + index}>
            <code>{account.pubkey}</code>
            <span className={`tx-role role-${account.role}`}>{account.role}</span>
          </div>
        ))}
      </div>

      <div className="tx2-section-label">{t('txProgramLogs')}</div>
      <pre className="tx2-logs">
        {tx.logs.map((line, index) => (
          <div key={index} className={isLogError(line) ? 'e' : /success/i.test(line) ? 's' : ''}>
            {line}
          </div>
        ))}
      </pre>
    </div>
  )
}

function VersionField({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="tx2-version-field">
      <span>{label}</span>
      <strong className={mono ? 'nx-mono' : undefined}>{value}</strong>
    </div>
  )
}

function LandVersionsView() {
  const { t } = useLocale()
  const versions = useLabVault((s) => s.versions)
  const latest = versions.length ? versions[versions.length - 1].version : -1
  const verified = versions.filter((version) => version.verified).length

  if (versions.length === 0) {
    return (
      <div className="nx-panel nx-panel-body nx-empty">
        <Layers size={24} />
        <h3>{t('noLandVersions')}</h3>
        <p>{t('txvEmptyBody')}</p>
        <Link className="nx-btn nx-btn-primary" to="/lab?tab=vault">
          {t('openGeometryVault')}
        </Link>
      </div>
    )
  }

  return (
    <div className="tx2-versions">
      <div className="tx2-versions-head">
        <span>
          <strong>{versions.length}</strong> anchored · <strong>{verified}</strong> verified · cap {MAX_GEOMETRY_VERSIONS}
        </span>
        <Link className="nx-btn nx-btn-secondary nx-btn-sm" to="/lab?tab=vault">
          {t('anchorNewVersion')}
        </Link>
      </div>
      <div className="tx2-version-list">
        {versions.map((version, index) => {
          const source = GEOMETRY_SOURCES[version.source]
          const dim = SPATIAL_DIMENSIONS[version.dimension]
          const who = (value: string) => (value.length > 12 ? shortSig(value) : value)
          return (
            <article
              key={version.version}
              className="tx2-version-card"
              style={{ animationDelay: `${index * 55}ms` }}
            >
              <div className="tx2-version-rail" aria-hidden="true">
                <span className={`tx2-version-node${version.verified ? ' ok' : ' pending'}`} />
                {version.version !== latest && <span className="tx2-version-line" />}
              </div>
              <div className="nx-panel tx2-version-body">
                <div className="tx2-version-top">
                  <span className="tx2-version-number">v{version.version}</span>
                  <Pill tone={version.verified ? 'ok' : 'warn'}>
                    {version.verified ? t('verifiedWord') : t('anchoredWord')}
                  </Pill>
                  <span className="tx2-version-pos">
                    {version.version === latest ? t('latestWord') : t('supersededBy', { n: version.version + 1 })}
                  </span>
                  <span className="tx2-version-time">{fmtIso(version.submittedAt)}</span>
                </div>
                <div className="tx2-version-content">
                  <div className="tx2-version-fields">
                    <VersionField
                      label={t('fieldVerifiedAt')}
                      value={
                        version.verified && version.verifiedAt
                          ? `${fmtIso(version.verifiedAt)} (${durationBetween(version.submittedAt, version.verifiedAt)})`
                          : t('pendingWord')
                      }
                    />
                    <VersionField label={t('fieldSource')} value={`${source?.id ?? version.source} — ${source?.label ?? '?'}`} />
                    <VersionField label={t('fieldDimension')} value={dim?.label ?? String(version.dimension)} />
                    <VersionField label={t('fieldSubmittedBy')} value={who(version.submittedBy)} />
                    <VersionField label={t('fieldVerifiedBy')} value={version.verifiedBy ? who(version.verifiedBy) : '—'} />
                    <VersionField label={t('fieldStorageRef')} value={version.storageReference} />
                    <VersionField label={t('fieldDigest')} value={`${version.geometryHash.slice(0, 24)}…`} mono />
                  </div>
                  <div className="tx2-version-iso" title={t('versionSkeletonTitle')}>
                    <IsoLandSkeleton ring={version.ring} compact />
                  </div>
                </div>
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}

export default function TransactionsPage() {
  const { t } = useLocale()
  const txs = useTxStore((s) => s.txs)
  const clear = useTxStore((s) => s.clear)
  const reseed = useTxStore((s) => s.reseed)
  const { publicKey } = useWallet()
  const [view, setView] = useState<'feed' | 'versions' | 'settlement'>(() => {
    const viewParam = new URLSearchParams(window.location.search).get('view')
    return viewParam === 'versions' || viewParam === 'settlement' ? viewParam : 'feed'
  })
  const [status, setStatus] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')
  const [openSig, setOpenSig] = useState<string | null>(null)
  const [composeIx, setComposeIx] = useState(COMPOSE[0].id)
  const [injectFail, setInjectFail] = useState(false)
  const [phase, setPhase] = useState<Phase>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return txs.filter((tx) => {
      if (status !== 'all' && tx.status !== status) return false
      if (!q) return true
      return (
        tx.sig.toLowerCase().includes(q) ||
        tx.instruction.toLowerCase().includes(q) ||
        tx.summary.toLowerCase().includes(q)
      )
    })
  }, [txs, status, query])

  const stats = useMemo(() => {
    const total = txs.length
    const confirmed = txs.filter((tx) => tx.status === 'confirmed').length
    const fees = txs.reduce((sum, tx) => sum + tx.feeLamports, 0)
    const cu = total ? Math.round(txs.reduce((sum, tx) => sum + tx.computeUnits, 0) / total) : 0
    return {
      total,
      rate: total ? Math.round((confirmed / total) * 100) : 0,
      fees: fees / 1e9,
      cu,
    }
  }, [txs])

  const send = async () => {
    if (phase) return
    const option = COMPOSE.find((item) => item.id === composeIx)
    if (!option) return
    const signer = publicKey?.toBase58()
    try {
      setPhase('signing')
      await sleep(350)
      setPhase('broadcasting')
      await sleep(450)
      setPhase('confirming')
      await sleep(650)
      if (injectFail && option.fail) {
        reportTx(
          option.id,
          false,
          `${option.fail.name} (${option.fail.code}): demo failure injected by the composer`,
          { signer },
        )
      } else {
        reportTx(option.id, true, `${option.label} — demo broadcast confirmed (recent blockhash)`, { signer })
      }
    } finally {
      setPhase(null)
    }
  }

  const failTarget = COMPOSE.find((item) => item.id === composeIx)?.fail

  const setViewWithUrl = (next: 'feed' | 'versions' | 'settlement') => {
    setView(next)
    const url = new URL(window.location.href)
    if (next === 'feed') url.searchParams.delete('view')
    else url.searchParams.set('view', next)
    window.history.replaceState(null, '', url)
  }

  return (
    <main className="nx-page tx2-page">
      <PageHead
        eyebrow="Activity · transaction observability"
        title="Activity & transactions"
        icon={Activity}
        description={t('txsSubtitle')}
        badges={
          <>
            <Pill tone="warn" dot>Demo chain · live wallet txs separated</Pill>
            <Pill tone="info">Exact error codes</Pill>
          </>
        }
        actions={<StatusPills />}
      />

      <ScoreStrip label="Transaction score">
        <ScoreCard
          label={t('txCountLabel')}
          value={<AnimatedNumber value={stats.total} />}
          sub="Demo + wallet-signed records"
          icon={ListChecks}
          tone="neutral"
          delay={0}
        />
        <ScoreCard
          label={t('txConfirmationRate')}
          value={<AnimatedNumber value={stats.rate} suffix="%" />}
          sub={`${txs.filter((tx) => tx.status === 'failed').length} failed record(s)`}
          icon={ShieldCheck}
          tone={stats.rate >= 80 ? 'ok' : 'warn'}
          progress={stats.rate}
          delay={1}
        />
        <ScoreCard
          label={t('txFeesPaid')}
          value={<AnimatedNumber value={stats.fees} decimals={5} suffix=" SOL" />}
          sub="Total demo + wallet fees"
          icon={Coins}
          tone="info"
          delay={2}
        />
        <ScoreCard
          label={t('txAvgCompute')}
          value={<AnimatedNumber value={stats.cu} suffix=" CU" />}
          sub="Average compute units per transaction"
          icon={Gauge}
          tone="accent"
          delay={3}
        />
      </ScoreStrip>

      <nav className="tx2-tabs" aria-label={t('txsViewsNav')}>
        {[
          { id: 'feed' as const, label: t('txFeedTab'), hint: t('txFeedHint'), icon: Activity },
          { id: 'versions' as const, label: t('landVersionsTab'), hint: t('landVersionsHint'), icon: Layers },
          { id: 'settlement' as const, label: t('txSettlementTab'), hint: t('txSettlementHint'), icon: Scale },
        ].map(({ id, label, hint, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`tx2-tab${view === id ? ' is-active' : ''}`}
            aria-pressed={view === id}
            onClick={() => setViewWithUrl(id)}
          >
            <span className="tx2-tab-icon"><Icon size={15} /></span>
            <span className="tx2-tab-copy">
              <strong>{label}</strong>
              <small>{hint}</small>
            </span>
          </button>
        ))}
      </nav>

      {view === 'feed' && (
        <div className="tx2-feed">
          <section className="nx-panel tx2-composer">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><Radio size={14} /> {t('broadcastDemoTx')}</span>
              <Pill tone="warn">DEMO · local signer</Pill>
            </div>
            <div className="nx-panel-body">
              <div className="tx2-composer-grid">
                <Field label={t('instructionLabel')}>
                  <SelectControl
                    ariaLabel={t('instructionLabel')}
                    value={composeIx}
                    onChange={setComposeIx}
                    disabled={Boolean(phase)}
                    options={COMPOSE.map((item) => ({ value: item.id, label: item.label }))}
                  />
                </Field>
                <Toggle
                  checked={injectFail}
                  onChange={setInjectFail}
                  disabled={Boolean(phase)}
                  label={t('injectFailure')}
                  hint={failTarget ? `${failTarget.name} (${failTarget.code})` : t('runtimeError')}
                />
                <button
                  type="button"
                  className="nx-btn nx-btn-primary tx2-send-btn"
                  onClick={() => void send()}
                  disabled={Boolean(phase)}
                >
                  <Radio size={14} /> {phase ? `${t(PHASE_KEYS[phase])}…` : t('signAndSend')}
                </button>
              </div>
              <div className="tx2-stepper" aria-hidden="true">
                {(['signing', 'broadcasting', 'confirming'] as const).map((step, index) => {
                  const order = { signing: 0, broadcasting: 1, confirming: 2 }
                  const activeIndex = phase ? order[phase] : -1
                  const state = phase && index <= activeIndex ? (index === activeIndex ? ' is-active' : ' is-done') : ''
                  return (
                    <div key={step} className={`tx2-step${state}`}>
                      <span className="tx2-step-dot">{index < activeIndex ? '✓' : index + 1}</span>
                      <span>{t(PHASE_KEYS[step])}</span>
                      {index < 2 && <span className="tx2-step-line" />}
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          <section className="tx2-toolbar nx-panel">
            <Segmented
              ariaLabel={t('txsViewsNav')}
              value={status}
              onChange={setStatus}
              options={STATUS_OPTIONS.map((option) => ({ value: option.value, label: t(FILTER_KEYS[option.value]) }))}
            />
            <label className="tx2-search">
              <Search size={14} />
              <input
                className="nx-input"
                placeholder={t('txSearchPlaceholder')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="nx-btn nx-btn-secondary nx-btn-sm"
              onClick={() => (txs.length ? clear() : reseed())}
            >
              <RotateCcw size={13} /> {txs.length ? t('clearFeed') : t('restoreFeed')}
            </button>
          </section>

          <div className="tx2-list">
            {filtered.length === 0 && (
              <div className="nx-panel nx-panel-body nx-empty">
                <Activity size={22} />
                {txs.length === 0 ? t('txFeedCleared') : t('txNoMatch')}
              </div>
            )}
            {filtered.map((tx, index) => {
              const isOpen = openSig === tx.sig
              return (
                <div
                  key={tx.sig}
                  className={`nx-panel tx2-row-wrap${isOpen ? ' is-open' : ''}`}
                  style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}
                >
                  <button
                    type="button"
                    className="tx2-row"
                    onClick={() => setOpenSig(isOpen ? null : tx.sig)}
                    aria-expanded={isOpen}
                  >
                    <span className={`tx2-dot ${tx.status}`} aria-hidden="true" />
                    <span className="tx2-row-main">
                      <span className="tx2-row-top">
                        <span className="tx2-ix">{tx.instruction}</span>
                        <Pill tone={tx.status === 'confirmed' ? 'ok' : 'err'}>
                          {t(tx.status === 'confirmed' ? 'confirmedWord' : 'failedWord')}
                        </Pill>
                        {tx.source === 'wallet' && <Pill tone="info">LIVE</Pill>}
                        {tx.error && (
                          <span className="tx2-errcode">
                            {tx.error.name}{tx.error.code ? ` (${tx.error.code})` : ''}
                          </span>
                        )}
                      </span>
                      <span className="tx2-sum">{tx.summary}</span>
                      <span className="tx2-meta">
                        <code>{shortSig(tx.sig)}</code> · slot {tx.slot} · {tx.feeLamports} lamports · {timeAgo(tx.blockTime, t)}
                      </span>
                    </span>
                    <ChevronDown size={15} className={`tx2-caret${isOpen ? ' is-open' : ''}`} />
                  </button>
                  {isOpen && <TxDetail tx={tx} />}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {view === 'versions' && <LandVersionsView />}

      {view === 'settlement' && (
        <div className="tx2-settlement">
          <SettlementCenter />
        </div>
      )}

      <footer className="tx2-foot">
        <Sparkles size={13} />
        <p>
          {t('txsFooterA')} <span className="nx-mono">devnet</span>{t('txsFooterB')}{' '}
          <span className="nx-mono">6000 + variant index</span> {t('txsFooterC')}{' '}
          <span className="nx-mono">TerraError</span>{t('txsFooterD')}
        </p>
      </footer>
    </main>
  )
}
