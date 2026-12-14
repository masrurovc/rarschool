import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, qs } from '../../api'
import { Badge, Btn, Column, DataTable, ErrorBox, Field, Modal, Pager, PageHead, PasswordInput, PhoneInput, Spinner, TagInput, useApi, useDebounced, useSubmit, useUi } from '../../ui'
import { fmtDateTime, fmtPhone } from '../../format'
import { Icon } from '../../icons'

export function TeacherFormModal({ teacher, onClose, onSaved }: { teacher?: any; onClose: () => void; onSaved: () => void }) {
  const edit = !!teacher
  const [f, setF] = useState({ first_name: teacher?.first_name ?? '', last_name: teacher?.last_name ?? '', phone: teacher?.phone ?? '', login: teacher?.login ?? '', password: '', subjects: teacher?.subjects ? String(teacher.subjects).split(', ').filter(Boolean) : [] as string[], is_active: teacher?.is_active !== 0 })
  const subs = useApi<any>('/api/subjects')
  const { busy, error, run } = useSubmit()
  const save = () => run(async () => {
    const b: any = { first_name: f.first_name, last_name: f.last_name, phone: f.phone || null, login: f.login, subjects: f.subjects }
    if (edit) await api.patch(`/api/teachers/${teacher.id}`, b); else await api.post('/api/teachers', { ...b, password: f.password, is_active: f.is_active })
    onSaved()
  })
  return <Modal title={edit ? 'O‘qituvchini tahrirlash' : 'Yangi o‘qituvchi'} onClose={onClose} footer={<><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn loading={busy} onClick={save}>Saqlash</Btn></>}>
    <div className="stack">{error && <div className="alert error" role="alert">{error}</div>}
      <div className="form-grid"><Field label="Ism"><input className="input" value={f.first_name} onChange={e => setF({ ...f, first_name: e.target.value })} /></Field><Field label="Familiya"><input className="input" value={f.last_name} onChange={e => setF({ ...f, last_name: e.target.value })} /></Field></div>
      <Field label="Telefon"><PhoneInput value={f.phone} onChange={v => setF({ ...f, phone: v })} /></Field>
      <Field label="Fan(lar)" hint="Enter bosing. Masalan: Biologiya"><TagInput value={f.subjects} onChange={v => setF({ ...f, subjects: v })} suggestions={(subs.data?.items ?? []).map((s: any) => s.name)} placeholder="Fan nomi…" /></Field>
      <Field label="Login"><input className="input" value={f.login} autoCapitalize="off" autoComplete="off" onChange={e => setF({ ...f, login: e.target.value })} /></Field>
      {!edit && <><Field label="Vaqtinchalik parol" hint="Kamida 8 belgi, harf va raqam. Birinchi kirishda o‘qituvchi almashtiradi."><PasswordInput value={f.password} onChange={v => setF({ ...f, password: v })} autoComplete="new-password" /></Field>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={e => setF({ ...f, is_active: e.target.checked })} />Faol</label></>}
    </div></Modal>
}

export default function Teachers() {
  const nav = useNavigate(); const { toast } = useUi()
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(1), [add, setAdd] = useState(false)
  const dq = useDebounced(q)
  const { data, loading, error, reload } = useApi<any>(`/api/teachers${qs({ q: dq, status, page, limit: 20 })}`)
  const cols: Column<any>[] = [
    { key: 'n', header: 'O‘qituvchi', render: t => <b>{t.last_name} {t.first_name}</b> },
    { key: 's', header: 'Fan', render: t => t.subjects || '—' },
    { key: 'p', header: 'Telefon', hideMobile: true, render: t => fmtPhone(t.phone) },
    { key: 'g', header: 'Guruhlar', num: true, render: t => t.groups_count },
    { key: 'st', header: 'O‘quvchilar', num: true, hideMobile: true, render: t => t.students_count },
    { key: 'l', header: 'Oxirgi kirish', hideMobile: true, render: t => fmtDateTime(t.last_login_at) },
    { key: 'a', header: 'Holat', render: t => t.is_active ? <Badge kind="success">Faol</Badge> : <Badge kind="danger">Bloklangan</Badge> }
  ]
  return (
    <>
      <PageHead title="O‘qituvchilar" actions={<><Link className="btn secondary" to="/admin/import?type=teachers"><Icon name="upload" size={18} />Excel import</Link><Btn onClick={() => setAdd(true)}><Icon name="plus" size={18} />Yangi o‘qituvchi</Btn></>} />
      <div className="card card-pad form-grid mb">
        <Field label="Qidirish"><input className="input" placeholder="Ism, login yoki telefon" value={q} onChange={e => { setQ(e.target.value); setPage(1) }} /></Field>
        <Field label="Holat"><select className="select" value={status} onChange={e => { setStatus(e.target.value); setPage(1) }}><option value="">Barchasi</option><option value="active">Faol</option><option value="inactive">Bloklangan</option></select></Field>
      </div>
      <div className="card">{loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><DataTable rows={data.items} columns={cols} rowKey={r => r.id} onRow={t => nav(`/admin/teachers/${t.id}`)} empty="O‘qituvchilar topilmadi" /><Pager page={page} limit={20} total={data.total} onPage={setPage} /></>}</div>
      {add && <TeacherFormModal onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast('O‘qituvchi yaratildi', 'success'); reload() }} />}
    </>
  )
}
