import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, download, qs } from '../../api'
import { Badge, Btn, Column, DataTable, DebtText, ErrorBox, Field, Modal, PageHead, Pager, PayBadge, Spinner, StudentStatusBadge, useApi, useDebounced, useSubmit, useUi, errMsg } from '../../ui'
import { fmtPhone, fullName } from '../../format'
import { StudentFormModal } from '../../components/Forms'
import { Icon } from '../../icons'
import { PAY_STATUS, STUDENT_STATUS } from '../../../shared/labels'

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null), [res, setRes] = useState<any>(null), [final, setFinal] = useState<any>(null)
  const ref = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useSubmit(); const { toast } = useUi()
  const send = (mode: 'check' | 'commit') => run(async () => {
    const fd = new FormData(); fd.append('file', file!); fd.append('mode', mode)
    const r = await api.upload('/api/import', fd)
    if (mode === 'check') setRes(r); else { setFinal(r); onDone() }
  })
  return <Modal title="Excel orqali import" wide onClose={onClose} footer={final ? <Btn onClick={onClose}>Yopish</Btn> : <><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn loading={busy} disabled={!file} variant={res ? 'secondary' : 'primary'} onClick={() => send('check')}>{res ? 'Qayta tekshirish' : 'Tekshirish'}</Btn>{res && res.valid > 0 && <Btn loading={busy} onClick={() => send('commit')}>{res.valid} ta o‘quvchini import qilish</Btn>}</>}>
    <div className="stack">{error && <div className="alert error" role="alert">{error}</div>}
      {final ? <><div className="alert success">Import qilindi: <b>{final.imported}</b> ta. O‘tkazib yuborildi: <b>{final.skipped}</b> ta.</div>
        {final.errors.length > 0 && <div className="table-wrap"><table className="table"><thead><tr><th>Qator</th><th>Xatolik</th></tr></thead><tbody>{final.errors.map((e: any) => <tr key={e.row}><td>{e.row}</td><td>{e.errors.join('; ')}</td></tr>)}</tbody></table></div>}</> : <>
        <div className="alert info">Fayl (.xlsx yoki .csv) ustunlari: <b>Ism, Familiya, Telefon, Otasining telefoni, Onasining telefoni, Guruh</b>. Avval tekshiriladi, keyin faqat to‘g‘ri qatorlar import qilinadi. <a href="#" onClick={e => { e.preventDefault(); download('/api/import/template', 'oquvchilar-import-shablon.xlsx').catch(er => toast(errMsg(er), 'error')) }}>Shablonni yuklab olish</a></div>
        <input ref={ref} type="file" accept=".xlsx,.csv" className="input" onChange={e => { setFile(e.target.files?.[0] ?? null); setRes(null) }} />
        {res && <><div className="row wrap"><Badge kind="success">To‘g‘ri: {res.valid}</Badge><Badge kind={res.invalid ? 'danger' : ''}>Xatolik: {res.invalid}</Badge><Badge>Jami: {res.total}</Badge></div>
          <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}><table className="table"><thead><tr><th>Qator</th><th>O‘quvchi</th><th>Guruh</th><th>Holat</th></tr></thead><tbody>{res.rows.map((r: any) => <tr key={r.row}><td>{r.row}</td><td>{r.data.last_name} {r.data.first_name}</td><td>{r.data.group_name ?? '—'}</td><td>{r.ok ? <Badge kind="success">OK</Badge> : <span style={{ color: 'var(--danger)' }}>{r.errors.join('; ')}</span>}</td></tr>)}</tbody></table></div></>}</>}
    </div></Modal>
}

export default function Students() {
  const nav = useNavigate()
  const [f, setF] = useState<any>({ q: '', group_id: '', subject_id: '', teacher_id: '', status: '', pay_status: '' }), [page, setPage] = useState(1)
  const [add, setAdd] = useState(false), [imp, setImp] = useState(false)
  const dq = useDebounced(f.q)
  const groups = useApi<any>('/api/groups?limit=100&include_archived=1'), subjects = useApi<any>('/api/subjects'), teachers = useApi<any>('/api/teachers/options')
  const { data, loading, error, reload } = useApi<any>(`/api/students${qs({ ...f, q: dq, page, limit: 20 })}`)
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1) }
  const cols: Column<any>[] = [
    { key: 'n', header: 'O‘quvchi', render: s => <b>{fullName(s)}</b> },
    { key: 'g', header: 'Guruh', render: s => s.groups?.map((g: any) => g.name).join(', ') || <span className="muted">Biriktirilmagan</span> },
    { key: 'ph', header: 'Telefon', hideMobile: true, render: s => fmtPhone(s.phone || s.father_phone || s.mother_phone) },
    { key: 'pay', header: 'To‘lov', render: s => s.groups?.length ? <PayBadge status={s.pay_status} /> : <span className="muted">—</span> },
    { key: 'd', header: 'Qarz', num: true, render: s => s.groups?.length ? <DebtText status={s.pay_status} debt={s.debt} /> : '—' },
    { key: 'st', header: 'Holat', hideMobile: true, render: s => <StudentStatusBadge status={s.status} /> }
  ]
  return (
    <>
      <PageHead title="O‘quvchilar" actions={<><Btn variant="secondary" onClick={() => setImp(true)}><Icon name="upload" size={18} />Excel import</Btn><Btn onClick={() => setAdd(true)}><Icon name="plus" size={18} />Yangi o‘quvchi</Btn></>} />
      <div className="card card-pad form-grid mb">
        <Field label="Qidirish"><input className="input" placeholder="Ism, familiya yoki telefon" value={f.q} onChange={e => set('q', e.target.value)} /></Field>
        <Field label="Guruh"><select className="select" value={f.group_id} onChange={e => set('group_id', e.target.value)}><option value="">Barchasi</option>{(groups.data?.items ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Fan"><select className="select" value={f.subject_id} onChange={e => set('subject_id', e.target.value)}><option value="">Barchasi</option>{(subjects.data?.items ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="O‘qituvchi"><select className="select" value={f.teacher_id} onChange={e => set('teacher_id', e.target.value)}><option value="">Barchasi</option>{(teachers.data?.items ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.last_name} {t.first_name}</option>)}</select></Field>
        <Field label="Holat"><select className="select" value={f.status} onChange={e => set('status', e.target.value)}><option value="">Arxivdan tashqari</option>{Object.entries(STUDENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="To‘lov holati"><select className="select" value={f.pay_status} onChange={e => set('pay_status', e.target.value)}><option value="">Barchasi</option>{['paid', 'partial', 'unpaid'].map(k => <option key={k} value={k}>{PAY_STATUS[k]}</option>)}</select></Field>
      </div>
      <div className="card">{loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><DataTable rows={data.items} columns={cols} rowKey={r => r.id} onRow={s => nav(`/admin/students/${s.id}`)} empty="O‘quvchilar topilmadi" /><Pager page={page} limit={20} total={data.total} onPage={setPage} /></>}</div>
      {add && <StudentFormModal isAdmin onClose={() => setAdd(false)} onSaved={id => { setAdd(false); id ? nav(`/admin/students/${id}`) : reload() }} />}
      {imp && <ImportModal onClose={() => setImp(false)} onDone={reload} />}
    </>
  )
}
