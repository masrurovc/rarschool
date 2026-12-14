import { FormEvent, useState } from 'react'
import { useAuth } from '../auth'
import { Btn, Field, PasswordInput, useSubmit } from '../ui'

export default function Login() {
  const { login } = useAuth()
  const [l, setL] = useState(''), [p, setP] = useState('')
  const { busy, error, run } = useSubmit()
  const submit = (e: FormEvent) => { e.preventDefault(); if (!l.trim() || !p) return; run(() => login(l.trim(), p)) }
  return (
    <div className="login-page">
      <div className="login-hero"><img src="/logo.png" alt="Rar Med School logotipi" /><div><h1>Rar Med Boshqaruv</h1><p>Davomat va to‘lov boshqaruv platformasi</p></div></div>
      <div className="login-form">
        <form className="login-card stack" onSubmit={submit} noValidate>
          <div><h1>Tizimga kirish</h1><p className="muted" style={{ margin: '6px 0 0' }}>Login va parolingizni kiriting</p></div>
          {error && <div className="alert error" role="alert">{error}</div>}
          <Field label="Login"><input id="login" className="input" value={l} onChange={e => setL(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" autoFocus placeholder="login" /></Field>
          <Field label="Parol"><PasswordInput id="password" value={p} onChange={setP} /></Field>
          <Btn type="submit" size="lg" className="block" loading={busy}>Kirish</Btn>
          <p className="hint" style={{ textAlign: 'center' }}>Akkaunt faqat administrator tomonidan yaratiladi.</p>
        </form>
      </div>
    </div>
  )
}
