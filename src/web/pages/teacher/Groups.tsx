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
      {data.items.length === 0 ? <div className="card"><Empty icon="groups" title="Hali guruh yo‘q" action={<Btn onClick={() => setAdd(true)}>Guruh yaratish</Btn>} /></div> :
        <div className="grid c3">{data.items.map((g: any) => <Link key={g.id} to={`/teacher/groups/${g.id}`} className="card group-card linkcard"><span className="g-ico"><Icon name="groups" size={22} /></span><div className="g-body"><div className="row between"><b>{g.name}</b><GroupStatusBadge status={g.status} /></div><div className="g-meta"><span><Icon name="book" size={14} />{g.subject_name}</span><span><Icon name="users" size={14} />{g.students_count}/{g.capacity}</span><span><Icon name="wallet" size={14} />{som(g.monthly_price)}</span></div><div className="g-meta"><span><Icon name="clock" size={14} />{scheduleText(g.schedule)}</span></div></div><Icon name="chevron" size={18} className="g-go" /></Link>)}</div>}
      {add && <GroupFormModal isAdmin={false} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); reload() }} />}
    </>
  )
}
