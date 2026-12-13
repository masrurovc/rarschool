import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Btn, Empty, ErrorBox, GroupStatusBadge, PageHead, Spinner, useApi } from '../../ui'
import { scheduleText, som } from '../../format'
import { GroupFormModal } from '../../components/Forms'
import { Icon } from '../../icons'

export default function TeacherGroups() {
  const { data, loading, error, reload } = useApi<any>('/api/groups?limit=100')
  const [add, setAdd] = useState(false)
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox error={error || 'Xatolik'} retry={reload} />
  return (
    <>
      <PageHead title="Guruhlarim" actions={<Btn onClick={() => setAdd(true)}><Icon name="plus" size={18} />Yangi guruh</Btn>} />
      {data.items.length === 0 ? <div className="card"><Empty icon="👥" title="Hali guruh yo‘q" action={<Btn onClick={() => setAdd(true)}>Guruh yaratish</Btn>} /></div> :
        <div className="grid c3">{data.items.map((g: any) => <Link key={g.id} to={`/teacher/groups/${g.id}`} className="card card-pad stack gap-sm linkcard">
          <div className="row between"><b>{g.name}</b><GroupStatusBadge status={g.status} /></div>
          <div><Badge kind="gold">{g.subject_name}</Badge></div>
          <div className="muted small">{g.students_count}/{g.capacity} o‘quvchi • {som(g.monthly_price)}</div><div className="small">{scheduleText(g.schedule)}</div></Link>)}</div>}
      {add && <GroupFormModal isAdmin={false} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); reload() }} />}
    </>
  )
}
