import { useState } from 'react'
import { api, qs } from '../../api'
import { Badge, Btn, ErrorBox, Field, PageHead, Pager, Spinner, Tabs, useApi, useUi, errMsg } from '../../ui'
import { fmtDateTime } from '../../format'
import { ChangePasswordForm } from '../ChangePassword'

function General() {
  const { toast } = useUi()
  const s = useApi<any>('/api/admin/settings'), subs = useApi<any>('/api/subjects')
  const [name, setName] = useState(''), [edit, setEdit] = useState<number | null>(null)
  if (s.loading && !s.data) return <Spinner />
  if (s.error || !s.data) return <ErrorBox error={s.error || 'Xatolik'} retry={s.reload} />
  const save = async (b: any) => { try { await api.put('/api/admin/settings', b); toast('Saqlandi', 'success'); s.reload() } catch (e) { toast(errMsg(e), 'error') } }
  const rename = async (id: number) => { try { await api.patch(`/api/subjects/${id}`, { name }); setName(''); toast('Saqlandi', 'success'); subs.reload() } catch (e) { toast(errMsg(e), 'error') } }
  return <div className="grid c2">
    <div className="card card-pad stack"><h3>Moliyaviy sozlamalar</h3>
      <Field label="Oy ichida qo‘shilgan o‘quvchi uchun hisob" hint="“Oylik to‘liq” — qo‘shilgan oy uchun to‘liq narx; “Kunlar bo‘yicha” — oy kunlariga proporsional"><select className="select" value={s.data.proration} onChange={e => save({ proration: e.target.value })}><option value="none">Oylik to‘liq narx</option><option value="daily">Kunlar bo‘yicha proporsional</option></select></Field>
      <label className="check"><input type="checkbox" checked={s.data.teacher_edit_attendance} onChange={e => save({ teacher_edit_attendance: e.target.checked })} />O‘qituvchi topshirilgan davomatni tahrirlay oladi (barcha o‘zgarishlar jurnalga yoziladi)</label></div>
    <div className="card card-pad stack"><h3>Fanlar</h3>{(subs.data?.items ?? []).map((x: any) => <div key={x.id} className="row between wrap">{edit === x.id ? <><input className="input" value={name} onChange={e => setName(e.target.value)} style={{ flex: 1 }} /><Btn size="sm" onClick={() => rename(x.id)}>Saqlash</Btn><Btn size="sm" variant="ghost" onClick={() => setEdit(null)}>×</Btn></> : <><span><b>{x.name}</b> <span className="muted small">• {x.teachers_count} o‘qituvchi • {x.groups_count} guruh</span></span><Btn size="sm" variant="ghost" onClick={() => { setEdit(x.id); setName(x.name) }}>Nomini o‘zgartirish</Btn></>}</div>)}<div className="muted small">Yangi fan o‘qituvchi yaratilganda avtomatik qo‘shiladi.</div></div>
  </div>
}

function Audit() {
  const [f, setF] = useState({ q: '', action: '', from: '', to: '' }), [page, setPage] = useState(1)
  const { data, loading, error, reload } = useApi<any>(`/api/admin/audit${qs({ ...f, page, limit: 30 })}`)
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1) }
  return <div className="stack"><div className="card card-pad form-grid"><Field label="Qidirish"><input className="input" value={f.q} onChange={e => set('q', e.target.value)} placeholder="Login yoki tafsilot" /></Field><Field label="Amal (boshlanishi)"><input className="input" value={f.action} onChange={e => set('action', e.target.value)} placeholder="masalan: payment" /></Field><Field label="Dan"><input type="date" className="input" value={f.from} onChange={e => set('from', e.target.value)} /></Field><Field label="Gacha"><input type="date" className="input" value={f.to} onChange={e => set('to', e.target.value)} /></Field></div>
    <div className="card">{loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><div className="table-wrap"><table className="table"><thead><tr><th>Vaqt</th><th>Foydalanuvchi</th><th>Amal</th><th>Obyekt</th><th>Tafsilot</th></tr></thead><tbody>{data.items.map((a: any) => <tr key={a.id}><td className="nowrap">{fmtDateTime(a.created_at)}</td><td>{a.actor_login ?? '—'}</td><td><code>{a.action}</code></td><td>{a.entity}{a.entity_id ? ` #${a.entity_id}` : ''}</td><td className="small" style={{ maxWidth: 360, wordBreak: 'break-word' }}>{a.details}</td></tr>)}</tbody></table></div><Pager page={page} limit={30} total={data.total} onPage={setPage} /></>}</div></div>
}

function Logins() {
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useApi<any>(`/api/admin/login-attempts${qs({ page, limit: 30 })}`)
  const sess = useApi<any>('/api/admin/sessions'); const { toast, confirm } = useUi()
  const revoke = async (id: number) => { if (await confirm({ title: 'Sessiyani yakunlash', danger: true, confirmText: 'Yakunlash' })) { try { await api.post(`/api/admin/sessions/${id}/revoke`); toast('Yakunlandi', 'success'); sess.reload() } catch (e) { toast(errMsg(e), 'error') } } }
  return <div className="stack">
    <div className="card"><div className="card-head"><h3>Faol sessiyalar</h3></div>{sess.loading && !sess.data ? <Spinner /> : <div className="table-wrap"><table className="table"><thead><tr><th>Login</th><th>Rol</th><th>IP</th><th>Oxirgi faollik</th><th /></tr></thead><tbody>{(sess.data?.items ?? []).map((s: any) => <tr key={s.id}><td>{s.login}</td><td>{s.role === 'ADMIN' ? 'Admin' : 'O‘qituvchi'}</td><td>{s.ip}</td><td>{fmtDateTime(s.last_seen_at)}</td><td><Btn size="sm" variant="danger-ghost" onClick={() => revoke(s.id)}>Yakunlash</Btn></td></tr>)}</tbody></table></div>}</div>
    <div className="card"><div className="card-head"><h3>Kirish urinishlari</h3></div>{loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : <><div className="table-wrap"><table className="table"><thead><tr><th>Vaqt</th><th>Login</th><th>IP</th><th>Natija</th></tr></thead><tbody>{data.items.map((a: any) => <tr key={a.id}><td className="nowrap">{fmtDateTime(a.created_at)}</td><td>{a.login}</td><td>{a.ip}</td><td>{a.success ? <Badge kind="success">Muvaffaqiyatli</Badge> : <Badge kind="danger">{a.reason || 'Xato'}</Badge>}</td></tr>)}</tbody></table></div><Pager page={page} limit={30} total={data.total} onPage={setPage} /></>}</div></div>
}

export default function Settings() {
  const [tab, setTab] = useState<'general' | 'audit' | 'security' | 'password'>('general')
  const { toast } = useUi()
  return <><PageHead title="Sozlamalar" /><div className="card"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'general', label: 'Umumiy' }, { key: 'audit', label: 'Audit jurnali' }, { key: 'security', label: 'Xavfsizlik' }, { key: 'password', label: 'Parol' }]} /></div>
    <div className="mt">{tab === 'general' ? <General /> : tab === 'audit' ? <Audit /> : tab === 'security' ? <Logins /> : <div className="card card-pad stack" style={{ maxWidth: 480 }}><h3>Parolni o‘zgartirish</h3><ChangePasswordForm onDone={() => toast('Parol o‘zgartirildi', 'success')} /></div>}</div></>
}
