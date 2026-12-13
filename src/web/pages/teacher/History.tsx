import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Column, DataTable, ErrorBox, Field, Pager, PageHead, Spinner, useApi } from '../../ui'
import { qs } from '../../api'
import { fmtDate, fmtDateTime } from '../../format'

export default function TeacherHistory() {
  const [page, setPage] = useState(1), [group, setGroup] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState('')
  const groups = useApi<any>('/api/groups?limit=100')
  const { data, loading, error, reload } = useApi<any>(`/api/attendance/sessions${qs({ page, limit: 20, group_id: group, from, to })}`)
  const cols: Column<any>[] = [
    { key: 'd', header: 'Sana', render: s => <Link to={`/teacher/attendance?group_id=${s.group_id}&date=${s.lesson_date}`}><b>{fmtDate(s.lesson_date)}</b></Link> },
    { key: 'g', header: 'Guruh', render: s => s.group_name },
    { key: 'st', header: 'Holat', render: s => s.status === 'finalized' ? <Badge kind="success">Topshirilgan</Badge> : <Badge kind="warning">Qoralama</Badge> },
    { key: 'came', header: 'Keldi', num: true, render: s => (s.present ?? 0) + (s.late ?? 0) },
    { key: 'abs', header: 'Kelmadi', num: true, render: s => s.absent ?? 0 },
    { key: 'exc', header: 'Sababli', num: true, hideMobile: true, render: s => s.excused ?? 0 },
    { key: 'at', header: 'Topshirilgan vaqt', hideMobile: true, render: s => fmtDateTime(s.finalized_at) }
  ]
  return (
    <>
      <PageHead title="Davomat tarixi" />
      <div className="card card-pad form-grid mb">
        <Field label="Guruh"><select className="select" value={group} onChange={e => { setGroup(e.target.value); setPage(1) }}><option value="">Barchasi</option>{(groups.data?.items ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Dan"><input type="date" className="input" value={from} onChange={e => { setFrom(e.target.value); setPage(1) }} /></Field>
        <Field label="Gacha"><input type="date" className="input" value={to} onChange={e => { setTo(e.target.value); setPage(1) }} /></Field>
      </div>
      <div className="card">
        {loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><DataTable rows={data.items} columns={cols} rowKey={r => r.id} empty="Davomat tarixi bo‘sh" /><Pager page={page} limit={20} total={data.total} onPage={setPage} /></>}
      </div>
    </>
  )
}
