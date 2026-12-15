import { Suspense, useEffect, useRef, useState } from 'react'
import { ErrorBoundary } from '../ErrorBoundary'
import { NavLink, Outlet, Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { Icon } from '../icons'
import { Spinner, useUi } from '../ui'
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


type BItem = { key: string; to?: string; label: string; icon: string; end?: boolean; badge?: number; onPick?: () => void; active: boolean }
/** Pastki menyu: bosish ham, barmoq bilan surib o‘tish ham ishlaydi (iOS "liquid glass" kabi). */
function BottomNav({ items }: { items: BItem[] }) {
  const nav = useNavigate(); const ref = useRef<HTMLElement>(null)
  const [drag, setDrag] = useState<{ x: number; idx: number } | null>(null)
  const st = useRef({ id: -1, sx: 0, moved: false, last: -1 })
  const n = items.length
  const activeIdx = items.findIndex(i => i.active)
  const idxAt = (cx: number) => { const r = ref.current!.getBoundingClientRect(); const w = (r.width - 12) / n; return { w, left: r.left + 6, idx: Math.max(0, Math.min(n - 1, Math.floor((cx - r.left - 6) / w))) } }
  const down = (e: React.PointerEvent) => { st.current = { id: e.pointerId, sx: e.clientX, moved: false, last: idxAt(e.clientX).idx } }
  const move = (e: React.PointerEvent) => {
    const c = st.current; if (c.id !== e.pointerId) return
    if (!c.moved && Math.abs(e.clientX - c.sx) < 8) return
    if (!c.moved) { c.moved = true; try { ref.current!.setPointerCapture(e.pointerId) } catch { /* */ } }
    const { w, left, idx } = idxAt(e.clientX)
    const x = Math.max(0, Math.min((n - 1) * w, e.clientX - left - w / 2))
    if (idx !== c.last) { c.last = idx; navigator.vibrate?.(6) }
    setDrag({ x, idx })
  }
  const up = (e: React.PointerEvent) => {
    const c = st.current; if (c.id !== e.pointerId) return; c.id = -1
    if (!c.moved) return
    const { idx } = idxAt(e.clientX); setDrag(null)
    const it = items[idx]; if (it.onPick) it.onPick(); else if (it.to) nav(it.to)
    ref.current?.setAttribute('data-swallow', '1'); setTimeout(() => ref.current?.removeAttribute('data-swallow'), 60)
  }
  const cancel = () => { st.current.id = -1; setDrag(null) }
  const lensIdx = drag ? drag.idx : activeIdx
  const lens: React.CSSProperties = { ['--n' as any]: n, transform: drag ? `translate3d(${drag.x}px,0,0)` : `translate3d(${Math.max(activeIdx, 0) * 100}%,0,0)`, opacity: activeIdx < 0 && !drag ? 0 : 1 }
  const inner = (i: BItem, k: number) => <><span className="ico"><Icon name={i.icon} size={22} /></span><span className="lbl">{i.label}</span>{!!i.badge && <Count n={i.badge} />}</>
  return (
    <nav ref={ref} className={`bottom-nav${drag ? ' dragging' : ''}`} style={{ ['--n' as any]: n }} aria-label="Pastki menyu" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
      onClickCapture={e => { if (ref.current?.hasAttribute('data-swallow')) { e.preventDefault(); e.stopPropagation() } }}>
      <span className="nav-lens" style={lens} aria-hidden />
      {items.map((i, k) => {
        const on = k === lensIdx
        return i.to ? <NavLink key={i.key} to={i.to} end={i.end} className={on ? 'on' : ''} draggable={false}>{inner(i, k)}</NavLink>
          : <button key={i.key} type="button" className={on ? 'on' : ''} onClick={i.onPick} aria-haspopup="dialog">{inner(i, k)}</button>
      })}
    </nav>
  )
}

function Shell({ nav, role }: { nav: NavItem[]; role: 'ADMIN' | 'TEACHER' }) {
  const { me, logout, unread } = useAuth()
  const { confirm } = useUi()
  const loc = useLocation()
  const [more, setMore] = useState(false)
  const home = role === 'ADMIN' ? '/admin' : '/teacher'
  const bell = role === 'ADMIN' ? '/admin/notifications' : '/teacher/notifications'
  const doLogout = async () => { setMore(false); if (await confirm({ title: 'Tizimdan chiqish', message: 'Haqiqatan ham chiqmoqchimisiz?', confirmText: 'Chiqish' })) logout() }
  useEffect(() => { setMore(false); window.scrollTo(0, 0); document.querySelector('.app')?.scrollTo(0, 0) }, [loc.pathname])
  useEffect(() => { if (!more) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setMore(false); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [more])
  const bottom = role === 'ADMIN' ? nav.filter(n => ADMIN_BOTTOM.includes(n.to)) : nav
  const rest = nav.filter(n => !bottom.includes(n))
  const moreActive = role === 'ADMIN' && rest.some(n => loc.pathname.startsWith(n.to))
  const isOn = (n: NavItem) => n.end ? loc.pathname === n.to : loc.pathname === n.to || loc.pathname.startsWith(n.to + '/')
  const bottomActive = more ? null : bottom.filter(isOn).sort((a, b) => b.to.length - a.to.length)[0]?.to
  const prev = useRef(loc.pathname); const dir = useRef<'fwd' | 'back'>('fwd')
  if (prev.current !== loc.pathname) {
    const d1 = prev.current.split('/').length, d2 = loc.pathname.split('/').length
    const ix = (p: string) => nav.findIndex(n => p === n.to || p.startsWith(n.to + '/'))
    dir.current = d2 !== d1 ? (d2 > d1 ? 'fwd' : 'back') : (ix(loc.pathname) >= ix(prev.current) ? 'fwd' : 'back')
    prev.current = loc.pathname
  }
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
        <main className="content" id="main"><div key={loc.pathname} className={`page ${dir.current}`}><ErrorBoundary compact key={loc.pathname}><Suspense fallback={<Spinner />}><Outlet /></Suspense></ErrorBoundary></div></main>
      </div>

      <BottomNav items={[
        ...bottom.map(n => ({ key: n.to, to: n.to, label: n.label, icon: n.icon, end: n.end, badge: n.badge ? unread : 0, active: bottomActive === n.to })),
        ...(role === 'ADMIN' ? [{ key: 'more', label: 'Ko‘proq', icon: 'more', badge: moreBadge, onPick: () => setMore(m => !m), active: more || moreActive }] : [])
      ]} />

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
