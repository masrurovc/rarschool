import { useEffect, useRef, useState } from 'react'
import { api, qs } from '../api'
import { Btn, DebtText, Field, Modal, MoneyInput, useApi, useDebounced, useSubmit, useUi } from '../ui'
import { fmtPeriod, fullName, som, todayTk, uuid } from '../format'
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

const nextPeriod = (p: string, n = 1) => { const t = Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }

/** To‘lovning oylar bo‘yicha taqsimoti (eng eski qarzdan boshlab) va oldindan to‘lov. */
function planFor(rows: any[], amount: number, credit: number, price: number, cur: string) {
  let remain = amount
  const lines = rows.map(r => { const take = Math.min(r.debt, Math.max(0, remain)); remain -= take; return { period: r.period, debt: r.debt, take, full: take >= r.debt } })
  const adv = remain + credit, ahead: { period: string; take: number; full: boolean }[] = []
  if (remain > 0 || credit > 0) {
    let left = adv
    for (let i = 1; left > 0 && i <= 24; i++) { const take = price > 0 ? Math.min(price, left) : left; ahead.push({ period: nextPeriod(cur, i), take, full: price > 0 && take >= price }); left -= take; if (price <= 0) break }
  }
  return { lines, ahead, advance: remain }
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
  const grp = groups.find(g => String(g.group_id) === f.group_id)
  const price: number = grp?.monthly_price ?? 0
  const cur = todayTk().slice(0, 7)
  const rows = (prof.data?.obligations ?? []).filter((o: any) => String(o.group_id) === f.group_id && o.debt > 0).sort((a: any, b: any) => a.period.localeCompare(b.period))
  const totalDebt: number = rows.reduce((s: number, r: any) => s + r.debt, 0)
  const credit: number = bal?.credit ?? 0
  const amount = Number(f.amount) || 0
  const plan = planFor(rows, amount, credit, price, cur)
  const chips: { label: string; value: number }[] = []
  let acc = 0
  rows.forEach((r: any, i: number) => { acc += r.debt; if (i < 6) chips.push({ label: i === 0 ? `${fmtPeriod(r.period)} oyi` : `${i + 1} oy`, value: acc }) })
  if (price > 0) for (let k = 1; k <= 3; k++) { const v = totalDebt + k * price - credit; if (v > 0) chips.push({ label: rows.length ? `Qarz + ${k} oy oldindan` : `${k} oy oldindan`, value: v }) }
  const uniq = chips.filter((c, i, a) => a.findIndex(x => x.value === c.value) === i)
  const submit = async () => {
    if (!student) return setError('O‘quvchini tanlang')
    if (!f.group_id) return setError('Guruhni tanlang')
    if (!f.amount || Number(f.amount) <= 0) return setError('Summani kiriting')
    const r = await run(() => api.post('/api/payments', { student_id: student.id, group_id: Number(f.group_id), amount: Number(f.amount), paid_at: f.paid_at, method: f.method, receipt_no: f.receipt_no || null, note: f.note || null, idempotency_key: key.current }))
    if (r) {
      const closed = plan.lines.filter(l => l.full).map(l => fmtPeriod(l.period)), part = plan.lines.find(l => l.take > 0 && !l.full)
      const msg = r.duplicate ? 'Bu to‘lov allaqachon qabul qilingan' : `To‘lov qabul qilindi${closed.length ? ' — yopildi: ' + closed.join(', ') : ''}${part ? ' • ' + fmtPeriod(part.period) + ' qisman' : ''}${plan.advance > 0 ? ' • oldindan: ' + som(plan.advance) : ''}`
      toast(msg, 'success'); onSaved()
    }
  }
  return (
    <Modal title="To‘lov qabul qilish" onClose={onClose} footer={<><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn loading={busy} onClick={submit}>To‘lovni saqlash</Btn></>}>
      <div className="form-grid">
        {error && <div className="alert error full" role="alert">{error}</div>}
        <Field label="O‘quvchi" full>{student ? <div className="row between"><b>{fullName(student)}</b>{!st0 && <Btn size="sm" variant="ghost" onClick={() => { setStudent(null); set('group_id', '') }}>O‘zgartirish</Btn>}</div> : <StudentPicker onPick={setStudent} />}</Field>
        {student && <>
          <Field label="Guruh" full><select className="select" value={f.group_id} onChange={e => { set('group_id', e.target.value); set('amount', '') }}>{groups.map(g => <option key={g.group_id} value={g.group_id}>{g.group_name}{g.left_at ? ' (chiqqan)' : ''}</option>)}</select></Field>
          {bal && <div className="full pay-sum">
            <div><span>Jami qarz</span><b className={totalDebt > 0 ? 'bad' : 'ok'}>{som(totalDebt)}</b></div>
            <div><span>Qarzdor oylar</span><b>{rows.length}</b></div>
            <div><span>Oylik narx</span><b>{som(price)}</b></div>
            {credit > 0 && <div><span>Oldindan to‘langan</span><b className="ok">{som(credit)}</b></div>}
          </div>}
          {rows.length > 0 && <div className="full pay-months">
            <div className="pm-title">Qarz bo‘lgan oylar (eng eskisidan yopiladi)</div>
            {rows.map((r: any) => <div key={r.group_id + r.period} className="pm-row"><span>{fmtPeriod(r.period)}{r.manual ? <i className="badge-manual">qo‘lda</i> : null}</span><b>{som(r.debt)}</b></div>)}
          </div>}
          {uniq.length > 0 && <div className="full"><div className="pm-title">Tezkor tanlash</div><div className="chips">{uniq.map(c => <button key={c.label + c.value} type="button" className={`chip ${amount === c.value ? 'on' : ''}`} onClick={() => set('amount', String(c.value))}>{c.label} · {som(c.value)}</button>)}</div></div>}
          <Field label="Summa (so‘m)" full hint="Istalgan summa: u qarzni eng eski oydan boshlab yopadi, ortig‘i keyingi oylar uchun oldindan hisoblanadi"><MoneyInput value={f.amount} onChange={v => set('amount', v)} /></Field>
          {amount > 0 && <div className="full pay-plan">
            <div className="pm-title">To‘lov shunday taqsimlanadi</div>
            {plan.lines.filter(l => l.take > 0).map(l => <div key={l.period} className="pm-row"><span>{fmtPeriod(l.period)}</span><b className={l.full ? 'ok' : 'warn'}>{l.full ? 'to‘liq yopiladi' : `qisman ${som(l.take)} / ${som(l.debt)}`}</b></div>)}
            {plan.lines.filter(l => l.take === 0).length > 0 && <div className="pm-row dim"><span>{plan.lines.filter(l => l.take === 0).map(l => fmtPeriod(l.period)).join(', ')}</span><b>qarz qoladi</b></div>}
            {plan.ahead.map(l => <div key={l.period} className="pm-row"><span>{fmtPeriod(l.period)} <i className="badge-manual">oldindan</i></span><b className={l.full ? 'ok' : 'warn'}>{l.full ? 'to‘liq' : `qisman ${som(l.take)}`}</b></div>)}
            {totalDebt - Math.min(amount, totalDebt) > 0 && <div className="pm-total">Qolgan qarz: <b>{som(totalDebt - Math.min(amount, totalDebt))}</b></div>}
          </div>}
          <Field label="To‘lov sanasi"><input type="date" className="input" max={todayTk()} value={f.paid_at} onChange={e => set('paid_at', e.target.value)} /></Field>
          <Field label="To‘lov usuli" full><div className="chips">{Object.entries(METHODS).map(([k, v]) => <button key={k} type="button" className={`chip ${f.method === k ? 'on' : ''}`} onClick={() => set('method', k)}>{v}</button>)}</div></Field>
          <Field label="Chek / kvitansiya raqami" hint="Bo‘sh qolsa avtomatik beriladi"><input className="input" value={f.receipt_no} onChange={e => set('receipt_no', e.target.value)} maxLength={60} /></Field>
          <Field label="Izoh"><input className="input" value={f.note} onChange={e => set('note', e.target.value)} maxLength={300} /></Field>
        </>}
      </div>
    </Modal>
  )
}
