import { FormEvent, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../auth'
import { Btn, Field, PasswordInput, useSubmit, useUi } from '../ui'

export function ChangePasswordForm({ onDone, forced }: { onDone: () => void; forced?: boolean }) {
  const [cur, setCur] = useState(''), [n1, setN1] = useState(''), [n2, setN2] = useState('')
  const { busy, error, setError, run } = useSubmit()
  const { toast } = useUi()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (n1.length < 8 || !/[A-Za-z]/.test(n1) || !/\d/.test(n1)) return setError('Yangi parol kamida 8 belgi, harf va raqamdan iborat bo‘lsin')
    if (n1 !== n2) return setError('Yangi parollar bir xil emas')
    const r = await run(() => api.post('/api/auth/change-password', { current_password: cur, new_password: n1 }))
    if (r) { toast('Parol yangilandi', 'success'); onDone() }
  }
  return (
    <form className="stack" onSubmit={submit}>
      {error && <div className="alert error" role="alert">{error}</div>}
      <Field label={forced ? 'Vaqtinchalik parol' : 'Joriy parol'}><PasswordInput value={cur} onChange={setCur} /></Field>
      <Field label="Yangi parol" hint="Kamida 8 belgi: harf va raqam"><PasswordInput value={n1} onChange={setN1} autoComplete="new-password" /></Field>
      <Field label="Yangi parolni takrorlang"><PasswordInput value={n2} onChange={setN2} autoComplete="new-password" /></Field>
      <Btn type="submit" loading={busy} size="lg">Parolni saqlash</Btn>
    </form>
  )
}
export default function ChangePassword({ forced }: { forced?: boolean }) {
  const { refresh, logout } = useAuth()
  return (
    <div className="login-page">
      <div className="login-hero"><img src="/logo.png" alt="" /><div><h1>Rar Med Boshqaruv</h1><p>Xavfsizlik uchun yangi parol o‘rnating</p></div></div>
      <div className="login-form"><div className="login-card stack">
        <div><h1>Parolni almashtiring</h1><p className="muted" style={{ margin: '6px 0 0' }}>Administrator bergan vaqtinchalik parolni o‘zingiz tanlagan yangi parolga almashtirishingiz shart.</p></div>
        <ChangePasswordForm forced={forced} onDone={refresh} />
        <Btn variant="ghost" onClick={logout}>Chiqish</Btn>
      </div></div>
    </div>
  )
}
