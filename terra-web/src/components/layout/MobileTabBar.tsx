// Mobile bottom tab bar for the three navigation hubs:
//   Explore → /atlas
//   Verify  → /claims (+ /parcel/:address active)
//   Learn   → /demo (+ /stories active)
import { NavLink, useLocation } from 'react-router-dom'
import { BookOpen, Compass, ShieldCheck } from 'lucide-react'

const tabs = [
  {
    to: '/atlas',
    label: 'Explore',
    icon: Compass,
    isActive: (path: string) => path.startsWith('/atlas') || path.startsWith('/parcels-map'),
  },
  {
    to: '/claims',
    label: 'Verify',
    icon: ShieldCheck,
    isActive: (path: string) => path.startsWith('/claims') || path.startsWith('/parcel/'),
  },
  {
    to: '/demo',
    label: 'Learn',
    icon: BookOpen,
    isActive: (path: string) => path.startsWith('/demo') || path.startsWith('/stories'),
  },
] as const

export default function MobileTabBar() {
  const { pathname } = useLocation()

  return (
    <nav className="mobile-tabbar" aria-label="Primary mobile navigation">
      {tabs.map(({ to, label, icon: Icon, isActive }) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive: routerActive }) =>
            `mobile-tab${routerActive || isActive(pathname) ? ' active' : ''}`
          }
        >
          <Icon size={19} />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  )
}
