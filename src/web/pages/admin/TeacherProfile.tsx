import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../../api'
import { Badge, Btn, ErrorBox, Field, GroupStatusBadge, Modal, PageHead, PasswordInput, Spinner, Stat, useApi, useSubmit, useUi, errMsg } from '../../ui'
import { fmtDate, fmtDateTime, fmtPhone, scheduleText, som } from '../../format'
import { TeacherFormModal } from './Teachers'
import { Icon } from '../../icons'

export default function TeacherProfile() {
  const { id } = useParams(); const nav = useNavigate(); const { toast, confirm } = useUi()
  const { data, loading, error, reload } = useApi<any>(`/api/teachers/${id}`)
  const [edit, setEdit] = useState(false), [pw, setPw] = useState(false), [pass, setPass] = useState('')
  const { busy, error: perr, run } = useSubmit()
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox error={error || 'Topilmadi'} retry={reload} />
  const t = data.teacher
  const toggle = async () => {
    if (!await confirm({ title: t.is_active ? 'O‘qituvchini bloklash' : 'O‘qituvchini faollashtirish', message: t.is_active ? 'Barcha sessiyalari yakunlanadi, tizimga kira olmaydi. Ma’lumotlari saqlanadi.' : undefined, danger: !!t.is_active, confirmText: t.is_active ? 'Bloklash' : 'Faollashtirish' })) return
    try { await api.post(`/api/teachers/${id}/${t.is_active ? 'block' : 'activate'}`); toast('Bajarildi', 'success'); reload() } catch (e) { toast(errMsg(e), 'error') }
  }
  return (
    <>
      <div className="row" style={{ marginBottom: 8 }}><Btn variant="ghost" size="sm" onClick={() => nav('/admin/teachers')}><Icon name="back" size={18} />Orqaga</Btn></div>
      <PageHead title={`${t.last_name} ${t.first_name}`} sub={<span className="row wrap" style={{ gap: 8 }}>{t.is_active ? <Badge kind="success">Faol</Badge> : <Badge kind="danger">Bloklangan</Badge>}<span>Login: <b>{t.login}</b></span></span>}
        actions={<><Btn variant="secondary" onClick={() => setEdit(true)}><Icon name="edit" size={18} />Tahrirlash</Btn><Btn variant="secondary" onClick={() => { setPass(''); setPw(true) }}><Icon name="shield" size={18} />Parolni tiklash</Btn><Btn variant={t.is_active ? 'danger-ghost' : 'primary'} onClick={toggle}>{t.is_active ? 'Bloklash' : 'Faollashtirish'}</Btn></>} />
      <div className="grid c4 mb stack-m">
        <Stat label="Guruhlar" value={data.groups.length} sub={`Shu jumladan o‘zi yaratgan: ${data.created_groups}`} /><Stat label="O‘quvchilar" value={t.students_count} />
        <Stat label="Davomat foizi" value={data.attendance.percent == null ? '—' : `${data.attendance.percent}%`} sub={`${data.attendance.sessions} ta dars`} /><Stat label="Oxirgi kirish" value={<span style={{ fontSize: 16 }}>{fmtDateTime(t.last_login_at)}</span>} />
      </div>
      <div className="grid c2">
        <div className="card card-pad stack"><h3>Ma’lumotlar</h3><dl className="kv"><dt>Telefon</dt><dd>{fmtPhone(t.phone)}</dd><dt>Fanlar</dt><dd>{data.subjects.map((s: any) => <Badge key={s.id} kind="gold">{s.name}</Badge>)}</dd><dt>Yaratilgan</dt><dd>{fmtDateTime(t.created_at)}</dd></dl></div>
        <div className="card"><div className="card-head"><h3>Guruhlari</h3></div>{data.groups.length === 0 ? <div className="card-body muted">Guruh yo‘q</div> : <div className="cards-list">{data.groups.map((g: any) => <Link key={g.id} to={`/admin/groups/${g.id}`} className="list-card"><div className="row between"><b>{g.name}</b><GroupStatusBadge status={g.status} /></div><span className="muted small">{g.subject_name} • {g.students_count}/{g.capacity} • {som(g.monthly_price)} • {scheduleText(data.schedule.filter((s: any) => s.group_id === g.id))}{g.is_primary ? ' • asosiy' : ''}</span></Link>)}</div>}</div>
      </div>
      <div className="card mt"><div className="card-head"><h3>So‘nggi topshirgan davomatlari</h3></div>{data.recent_sessions.length === 0 ? <div className="card-body muted">Hali yo‘q</div> : <div className="cards-list">{data.recent_sessions.map((s: any) => <div key={s.id} className="list-card"><b>{s.group_name}</b><span className="muted small">{fmtDate(s.lesson_date)}</span></div>)}</div>}</div>
      {edit && <TeacherFormModal teacher={t} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); toast('Saqlandi', 'success'); reload() }} />}
      {pw && <Modal title="Parolni tiklash" onClose={() => setPw(false)} footer={<><Btn variant="secondary" onClick={() => setPw(false)}>Bekor qilish</Btn><Btn loading={busy} onClick={() => run(async () => { await api.post(`/api/teachers/${id}/password`, { password: pass }); setPw(false); toast('Yangi vaqtinchalik parol o‘rnatildi', 'success') })}>Saqlash</Btn></>}>
        <div className="stack">{perr && <div className="alert error">{perr}</div>}<div className="alert info">Barcha sessiyalar yakunlanadi. O‘qituvchi birinchi kirishda parolni almashtirishi shart.</div><Field label="Yangi vaqtinchalik parol"><PasswordInput value={pass} onChange={setPass} autoComplete="new-password" /></Field></div></Modal>}
    </>
  )
}
