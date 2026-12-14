import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { qs } from '../../api'
import { Badge, Btn, Column, DataTable, ErrorBox, Field, GroupStatusBadge, Pager, PageHead, Spinner, useApi, useDebounced } from '../../ui'
import { scheduleText, som } from '../../format'
import { GroupFormModal } from '../../components/Forms'
import { Icon } from '../../icons'
import { GROUP_STATUS, WEEKDAYS_LONG } from '../../../shared/labels'

export default function Groups() {
  const nav = useNavigate()
  const [f, setF] = useState<any>({ q: '', subject_id: '', teacher_id: '', status: '', day: '' }), [page, setPage] = useState(1), [add, setAdd] = useState(false)
  const dq = useDebounced(f.q)
  const subjects = useApi<any>('/api/subjects'), teachers = useApi<any>('/api/teachers/options')
  const { data, loading, error, reload } = useApi<any>(`/api/groups${qs({ ...f, q: dq, page, limit: 20 })}`)
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1) }
  const cols: Column<any>[] = [
    { key: 'n', header: 'Guruh', render: g => <b>{g.name}</b> },
    { key: 's', header: 'Fan', render: g => <Badge kind="gold">{g.subject_name}</Badge> },
    { key: 't', header: 'O‘qituvchi', render: g => g.teachers.map((t: any) => `${t.last_name} ${t.first_name}`).join(', ') || '—' },
    { key: 'sch', header: 'Jadval', hideMobile: true, render: g => scheduleText(g.schedule) },
    { key: 'c', header: 'O‘quvchilar', num: true, render: g => `${g.students_count}/${g.capacity}` },
    { key: 'p', header: 'Narx', num: true, render: g => som(g.monthly_price) },
    { key: 'st', header: 'Holat', render: g => <GroupStatusBadge status={g.status} /> }
  ]
  return (
    <>
      <PageHead title="Guruhlar" actions={<><Link className="btn secondary" to="/admin/import?type=groups"><Icon name="upload" size={18} />Excel import</Link><Btn onClick={() => setAdd(true)}><Icon name="plus" size={18} />Yangi guruh</Btn></>} />
      <div className="card card-pad form-grid mb">
        <Field label="Qidirish"><input className="input" placeholder="Guruh yoki fan nomi" value={f.q} onChange={e => set('q', e.target.value)} /></Field>
        <Field label="Fan"><select className="select" value={f.subject_id} onChange={e => set('subject_id', e.target.value)}><option value="">Barchasi</option>{(subjects.data?.items ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="O‘qituvchi"><select className="select" value={f.teacher_id} onChange={e => set('teacher_id', e.target.value)}><option value="">Barchasi</option>{(teachers.data?.items ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.last_name} {t.first_name}</option>)}</select></Field>
        <Field label="Holat"><select className="select" value={f.status} onChange={e => set('status', e.target.value)}><option value="">Arxivdan tashqari</option>{Object.entries(GROUP_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Dars kuni"><select className="select" value={f.day} onChange={e => set('day', e.target.value)}><option value="">Barchasi</option>{WEEKDAYS_LONG.slice(1).map((d, i) => <option key={i} value={i + 1}>{d}</option>)}</select></Field>
      </div>
      <div className="card">{loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><DataTable rows={data.items} columns={cols} rowKey={r => r.id} onRow={g => nav(`/admin/groups/${g.id}`)} empty="Guruhlar topilmadi" /><Pager page={page} limit={20} total={data.total} onPage={setPage} /></>}</div>
      {add && <GroupFormModal isAdmin onClose={() => setAdd(false)} onSaved={id => { setAdd(false); id ? nav(`/admin/groups/${id}`) : reload() }} />}
    </>
  )
}
