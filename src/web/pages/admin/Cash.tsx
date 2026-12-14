import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, qs } from '../../api'
import { Badge, Btn, ErrorBox, Field, Modal, MoneyInput, Pager, PageHead, Spinner, Stat, Tabs, useApi, useSubmit, useUi } from '../../ui'
import { fmtDate, fmtDateTime, som, todayTk } from '../../format'
import { Icon } from '../../icons'
import { EXPENSE_CATEGORIES, METHODS } from '../../../shared/labels'

function Shift() {
  const { toast } = useUi()
  const cur = useApi<any>('/api/cash/current'), shifts = useApi<any>('/api/cash/shifts?limit=10')
  const [modal, setModal] = useState<null | 'open' | 'close'>(null), [amt, setAmt] = useState(''), [note, setNote] = useState('')
  const { busy, error, run, setError } = useSubmit()
  if (cur.loading && !cur.data) return <Spinner />
  if (cur.error || !cur.data) return <ErrorBox error={cur.error || 'Xatolik'} retry={cur.reload} />
  const { shift, totals } = cur.data
  const reloadAll = () => { cur.reload(); shifts.reload() }
  return <div className="stack">
    <div className="card card-pad stack"><div className="row between wrap"><h3>{cur.data.register.name}</h3>{shift ? <Badge kind="success" dot>Ochiq</Badge> : <Badge dot>Yopiq</Badge>}</div>
      {shift ? <>
        <div className="muted small">Ochgan: {shift.last_name} {shift.first_name} • {fmtDateTime(shift.opened_at)}</div>
        <div className="grid c4 stack-m"><Stat label="Boshlang‘ich qoldiq" value={som(shift.opening_balance)} /><Stat label="Naqd tushum" value={som(totals.cash_in)} accent /><Stat label="Naqd chiqim" value={som(totals.cash_refunds + totals.cash_expenses)} /><Stat label="Kutilgan qoldiq" value={som(totals.expected_balance)} accent /></div>
        <div className="muted small">Click: {som(totals.click_in)} • Bank: {som(totals.bank_in)} (kassa qoldig‘iga kirmaydi)</div>
        <div><Btn variant="danger" onClick={() => { setModal('close'); setAmt(''); setNote(''); setError(null) }}>Kassani yopish</Btn></div></> :
        <><div className="muted">Kassa yopiq. Naqd to‘lovlarni qabul qilishdan oldin kassani oching.{cur.data.last_closed && <> Oxirgi yopilish: {fmtDateTime(cur.data.last_closed.closed_at)}, qoldiq {som(cur.data.last_closed.actual_balance)}.</>}</div>
          <div><Btn onClick={() => { setModal('open'); setAmt(cur.data.last_closed ? String(cur.data.last_closed.actual_balance) : '0'); setError(null) }}>Kassani ochish</Btn></div></>}</div>
    <div className="card"><div className="card-head"><h3>Kassa smenalari</h3></div>
      {(shifts.data?.items ?? []).length === 0 ? <div className="card-body muted">Hali smena yo‘q</div> : <div className="table-wrap"><table className="table"><thead><tr><th>Ochilgan</th><th>Yopilgan</th><th className="num">Boshlang‘ich</th><th className="num">Kutilgan</th><th className="num">Haqiqiy</th><th className="num">Farq</th></tr></thead><tbody>{shifts.data.items.map((s: any) => <tr key={s.id}><td>{fmtDateTime(s.opened_at)}</td><td>{s.status === 'open' ? <Badge kind="success">Ochiq</Badge> : fmtDateTime(s.closed_at)}</td><td className="num">{som(s.opening_balance)}</td><td className="num">{s.status === 'open' ? '—' : som(s.expected_balance)}</td><td className="num">{s.status === 'open' ? '—' : som(s.actual_balance)}</td><td className="num" style={{ color: s.difference ? 'var(--danger)' : undefined, fontWeight: 700 }}>{s.status === 'open' ? '—' : som(s.difference)}</td></tr>)}</tbody></table></div>}</div>
    {modal && <Modal title={modal === 'open' ? 'Kassani ochish' : 'Kassani yopish'} onClose={() => setModal(null)} footer={<><Btn variant="secondary" onClick={() => setModal(null)}>Bekor qilish</Btn><Btn loading={busy} onClick={() => run(async () => { if (modal === 'open') await api.post('/api/cash/open', { opening_balance: Number(amt) }); else { const r = await api.post('/api/cash/close', { actual_balance: Number(amt), note: note || undefined }); toast(r.difference === 0 ? 'Kassa yopildi — farq yo‘q' : `Kassa yopildi. Farq: ${som(r.difference)}`, r.difference === 0 ? 'success' : 'info') } setModal(null); reloadAll() })}>Tasdiqlash</Btn></>}>
      <div className="stack">{error && <div className="alert error">{error}</div>}
        {modal === 'close' && <div className="alert info">Tizim bo‘yicha kutilgan qoldiq: <b>{som(totals.expected_balance)}</b></div>}
        <Field label={modal === 'open' ? 'Boshlang‘ich qoldiq (so‘m)' : 'Kassadagi haqiqiy naqd pul (so‘m)'}><MoneyInput value={amt} onChange={setAmt} /></Field>
        {modal === 'close' && <Field label="Izoh"><input className="input" value={note} onChange={e => setNote(e.target.value)} maxLength={300} /></Field>}</div></Modal>}
  </div>
}

function Daily() {
  const [date, setDate] = useState(todayTk())
  const { data, loading, error, reload } = useApi<any>(`/api/cash/daily${qs({ date })}`)
  return <div className="stack"><div className="card card-pad"><Field label="Sana"><input type="date" className="input" value={date} onChange={e => setDate(e.target.value || todayTk())} /></Field></div>
    {loading && !data ? <Spinner /> : error || !data ? <ErrorBox error={error || 'Xatolik'} retry={reload} /> : <>
      <div className="grid c4 stack-m"><Stat label="Naqd" value={som(data.income.cash - data.refunds.cash)} /><Stat label="Click" value={som(data.income.click - data.refunds.click)} /><Stat label="Bank" value={som(data.income.bank - data.refunds.bank)} /><Stat label="Jami tushum" value={som(data.income_total)} accent /></div>
      <div className="grid c2 stack-m"><Stat label="Xarajatlar" value={som(data.expenses_total)} /><Stat label="Sof natija" value={som(data.net)} accent danger={data.net < 0} /></div>
      {data.expenses_by_category.length > 0 && <div className="card card-pad"><h3 className="mb-sm">Xarajatlar</h3>{data.expenses_by_category.map((e: any, i: number) => <div key={i} className="row between"><span>{EXPENSE_CATEGORIES[e.category]}</span><b>{som(e.total)}</b></div>)}</div>}</>}</div>
}

function Expenses() {
  const { toast } = useUi()
  const [page, setPage] = useState(1), [add, setAdd] = useState(false), [v, setV] = useState<any>(null), [reason, setReason] = useState('')
  const [f, setF] = useState({ category: 'other', amount: '', date: todayTk(), note: '', paid_from: 'cash' })
  const { data, loading, error, reload } = useApi<any>(`/api/expenses${qs({ page, limit: 15 })}`)
  const { busy, error: aerr, run, setError } = useSubmit()
  return <div className="card">
    <div className="card-head row between wrap"><b>Faol xarajatlar jami: {data ? som(data.sum_active) : '…'}</b><span className="row wrap"><Link className="btn secondary" to="/admin/import?type=expenses"><Icon name="upload" size={18} />Excel import</Link><Btn onClick={() => { setAdd(true); setError(null) }}><Icon name="plus" size={18} />Xarajat qo‘shish</Btn></span></div>
    {loading && !data ? <Spinner /> : error || !data ? <ErrorBox error={error || 'Xatolik'} retry={reload} /> : data.items.length === 0 ? <div className="card-body muted">Xarajatlar yo‘q</div> : <div className="table-wrap"><table className="table"><thead><tr><th>Sana</th><th>Turi</th><th>Izoh</th><th className="num">Summa</th><th /></tr></thead><tbody>{data.items.map((e: any) => <tr key={e.id} style={e.status === 'voided' ? { opacity: .5 } : undefined}><td>{fmtDate(e.expense_date)}</td><td>{EXPENSE_CATEGORIES[e.category]}{e.paid_from === 'cash' ? ' • kassadan' : ''}</td><td>{e.note || '—'}</td><td className="num">{som(e.amount)}</td><td>{e.status === 'voided' ? <Badge kind="danger">Bekor</Badge> : <Btn size="sm" variant="danger-ghost" onClick={() => { setV(e); setReason(''); setError(null) }}>Bekor qilish</Btn>}</td></tr>)}</tbody></table></div>}
    {data && <Pager page={page} limit={15} total={data.total} onPage={setPage} />}
    {add && <Modal title="Yangi xarajat" onClose={() => setAdd(false)} footer={<><Btn variant="secondary" onClick={() => setAdd(false)}>Bekor qilish</Btn><Btn loading={busy} onClick={() => run(async () => { await api.post('/api/expenses', { category: f.category, amount: Number(f.amount), expense_date: f.date, note: f.note || undefined, paid_from: f.paid_from }); setAdd(false); toast('Xarajat qo‘shildi', 'success'); reload() })}>Saqlash</Btn></>}>
      <div className="stack">{aerr && <div className="alert error">{aerr}</div>}
        <Field label="Turi"><select className="select" value={f.category} onChange={e => setF({ ...f, category: e.target.value })}>{Object.entries(EXPENSE_CATEGORIES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Summa"><MoneyInput value={f.amount} onChange={x => setF({ ...f, amount: x })} /></Field>
        <Field label="Sana"><input type="date" className="input" max={todayTk()} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="To‘langan manba"><select className="select" value={f.paid_from} onChange={e => setF({ ...f, paid_from: e.target.value })}><option value="cash">Kassadan (naqd)</option><option value="other">Boshqa manba</option></select></Field>
        <Field label="Izoh"><input className="input" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} maxLength={300} /></Field></div></Modal>}
    {v && <Modal title="Xarajatni bekor qilish" onClose={() => setV(null)} footer={<><Btn variant="secondary" onClick={() => setV(null)}>Yopish</Btn><Btn variant="danger" loading={busy} onClick={() => run(async () => { await api.post(`/api/expenses/${v.id}/void`, { reason }); setV(null); reload() })}>Bekor qilish</Btn></>}>
      <div className="stack">{aerr && <div className="alert error">{aerr}</div>}<div className="alert warn">{EXPENSE_CATEGORIES[v.category]} — {som(v.amount)}. Yozuv o‘chirilmaydi, bekor qilingan deb belgilanadi.</div><Field label="Sabab"><input className="input" value={reason} onChange={e => setReason(e.target.value)} maxLength={300} /></Field></div></Modal>}
  </div>
}

export default function Cash() {
  const [tab, setTab] = useState<'shift' | 'daily' | 'expenses'>('shift')
  return <><PageHead title="Kassa" /><div className="card"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'shift', label: 'Kassa smenasi' }, { key: 'daily', label: 'Kunlik hisobot' }, { key: 'expenses', label: 'Xarajatlar' }]} /></div><div className="mt">{tab === 'shift' ? <Shift /> : tab === 'daily' ? <Daily /> : <Expenses />}</div></>
}
