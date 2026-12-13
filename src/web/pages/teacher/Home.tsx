import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../auth'
import { Badge, Btn, Empty, ErrorBox, PageHead, Spinner, Stat, useApi } from '../../ui'
import { fmtDate, scheduleText } from '../../format'
import { GroupFormModal } from '../../components/Forms'
import { Icon } from '../../icons'
import { WEEKDAYS_LONG } from '../../../shared/labels'

export default function TeacherHome() {
  const { me } = useAuth()
  const { data, loading, error, reload } = useApi<any>('/api/dashboard/teacher')
  const [newGroup, setNewGroup] = useState(false)
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox error={error || 'Xatolik'} retry={reload} />
  const s = data.summary
  const wd = new Date(data.date + 'T00:00:00Z').getUTCDay() || 7
  return (
    <>
      <PageHead title={`Salom, ${me!.first_name}!`} sub={`${WEEKDAYS_LONG[wd]}, ${fmtDate(data.date)}`} actions={<Btn onClick={() => setNewGroup(true)}><Icon name="plus" size={18} />Yangi guruh</Btn>} />
      <div className="grid c4 mb stack-m">
        <Stat label="Bugungi darslar" value={s.lessons} sub={`${s.submitted} ta topshirilgan`} />
        <Stat label="Topshirilmagan" value={s.pending} danger={s.pending > 0} />
        <Stat label="O‘quvchilar" value={s.students_total} />
        <Stat label="Bugungi davomat" value={s.percent == null ? '—' : `${s.percent}%`} />
      </div>
      <h2 className="section-title">Bugungi darslar</h2>
      {data.lessons.length === 0 ? <div className="card"><Empty icon="☀️" title="Bugun darslar yo‘q" hint="Guruh jadvaliga ko‘ra bugun dars rejalashtirilmagan." /></div> :
        <div className="stack mb">{data.lessons.map((l: any) => {
          const done = l.session_status === 'finalized'
          return <div key={l.group_id + l.start_time} className="card card-pad lesson-card">
            <div className="row between"><div><div className="lesson-time">{l.start_time}–{l.end_time}</div><b style={{ fontSize: 17 }}>{l.name}</b><div className="muted small">{l.subject_name} • {l.students_count} ta o‘quvchi</div></div>
              {done ? <Badge kind="success" dot>Topshirilgan</Badge> : l.session_status === 'draft' ? <Badge kind="warning" dot>Qoralama</Badge> : <Badge kind="danger" dot>Belgilanmagan</Badge>}</div>
            {l.marked > 0 && <div className="muted small">Keldi: {l.present + l.late} • Kelmadi: {l.absent} • Sababli: {l.excused}</div>}
            <Link className="btn gold block" to={`/teacher/attendance?group_id=${l.group_id}`}><Icon name="checksq" size={18} />{done ? 'Davomatni ko‘rish' : 'Davomat olish'}</Link>
          </div>
        })}</div>}
      <h2 className="section-title">Mening guruhlarim</h2>
      {data.groups.length === 0 ? <div className="card"><Empty icon="👥" title="Hali guruh yo‘q" action={<Btn onClick={() => setNewGroup(true)}>Guruh yaratish</Btn>} /></div> :
        <div className="grid c3">{data.groups.map((g: any) => <Link key={g.id} to={`/teacher/groups/${g.id}`} className="card card-pad stack gap-sm linkcard"><b>{g.name}</b><div className="muted small">{g.subject_name} • {g.students_count}/{g.capacity}</div><div className="small">{scheduleText(g.schedule)}</div></Link>)}</div>}
      {newGroup && <GroupFormModal isAdmin={false} onClose={() => setNewGroup(false)} onSaved={() => { setNewGroup(false); reload() }} />}
    </>
  )
}
