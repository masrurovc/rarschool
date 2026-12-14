import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError } from '../api'
import { Badge, Btn, DebtText, Empty, ErrorBox, PayBadge, Spinner, useApi, useUi, errMsg } from '../ui'
import { fmtDateTime, todayTk } from '../format'
import { Icon } from '../icons'

type St = 'present' | 'late' | 'absent' | 'excused' | null
const LABEL: Record<string, string> = { present: 'Keldi', late: 'Kechikdi', absent: 'Kelmadi', excused: 'Sababli kelmadi' }

export default function AttendanceSheet({ groupId, date, isAdmin, onSaved }: { groupId: number; date: string; isAdmin: boolean; onSaved?: () => void }) {
  const { data, error, loading, reload } = useApi<any>(`/api/attendance/sheet?group_id=${groupId}&date=${date}`)
  const { toast, confirm } = useUi()
  const [marks, setMarks] = useState<Record<number, St>>({})
  const [busy, setBusy] = useState<null | 'save' | 'final'>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [extra, setExtra] = useState(false)
  const [menu, setMenu] = useState(false)

  const base: Record<number, St> = useMemo(() => Object.fromEntries((data?.students ?? []).map((s: any) => [s.id, s.status])), [data])
  useEffect(() => { setMarks(base); setOpen(null); setExtra(false) }, [base])
  const students: any[] = data?.students ?? []
  const changed = students.filter(s => (marks[s.id] ?? null) !== (base[s.id] ?? null))
  const dirty = changed.length > 0
  useEffect(() => { if (!dirty) return; const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }; window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f) }, [dirty])

  if (loading && !data) return <Spinner />
  if (error) return <ErrorBox error={error} retry={reload} />
  if (!data) return null

  const finalized = data.session?.status === 'finalized'
  const counts = { present: 0, late: 0, absent: 0, excused: 0, none: 0 }
  students.forEach(s => { const m = marks[s.id]; if (m) counts[m]++; else counts.none++ })
  const marked = students.length - counts.none
  const canWrite = data.can_edit && data.group.status !== 'archived' && (data.has_lesson || (isAdmin && extra)) && date <= todayTk()

  const toggle = (id: number) => setMarks(m => ({ ...m, [id]: m[id] === 'present' || m[id] === 'late' ? 'absent' : 'present' }))
  const set = (id: number, st: St) => setMarks(m => ({ ...m, [id]: m[id] === st ? (st === 'late' ? 'present' : 'absent') : st }))
  const all = (st: St) => { setMarks(Object.fromEntries(students.map(s => [s.id, st]))); setMenu(false) }
  const reset = () => { setMarks(base); setMenu(false); toast('O‘zgarishlar tozalandi') }

  const send = async (finalize: boolean, confirmUnmarked = false) => {
    setBusy(finalize ? 'final' : 'save')
    try {
      const records = (finalize ? students : changed).filter(s => finalize ? (marks[s.id] ?? null) !== (base[s.id] ?? null) : true).map(s => ({ student_id: s.id, status: marks[s.id] ?? null }))
      const r = await api.put('/api/attendance/sheet', { group_id: groupId, date, records, finalize, confirm_unmarked: confirmUnmarked, extra: isAdmin && extra })
      toast(finalize ? 'Davomat yakunlandi va adminga yuborildi' : 'Davomat saqlandi', 'success')
      await reload(); onSaved?.()
      return r
    } catch (e) {
      if (e instanceof ApiError && e.code === 'unmarked') {
        setBusy(null)
        if (await confirm({ title: 'Belgilanmagan o‘quvchilar bor', message: e.message, confirmText: 'Baribir yakunlash' })) return send(true, true)
        return
      }
      toast(errMsg(e), 'error')
    } finally { setBusy(null) }
  }
  const finalizeClick = async () => {
    if (await confirm({ title: finalized ? 'O‘zgarishlarni yakunlash' : 'Davomatni yakunlash', message: finalized ? 'O‘zgarishlar saqlanadi va audit logga yoziladi.' : 'Yakunlangandan so‘ng davomat adminga topshiriladi.', confirmText: 'Yakunlash' })) send(true)
  }
  const nameLink = (s: any) => <Link className="att-name" to={isAdmin ? `/admin/students/${s.id}` : `/teacher/students/${s.id}`} style={{ color: 'inherit' }}>{s.last_name} {s.first_name}</Link>

  return (
    <div className="card" style={{ overflow: 'hidden' }}>
      <div style={{ padding: '14px 16px' }} className="stack gap-sm">
        <div className="row between wrap">
          <div><b style={{ fontSize: 17 }}>{data.group.name}</b> <span className="muted small">• {data.group.subject_name}</span>
            <div className="muted small">{data.lesson_time ? `Dars vaqti: ${data.lesson_time.start}–${data.lesson_time.end}` : 'Bu sanada dars jadvalda yo‘q'}</div></div>
          {finalized ? <Badge kind="success" dot>Yakunlangan</Badge> : data.session ? <Badge kind="warning" dot>Qoralama</Badge> : <Badge dot>Boshlanmagan</Badge>}
        </div>
        {finalized && <div className="small muted">Topshirdi: <b>{data.session.submitted_by_name ?? '—'}</b> • {fmtDateTime(data.session.finalized_at)}</div>}
        {!data.has_lesson && (
          <div className="alert warn"><Icon name="alert" /><div>Tanlangan sanada ({date}) bu guruhda dars yo‘q.{isAdmin && <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={extra} onChange={e => setExtra(e.target.checked)} />Qo‘shimcha dars sifatida davomat olish</label>}</div></div>
        )}
        {!data.can_edit && <div className="alert info">Yakunlangan davomatni faqat administrator tuzata oladi.</div>}
        <div className="row between small"><span><b>{marked}</b> / {students.length} belgilangan</span>
          <span className="row" style={{ gap: 10 }}><span style={{ color: 'var(--success)' }}>● {counts.present} keldi</span><span style={{ color: 'var(--warning)' }}>● {counts.late}</span><span style={{ color: 'var(--danger)' }}>● {counts.absent}</span><span style={{ color: 'var(--info)' }}>● {counts.excused}</span></span></div>
        <div className="progress" aria-hidden><i style={{ width: students.length ? `${(marked / students.length) * 100}%` : '0%' }} /></div>
        {canWrite && students.length > 0 && (
          <div style={{ position: 'relative' }}>
            <Btn size="sm" variant="secondary" onClick={() => setMenu(m => !m)}><Icon name="more" size={18} />Barchasi uchun</Btn>
            {menu && <div className="card" style={{ position: 'absolute', zIndex: 10, top: 40, left: 0, padding: 6, minWidth: 220, boxShadow: 'var(--shadow-lg)' }}>
              <Btn variant="ghost" className="block" style={{ justifyContent: 'flex-start' }} onClick={() => all('present')}>✅ Barchasini keldi</Btn>
              <Btn variant="ghost" className="block" style={{ justifyContent: 'flex-start' }} onClick={() => all('absent')}>❌ Barchasini kelmadi</Btn>
              <Btn variant="ghost" className="block" style={{ justifyContent: 'flex-start' }} onClick={reset}>↺ O‘zgarishlarni tozalash</Btn>
            </div>}
          </div>
        )}
      </div>

      {students.length === 0 ? <Empty icon="users" title="Guruhda faol o‘quvchi yo‘q" hint="Avval guruhga o‘quvchi qo‘shing" /> : (
        <div className="att-list">
          {students.map(s => {
            const m = marks[s.id] ?? null, cls = m ?? 'unmarked'
            const on = m === 'present' || m === 'late'
            return (
              <div key={s.id} className={`att-row ${m ?? ''}`}>
                <button className={`switch ${cls}`} role="switch" aria-checked={on} aria-label={`${s.last_name} ${s.first_name}: ${m ? LABEL[m] : 'Belgilanmagan'}`} disabled={!canWrite} onClick={() => toggle(s.id)} />
                <div className="grow" onClick={() => canWrite && setOpen(open === s.id ? null : s.id)} style={{ cursor: canWrite ? 'pointer' : 'default' }}>
                  <div className="row between" style={{ gap: 6 }}>{nameLink(s)}<span className={`xs nowrap`} style={{ fontWeight: 700, color: m === 'present' ? 'var(--success)' : m === 'absent' ? 'var(--danger)' : m === 'late' ? 'var(--warning)' : m === 'excused' ? 'var(--info)' : 'var(--text-3)' }}>{m ? LABEL[m] : 'Belgilanmagan'}</span></div>
                  <div className="att-meta"><PayBadge status={s.pay_status} /><DebtText status={s.pay_status} debt={s.debt} /></div>
                  {open === s.id && canWrite && (
                    <div className="status-pills" onClick={e => e.stopPropagation()}>
                      <button className={`pill-btn late ${m === 'late' ? 'on' : ''}`} onClick={() => set(s.id, 'late')}>Kechikdi</button>
                      <button className={`pill-btn excused ${m === 'excused' ? 'on' : ''}`} onClick={() => set(s.id, 'excused')}>Sababli kelmadi</button>
                      {m && <button className="pill-btn" onClick={() => setMarks(x => ({ ...x, [s.id]: null }))}>Belgini olib tashlash</button>}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
          {(data.frozen_students ?? []).map((s: any) => (
            <div key={s.id} className="att-row frozen"><div className="switch" style={{ opacity: .4 }} /><div className="grow"><div className="att-name">{s.last_name} {s.first_name}</div><div className="att-meta"><PayBadge status="frozen" /><span className="xs muted">Muzlatilgan — davomatga kiritilmaydi</span></div></div></div>
          ))}
        </div>
      )}
      {canWrite && students.length > 0 && (
        <div className="att-bar">
          <Btn variant="secondary" className="grow" disabled={!dirty} loading={busy === 'save'} onClick={() => send(false)}>{dirty ? `Saqlash (${changed.length})` : 'Saqlangan'}</Btn>
          <Btn className="grow" variant="gold" loading={busy === 'final'} onClick={finalizeClick} disabled={!dirty && finalized}>{finalized ? 'O‘zgarishni yakunlash' : 'Yakunlash'}</Btn>
        </div>
      )}
    </div>
  )
}
