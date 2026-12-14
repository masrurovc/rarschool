import { useEffect, useState } from 'react'
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'
import { Icon } from '../icons'
import { useUi } from '../ui'
import { fmtDate, todayTk } from '../format'
import { WEEKDAYS_LONG } from '../../shared/labels'
import { InstallButton } from '../pwa'

type NavItem = { to: string; label: string; icon: string; end?: boolean; badge?: boolean }
const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Bosh sahifa', icon: 'home', end: true }, { to: '/admin/teachers', label: 'O‘qituvchilar', icon: 'user' },
  { to: '/admin/groups', label: 'Guruhlar', icon: 'groups' }, { to: '/admin/students', label: 'O‘quvchilar', icon: 'users' },
  { to: '/admin/attendance', label: 'Davomat', icon: 'checksq' }, { to: '/admin/payments', label: 'To‘lovlar', icon: 'wallet' },
  { to: '/admin/cash', label: 'Kassa', icon: 'cash' }, { to: '/admin/reports', label: 'Hisobotlar', icon: 'chart' },
  { to: '/admin/import', label: 'Import', icon: 'upload' }, { to: '/admin/notifications', label: 'Bildirishnomalar', icon: 'bell', badge: true }, { to: '/admin/settings', label: 'Sozlamalar', icon: 'settings' }
]
const ADMIN_BOTTOM = ['/admin', '/admin/groups', '/admin/students', '/admin/payments']
const TEACHER_NAV: NavItem[] = [
  { to: '/teacher', label: 'Bosh sahifa', icon: 'home', end: true }, { to: '/teacher/attendance', label: 'Davomat', icon: 'checksq' },
  { to: '/teacher/groups', label: 'Guruhlar', icon: 'groups' }, { to: '/teacher/notifications', label: 'Xabarlar', icon: 'bell', badge: true },
  { to: '/teacher/profile', label: 'Profil', icon: 'user' }
]

/** Brend nomi: bosilganda asosiy sahifaga o‘tadi. */
function Brand({ home }: { home: string }) {
  return <Link to={home} className="brand" aria-label="Rar Med Boshqaruv — bosh sahifa"><img src="/logo.png" alt="" /><div className="brand-text"><b>Rar Med</b><span>Boshqaruv</span></div></Link>
}
const Count = ({ n }: { n: number }) => n > 0 ? <span className="count">{n > 99 ? '99+' : n}</span> : null

function Shell({ nav, role }: { nav: NavItem[]; role: 'ADMIN' | 'TEACHER' }) {
  const { me, logout, unread } = useAuth()
  const { confirm } = useUi()
  const loc = useLocation()
  const [more, setMore] = useState(false)
  const home = role === 'ADMIN' ? '/admin' : '/teacher'
  const bell = role === 'ADMIN' ? '/admin/notifications' : '/teacher/notifications'
  const doLogout = async () => { setMore(false); if (await confirm({ title: 'Tizimdan chiqish', message: 'Haqiqatan ham chiqmoqchimisiz?', confirmText: 'Chiqish' })) logout() }
  useEffect(() => { setMore(false); window.scrollTo(0, 0) }, [loc.pathname])
  useEffect(() => { if (!more) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setMore(false); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [more])
  const bottom = role === 'ADMIN' ? nav.filter(n => ADMIN_BOTTOM.includes(n.to)) : nav
  const rest = nav.filter(n => !bottom.includes(n))
  const moreActive = role === 'ADMIN' && rest.some(n => loc.pathname.startsWith(n.to))
  const moreBadge = role === 'ADMIN' ? unread : 0
  return (
    <div className="app">
      <aside className="sidebar">
        <Brand home={home} />
        <nav className="nav" aria-label="Asosiy menyu">
          {nav.map(n => <NavLink key={n.to} to={n.to} end={n.end}><Icon name={n.icon} />{n.label}{n.badge && <Count n={unread} />}</NavLink>)}
          {role === 'TEACHER' && <NavLink to="/teacher/history"><Icon name="clock" />Davomat tarixi</NavLink>}
        </nav>
        <div className="foot">
          <div className="who"><b>{me!.last_name} {me!.first_name}</b><span className="small">{role === 'ADMIN' ? 'Administrator' : 'O‘qituvchi'}</span></div>
          <InstallButton className="side-btn" label="Ilovani o‘rnatish" />
          <button className="side-btn" onClick={doLogout}><Icon name="logout" size={18} />Chiqish</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="muted small">{WEEKDAYS_LONG[new Date(todayTk() + 'T00:00:00Z').getUTCDay() || 7]}, {fmtDate(todayTk())}</div>
          <Link to={bell} className="icon-btn" aria-label="Bildirishnomalar"><Icon name="bell" /><span className="bell-wrap"><Count n={unread} /></span></Link>
        </header>
        <header className="mobile-top">
          <Brand home={home} />
          <div className="row" style={{ gap: 4 }}>
            <Link to={bell} className="icon-btn" aria-label="Bildirishnomalar"><Icon name="bell" />{unread > 0 && <span className="bell-dot">{unread > 99 ? '99+' : unread}</span>}</Link>
            {role === 'TEACHER' && <button className="icon-btn" onClick={doLogout} aria-label="Chiqish"><Icon name="logout" /></button>}
          </div>
        </header>
        <main className="content" id="main"><div key={loc.pathname} className="page"><Outlet /></div></main>
      </div>

      <nav className="bottom-nav" aria-label="Pastki menyu">
        {bottom.map(n => <NavLink key={n.to} to={n.to} end={n.end}><span className="ico"><Icon name={n.icon} size={22} /></span><span className="lbl">{n.label}</span>{n.badge && <Count n={unread} />}</NavLink>)}
        {role === 'ADMIN' && <button type="button" className={moreActive || more ? 'active' : ''} onClick={() => setMore(m => !m)} aria-expanded={more} aria-haspopup="dialog"><span className="ico"><Icon name="more" size={22} /></span><span className="lbl">Ko‘proq</span><Count n={moreBadge} /></button>}
      </nav>

      {more && <div className="sheet-overlay" onClick={() => setMore(false)}>
        <div className="sheet" role="dialog" aria-label="Qo‘shimcha bo‘limlar" onClick={e => e.stopPropagation()}>
          <div className="sheet-grip" />
          <div className="sheet-user"><div className="avatar">{(me!.first_name[0] ?? '') + (me!.last_name[0] ?? '')}</div><div><b>{me!.last_name} {me!.first_name}</b><div className="small muted">Administrator</div></div></div>
          <div className="sheet-grid">{rest.map(n => <NavLink key={n.to} to={n.to} className="tile"><span className="ico"><Icon name={n.icon} size={24} /></span><span>{n.label.replace('Bildirishnomalar', 'Xabarlar')}</span>{n.badge && <Count n={unread} />}</NavLink>)}</div>
          <div className="sheet-actions"><InstallButton className="btn secondary block" onDone={() => setMore(false)} /><button className="btn danger-ghost block" onClick={doLogout}><Icon name="logout" size={18} />Chiqish</button></div>
        </div>
      </div>}
    </div>
  )
}
export const AdminLayout = () => <Shell nav={ADMIN_NAV} role="ADMIN" />
export const TeacherLayout = () => <Shell nav={TEACHER_NAV} role="TEACHER" />
