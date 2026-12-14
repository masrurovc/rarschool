import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { Badge, Btn, Column, DataTable, DebtText, Empty, ErrorBox, GroupStatusBadge, PageHead, PayBadge, Spinner, Stat, Tabs, useApi, useUi, errMsg, Modal } from '../ui'
import { fmtDate, fmtPhone, scheduleText, som, fullName } from '../format'
import { GroupFormModal, StudentFormModal } from '../components/Forms'
import { StudentPicker } from '../components/Pickers'
import { Icon } from '../icons'

export default function GroupDetail() {
  const { id } = useParams(); const { me } = useAuth(); const nav = useNavigate(); const { toast, confirm } = useUi()
  const isAdmin = me!.role === 'ADMIN', base = isAdmin ? '/admin' : '/teacher'
  const { data, loading, error, reload } = useApi<any>(`/api/groups/${id}`)
  const [tab, setTab] = useState<'students' | 'info' | 'waiting'>('students')
  const [edit, setEdit] = useState(false), [add, setAdd] = useState(false), [wait, setWait] = useState(false)
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox error={error || 'Topilmadi'} retry={reload} />
  const g = data.group, st = data.stats, archived = g.status === 'archived'
  const archive = async () => {
    if (!await confirm({ title: archived ? 'Guruhni qayta faollashtirish' : 'Guruhni arxivlash', message: archived ? 'Guruh faol guruhlar ro‘yxatiga qaytadi.' : 'Guruh faol ro‘yxatdan yashiriladi. Davomat va to‘lov tarixi saqlanadi.', confirmText: archived ? 'Faollashtirish' : 'Arxivlash', danger: !archived })) return
    try { await api.post(`/api/groups/${id}/${archived ? 'restore' : 'archive'}`); toast('Bajarildi', 'success'); reload() } catch (e) { toast(errMsg(e), 'error') }
  }
  const enroll = async (w: any, force = false) => {
    try { await api.post(`/api/waiting/${w.id}/enroll`, { force_capacity: force }); toast('O‘quvchi guruhga qo‘shildi', 'success'); reload() }
    catch (e: any) { if (e.code === 'capacity_full' && await confirm({ title: 'Guruh to‘lgan', message: 'Sig‘imni oshirib qo‘shamizmi?', confirmText: 'Oshirib qo‘shish' })) enroll(w, true); else if (e.code !== 'capacity_full') toast(errMsg(e), 'error') }
  }
  const cancelWait = async (w: any) => { if (await confirm({ title: 'Kutish ro‘yxatidan olib tashlash', confirmText: 'Olib tashlash', danger: true })) { await api.post(`/api/waiting/${w.id}/cancel`); reload() } }

  const cols: Column<any>[] = [
    { key: 'name', header: 'O‘quvchi', render: s => <Link to={`${base}/students/${s.id}`}><b>{fullName(s)}</b></Link> },
    { key: 'pay', header: 'To‘lov holati', render: s => <PayBadge status={s.pay_status} /> },
    { key: 'debt', header: 'Qarz', num: true, render: s => <DebtText status={s.pay_status} debt={s.debt} /> },
    { key: 'phone', header: 'Telefon', hideMobile: true, render: s => fmtPhone(s.phone || s.father_phone || s.mother_phone) },
    { key: 'joined', header: 'Qo‘shilgan', hideMobile: true, render: s => fmtDate(s.joined_at) }
  ]
  return (
    <>
      <div className="row" style={{ marginBottom: 8 }}><Btn variant="ghost" size="sm" onClick={() => nav(-1)}><Icon name="back" size={18} />Orqaga</Btn></div>
      <PageHead title={g.name} sub={<span className="row wrap" style={{ gap: 8 }}><Badge kind="gold">{g.subject_name}</Badge><GroupStatusBadge status={g.status} /><span>{scheduleText(data.schedule)}</span>{g.room && <span>• Xona: {g.room}</span>}</span>}
        actions={<>
          {!archived && <Link className="btn gold" to={`${base}/attendance?group_id=${g.id}`}><Icon name="checksq" size={18} />Davomat</Link>}
          {!archived && <Btn variant="secondary" onClick={() => setAdd(true)}><Icon name="plus" size={18} />O‘quvchi qo‘shish</Btn>}
          {!archived && <Btn variant="secondary" onClick={() => setEdit(true)}><Icon name="edit" size={18} />{isAdmin ? 'Tahrirlash' : 'Sozlamalar'}</Btn>}
          {isAdmin && <Btn variant={archived ? 'primary' : 'danger-ghost'} onClick={archive}><Icon name="archive" size={18} />{archived ? 'Qayta faollashtirish' : 'Arxivlash'}</Btn>}
        </>} />
      <div className="grid c4 mb stack-m">
        <Stat label="O‘quvchilar" value={`${st.students_count} / ${g.capacity}`} sub={g.capacity - st.students_count > 0 ? `${g.capacity - st.students_count} ta bo‘sh joy` : 'To‘lgan'} />
        <Stat label="Oylik narx" value={som(g.monthly_price)} />
        <Stat label="Davomat foizi" value={st.attendance_percent == null ? '—' : `${st.attendance_percent}%`} sub={`${st.sessions} ta dars`} />
        <Stat label="Qarzdorlik" value={som(st.debt_total)} sub={`${st.debtors} ta qarzdor`} danger={st.debt_total > 0} />
      </div>
      <div className="card">
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'students', label: `O‘quvchilar (${st.students_count})` }, { key: 'info', label: 'Ma‘lumot' }, ...(isAdmin ? [{ key: 'waiting' as const, label: `Kutish ro‘yxati (${data.waiting.length})` }] : [])]} />
        {tab === 'students' && <DataTable rows={data.students} columns={cols} rowKey={s => s.id} onRow={s => nav(`${base}/students/${s.id}`)}
          empty={<Empty icon="users" title="Guruhda o‘quvchi yo‘q" action={!archived && <Btn onClick={() => setAdd(true)}>O‘quvchi qo‘shish</Btn>} />}
          card={s => <><div className="row between"><b>{fullName(s)}</b><PayBadge status={s.pay_status} /></div><div className="row between"><DebtText status={s.pay_status} debt={s.debt} />{(s.phone || s.father_phone || s.mother_phone) && <a href={`tel:${s.phone || s.father_phone || s.mother_phone}`} onClick={e => e.stopPropagation()}>{fmtPhone(s.phone || s.father_phone || s.mother_phone)}</a>}</div></>} />}
        {tab === 'info' && <div className="card-body stack">
          <dl className="kv">
            <dt>O‘qituvchilar</dt><dd>{data.teachers.map((t: any) => `${t.last_name} ${t.first_name}${t.is_primary ? ' (asosiy)' : ''}`).join(', ')}</dd>
            <dt>Dars jadvali</dt><dd>{scheduleText(data.schedule)}</dd><dt>Boshlanish</dt><dd>{fmtDate(g.start_date)}</dd><dt>Tugash</dt><dd>{fmtDate(g.end_date)}</dd>
            <dt>Yaratuvchi</dt><dd>{g.creator_name} ({g.created_by_role === 'ADMIN' ? 'admin' : 'o‘qituvchi'})</dd>
            <dt>Davomat</dt><dd>Keldi: {st.present} • Kechikdi: {st.late} • Kelmadi: {st.absent} • Sababli: {st.excused}</dd>
            {g.note && <><dt>Izoh</dt><dd style={{ fontWeight: 400 }}>{g.note}</dd></>}
          </dl>
          {isAdmin && data.prices.length > 0 && <><div className="divider" /><h3>Narx tarixi</h3><div className="table-wrap"><table className="table"><thead><tr><th>Kuchga kirish sanasi</th><th className="num">Narx</th></tr></thead><tbody>{data.prices.map((p: any) => <tr key={p.id}><td>{p.effective_from.startsWith('0001') ? 'Boshidan' : fmtDate(p.effective_from)}</td><td className="num">{som(p.price)}</td></tr>)}</tbody></table></div></>}
        </div>}
        {tab === 'waiting' && isAdmin && <div>
          <div className="toolbar"><Btn size="sm" onClick={() => setWait(true)}><Icon name="plus" size={16} />Kutish ro‘yxatiga qo‘shish</Btn></div>
          {data.waiting.length === 0 ? <Empty icon="clock" title="Kutish ro‘yxati bo‘sh" hint="Guruh to‘lganda o‘quvchilarni shu yerga qo‘shing" /> : data.waiting.map((w: any, i: number) => (
            <div key={w.id} className="list-card"><div className="row between"><b>{i + 1}. {fullName(w)}</b><div className="row"><Btn size="sm" onClick={() => enroll(w)}>Guruhga qo‘shish</Btn><Btn size="sm" variant="ghost" onClick={() => cancelWait(w)}>Olib tashlash</Btn></div></div>{w.note && <span className="muted small">{w.note}</span>}</div>
          ))}
        </div>}
      </div>
      {edit && <GroupFormModal group={{ ...g, teachers: data.teachers, schedule: data.schedule }} isAdmin={isAdmin} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload() }} />}
      {add && <StudentFormModal groupId={g.id} isAdmin={isAdmin} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); reload() }} />}
      {wait && <Modal title="Kutish ro‘yxatiga qo‘shish" onClose={() => setWait(false)}><StudentPicker onPick={async s => { try { await api.post(`/api/groups/${id}/waiting`, { student_id: s.id }); toast('Qo‘shildi', 'success'); setWait(false); reload() } catch (e) { toast(errMsg(e), 'error') } }} /></Modal>}
    </>
  )
}
