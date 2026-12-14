import { Link } from 'react-router-dom'
import { Badge, Empty, ErrorBox, PageHead, PayBadge, Spinner, Stat, useApi } from '../../ui'
import { BarChart, Donut, LineChart } from '../../charts'
import { fmtDate, fmtPeriod, fullName, som, timeAgo } from '../../format'
import { METHODS } from '../../../shared/labels'

export default function Dashboard() {
  const { data, loading, error, reload } = useApi<any>('/api/dashboard/admin')
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox error={error || 'Xatolik'} retry={reload} />
  const c = data.cards, ch = data.charts
  return (
    <>
      <PageHead title="Bosh sahifa" sub="Markazning bugungi holati" />
      <div className="grid c4 mb stack-m">
        <Stat label="O‘quvchilar" value={c.students_active} sub={`Jami ${c.students_total} • guruhsiz ${c.students_unassigned}`} />
        <Stat label="Guruhlar" value={c.groups_active} sub={`Jami ${c.groups_total}`} />
        <Stat label="O‘qituvchilar" value={c.teachers_active} sub={`Jami ${c.teachers_total}`} />
        <Stat label="Bugungi darslar" value={c.lessons_today} sub={c.attendance_percent_today == null ? 'Davomat hali yo‘q' : `Davomat ${c.attendance_percent_today}%`} />
        <Stat label="Bugungi tushum" value={som(c.income_today)} accent />
        <Stat label="Oylik tushum" value={som(c.income_month)} accent />
        <Stat label="Umumiy qarzdorlik" value={som(c.debt_total)} danger={c.debt_total > 0} sub={`${ch.debt.unpaid} to‘lamagan • ${ch.debt.partial} chala`} />
        <Stat label="To‘liq to‘laganlar" value={ch.debt.paid} />
      </div>
      <div className="grid c2 mb">
        <div className="card card-pad"><h3 className="mb-sm">Oylik tushum (12 oy)</h3><BarChart labels={ch.monthly_income.map((m: any) => fmtPeriod(m.period).slice(0, 3))} values={ch.monthly_income.map((m: any) => m.total)} /></div>
        <div className="card card-pad"><h3 className="mb-sm">Davomat dinamikasi (30 kun)</h3>{ch.attendance.length ? <LineChart labels={ch.attendance.map((a: any) => fmtDate(a.date).slice(0, 5))} values={ch.attendance.map((a: any) => a.percent)} max={100} /> : <Empty icon="chart" title="Ma’lumot yo‘q" />}</div>
        <div className="card card-pad"><h3 className="mb-sm">To‘lov usullari (shu oy)</h3>{ch.methods.some((m: any) => m.total > 0) ? <Donut items={ch.methods.map((m: any) => ({ label: METHODS[m.method], value: m.total }))} /> : <Empty icon="wallet" title="Bu oy to‘lov yo‘q" />}</div>
        <div className="card card-pad"><h3 className="mb-sm">Guruhlardagi o‘quvchilar</h3>{ch.students_per_group.length ? <BarChart labels={ch.students_per_group.map((g: any) => g.name)} values={ch.students_per_group.map((g: any) => g.n)} money={false} /> : <Empty icon="groups" title="Guruhlar yo‘q" />}</div>
      </div>
      <div className="grid c2 mb">
        <div className="card"><div className="card-head"><h3>Davomat topshirilmagan darslar</h3></div>
          {data.missing_attendance.length === 0 ? <Empty icon="check" title="Hammasi topshirilgan" /> : <div className="cards-list">{data.missing_attendance.map((m: any) => <Link key={m.group_id} to={`/admin/attendance?group_id=${m.group_id}`} className="list-card"><b>{m.group_name}</b><span className="muted small">{m.start_time}–{m.end_time} • {m.teachers.join(', ') || '—'}</span></Link>)}</div>}</div>
        <div className="card"><div className="card-head row between"><h3>Eng katta qarzdorlar</h3><Link to="/admin/payments?tab=debts">Barchasi</Link></div>
          {data.debtors.length === 0 ? <Empty icon="check" title="Qarzdorlar yo‘q" /> : <div className="cards-list">{data.debtors.map((d: any) => <Link key={d.student_id + '-' + d.group_id} to={`/admin/students/${d.student_id}`} className="list-card"><div className="row between"><b>{fullName(d)}</b><b style={{ color: 'var(--danger)' }}>{som(d.debt)}</b></div><div className="row between"><span className="muted small">{d.group_name}</span><PayBadge status={d.status} /></div></Link>)}</div>}</div>
        <div className="card"><div className="card-head row between"><h3>So‘nggi to‘lovlar</h3><Link to="/admin/payments">Barchasi</Link></div>
          {data.recent_payments.length === 0 ? <Empty icon="wallet" title="To‘lovlar yo‘q" /> : <div className="cards-list">{data.recent_payments.map((p: any) => <div key={p.id} className="list-card"><div className="row between"><b>{fullName(p)}</b><b>{som(p.amount)}</b></div><div className="row between"><span className="muted small">{p.group_name} • {METHODS[p.method]}</span><span className="muted small">{fmtDate(p.paid_at)}</span></div></div>)}</div>}</div>
        <div className="card"><div className="card-head row between"><h3>So‘nggi davomatlar</h3></div>
          {data.recent_sessions.length === 0 ? <Empty icon="list" title="Hali davomat yo‘q" /> : <div className="cards-list">{data.recent_sessions.map((s: any) => <Link key={s.id} to={`/admin/attendance?group_id=${s.group_id}&date=${s.lesson_date}`} className="list-card"><div className="row between"><b>{s.group_name}</b>{s.status === 'finalized' ? <Badge kind="success">Topshirilgan</Badge> : <Badge kind="warning">Qoralama</Badge>}</div><span className="muted small">{fmtDate(s.lesson_date)} • {s.last_name} {s.first_name} • {s.came}/{s.marked}</span></Link>)}</div>}</div>
        <div className="card" style={{ gridColumn: '1 / -1' }}><div className="card-head row between"><h3>So‘nggi bildirishnomalar</h3><Link to="/admin/notifications">Barchasi</Link></div>
          {data.notifications.length === 0 ? <Empty icon="bell" title="Bildirishnoma yo‘q" /> : <div className="cards-list">{data.notifications.map((n: any) => <Link key={n.id} to={n.link || '/admin/notifications'} className="list-card"><div className="row between"><b>{n.title}</b><span className="muted xs">{timeAgo(n.created_at)}</span></div><span className="muted small">{n.body}</span></Link>)}</div>}</div>
      </div>
    </>
  )
}
