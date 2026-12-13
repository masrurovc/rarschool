import { useEffect, useRef, useState } from 'react'
import { api, qs } from '../api'
import { Btn, DebtText, Field, Modal, MoneyInput, useApi, useDebounced, useSubmit, useUi } from '../ui'
import { fullName, som, todayTk, uuid } from '../format'
import { METHODS } from '../../shared/labels'

export function StudentPicker({ onPick, placeholder = 'Ism, familiya yoki telefon…', extra }: { onPick: (s: any) => void; placeholder?: string; extra?: Record<string, string> }) {
  const [q, setQ] = useState(''); const dq = useDebounced(q, 300)
  const { data, loading } = useApi<any>(dq.trim().length >= 2 ? `/api/students${qs({ q: dq.trim(), limit: 8, ...extra })}` : null, [dq])
  return (
    <div>
      <input className="input" value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} autoFocus />
      {dq.trim().length >= 2 && (
        <div className="card" style={{ marginTop: 8, maxHeight: 260, overflowY: 'auto' }}>
          {loading && <div className="loading-box" style={{ padding: 16 }}><span className="spinner" /></div>}
          {!loading && data?.items?.length === 0 && <div className="empty small">O‘quvchi topilmadi</div>}
          {data?.items?.map((s: any) => <div key={s.id} className="list-card" style={{ cursor: 'pointer' }} onClick={() => onPick(s)}><b>{fullName(s)}</b><span className="muted small">{s.groups.map((g: any) => g.name).join(', ') || 'Guruhsiz'}</span></div>)}
        </div>
      )}
    </div>
  )
}

export function PaymentFormModal({ student: st0, groupId, onClose, onSaved }: { student?: any; groupId?: number; onClose: () => void; onSaved: () => void }) {
  const { toast } = useUi()
  const key = useRef(uuid())
  const [student, setStudent] = useState<any>(st0 ?? null)
  const prof = useApi<any>(student ? `/api/students/${student.id}` : null, [student?.id])
  const { busy, error, run, setError } = useSubmit()
  const [f, setF] = useState({ group_id: groupId ? String(groupId) : '', amount: '', paid_at: todayTk(), method: 'cash', receipt_no: '', note: '' })
  const set = (k: string, v: string) => setF(x => ({ ...x, [k]: v }))
  const groups: any[] = (prof.data?.memberships ?? []).filter((m: any, i: number, a: any[]) => a.findIndex(x => x.group_id === m.group_id) === i)
  useEffect(() => { if (groups.length && !f.group_id) set('group_id', String(groups.find(g => !g.left_at)?.group_id ?? groups[0].group_id)) }, [prof.data]) // eslint-disable-line
  const bal = (prof.data?.balances ?? []).find((b: any) => String(b.group_id) === f.group_id)
  const submit = async () => {
    if (!student) return setError('O‘quvchini tanlang')
    if (!f.group_id) return setError('Guruhni tanlang')
    if (!f.amount || Number(f.amount) <= 0) return setError('Summani kiriting')
    const r = await run(() => api.post('/api/payments', { student_id: student.id, group_id: Number(f.group_id), amount: Number(f.amount), paid_at: f.paid_at, method: f.method, receipt_no: f.receipt_no || null, note: f.note || null, idempotency_key: key.current }))
    if (r) { toast(r.duplicate ? 'Bu to‘lov allaqachon qabul qilingan' : 'To‘lov qabul qilindi', 'success'); onSaved() }
  }
  return (
    <Modal title="To‘lov qabul qilish" onClose={onClose} footer={<><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn loading={busy} onClick={submit}>To‘lovni saqlash</Btn></>}>
      <div className="form-grid">
        {error && <div className="alert error full" role="alert">{error}</div>}
        <Field label="O‘quvchi" full>{student ? <div className="row between"><b>{fullName(student)}</b>{!st0 && <Btn size="sm" variant="ghost" onClick={() => { setStudent(null); set('group_id', '') }}>O‘zgartirish</Btn>}</div> : <StudentPicker onPick={setStudent} />}</Field>
        {student && <>
          <Field label="Guruh" full><select className="select" value={f.group_id} onChange={e => set('group_id', e.target.value)}>{groups.map(g => <option key={g.group_id} value={g.group_id}>{g.group_name}{g.left_at ? ' (chiqqan)' : ''}</option>)}</select></Field>
          {bal && <div className="full alert info" style={{ alignItems: 'center' }}><div className="grow">Majburiyat: <b>{som(bal.obligations)}</b> • To‘langan: <b>{som(bal.paid)}</b> • Qarz: <b>{som(bal.debt)}</b></div>{bal.debt > 0 && <Btn size="sm" variant="secondary" onClick={() => set('amount', String(bal.debt))}>Qarzni kiritish</Btn>}</div>}
          <Field label="Summa (so‘m)"><MoneyInput value={f.amount} onChange={v => set('amount', v)} /></Field>
          <Field label="To‘lov sanasi"><input type="date" className="input" max={todayTk()} value={f.paid_at} onChange={e => set('paid_at', e.target.value)} /></Field>
          <Field label="To‘lov usuli" full><div className="chips">{Object.entries(METHODS).map(([k, v]) => <button key={k} type="button" className={`chip ${f.method === k ? 'on' : ''}`} onClick={() => set('method', k)}>{v}</button>)}</div></Field>
          <Field label="Chek / kvitansiya raqami" hint="Bo‘sh qolsa avtomatik beriladi"><input className="input" value={f.receipt_no} onChange={e => set('receipt_no', e.target.value)} maxLength={60} /></Field>
          <Field label="Izoh"><input className="input" value={f.note} onChange={e => set('note', e.target.value)} maxLength={300} /></Field>
        </>}
      </div>
    </Modal>
  )
}
