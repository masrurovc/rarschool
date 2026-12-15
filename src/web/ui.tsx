import { createPortal } from 'react-dom'
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './icons'
import { ApiError, api, peek } from './api'
import { PAY_STATUS, GROUP_STATUS, STUDENT_STATUS } from '../shared/labels'
import { som } from './format'

// ── Hooklar ──
export function useApi<T = any>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(() => (url ? peek<T>(url) ?? null : null))
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(() => !!url && peek(url) === undefined)
  const seq = useRef(0), errRef = useRef<string | null>(null)
  const load = useCallback(async (silent = false) => {
    if (!url) return
    const my = ++seq.current
    const cached = peek<T>(url)
    if (!silent) { if (cached !== undefined) { setData(cached); setLoading(false) } else setLoading(true) }
    try { const d = await api.get<T>(url); if (my === seq.current) { setData(d); setError(null); errRef.current = null } }
    catch (e: any) { if (my === seq.current) { errRef.current = e.message || 'Xatolik'; setError(errRef.current) } }
    finally { if (my === seq.current) setLoading(false) }
  }, [url])
  useEffect(() => { load() }, [load, ...deps]) // eslint-disable-line
  // Aloqa tiklanganda yoki ilovaga qaytilganda xatolik bo‘lsa — avtomatik qayta yuklash
  useEffect(() => {
    const f = () => { if (errRef.current && !document.hidden) load() }
    window.addEventListener('online', f); document.addEventListener('visibilitychange', f)
    return () => { window.removeEventListener('online', f); document.removeEventListener('visibilitychange', f) }
  }, [load])
  return { data, error, loading, reload: () => load(true), setData }
}
export function useDebounced<T>(v: T, ms = 350) {
  const [d, setD] = useState(v)
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}
export function useIsMobile() {
  const [m, setM] = useState(() => window.matchMedia('(max-width: 900px)').matches)
  useEffect(() => { const q = window.matchMedia('(max-width: 900px)'); const f = () => setM(q.matches); q.addEventListener('change', f); return () => q.removeEventListener('change', f) }, [])
  return m
}

// ── Toast va tasdiqlash ──
interface Toast { id: number; msg: string; kind: 'info' | 'success' | 'error' }
interface Ctx { toast: (msg: string, kind?: Toast['kind']) => void; confirm: (o: { title: string; message?: ReactNode; confirmText?: string; danger?: boolean }) => Promise<boolean> }
const UiCtx = createContext<Ctx>(null as any)
export const useUi = () => useContext(UiCtx)

const TOAST_ICON = { success: 'check', error: 'alert', info: 'bell' } as const
const TOAST_TITLE = { success: 'Muvaffaqiyatli', error: 'Xatolik', info: 'Eslatma' } as const
/** Xabar kartasi: barmoq (yoki sichqoncha) bilan chetga/yuqoriga surib yo‘qotish mumkin. */
function ToastItem({ t, onDone }: { t: Toast; onDone: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const st = useRef({ x: 0, y: 0, dx: 0, dy: 0, on: false, t0: 0 })
  const [out, setOut] = useState(false)
  const dur = t.kind === 'error' ? 6500 : 4000
  const timer = useRef<number>()
  const kill = useCallback((dx = 0, dy = 0) => { clearTimeout(timer.current); const el = ref.current; if (el) { el.style.transition = 'transform .25s ease, opacity .25s'; el.style.transform = `translate3d(${dx}px,${dy}px,0)`; el.style.opacity = '0' } setOut(true); setTimeout(() => onDone(t.id), 240) }, [onDone, t.id])
  useEffect(() => { timer.current = window.setTimeout(() => kill(0, -30), dur); return () => clearTimeout(timer.current) }, [dur, kill])
  const down = (e: React.PointerEvent) => { st.current = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, on: true, t0: Date.now() }; clearTimeout(timer.current); ref.current!.style.transition = 'none'; ref.current!.setPointerCapture(e.pointerId); ref.current!.classList.add('held') }
  const move = (e: React.PointerEvent) => { const c = st.current; if (!c.on) return; c.dx = e.clientX - c.x; c.dy = Math.min(0, e.clientY - c.y); const f = 1 - Math.min(1, Math.hypot(c.dx, c.dy) / 260); ref.current!.style.transform = `translate3d(${c.dx}px,${c.dy}px,0) rotate(${c.dx / 40}deg)`; ref.current!.style.opacity = String(0.35 + 0.65 * f) }
  const up = () => { const c = st.current; if (!c.on) return; c.on = false; ref.current!.classList.remove('held'); const v = Math.hypot(c.dx, c.dy) / Math.max(1, Date.now() - c.t0)
    if (Math.abs(c.dx) > 70 || c.dy < -45 || v > .6 && Math.hypot(c.dx, c.dy) > 25) kill(c.dx > 0 ? 420 : c.dx < 0 ? -420 : 0, c.dy < -45 && Math.abs(c.dx) < 40 ? -120 : c.dy)
    else { const el = ref.current!; el.style.transition = 'transform .35s cubic-bezier(.34,1.56,.5,1), opacity .2s'; el.style.transform = ''; el.style.opacity = ''; timer.current = window.setTimeout(() => kill(0, -30), 2500) } }
  return (
    <div ref={ref} className={`toast ${t.kind}${out ? ' out' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} style={{ ['--dur' as any]: dur + 'ms' }}>
      <span className="t-ico"><Icon name={TOAST_ICON[t.kind]} size={18} /></span>
      <div className="t-body"><b>{TOAST_TITLE[t.kind]}</b><span>{t.msg}</span></div>
      <button type="button" className="t-x" aria-label="Yopish" onPointerDown={e => e.stopPropagation()} onClick={() => kill(0, -30)}><Icon name="x" size={16} /></button>
      <i className="t-bar" />
    </div>
  )
}
export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [dlg, setDlg] = useState<null | { title: string; message?: ReactNode; confirmText?: string; danger?: boolean; resolve: (v: boolean) => void }>(null)
  const toast = useCallback((msg: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random(); setToasts(t => [...t.slice(-3), { id, msg, kind }])
  }, [])
  const [online, setOnline] = useState(() => navigator.onLine !== false)
  useEffect(() => { const a = () => setOnline(true), b = () => setOnline(false); window.addEventListener('online', a); window.addEventListener('offline', b); return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b) } }, [])
  const drop = useCallback((id: number) => setToasts(t => t.filter(x => x.id !== id)), [])
  const confirm = useCallback((o: any) => new Promise<boolean>(resolve => setDlg({ ...o, resolve })), [])
  const value = useMemo(() => ({ toast, confirm }), [toast, confirm])
  return (
    <UiCtx.Provider value={value}>
      {children}
      {!online && <div className="net-banner" role="status"><Icon name="alert" size={16} />Internet yo‘q — ulanish tiklanganda avtomatik yangilanadi</div>}
      <div className="toasts" role="status" aria-live="polite">{toasts.map(t => <ToastItem key={t.id} t={t} onDone={drop} />)}</div>
      {dlg && (
        <Modal title={dlg.title} narrow onClose={() => { dlg.resolve(false); setDlg(null) }} footer={<>
          <Btn variant="secondary" onClick={() => { dlg.resolve(false); setDlg(null) }}>Bekor qilish</Btn>
          <Btn variant={dlg.danger ? 'danger' : 'primary'} onClick={() => { dlg.resolve(true); setDlg(null) }} autoFocus>{dlg.confirmText || 'Tasdiqlash'}</Btn>
        </>}>{dlg.message && <div className="muted">{dlg.message}</div>}</Modal>
      )}
    </UiCtx.Provider>
  )
}
export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : (e as any)?.message || 'Xatolik yuz berdi')

// ── Asosiy komponentlar ──
export function Btn({ variant = 'primary', size, loading, children, className = '', ...p }: { variant?: 'primary' | 'secondary' | 'gold' | 'ghost' | 'danger' | 'danger-ghost'; size?: 'sm' | 'lg'; loading?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} disabled={p.disabled || loading} className={`btn ${variant === 'primary' ? '' : variant} ${size || ''} ${className}`}>{loading && <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />}{children}</button>
}
export function Modal({ title, children, footer, onClose, wide, narrow }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean; narrow?: boolean }) {
  useEffect(() => { const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', f); const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.removeEventListener('keydown', f); document.body.style.overflow = o } }, [onClose])
  return createPortal(
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''} ${narrow ? 'narrow' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Yopish"><Icon name="x" /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>, document.body
  )
}
export function Field({ label, error, hint, children, full }: { label?: string; error?: string | null; hint?: string; children: ReactNode; full?: boolean }) {
  return <div className={`field ${full ? 'full' : ''}`}>{label && <label>{label}</label>}{children}{error ? <span className="err-text">{error}</span> : hint ? <span className="hint">{hint}</span> : null}</div>
}
export const Spinner = () => <div className="loading-box"><span className="spinner" /></div>
export const Empty = ({ icon = 'archive', title, hint, action }: { icon?: string; title: string; hint?: string; action?: ReactNode }) => <div className="empty"><div className="ico"><Icon name={icon} size={30} /></div><b>{title}</b>{hint && <div className="small" style={{ marginTop: 4 }}>{hint}</div>}{action && <div style={{ marginTop: 14 }}>{action}</div>}</div>
export const ErrorBox = ({ error, retry }: { error: string; retry?: () => void }) => <div className="alert error" style={{ margin: 16 }}><Icon name="alert" /><div className="grow">{error}</div>{retry && <Btn size="sm" variant="secondary" onClick={retry}>Qayta urinish</Btn>}</div>
export function Badge({ kind = '', children, dot }: { kind?: string; children: ReactNode; dot?: boolean }) { return <span className={`badge ${kind} ${dot ? 'dot' : ''}`}>{children}</span> }

export function PayBadge({ status }: { status: string }) {
  const kind = status === 'paid' ? 'success' : status === 'unpaid' ? 'danger' : status === 'partial' ? 'warning' : status === 'frozen' ? 'frozen' : ''
  return <Badge kind={kind} dot>{PAY_STATUS[status] || status}</Badge>
}
export function DebtText({ status, debt }: { status: string; debt: number }) {
  if (status === 'frozen') return <span className="debt ok">Qarz: {som(debt)}</span>
  return <span className={`debt ${debt === 0 ? 'ok' : status === 'unpaid' ? 'danger' : 'warning'}`}>Qarz: {som(debt)}</span>
}
export const GroupStatusBadge = ({ status }: { status: string }) => <Badge kind={status === 'active' ? 'success' : status === 'full' ? 'info' : status === 'frozen' ? 'frozen' : status === 'completed' ? 'gold' : ''}>{GROUP_STATUS[status] || status}</Badge>
export const StudentStatusBadge = ({ status }: { status: string }) => <Badge kind={status === 'active' ? 'success' : status === 'unassigned' ? 'warning' : status === 'completed' ? 'gold' : 'frozen'}>{STUDENT_STATUS[status] || status}</Badge>

export function Pager({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit))
  if (total <= limit) return total ? <div className="pager"><span>Jami: {total}</span></div> : null
  return (
    <div className="pager">
      <span>{(page - 1) * limit + 1}–{Math.min(page * limit, total)} / {total}</span>
      <div className="row"><Btn size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Oldingi</Btn><span className="nowrap">{page} / {pages}</span><Btn size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Keyingi ›</Btn></div>
    </div>
  )
}

export interface Column<T> { key: string; header: string; render: (row: T) => ReactNode; num?: boolean; hideMobile?: boolean }
/** Desktopda jadval, mobilda kartochkalar ro‘yxati. */
export function DataTable<T>({ rows, columns, rowKey, onRow, card, empty }: { rows: T[]; columns: Column<T>[]; rowKey: (r: T) => string | number; onRow?: (r: T) => void; card?: (r: T) => ReactNode; empty?: ReactNode }) {
  const mobile = useIsMobile()
  if (!rows.length) return <>{typeof empty === 'string' ? <Empty title={empty} hint="Filtrlarni o‘zgartirib ko‘ring" /> : empty ?? <Empty title="Ma‘lumot topilmadi" hint="Filtrlarni o‘zgartirib ko‘ring" />}</>
  const auto = (r: T) => { const [first, ...rest] = columns; return <><div className="row between" style={{ gap: 8 }}><b>{first.render(r)}</b></div>{rest.map(c => { const v = c.render(r); return <div key={c.key} className="row between small" style={{ gap: 8 }}>{c.header ? <span className="muted">{c.header}</span> : null}<span style={{ textAlign: 'right' }}>{v}</span></div> })}</> }
  if (mobile) return <div className="cards-list">{rows.map(r => <div key={rowKey(r)} className="list-card" onClick={() => onRow?.(r)} style={onRow ? { cursor: 'pointer' } : undefined}>{card ? card(r) : auto(r)}</div>)}</div>
  return (
    <div className="table-wrap"><table className="table"><thead><tr>{columns.filter(c => !(mobile && c.hideMobile)).map(c => <th key={c.key} className={c.num ? 'num' : ''}>{c.header}</th>)}</tr></thead>
      <tbody>{rows.map(r => <tr key={rowKey(r)} className={onRow ? 'click' : ''} onClick={() => onRow?.(r)}>{columns.filter(c => !(mobile && c.hideMobile)).map(c => <td key={c.key} className={c.num ? 'num' : ''}>{c.render(r)}</td>)}</tr>)}</tbody></table></div>
  )
}

export function PasswordInput({ value, onChange, autoComplete = 'current-password', placeholder, id }: { value: string; onChange: (v: string) => void; autoComplete?: string; placeholder?: string; id?: string }) {
  const [show, setShow] = useState(false)
  return <div className="input-wrap"><input id={id} className="input" type={show ? 'text' : 'password'} value={value} onChange={e => onChange(e.target.value)} autoComplete={autoComplete} placeholder={placeholder} style={{ paddingRight: 46 }} /><button type="button" className="icon-btn" onClick={() => setShow(s => !s)} aria-label={show ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}><Icon name={show ? 'eyeoff' : 'eye'} /></button></div>
}
export function PhoneInput({ value, onChange, placeholder = '+998 90 123 45 67' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <input className="input" type="tel" inputMode="tel" autoComplete="off" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} />
}
export function MoneyInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const shown = value ? value.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : ''
  return <input className="input" inputMode="numeric" autoComplete="off" value={shown} placeholder={placeholder ?? '0'} onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, 11))} />
}
export function TagInput({ value, onChange, placeholder, suggestions }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; suggestions?: string[] }) {
  const [t, setT] = useState('')
  const add = (s: string) => { s = s.trim().replace(/\s+/g, ' '); if (s && !value.some(v => v.toLowerCase() === s.toLowerCase())) onChange([...value, s]); setT('') }
  return (
    <div>
      <div className="tag-input">
        {value.map(v => <span key={v} className="tag">{v}<button type="button" onClick={() => onChange(value.filter(x => x !== v))} aria-label={`${v} ni olib tashlash`}>×</button></span>)}
        <input value={t} placeholder={value.length ? '' : placeholder} onChange={e => setT(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(t) } else if (e.key === 'Backspace' && !t && value.length) onChange(value.slice(0, -1)) }} onBlur={() => add(t)} list="tag-suggest" />
      </div>
      {suggestions && <datalist id="tag-suggest">{suggestions.map(s => <option key={s} value={s} />)}</datalist>}
    </div>
  )
}
export function DayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const names = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya']
  return <div className="chips">{names.map((n, i) => { const d = i + 1, on = value.includes(d); return <button key={d} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange(on ? value.filter(x => x !== d) : [...value, d].sort())}>{n}</button> })}</div>
}
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string }[]; value: T; onChange: (k: T) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(t => <button key={t.key} role="tab" aria-selected={value === t.key} className={`tab ${value === t.key ? 'on' : ''}`} onClick={() => onChange(t.key)}>{t.label}</button>)}</div>
}
export function Stat({ label, value, sub, accent, danger, icon }: { icon?: string; label: string; value: ReactNode; sub?: ReactNode; accent?: boolean; danger?: boolean }) {
  return <div className={`card stat ${accent ? 'accent' : ''} ${danger ? 'danger' : ''}`}>{icon && <span className="stat-ico"><Icon name={icon} size={18} /></span>}<div className="label">{label}</div><div className="value">{value}</div>{sub && <div className="sub">{sub}</div>}</div>
}
export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{actions && <div className="row wrap">{actions}</div>}</div>
}

/** Forma yuborish uchun: yuklanish va xatolikni boshqaradi. */
export function useSubmit() {
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null)
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError(null)
    try { return await fn() } catch (e) { setError(errMsg(e)); return undefined } finally { setBusy(false) }
  }
  return { busy, error, setError, run }
}
