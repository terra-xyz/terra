import { useEffect } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { WalletMultiButton, WalletDisconnectButton } from '@solana/wallet-adapter-react-ui'
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  BuildingIcon,
  Compass,
  FlaskConical,
  Languages,
  Menu,
  Moon,
  Network,
  BriefcaseBusiness,
  LogIn,
  ShieldCheck,
  Sun,
Terminal,
   FileCheck2,
   WifiOff,
   Layers,
   Wrench,
} from 'lucide-react'
import TerraLogo from '../brand/TerraLogo'
import { useWallet } from '../../lib/wallet'
import { useAppStore } from '../../store/appStore'
import { isLocale, useLocale, type TranslationKey } from '../../lib/locale'

interface Props {
  theme: 'light' | 'dark'
  onToggleTheme: () => void
}

const hubs: Array<{
  to: string
  label: TranslationKey
  icon: typeof Compass
  match: (pathname: string) => boolean
}> = [
  {
    to: '/atlas',
    label: 'hubExplore' as TranslationKey,
    icon: Compass,
    match: (pathname) =>
      pathname === '/atlas' ||
      pathname.startsWith('/parcels-map') ||
      pathname.startsWith('/map'),
  },
  {
    to: '/claims',
    label: 'hubVerify' as TranslationKey,
    icon: FileCheck2,
    match: (pathname) =>
      pathname.startsWith('/claims') || pathname.startsWith('/parcel/'),
  },
  {
    to: '/buildings',
    label: 'hubBuildings' as TranslationKey,
    icon: BuildingIcon,
    match: (pathname) => pathname.startsWith('/buildings'),
  },
  {
    to: '/demo',
    label: 'hubLearn' as TranslationKey,
    icon: BookOpen,
    match: (pathname) =>
      pathname.startsWith('/demo') || pathname.startsWith('/stories'),
  },
]

const navigation: Array<{
  to: string
  label: TranslationKey
  icon: typeof Compass
  end?: boolean
}> = [
  { to: '/welcome', label: 'home' as TranslationKey, icon: Compass, end: true },
  { to: '/atlas', label: 'hubExplore' as TranslationKey, icon: Compass },
  { to: '/buildings', label: 'hubBuildings' as TranslationKey, icon: BuildingIcon },
  { to: '/assets', label: 'hubAssets' as TranslationKey, icon: Layers },
  { to: '/claims', label: 'hubVerify' as TranslationKey, icon: FileCheck2 },
  { to: '/demo', label: 'hubLearn' as TranslationKey, icon: BookOpen },
  { to: '/stories', label: 'stories' as TranslationKey, icon: BookOpen },
  { to: '/transactions', label: 'activity' as TranslationKey, icon: Activity },
  { to: '/network', label: 'network' as TranslationKey, icon: Network },
  { to: '/portfolio', label: 'portfolio' as TranslationKey, icon: BriefcaseBusiness },
  { to: '/lab', label: 'studio' as TranslationKey, icon: FlaskConical },
  { to: '/console', label: 'console' as TranslationKey, icon: Terminal },
  { to: '/reconstruction', label: 'reconstructionNav' as TranslationKey, icon: Wrench },
  { to: '/offline', label: 'offlineNav' as TranslationKey, icon: WifiOff },
]

const secondaryNavigation = navigation.filter(
  (item) => item.to !== '/welcome' && item.to !== '/atlas' && item.to !== '/claims' && item.to !== '/demo',
)

export default function Navbar({ theme, onToggleTheme }: Props) {
  const { publicKey, walletName, isLocalSigner, disconnect } = useWallet()
  const refreshParcels = useAppStore((s) => s.refreshParcels)
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  const { locale, setLocale, t } = useLocale()
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    if (publicKey) refreshParcels()
  }, [publicKey, refreshParcels])

  const switchDataMode = (mode: 'live' | 'demo' | 'demo-open') => {
    const onDemoRoute =
      location.pathname === '/demo' || location.pathname.startsWith('/story/demo-')
    if (mode === 'live' && onDemoRoute) navigate('/atlas')
    setDataMode(mode)
  }

  return (
    <header className="app-header">
      <NavLink to="/welcome" className="brand-lockup" aria-label={t('terraHomeAria')}>
        <span className="brand-mark"><TerraLogo size={34} /></span>
        <span className="brand-name">terra<span className="brand-period">.</span></span>
      </NavLink>

      <nav className="primary-nav" aria-label={t('menu')}>
        {hubs.map(({ to, label, icon: Icon, match }) => {
          const active = match(location.pathname)
          return (
            <NavLink
              key={to}
              to={to}
              onClick={() => {
                if (to === '/demo') switchDataMode('demo')
              }}
              className={() => `primary-nav-link${active ? ' active' : ''}`}
            >
              <Icon size={15} strokeWidth={1.8} />
              {t(label)}
            </NavLink>
          )
        })}
        <details className="more-nav">
          <summary aria-label={t('hubMore')} title={t('hubMore')}>
            {t('hubMore')}
          </summary>
          <div className="compact-nav-panel more-nav-panel">
            {secondaryNavigation.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => `compact-nav-link${isActive ? ' active' : ''}`}
                onClick={(event) => {
                  event.currentTarget.closest('details')?.removeAttribute('open')
                }}
              >
                <Icon size={15} /> {t(label)}
              </NavLink>
            ))}
          </div>
        </details>
      </nav>

      <details className="compact-nav">
        <summary aria-label={t('menu')} title={t('menu')}><Menu size={17} /><span>{t('menu')}</span></summary>
        <nav className="compact-nav-panel" aria-label={t('menu')}>
          {navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `compact-nav-link${isActive ? ' active' : ''}`}
              onClick={(event) => {
                if (to === '/demo') switchDataMode('demo')
                event.currentTarget.closest('details')?.removeAttribute('open')
              }}
            >
              <Icon size={15} /> {t(label)}
            </NavLink>
          ))}
          <NavLink
            to="/sign-in"
            className={({ isActive }) => `compact-nav-link${isActive ? ' active' : ''}`}
            onClick={(event) => {
              event.currentTarget.closest('details')?.removeAttribute('open')
            }}
          >
            <LogIn size={15} /> Sign in
          </NavLink>
        </nav>
      </details>

      <div className="header-actions">
        <div className="data-mode-switch" role="group" aria-label={t('dataModeGroup')}>
          <button
            type="button"
            className={dataMode === 'live' ? 'active' : ''}
            aria-pressed={dataMode === 'live'}
            title={t('dataModeLiveTitle')}
            onClick={() => switchDataMode('live')}
          >
            <span className="data-mode-dot live" aria-hidden="true" />
            <span className="data-mode-label">{t('dataModeLive')}</span>
          </button>
          <button
            type="button"
            className={dataMode === 'demo' ? 'active demo' : ''}
            aria-pressed={dataMode === 'demo'}
            title={t('dataModeDemoTitle')}
            onClick={() => switchDataMode('demo')}
          >
            <span className="data-mode-dot demo" aria-hidden="true" />
            <span className="data-mode-label">{t('dataModeDemo')}</span>
          </button>
          <button
            type="button"
            className={dataMode === 'demo-open' ? 'active demo-open' : ''}
            aria-pressed={dataMode === 'demo-open'}
            title={t('dataModeOpenDataTitle')}
            onClick={() => switchDataMode('demo-open')}
          >
            <span className="data-mode-dot demo-open" aria-hidden="true" />
            <span className="data-mode-label">{t('dataModeOpenData')}</span>
          </button>
        </div>
        <span className="network-indicator"><span /> Solana devnet</span>
        <label className="locale-select">
          <Languages size={14} aria-hidden="true" />
          <span className="sr-only">{t('language')}</span>
          <select
            aria-label={t('language')}
            value={locale}
            onChange={(event) => {
              const nextLocale = event.currentTarget.value
              if (isLocale(nextLocale)) setLocale(nextLocale)
            }}
          >
            <option value="en">EN</option>
            <option value="fr">FR</option>
            <option value="ru">RU</option>
            <option value="zh">中文</option>
          </select>
        </label>
        <button
          className="theme-toggle"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? t('themeLight') : t('themeDark')}
          title={theme === 'dark' ? t('themeLight') : t('themeDark')}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        {!publicKey && (
          <NavLink to="/sign-in" className="btn btn-ghost" title="Sign in & Auth Test">
            <LogIn size={14} /> Sign in
          </NavLink>
        )}
        {publicKey ? (
          <div className="wallet-connected">
            <span className="wallet-connected-icon"><ShieldCheck size={15} /></span>
            <span className="wallet-connected-copy">
              <span className="wallet-connected-name">{walletName || t('walletConnected')}</span>
              <span className="wallet-connected-address">
                {publicKey.toBase58().slice(0, 4)}…{publicKey.toBase58().slice(-4)}
              </span>
            </span>
            {isLocalSigner ? (
              <button className="wallet-disconnect" type="button" onClick={() => void disconnect()}>
                {t('disconnectWallet')}
              </button>
            ) : (
              <WalletDisconnectButton className="wallet-disconnect" />
            )}
          </div>
        ) : (
          <WalletMultiButton className="wallet-connect">
            {t('connectWallet')} <ArrowUpRight size={14} />
          </WalletMultiButton>
        )}
      </div>
    </header>
  )
}
