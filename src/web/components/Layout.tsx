import { NavLink, Outlet, Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'
import { Icon } from '../icons'
import { Btn, useUi } from '../ui'
import { fmtDate, todayTk } from '../format'
import { WEEKDAYS_LONG } from '../../shared/labels'

const ADMIN_NAV = [
  { to: '/admin', label: 'Bosh sahifa', icon: 'home', end: true }, { to: '/admin/teachers', label: 'O‘qituvchilar', icon: 'user' },
  { to: '/admin/groups', label: 'Guruhlar', icon: 'groups' }, { to: '/admin/students', label: 'O‘quvchilar', icon: 'users' },
  { to: '/admin/attendance', label: 'Davomat', icon: 'checksq' }, { to: '/admin/payments', label: 'To‘lovlar', icon: 'wallet' },
  { to: '/admin/cash', label: 'Kassa', icon: 'cash' }, { to: '/admin/reports', label: 'Hisobotlar', icon: 'chart' },
  { to: '/admin/import', label: 'Import', icon: 'upload' }, { to: '/admin/notifications', label: 'Bildirishnomalar', icon: 'bell', badge: true }, { to: '/admin/settings', label: 'Sozlamalar', icon: 'settings' }
]
const TEACHER_NAV = [
  { to: '/teacher', label: 'Bosh sahifa', icon: 'home', end: true }, { to: '/teacher/attendance', label: 'Davomat', icon: 'checksq' },
  { to: '/teacher/groups', label: 'Guruhlar', icon: 'groups' }, { to: '/teacher/notifications', label: 'Xabarlar', icon: 'bell', badge: true },
  { to: '/teacher/profile', label: 'Profil', icon: 'user' }
]

function Brand() { return <div className="brand"><img src="/logo.png" alt="Rar Med School" /><div><b>RAR</b><span>Med School</span></div></div> }

function Shell({ nav, role }: { nav: typeof ADMIN_NAV; role: string }) {
  const { me, logout, unread } = useAuth()
  const { confirm } = useUi()
  const loc = useLocation()
  const bell = role === 'ADMIN' ? '/admin/notifications' : '/teacher/notifications'
  const doLogout = async () => { if (await confirm({ title: 'Tizimdan chiqish', message: 'Haqiqatan ham chiqmoqchimisiz?', confirmText: 'Chiqish' })) logout() }
  const active = nav.find(n => n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to))
  return (
    <div className="app">
      <aside className="sidebar">
        <Brand />
        <nav className="nav" aria-label="Asosiy menyu">
          {nav.map(n => <NavLink key={n.to} to={n.to} end={n.end}><Icon name={n.icon} />{n.label}{n.badge && unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}</NavLink>)}
          {role === 'TEACHER' && <NavLink to="/teacher/history"><Icon name="clock" />Davomat tarixi</NavLink>}
        </nav>
        <div className="foot"><b>{me!.last_name} {me!.first_name}</b><span className="small">{role === 'ADMIN' ? 'Administrator' : 'O‘qituvchi'}</span><div style={{ marginTop: 10 }}><Btn variant="ghost" size="sm" onClick={doLogout} style={{ color: '#d9cfe8', paddingLeft: 0 }}><Icon name="logout" size={18} />Chiqish</Btn></div></div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="muted small">{WEEKDAYS_LONG[new Date(todayTk() + 'T00:00:00Z').getUTCDay() || 7]}, {fmtDate(todayTk())}</div>
          <div className="row"><Link to={bell} className="icon-btn" aria-label="Bildirishnomalar"><Icon name="bell" />{unread > 0 && <span className="bell-dot">{unread > 99 ? '99+' : unread}</span>}</Link></div>
        </header>
        <header className="mobile-top"><Brand /><div className="row" style={{ gap: 2 }}><Link to={bell} className="icon-btn" aria-label="Bildirishnomalar"><Icon name="bell" />{unread > 0 && <span className="bell-dot">{unread > 99 ? '99+' : unread}</span>}</Link><button className="icon-btn" onClick={doLogout} aria-label="Chiqish"><Icon name="logout" /></button></div></header>
        <main className="content" id="main"><Outlet /></main>
      </div>
      {role === 'TEACHER' && (
        <nav className="bottom-nav" aria-label="Pastki menyu">
          {nav.map(n => <NavLink key={n.to} to={n.to} end={n.end}><Icon name={n.icon} size={24} />{n.label}{n.badge && unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}</NavLink>)}
        </nav>
      )}
      {role === 'ADMIN' && (
        <nav className="bottom-nav" aria-label="Pastki menyu">
          {[nav[0], nav[2], nav[3], nav[5], nav[8]].map(n => <NavLink key={n.to} to={n.to} end={n.end}><Icon name={n.icon} size={24} />{n.label.replace('Bildirishnomalar', 'Xabarlar')}{n.badge && unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}</NavLink>)}
        </nav>
      )}
      <span hidden>{active?.label}</span>
    </div>
  )
}
export const AdminLayout = () => <Shell nav={ADMIN_NAV} role="ADMIN" />
export const TeacherLayout = () => <Shell nav={TEACHER_NAV} role="TEACHER" />
