import { lazy, Suspense, useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import Navbar from './components/layout/Navbar'
import MobileTabBar from './components/layout/MobileTabBar'
import Toasts from './components/Toasts'
import { useWallet } from './lib/wallet'
import { useAppStore } from './store/appStore'
import { isDemoRoute, parseDataMode } from './lib/dataMode'
import { LocaleProvider, useLocale, type TranslationKey } from './lib/locale'
import { useWorldAssetsBridge } from './lib/worldAssets'
import WorldAssetsStatus from './components/world/WorldAssetsStatus'

const AtlasPage = lazy(() => import('./components/atlas/AtlasPage'))
const WelcomePage = lazy(() => import('./pages/WelcomePage'))
const ClaimsBoardPage = lazy(() => import('./pages/ClaimsBoardPage'))
const DemoPage = lazy(() => import('./pages/DemoPage'))
const DisputeGovernancePage = lazy(() => import('./pages/DisputeGovernancePage'))
const EscrowFlowPage = lazy(() => import('./pages/EscrowFlowPage'))
const LabPage = lazy(() => import('./pages/LabPage'))
const LandDetailPage = lazy(() => import('./pages/LandDetailPage'))
const MvpFlowPage = lazy(() => import('./pages/MvpFlowPage'))
const NetworkPage = lazy(() => import('./pages/NetworkPage'))
const ParcelsMapPage = lazy(() => import('./pages/ParcelsMapPage'))
const AssetsPage = lazy(() => import('./pages/AssetsPage'))
const BuildingsPage = lazy(() => import('./pages/BuildingsPage'))
const AssetPublicPage = lazy(() => import('./pages/AssetPublicPage'))
const ParcelPublicPage = lazy(() => import('./pages/ParcelPublicPage'))
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'))
const TransactionsPage = lazy(() => import('./pages/TransactionsPage'))
const ProtocolConsolePage = lazy(() => import('./pages/ProtocolConsolePage'))
const WorkerConsolePage = lazy(() => import('./pages/WorkerConsolePage'))
const StoriesPage = lazy(() => import('./pages/StoriesPage'))
const StoryPage = lazy(() => import('./pages/StoryPage'))
const VerifierPage = lazy(() => import('./pages/VerifierPage'))
const ZKIdentityPage = lazy(() => import('./pages/ZKIdentityPage'))
const OfflineIdentityPage = lazy(() => import('./pages/OfflineIdentityPage'))
const PasskeyWalletPage = lazy(() => import('./pages/PasskeyWalletPage'))
const SignInPage = lazy(() => import('./pages/SignInPage'))
const BuildingPublicPage = lazy(() => import('./pages/BuildingPublicPage'))
const BuildingCreatePage = lazy(() => import('./pages/BuildingCreatePage'))
const RentingDashboardPage = lazy(() => import('./pages/RentingDashboardPage'))
const LeaseCreatePage = lazy(() => import('./pages/LeaseCreatePage'))
const TDUNPage = lazy(() => import('./pages/TDUNPage'))
const TDUNVerificationPage = lazy(() => import('./pages/TDUNVerificationPage'))
const DocumentVerificationPage = lazy(() => import('./pages/DocumentVerificationPage'))
const ValidatorDashboardPage = lazy(() => import('./pages/ValidatorDashboardPage'))
const PrivateAgreementsPage = lazy(() => import('./pages/PrivateAgreementsPage'))
const ReconstructionAmendmentPage = lazy(() => import('./pages/ReconstructionAmendmentPage'))

const TITLES: Record<string, TranslationKey> = {
  '/': 'titleHome',
  '/welcome': 'titleWelcome',
  '/atlas': 'titleAtlas',
  '/claims': 'claimsNav',
  '/lab': 'titleLab',
  '/transactions': 'titleTransactions',
  '/portfolio': 'titlePortfolio',
  '/network': 'titleNetwork',
  '/demo': 'titleDemo',
  '/console': 'titleConsole',
  '/stories': 'titleStories',
  '/story': 'titleStory',
  '/worker': 'titleWorker',
  '/verify': 'titleStatus',
  '/offline': 'titleOffline',
  '/passkey': 'titlePasskey',
  '/private-agreements': 'titlePrivateAgreements',
  '/reconstruction': 'titleReconstruction',
}

function DocumentTitle() {
  const { pathname } = useLocation()
  const { t } = useLocale()
  useEffect(() => {
    document.title =
      (pathname in TITLES ? t(TITLES[pathname]) : null) ??
      (pathname.startsWith('/lab/land') ? t('titleLand') : null) ??
      (pathname.startsWith('/parcel/') ? t('claimsNav') : null) ??
      (pathname.startsWith('/story/') ? t('titleStory') : t('titleDefault'))
  }, [pathname, t])
  return null
}

// Initialize on-chain parcel store whenever wallet/pubkey changes.
function useSyncParcels() {
  const publicKey = useWallet().publicKey
  const refresh = useAppStore((s) => s.refreshParcels)
  useEffect(() => {
    if (publicKey) refresh()
  }, [publicKey, refresh])
}
function RouteLoading() {
  const { t } = useLocale()
  return (
    <div className="route-loading" role="status" aria-label={t('loadingEllipsis')}>
      <span />
    </div>
  )
}

function DataModeRouteSync() {
  const { pathname, search } = useLocation()
  const dataMode = useAppStore((s) => s.dataMode)
  const setDataMode = useAppStore((s) => s.setDataMode)
  useEffect(() => {
    const params = new URLSearchParams(search)
    const rawMode = params.get('mode') ?? params.get('dataMode')
    if (rawMode === 'live' || rawMode === 'demo' || rawMode === 'demo-open') {
      const target = parseDataMode(rawMode)
      if (dataMode !== target) setDataMode(target)
      return
    }
    if (isDemoRoute(pathname, search) && dataMode !== 'demo') {
      setDataMode('demo')
    }
  }, [pathname, search, dataMode, setDataMode])
  return null
}

function App() {
  useSyncParcels()
  useWorldAssetsBridge()
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('terra-theme') === 'dark' ? 'dark' : 'light',
  )

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('terra-theme', theme)
  }, [theme])

  // Close any open <details> dropdown/menu when clicking outside it or pressing Escape.
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      document.querySelectorAll('details[open]').forEach((details) => {
        if (!details.contains(target)) details.removeAttribute('open')
      })
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        document.querySelectorAll('details[open]').forEach((details) => details.removeAttribute('open'))
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [])

  return (
    <LocaleProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <div className="flex flex-col h-screen bg-bg text-ink">
          <DocumentTitle />
          <DataModeRouteSync />
          <Navbar
            theme={theme}
            onToggleTheme={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
          />
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<Navigate to="/welcome" replace />} />
              <Route path="/welcome" element={<WelcomePage />} />
              <Route path="/home" element={<Navigate to="/welcome" replace />} />
              <Route path="/explore" element={<Navigate to="/atlas" replace />} />
              <Route path="/map" element={<Navigate to="/atlas" replace />} />
              <Route path="/atlas" element={<AtlasPage />} />
              <Route path="/claims" element={<ClaimsBoardPage />} />
              <Route path="/parcel/:address" element={<ParcelPublicPage />} />
              <Route path="/lab/land" element={<LandDetailPage />} />
              <Route path="/lab" element={<LabPage />} />
              <Route path="/demo" element={<DemoPage />} />
              <Route path="/learn" element={<Navigate to="/demo" replace />} />
              <Route path="/mvp" element={<MvpFlowPage />} />
              <Route path="/verify" element={<VerifierPage />} />
              <Route path="/network" element={<NetworkPage />} />
              <Route path="/portfolio" element={<PortfolioPage />} />
              <Route path="/status" element={<Navigate to="/welcome#advancement" replace />} />
              <Route path="/pq" element={<Navigate to="/console" replace />} />
              <Route path="/offline" element={<OfflineIdentityPage />} />
              <Route path="/passkey" element={<PasskeyWalletPage />} />
              <Route path="/sign-in" element={<SignInPage />} />
              <Route path="/transactions" element={<TransactionsPage />} />
              <Route path="/console" element={<ProtocolConsolePage />} />
              <Route path="/worker" element={<WorkerConsolePage />} />
              <Route path="/stories" element={<StoriesPage />} />
              <Route path="/story/:storyId" element={<StoryPage />} />
              <Route path="/disputes" element={<DisputeGovernancePage />} />
              <Route path="/escrow-flow" element={<EscrowFlowPage />} />
              <Route path="/parcels-map" element={<ParcelsMapPage />} />
              <Route path="/assets" element={<AssetsPage />} />
              <Route path="/buildings" element={<BuildingsPage />} />
              <Route path="/asset/:id" element={<AssetPublicPage />} />
              <Route path="/zk-identity" element={<ZKIdentityPage />} />
              <Route path="/building/:id" element={<BuildingPublicPage />} />
              <Route path="/building/create" element={<BuildingCreatePage />} />
              <Route path="/renting" element={<RentingDashboardPage />} />
              <Route path="/renting/create" element={<LeaseCreatePage />} />
              <Route path="/tdun" element={<TDUNPage />} />
              <Route path="/tdun/verify/:id" element={<TDUNVerificationPage />} />
              <Route path="/identity/verify" element={<DocumentVerificationPage />} />
              <Route path="/identity/validators" element={<ValidatorDashboardPage />} />
              <Route path="/private-agreements" element={<PrivateAgreementsPage />} />
              <Route path="/reconstruction" element={<ReconstructionAmendmentPage />} />
              <Route path="*" element={<Navigate to="/welcome" replace />} />
            </Routes>
          </Suspense>
          <div className="fixed bottom-14 right-3 z-30 max-w-sm hidden md:block">
            <WorldAssetsStatus compact />
          </div>
          <MobileTabBar />
          <Toasts />
        </div>
      </BrowserRouter>
    </LocaleProvider>
  )
}

export default App
