import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Activity,
  BookOpen,
  CheckCircle2,
  CircleDashed,
  CircleDot,
  Compass,
  Fingerprint,
  Layers3,
  MapPin,
  Radio,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { api } from '../lib/api'
import { AnimatedNumber, ScoreCard } from '../components/ui/DesignKit'
import { statusCounts, STATUS_MODULES, STATUS_TRACKS, TRACK_META } from '../lib/protocolStatus'
import { activityPollingEnabled, useActivityStore, type ActivityItem } from '../lib/activityStore'
import { useLocale } from '../lib/locale'
import { useWallet } from '../lib/wallet'
import { useAppStore } from '../store/appStore'

type FeedState = 'checking' | 'online' | 'offline'

const CUBE_LAYOUT: [number, number][] = [
  [260, 30],
  [188, 66],
  [332, 66],
  [116, 102],
  [260, 102],
  [404, 102],
  [188, 138],
  [332, 138],
]

function cubePaths(x: number, y: number) {
  const w = 36
  const h = 18
  const depth = 40
  return {
    top: `M${x},${y} L${x + w},${y + h} L${x},${y + 2 * h} L${x - w},${y + h} Z`,
    left: `M${x - w},${y + h} L${x},${y + 2 * h} L${x},${y + 2 * h + depth} L${x - w},${y + h + depth} Z`,
    right: `M${x + w},${y + h} L${x},${y + 2 * h} L${x},${y + 2 * h + depth} L${x + w},${y + h + depth} Z`,
  }
}

function formatTime(at: number, locale: string) {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(at)
}

export default function WelcomePage() {
  const { locale, t } = useLocale()
  const { publicKey, walletName } = useWallet()
  const parcels = useAppStore((state) => state.parcels)
  const loadingParcels = useAppStore((state) => state.loadingParcels)
  const parcelsError = useAppStore((state) => state.parcelsError)
  const offChainParcels = useAppStore((state) => state.offChainParcels)
  const loadingOffChain = useAppStore((state) => state.loadingOffChain)
  const refreshOffChain = useAppStore((state) => state.refreshOffChain)
  const dataMode = useAppStore((state) => state.dataMode)
  const demoMode = dataMode === 'demo'
  const demoOpenMode = dataMode === 'demo-open'
  const localMode = demoMode || demoOpenMode
  const ownedParcels = useMemo(
    () => publicKey ? parcels.filter((parcel) => parcel.holder === publicKey.toBase58()) : [],
    [parcels, publicKey],
  )
  const demoItems = useActivityStore((state) => state.items)
  const [apiItems, setApiItems] = useState<ActivityItem[]>([])
  const [feedState, setFeedState] = useState<FeedState>(() => (localMode ? 'online' : 'checking'))
  const cycleParcels = useMemo(() => offChainParcels.slice(0, 6), [offChainParcels])
  const counts = useMemo(() => statusCounts(), [])
  const totalModules = STATUS_MODULES.length
  const implementedPct = totalModules ? Math.round((counts.implemented / totalModules) * 100) : 0
  const trackProgress = useMemo(
    () =>
      STATUS_TRACKS.map((track) => {
        const modules = STATUS_MODULES.filter((module) => module.track === track)
        const implemented = modules.filter((module) => module.status === 'implemented').length
        return {
          track,
          total: modules.length,
          implemented,
          pct: modules.length ? Math.round((implemented / modules.length) * 100) : 0,
        }
      }),
    [],
  )
  const [cycleIndex, setCycleIndex] = useState(0)
  const [cyclePaused, setCyclePaused] = useState(false)

  useEffect(() => {
    if (offChainParcels.length === 0 && !loadingOffChain) void refreshOffChain()
  }, [offChainParcels.length, loadingOffChain, refreshOffChain])

  useEffect(() => {
    if (cycleParcels.length < 2 || cyclePaused) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => {
      if (document.hidden) return
      setCycleIndex((index) => (index + 1) % cycleParcels.length)
    }, 3500)
    return () => window.clearInterval(timer)
  }, [cycleParcels.length, cyclePaused])

  const activeIndex = cycleParcels.length ? cycleIndex % cycleParcels.length : 0
  const activeParcel = cycleParcels[activeIndex] ?? null

  useEffect(() => {
    if (!activityPollingEnabled(dataMode)) return
    let live = true
    const refresh = async () => {
      if (document.hidden) return
      try {
        const response = await api.listActivity(40)
        if (!live) return
        setApiItems(response.items.map((item) => ({
          id: item.id,
          at: item.at,
          kind: item.kind,
          summary: item.summary,
          source: 'api',
        })))
        setFeedState('online')
      } catch {
        if (live) setFeedState('offline')
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [dataMode])

  const recent = useMemo(() => {
    if (!localMode) return apiItems.slice().sort((a, b) => b.at - a.at).slice(0, 6)
    const filtered = demoItems.filter((item) =>
      demoOpenMode
        ? item.source === 'open-data' || item.source === 'open-data-sim'
        : item.source === 'demo',
    )
    return filtered.slice().sort((a, b) => b.at - a.at).slice(0, 6)
  }, [apiItems, demoItems, localMode, demoOpenMode])

  return (
    <main className="welcome-page">
      <div className="welcome-shell">
        <section className="welcome-hero">
          <div className="welcome-copy">
            <span className="welcome-eyebrow"><Sparkles size={13} /> {t('welcomeEyebrow')}</span>
            {!localMode && feedState === 'offline' && (
              <span className="lab-badge lab-badge-warn">{t('apiOffline')}</span>
            )}
            <h1>{t('welcomeTitleA')}<br /><span>{t('welcomeTitleB')}</span></h1>
            <p>{t('welcomeIntro')}</p>
            <div className="welcome-actions">
              <Link className="welcome-primary" to="/atlas"><Compass size={16} /> {t('openAtlas')} <ArrowUpRight size={14} /></Link>
              <Link className="welcome-secondary" to="/demo"><Activity size={15} /> {t('watchDemo')}</Link>
            </div>
            <div className="welcome-assurance">
              <ShieldCheck size={14} /> {t('walletFirst')} <span /> {t('reviewableActivity')} <span /> 2D + 3D
            </div>
          </div>

          <div className="welcome-art" aria-label={t('landAssetPreviewAria')}>
            <div className="welcome-art-top">
              <span><span className="welcome-live-dot" /> {t('walletOverview')}</span>
              <span className={`welcome-art-tag ${publicKey ? 'connected' : ''}`}>
                {publicKey ? t('walletConnected') : t('walletNotConnected')}
              </span>
            </div>
            <div className="welcome-asset-card">
              <div className="welcome-asset-meta">
                <span>{t('registeredLand')}</span>
                <span className="welcome-asset-network"><i /> SOLANA · DEVNET</span>
              </div>
              <div className="welcome-asset-main">
                <div>
                  <span className="welcome-asset-label">{t('ownedLandAssets')}</span>
                  <strong>{publicKey && !loadingParcels && !parcelsError ? ownedParcels.length : '—'}</strong>
                  <span className="welcome-asset-caption">
                    {!publicKey ? t('connectToViewHoldings') : loadingParcels ? t('loadingHoldings') : parcelsError ? t('holdingsUnavailable') : t('verifiedOnChain')}
                  </span>
                </div>
                <div className="welcome-land-mark" aria-hidden="true">
                  <svg viewBox="0 0 120 120" fill="none">
                    <defs>
                      <linearGradient id="welcome-cube-face" x1="20" y1="20" x2="100" y2="100" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#ef4444" stopOpacity=".2" />
                        <stop offset="1" stopColor="#7f1d1d" stopOpacity=".06" />
                      </linearGradient>
                    </defs>
                    {/* Symmetric isometric cube: upright vertical edges, red wireframe. */}
                    <path
                      className="cube-face"
                      d="M60 10 102 34 60 58 18 34Z"
                      fill="url(#welcome-cube-face)"
                      stroke="#ff5a5f"
                      strokeWidth="2.4"
                      strokeLinejoin="round"
                    />
                    <path
                      className="cube-face"
                      d="M18 34 60 58V108L18 84Z"
                      fill="url(#welcome-cube-face)"
                      stroke="#ff5a5f"
                      strokeWidth="2.4"
                      strokeLinejoin="round"
                    />
                    <path
                      className="cube-face"
                      d="M102 34 60 58V108L102 84Z"
                      fill="url(#welcome-cube-face)"
                      stroke="#ff5a5f"
                      strokeWidth="2.4"
                      strokeLinejoin="round"
                    />
                    {/* Lines meeting the centre vertex are bolder than the outer edges. */}
                    <path
                      className="cube-core-line"
                      d="M60 58 18 34M60 58 102 34M60 58V108"
                      stroke="#ff3b41"
                      strokeWidth="4"
                      strokeLinecap="round"
                    />
                    <circle className="cube-core-node" cx="60" cy="58" r="5.4" fill="#120607" stroke="#ff3b41" strokeWidth="3.2" />
                  </svg>
                </div>
              </div>
              <div className="welcome-wallet-row">
                <span className="welcome-wallet-icon"><Wallet size={14} /></span>
                <span>
                  <strong>{publicKey ? walletName || t('walletConnected') : t('selfCustody')}</strong>
                  <small>{publicKey ? `${publicKey.toBase58().slice(0, 6)}…${publicKey.toBase58().slice(-5)}` : t('walletControls')}</small>
                </span>
                <Link to="/portfolio" aria-label={t('openPortfolio')}><ArrowUpRight size={15} /></Link>
              </div>
            </div>
            <div
              className="welcome-art-preview"
              onMouseEnter={() => setCyclePaused(true)}
              onMouseLeave={() => setCyclePaused(false)}
            >
              <span className="welcome-preview-kicker">{t('spatialPreview')}</span>
              {activeParcel && (
                <div className="welcome-cycle-head">
                  <strong key={activeParcel.id}>{activeParcel.name}</strong>
                  <span>
                    {Math.round(activeParcel.area_m2 ?? 0).toLocaleString(locale === 'zh' ? 'zh-CN' : locale)} m² · {activeParcel.status}
                  </span>
                </div>
              )}
              <svg
                key={activeParcel?.id ?? 'static'}
                className="welcome-map-art welcome-cubes"
                viewBox="0 0 560 230"
                role="img"
                aria-label={activeParcel ? t('isoBlockOf', { name: activeParcel.name }) : t('isoBlockPreview')}
              >
                <ellipse className="welcome-cube-ring" cx="260" cy="120" rx="176" ry="92" />
                <ellipse className="welcome-cube-shadow" cx="260" cy="216" rx="132" ry="11" />
                {CUBE_LAYOUT.map(([cx, cy], index) => {
                  const faces = cubePaths(cx, cy)
                  return (
                    <g className="welcome-cube" style={{ '--i': index } as CSSProperties} key={`${cx}-${cy}`}>
                      <g className={index === 0 ? 'welcome-cube-bob' : undefined}>
                        <path className="cube-face cube-left" d={faces.left} />
                        <path className="cube-face cube-right" d={faces.right} />
                        <path className="cube-face cube-top" d={faces.top} />
                      </g>
                    </g>
                  )
                })}
                <circle className="welcome-parcel-node" cx="84" cy="120" r="4" />
                <circle className="welcome-parcel-node" cx="436" cy="120" r="4" />
                <circle className="welcome-parcel-node" cx="260" cy="28" r="4" />
              </svg>
              <div className="welcome-art-footer">
                <span><Layers3 size={13} /> {t('spatialRecord')}</span>
                {activeParcel ? (
                  <Link className="welcome-cycle-open" to={`/atlas?parcel=${activeParcel.id}`}>
                    {t('openAtlas')} <ArrowUpRight size={11} />
                  </Link>
                ) : (
                  <span className="welcome-preview-note">{t('illustrativeGeometry')}</span>
                )}
              </div>
              {activeParcel && cycleParcels.length > 1 && (
                <div className="welcome-cycle-dots">
                  {cycleParcels.map((parcel, index) => (
                    <button
                      key={parcel.id}
                      type="button"
                      className={index === activeIndex ? 'on' : ''}
                      aria-label={parcel.name}
                      aria-pressed={index === activeIndex}
                      onClick={() => setCycleIndex(index)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="welcome-summary" aria-label={t('platformOverviewAria')}>
          <article className="welcome-stat">
            <span className="welcome-stat-icon"><Radio size={16} /></span>
            <div><strong>{feedState === 'checking' ? '…' : apiItems.length}</strong><span>{t('recentApiRecords')}</span></div>
            <small>{feedState === 'online' ? t('latestWindow') : feedState === 'offline' ? t('apiOffline') : t('connectingFeed')}</small>
          </article>
          <article className="welcome-stat">
            <span className="welcome-stat-icon"><MapPin size={16} /></span>
            <div><strong>{publicKey && !loadingParcels && !parcelsError ? ownedParcels.length : '—'}</strong><span>{t('ownedLandAssets')}</span></div>
            <small>{!publicKey ? t('connectToViewHoldings') : loadingParcels ? t('loadingHoldings') : parcelsError ? t('holdingsUnavailable') : t('verifiedOnChain')}</small>
          </article>
          <article className="welcome-stat">
            <span className="welcome-stat-icon"><Compass size={16} /></span>
            <div><strong>2D <i>/</i> 3D</strong><span>{t('landContext')}</span></div>
            <small>{t('switchAtlas')}</small>
          </article>
        </section>

        <section className="welcome-hubs" aria-label="Three ways to use Terra">
          <Link to="/atlas" className="welcome-hub-card">
            <span className="welcome-hub-icon"><Compass size={18} /></span>
            <span className="welcome-hub-kicker">Explore</span>
            <strong>Mapped parcels in context</strong>
            <p>Open the shared 2D/3D atlas, inspect chain-truth verification states, and scrub anchored geometry versions.</p>
            <span className="welcome-hub-cta">Open Explore <ArrowRight size={13} /></span>
          </Link>
          <Link to="/claims" className="welcome-hub-card">
            <span className="welcome-hub-icon"><ShieldCheck size={18} /></span>
            <span className="welcome-hub-kicker">Verify</span>
            <strong>Claims, evidence and quorum</strong>
            <p>Follow a claim from evidence hashes to independent validator approval and its public readback record.</p>
            <span className="welcome-hub-cta">Open Verify <ArrowRight size={13} /></span>
          </Link>
          <Link to="/demo" className="welcome-hub-card">
            <span className="welcome-hub-icon"><BookOpen size={18} /></span>
            <span className="welcome-hub-kicker">Learn</span>
            <strong>Labelled scenarios and stories</strong>
            <p>Replay deterministic protocol scenarios and spatial stories with permalinks — clearly marked, no chain writes.</p>
            <span className="welcome-hub-cta">Open Learn <ArrowRight size={13} /></span>
          </Link>
        </section>

        <section className="welcome-lower">
          <div className="welcome-holdings">
            <div className="welcome-section-head">
              <div><span className="welcome-section-kicker">{t('walletOverview')}</span><h2>{t('yourLandAssets')}</h2></div>
              <Link to="/portfolio" className="welcome-section-action">{t('openPortfolio')} <ArrowUpRight size={13} /></Link>
            </div>
            {publicKey && !loadingParcels && !parcelsError && ownedParcels.length > 0 ? (
              <div className="welcome-holdings-list">
                {ownedParcels.slice(0, 3).map((parcel) => (
                  <article className="welcome-holding-row" key={parcel.address}>
                    <span className="welcome-holding-icon"><MapPin size={15} /></span>
                    <span className="welcome-holding-copy">
                      <strong>{parcel.account.name}</strong>
                      <small>{t('onChainRecord')} · {parcel.id.slice(0, 8)}…</small>
                    </span>
                    <span className="welcome-holding-status"><ShieldCheck size={13} /> {t('verified')}</span>
                    <ArrowRight size={14} className="welcome-holding-arrow" />
                  </article>
                ))}
              </div>
            ) : (
              <div className="welcome-holdings-empty">
                <span className="welcome-empty-icon"><Wallet size={17} /></span>
                <div>
                  <strong>{!publicKey ? t('walletNotConnected') : loadingParcels ? t('loadingHoldings') : parcelsError ? t('holdingsUnavailable') : t('noOwnedLandYet')}</strong>
                  <p>{!publicKey ? t('connectToViewHoldings') : loadingParcels ? t('loadingHoldingsDescription') : parcelsError ? parcelsError : t('noOwnedLandDescription')}</p>
                </div>
                <Link to={publicKey ? '/atlas' : '/portfolio'} aria-label={publicKey ? t('openAtlas') : t('openPortfolio')}>
                  <ArrowUpRight size={15} />
                </Link>
              </div>
            )}
          </div>
          <div className="welcome-activity">
            <div className="welcome-section-head">
              <div><span className="welcome-section-kicker">{t('networkPulse')}</span><h2>{t('recentActivity')}</h2></div>
              <span className={`welcome-status ${feedState}`}><i />{demoMode ? t('dataModeDemo') : demoOpenMode ? t('openDataActivityOpenData') : feedState === 'online' ? t('apiConnected') : feedState === 'offline' ? t('apiOffline') : t('connecting')}</span>
            </div>
            {recent.length ? (
              <div className="welcome-feed">
                {recent.map((item, index) => (
                  <article className="welcome-feed-row" key={`${item.source}-${item.id}`}>
                    <span className={`welcome-feed-dot ${item.source}`} />
                    <div className="welcome-feed-copy">
                      <div><strong>{item.kind.replaceAll('_', ' ')}</strong><span className={`welcome-source ${item.source === 'demo' ? 'demo' : ''}`}>{item.source === 'api' ? 'API record' : item.source === 'demo' ? 'DEMO' : item.source === 'open-data-sim' ? 'SIMULATED' : 'OPEN DATA'}</span></div>
                      <p>{item.summary}</p>
                    </div>
                    <time>{formatTime(item.at, locale === 'zh' ? 'zh-CN' : locale)}</time>
                    {index < recent.length - 1 && <span className="welcome-feed-line" />}
                  </article>
                ))}
              </div>
            ) : (
              <div className="welcome-empty">
                <Activity size={18} />
                <p>{feedState === 'offline' ? t('offlineActivity') : t('noActivity')}</p>
                <Link to="/demo">{t('playDemo')} <ArrowRight size={13} /></Link>
              </div>
            )}
            <Link className="welcome-all-activity" to="/transactions">{t('activityExplorer')} <ArrowRight size={14} /></Link>
          </div>

          <aside className="welcome-next">
            <span className="welcome-section-kicker">{t('startHere')}</span>
            <h2>{t('yourLand')}</h2>
            <p>{t('welcomeNext')}</p>
            <Link to="/portfolio" className="welcome-next-link"><span className="welcome-next-icon"><Fingerprint size={17} /></span><span><strong>{t('setupPortfolio')}</strong><small>{t('portfolioDesc')}</small></span><ArrowUpRight size={15} /></Link>
            <Link to="/network" className="welcome-next-link"><span className="welcome-next-icon"><ShieldCheck size={17} /></span><span><strong>{t('browseNetwork')}</strong><small>{t('networkDesc')}</small></span><ArrowUpRight size={15} /></Link>
            {demoMode && <div className="welcome-note"><ArrowDownRight size={14} /> {t('demoNotice')}</div>}
          </aside>
        </section>

        <section className="welcome-advancement" id="advancement" aria-label="Project advancement">
          <div className="wa-copy">
            <span className="welcome-section-kicker"><TrendingUp size={13} /> PROJECT ADVANCEMENT</span>
            <h2>Honest progress, module by module.</h2>
            <p>
              Every module counts as implemented only when its handler, tests and shipped interface
              all agree. Partial and experimental work stays visible instead of being rounded up.
            </p>
            <div className="wa-badges">
              <span className="wa-badge ok"><CheckCircle2 size={13} /> {counts.implemented} {t('countImplemented')}</span>
              <span className="wa-badge warn"><CircleDot size={13} /> {counts.partial} {t('countPartial')}</span>
              <span className="wa-badge info"><CircleDashed size={13} /> {counts.experimental} {t('countExperimental')}</span>
              <span className="wa-badge mut"><CircleDashed size={13} /> {counts.planned} {t('countPlanned')}</span>
            </div>
          </div>
          <div className="wa-gauge">
            <div className="wa-ring" style={{ '--wa-pct': `${implementedPct * 3.6}deg` } as CSSProperties}>
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r="50" className="wa-ring-track" />
                <circle cx="60" cy="60" r="50" className="wa-ring-value" />
              </svg>
              <div className="wa-ring-copy">
                <strong><AnimatedNumber value={implementedPct} suffix="%" /></strong>
                <span>modules implemented</span>
              </div>
            </div>
            <div className="wa-tracks">
              {trackProgress.map(({ track, total, implemented, pct }) => (
                <div className="wa-track" key={track}>
                  <div className="wa-track-top">
                    <span>{t(TRACK_META[track].labelKey)}</span>
                    <strong>{implemented}/{total}</strong>
                  </div>
                  <div className="wa-track-bar"><i style={{ width: `${pct}%` }} /></div>
                </div>
              ))}
              <div className="wa-foot">
                <span><AnimatedNumber value={totalModules} /> modules tracked in source + tests</span>
                <Link to="/console" className="wa-link">Inspect live protocol operations <ArrowUpRight size={12} /></Link>
              </div>
            </div>
          </div>
          <div className="wa-scores">
            <ScoreCard
              label="Implemented"
              value={<AnimatedNumber value={counts.implemented} />}
              sub="handler + tests or shipped UI"
              tone="ok"
              icon={CheckCircle2}
              progress={implementedPct}
              delay={1}
            />
            <ScoreCard
              label="Partial"
              value={<AnimatedNumber value={counts.partial} />}
              sub="core works, named gap remains"
              tone="warn"
              icon={CircleDot}
              progress={totalModules ? (counts.partial / totalModules) * 100 : 0}
              delay={2}
            />
            <ScoreCard
              label="Experimental"
              value={<AnimatedNumber value={counts.experimental} />}
              sub="real code, not production-proven"
              tone="info"
              icon={CircleDashed}
              progress={totalModules ? (counts.experimental / totalModules) * 100 : 0}
              delay={3}
            />
            <ScoreCard
              label="Planned"
              value={<AnimatedNumber value={counts.planned} />}
              sub="designed, not started"
              tone="neutral"
              icon={CircleDashed}
              progress={totalModules ? (counts.planned / totalModules) * 100 : 0}
              delay={4}
            />
          </div>
        </section>
      </div>
    </main>
  )
}
