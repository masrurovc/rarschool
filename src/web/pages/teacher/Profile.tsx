import { Link } from 'react-router-dom'
import { InstallButton } from '../../pwa'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { Btn, PageHead, useApi, useUi, errMsg } from '../../ui'
import { fmtDateTime } from '../../format'
import { ChangePasswordForm } from '../ChangePassword'

export default function TeacherProfile() {
  const { me, logout } = useAuth(); const { toast, confirm } = useUi()
  const info = useApi<any>('/api/auth/me')
  const t = info.data?.user ?? info.data
  const all = async () => { if (await confirm({ title: 'Barcha qurilmalardan chiqish', message: 'Barcha faol sessiyalar yakunlanadi.', confirmText: 'Chiqish', danger: true })) { try { await api.post('/api/auth/logout-all'); await logout() } catch (e) { toast(errMsg(e), 'error') } } }
  return (
    <>
      <PageHead title="Profil" />
      <div className="grid c2 profile">
        <div className="card card-pad stack"><h3>{me!.last_name} {me!.first_name}</h3>
          <dl className="kv"><dt>Login</dt><dd>{me!.login}</dd>{t?.phone && <><dt>Telefon</dt><dd>{t.phone}</dd></>}{t?.subjects && <><dt>Fanlar</dt><dd>{Array.isArray(t.subjects) ? t.subjects.map((s: any) => s.name ?? s).join(', ') : t.subjects}</dd></>}{t?.last_login_at && <><dt>Oxirgi kirish</dt><dd>{fmtDateTime(t.last_login_at)}</dd></>}</dl>
          <div className="stack"><Link to="/teacher/history" className="btn secondary">Davomat tarixi</Link><InstallButton className="btn gold" label="Ilovani o‘rnatish" /><Btn variant="secondary" onClick={() => logout()}>Chiqish</Btn><Btn variant="danger-ghost" onClick={all}>Barcha qurilmalardan chiqish</Btn></div></div>
        <div className="card card-pad stack"><h3>Parolni o‘zgartirish</h3><ChangePasswordForm onDone={() => toast('Parol o‘zgartirildi', 'success')} /></div>
      </div>
    </>
  )
}
