import { useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import {
  Activity,
  CreditCard,
  FileText,
  Layers,
  Menu,
  PhoneCall,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { useMerchant } from '../context/MerchantContext'

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: Activity },
  { to: '/cases', label: 'Risk cases', icon: Layers },
  { to: '/voice-agent', label: 'Voice agent', icon: PhoneCall },
  { to: '/skills', label: 'Agent skills', icon: SlidersHorizontal },
  { to: '/policies', label: 'Policies', icon: ShieldCheck },
  { to: '/audit', label: 'Audit log', icon: FileText },
  { to: '/checkout', label: 'Checkout lab', icon: CreditCard },
]

export default function Sidebar() {
  const { merchant, openSimulateModal } = useMerchant()
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <>
      <header className="mobile-topbar">
        <Link to="/" className="sidebar-brand" style={{ borderBottom: 'none', padding: 0, marginBottom: 0 }}>
          <span className="sidebar-mark" aria-hidden="true">
            <Activity size={17} />
          </span>
          <div>
            <div className="sidebar-title">RevRecover</div>
            <div className="sidebar-subtitle">Recovery console</div>
          </div>
        </Link>
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          onClick={() => setMobileOpen((o) => !o)}
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />}
          <span>Menu</span>
        </button>
      </header>

      <aside className={`sidebar${mobileOpen ? ' is-open' : ''}`} aria-label="Primary navigation">
        <Link
          to="/"
          className="sidebar-brand"
          aria-label="RevRecover home"
          onClick={() => setMobileOpen(false)}
        >
          <span className="sidebar-mark" aria-hidden="true">
            <Activity size={17} />
          </span>
          <div>
            <div className="sidebar-title">RevRecover</div>
            <div className="sidebar-subtitle">Revenue recovery</div>
          </div>
        </Link>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              onClick={() => setMobileOpen(false)}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-spacer">
          <button
            type="button"
            className="btn btn--card w-full"
            style={{ width: '100%' }}
            onClick={() => {
              setMobileOpen(false)
              openSimulateModal()
            }}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Simulate failure</span>
          </button>

          <div className="merchant-pill">
            <div className="merchant-pill-name">{merchant?.name ?? 'Loading merchant…'}</div>
            <div className="merchant-pill-meta">
              {merchant ? `${merchant.mode} mode` : 'Connecting to backend'}
            </div>
            {merchant && (
              <div className="merchant-pill-meta">{merchant.voice_engine}</div>
            )}
          </div>
        </div>
      </aside>
    </>
  )
}
