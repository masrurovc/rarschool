import { useSearchParams } from 'react-router-dom'
import { Empty, ErrorBox, Field, PageHead, Spinner, useApi } from '../../ui'
import { todayTk } from '../../format'
import AttendanceSheet from '../../components/AttendanceSheet'

export default function AdminAttendance() {
  const [sp, setSp] = useSearchParams()
  const { data, loading, error, reload } = useApi<any>('/api/groups?limit=100')
  const gid = Number(sp.get('group_id')) || 0, date = sp.get('date') || todayTk()
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true }) }
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox error={error || 'Xatolik'} retry={reload} />
  return (
    <>
      <PageHead title="Davomat" sub="Istalgan guruh uchun davomatni ko‘rish va tahrirlash" />
      <div className="card card-pad form-grid mb">
        <Field label="Guruh"><select className="select" value={gid || ''} onChange={e => set('group_id', e.target.value)}><option value="">Guruhni tanlang…</option>{data.items.filter((g: any) => g.status !== 'archived').map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Sana"><input type="date" className="input" value={date} onChange={e => set('date', e.target.value)} /></Field>
      </div>
      {gid ? <AttendanceSheet key={gid + date} groupId={gid} date={date} isAdmin /> : <div className="card"><Empty icon="check" title="Guruhni tanlang" /></div>}
    </>
  )
}
