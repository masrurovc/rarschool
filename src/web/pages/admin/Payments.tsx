import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, qs } from '../../api'
import { Badge, Btn, Column, DataTable, DebtText, ErrorBox, Field, Modal, MoneyInput, Pager, PageHead, PayBadge, Spinner, Stat, Tabs, useApi, useDebounced, useSubmit, useUi } from '../../ui'
import { fmtDate, fmtDateTime, fmtPeriod, fullName, som } from '../../format'
import { PaymentFormModal, StudentPicker } from '../../components/Pickers'
import { Icon } from '../../icons'
import { METHODS } from '../../../shared/labels'

function Debts() {
  const [f, setF] = useState<any>({ q: '', group_id: '', status: '', subject_id: '' }), [page, setPage] = useState(1), [pay, setPay] = useState<any>(null)
  const dq = useDebounced(f.q)
  const groups = useApi<any>('/api/groups?limit=100'), subjects = useApi<any>('/api/subjects')
  const { data, loading, error, reload } = useApi<any>(`/api/payments/_/debts${qs({ ...f, q: dq, page, limit: 20 })}`)
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1) }
  const cols: Column<any>[] = [
    { key: 'n', header: 'O‘quvchi', render: r => <Link to={`/admin/students/${r.student_id}`}><b>{fullName(r)}</b></Link> },
    { key: 'g', header: 'Guruh', render: r => r.group_name },
    { key: 'since', header: 'Qarz boshlangan', hideMobile: true, render: r => r.oldest_unpaid_period ? fmtPeriod(r.oldest_unpaid_period) : '—' },
    { key: 's', header: 'Holat', render: r => <PayBadge status={r.frozen ? 'frozen' : r.status} /> },
    { key: 'd', header: 'Qarz', num: true, render: r => <DebtText status={r.status} debt={r.debt} /> },
    { key: 'a', header: '', render: r => <Btn size="sm" onClick={() => setPay(r)}>To‘lov</Btn> }
  ]
  return <>
    <div className="card card-pad form-grid mb">
      <Field label="Qidirish"><input className="input" value={f.q} onChange={e => set('q', e.target.value)} placeholder="Ism yoki familiya" /></Field>
      <Field label="Guruh"><select className="select" value={f.group_id} onChange={e => set('group_id', e.target.value)}><option value="">Barchasi</option>{(groups.data?.items ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      <Field label="Fan"><select className="select" value={f.subject_id} onChange={e => set('subject_id', e.target.value)}><option value="">Barchasi</option>{(subjects.data?.items ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label="Holat"><select className="select" value={f.status} onChange={e => set('status', e.target.value)}><option value="">Barchasi</option><option value="unpaid">To‘lov qilinmagan</option><option value="partial">Chala to‘lov</option></select></Field>
    </div>
    <div className="card">{loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><div className="card-head"><b>Jami qarz: <span style={{ color: 'var(--danger)' }}>{som(data.total_debt)}</span></b></div><DataTable rows={data.items} columns={cols} rowKey={r => r.student_id + '-' + r.group_id} empty="Qarzdorlar yo‘q 🎉" /><Pager page={page} limit={20} total={data.total} onPage={setPage} /></>}</div>
    {pay && <PaymentFormModal student={{ id: pay.student_id, first_name: pay.first_name, last_name: pay.last_name }} groupId={pay.group_id} onClose={() => setPay(null)} onSaved={() => { setPay(null); reload() }} />}
  </>
}

function List() {
  const { toast, confirm } = useUi()
  const [f, setF] = useState<any>({ q: '', method: '', status: '', from: '', to: '', group_id: '' }), [page, setPage] = useState(1), [add, setAdd] = useState(false), [act, setAct] = useState<any>(null), [reason, setReason] = useState(''), [amount, setAmount] = useState('')
  const dq = useDebounced(f.q)
  const groups = useApi<any>('/api/groups?limit=100&include_archived=1')
  const { data, loading, error, reload } = useApi<any>(`/api/payments${qs({ ...f, q: dq, page, limit: 20 })}`)
  const { busy, error: aerr, run, setError } = useSubmit()
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1) }
  const cols: Column<any>[] = [
    { key: 'd', header: 'Sana', render: p => fmtDate(p.paid_at) },
    { key: 'n', header: 'O‘quvchi', render: p => <Link to={`/admin/students/${p.student_id}`}><b>{fullName(p)}</b></Link> },
    { key: 'g', header: 'Guruh', hideMobile: true, render: p => p.group_name },
    { key: 'm', header: 'Usul', render: p => METHODS[p.method] + (p.source === 'click_auto' ? ' (avto)' : '') },
    { key: 'a', header: 'Summa', num: true, render: p => <span style={p.status === 'voided' ? { textDecoration: 'line-through', opacity: .6 } : undefined}>{som(p.amount)}{p.refunded > 0 && p.status === 'confirmed' && <div className="xs" style={{ color: 'var(--danger)' }}>qaytarilgan {som(p.refunded)}</div>}</span> },
    { key: 'r', header: 'Chek №', hideMobile: true, render: p => p.receipt_no },
    { key: 's', header: 'Holat', render: p => p.status === 'voided' ? <Badge kind="danger">Bekor</Badge> : <Badge kind="success">Tasdiqlangan</Badge> },
    { key: 'x', header: '', render: p => p.status === 'confirmed' ? <span className="nowrap"><Btn size="sm" variant="ghost" disabled={p.refunded >= p.amount} onClick={() => { setAct({ kind: 'refund', p }); setReason(''); setAmount(String(p.amount - p.refunded)); setError(null) }}>Qaytarish</Btn><Btn size="sm" variant="danger-ghost" onClick={() => { setAct({ kind: 'void', p }); setReason(''); setError(null) }}>Bekor</Btn></span> : null }
  ]
  return <>
    <div className="card card-pad form-grid mb">
      <Field label="Qidirish"><input className="input" value={f.q} onChange={e => set('q', e.target.value)} placeholder="Ism, guruh yoki chek №" /></Field>
      <Field label="Guruh"><select className="select" value={f.group_id} onChange={e => set('group_id', e.target.value)}><option value="">Barchasi</option>{(groups.data?.items ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      <Field label="Usul"><select className="select" value={f.method} onChange={e => set('method', e.target.value)}><option value="">Barchasi</option>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Holat"><select className="select" value={f.status} onChange={e => set('status', e.target.value)}><option value="">Barchasi</option><option value="confirmed">Tasdiqlangan</option><option value="voided">Bekor qilingan</option></select></Field>
      <Field label="Dan"><input type="date" className="input" value={f.from} onChange={e => set('from', e.target.value)} /></Field>
      <Field label="Gacha"><input type="date" className="input" value={f.to} onChange={e => set('to', e.target.value)} /></Field>
    </div>
    <div className="card">{loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><div className="card-head row between wrap"><b>Tasdiqlangan jami: {som(data.sum_confirmed)}</b><span className="row wrap"><Link className="btn secondary" to="/admin/import?type=payments"><Icon name="upload" size={18} />Excel import</Link><Btn onClick={() => setAdd(true)}><Icon name="plus" size={18} />To‘lov qabul qilish</Btn></span></div><DataTable rows={data.items} columns={cols} rowKey={r => r.id} empty="To‘lovlar topilmadi" /><Pager page={page} limit={20} total={data.total} onPage={setPage} /></>}</div>
    {add && <PaymentFormModal onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast('To‘lov qabul qilindi', 'success'); reload() }} />}
    {act && <Modal title={act.kind === 'void' ? 'To‘lovni bekor qilish' : 'To‘lovni qaytarish'} onClose={() => setAct(null)} footer={<><Btn variant="secondary" onClick={() => setAct(null)}>Yopish</Btn><Btn variant="danger" loading={busy} onClick={() => run(async () => { await api.post(`/api/payments/${act.p.id}/${act.kind}`, act.kind === 'refund' ? { amount: Number(amount), reason } : { reason }); setAct(null); toast('Bajarildi', 'success'); reload() })}>Tasdiqlash</Btn></>}>
      <div className="stack">{aerr && <div className="alert error">{aerr}</div>}<div className="alert warn">{fullName(act.p)} — {som(act.p.amount)}. To‘lov o‘chirilmaydi, alohida operatsiya sifatida yoziladi.</div>
        {act.kind === 'refund' && <Field label="Qaytariladigan summa"><MoneyInput value={amount} onChange={setAmount} /></Field>}
        <Field label="Sabab (majburiy)"><textarea className="textarea" value={reason} onChange={e => setReason(e.target.value)} maxLength={300} /></Field></div></Modal>}
  </>
}

function ClickPanel() {
  const st = useApi<any>('/api/click/status'), inv = useApi<any>('/api/click/invoices?limit=10')
  const { toast } = useUi()
  const [m, setM] = useState(false), [student, setStudent] = useState<any>(null), [group, setGroup] = useState(''), [amount, setAmount] = useState(''), [link, setLink] = useState('')
  const detail = useApi<any>(student ? `/api/students/${student.id}` : null)
  const { busy, error, run } = useSubmit()
  if (st.loading) return <Spinner />
  const s = st.data
  return <div className="stack">
    <div className="card card-pad stack"><div className="row between wrap"><h3>Click Business</h3>{s?.configured ? <Badge kind="success" dot>Ulangan</Badge> : <Badge kind="warning" dot>Sozlanmagan</Badge>}</div>
      {s?.configured ? <><div className="muted small">Click kabinetida Prepare/Complete URL sifatida quyidagi manzilni kiriting:</div><code className="codebox">{s.callback_url}</code>
        <div><Btn onClick={() => { setM(true); setLink(''); setStudent(null); setAmount('') }}><Icon name="plus" size={18} />To‘lov havolasi yaratish</Btn></div></> :
        <div className="alert info">Click kalitlari kiritilmagan, shuning uchun avtomatik to‘lov o‘chiq. Kalitlarni README dagi “Click ulash” bo‘limiga ko‘ra Cloudflare secret sifatida qo‘shing. Hozircha Click orqali kelgan to‘lovni “To‘lov qabul qilish” oynasida usul “Click” deb qo‘lda kiritish mumkin.</div>}</div>
    {s?.configured && <div className="card"><div className="card-head"><h3>So‘nggi havolalar</h3></div>{(inv.data?.items ?? []).length === 0 ? <div className="card-body muted">Hali yo‘q</div> : <div className="cards-list">{inv.data.items.map((i: any) => <div key={i.id} className="list-card"><div className="row between"><b>{fullName(i)}</b><b>{som(i.amount)}</b></div><div className="row between"><span className="muted small">{i.group_name} • {fmtDateTime(i.created_at)}</span><Badge kind={i.status === 'paid' ? 'success' : ''}>{i.status === 'paid' ? 'To‘langan' : i.status === 'pending' ? 'Kutilmoqda' : i.status}</Badge></div></div>)}</div>}</div>}
    {m && <Modal title="Click to‘lov havolasi" onClose={() => setM(false)} footer={<><Btn variant="secondary" onClick={() => setM(false)}>Yopish</Btn>{!link && <Btn loading={busy} onClick={() => run(async () => { const r = await api.post('/api/click/invoices', { student_id: student.id, group_id: Number(group), amount: Number(amount) }); setLink(r.pay_url); inv.reload() })}>Yaratish</Btn>}</>}>
      <div className="stack">{error && <div className="alert error">{error}</div>}
        <Field label="O‘quvchi">{student ? <div className="row between"><b>{fullName(student)}</b><Btn size="sm" variant="ghost" onClick={() => { setStudent(null); setGroup('') }}>O‘zgartirish</Btn></div> : <StudentPicker onPick={(s: any) => { setStudent(s); setGroup('') }} />}</Field>
        {student && <Field label="Guruh"><select className="select" value={group} onChange={e => setGroup(e.target.value)}><option value="">Tanlang…</option>{(detail.data?.memberships ?? []).filter((x: any) => !x.left_at).map((x: any) => <option key={x.group_id} value={x.group_id}>{x.group_name}</option>)}</select></Field>}
        <Field label="Summa"><MoneyInput value={amount} onChange={setAmount} /></Field>
        {link && <div className="stack"><div className="alert success">Havola tayyor. To‘lov amalga oshgach avtomatik qayd etiladi.</div><code className="codebox">{link}</code><Btn variant="secondary" onClick={() => { navigator.clipboard?.writeText(link); toast('Nusxalandi', 'success') }}>Nusxalash</Btn></div>}</div></Modal>}
  </div>
}

export default function Payments() {
  const [sp, setSp] = useSearchParams(); const tab = (sp.get('tab') || 'list') as 'list' | 'debts' | 'click'
  return <>
    <PageHead title="To‘lovlar" />
    <div className="card"><Tabs value={tab} onChange={k => setSp({ tab: k })} tabs={[{ key: 'list', label: 'To‘lovlar' }, { key: 'debts', label: 'Qarzdorlar' }, { key: 'click', label: 'Click' }]} /></div>
    <div className="mt">{tab === 'list' ? <List /> : tab === 'debts' ? <Debts /> : <ClickPanel />}</div>
  </>
}
