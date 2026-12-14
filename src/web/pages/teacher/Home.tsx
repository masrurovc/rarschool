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
        <Stat icon="calendar" label="Bugungi darslar" value={s.lessons} sub={`${s.submitted} ta topshirilgan`} />
        <Stat icon="alert" label="Topshirilmagan" value={s.pending} danger={s.pending > 0} />
        <Stat icon="users" label="O‘quvchilar" value={s.students_total} />
        <Stat icon="chart" label="Bugungi davomat" value={s.percent == null ? '—' : `${s.percent}%`} />
      </div>
      <h2 className="section-title"><Icon name="calendar" size={20} />Bugungi darslar</h2>
      {data.lessons.length === 0 ? <div className="card"><Empty icon="calendar" title="Bugun darslar yo‘q" hint="Guruh jadvaliga ko‘ra bugun dars rejalashtirilmagan." /></div> :
        <div className="stack mb">{data.lessons.map((l: any) => {
          const done = l.session_status === 'finalized'
          return <div key={l.group_id + l.start_time} className="card card-pad lesson-card">
            <div className="row between lesson-top"><div><div className="lesson-time"><Icon name="clock" size={14} />{l.start_time}–{l.end_time}</div><b style={{ fontSize: 17 }}>{l.name}</b><div className="muted small">{l.subject_name} • {l.students_count} ta o‘quvchi</div></div>
              {done ? <Badge kind="success" dot>Topshirilgan</Badge> : l.session_status === 'draft' ? <Badge kind="warning" dot>Qoralama</Badge> : <Badge kind="danger" dot>Belgilanmagan</Badge>}</div>
            {l.marked > 0 && <div className="muted small">Keldi: {l.present + l.late} • Kelmadi: {l.absent} • Sababli: {l.excused}</div>}
            <Link className="btn gold block" to={`/teacher/attendance?group_id=${l.group_id}`}><Icon name="checksq" size={18} />{done ? 'Davomatni ko‘rish' : 'Davomat olish'}</Link>
          </div>
        })}</div>}
      <h2 className="section-title"><Icon name="groups" size={20} />Mening guruhlarim</h2>
      {data.groups.length === 0 ? <div className="card"><Empty icon="groups" title="Hali guruh yo‘q" action={<Btn onClick={() => setNewGroup(true)}>Guruh yaratish</Btn>} /></div> :
        <div className="grid c3">{data.groups.map((g: any) => <Link key={g.id} to={`/teacher/groups/${g.id}`} className="card group-card linkcard"><span className="g-ico"><Icon name="groups" size={22} /></span><div className="g-body"><b>{g.name}</b><div className="g-meta"><span><Icon name="book" size={14} />{g.subject_name}</span><span><Icon name="users" size={14} />{g.students_count}/{g.capacity}</span></div><div className="g-meta"><span><Icon name="clock" size={14} />{scheduleText(g.schedule)}</span></div></div><Icon name="chevron" size={18} className="g-go" /></Link>)}</div>}
      {newGroup && <GroupFormModal isAdmin={false} onClose={() => setNewGroup(false)} onSaved={() => { setNewGroup(false); reload() }} />}
    </>
  )
}
