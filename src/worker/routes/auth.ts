import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { body, parse, run, first, all, nowIso, HttpError, bad } from '../util'
import { hashPassword, verifyPassword, dummyVerify, validatePasswordStrength } from '../security'
import { createSession, clearSessionCookie, requireAuth, clientInfo, cookieName } from '../auth'
import { audit } from '../audit'
import { getCookie } from 'hono/cookie'
import { sha256Hex } from '../security'

const app = new Hono<AppEnv>()

const MAX_FAIL_LOGIN = 5     // bir login+IP uchun
const MAX_FAIL_IP = 25       // bitta IP uchun
const WINDOW_MIN = 15

app.post('/login', async (c) => {
  const { login, password } = parse(z.object({ login: z.string().trim().min(1, 'kiriting').max(64), password: z.string().min(1, 'kiriting').max(200) }), await body(c))
  const { ip, ua } = clientInfo(c)
  const db = c.env.DB
  const since = new Date(Date.now() - WINDOW_MIN * 60_000).toISOString()

  // Brute-force himoyasi
  const f1 = await first<{ n: number }>(db, `SELECT COUNT(*) n FROM login_attempts WHERE login=? AND ip=? AND success=0 AND created_at>?`, login.toLowerCase(), ip, since)
  const f2 = await first<{ n: number }>(db, `SELECT COUNT(*) n FROM login_attempts WHERE ip=? AND success=0 AND created_at>?`, ip, since)
  if ((f1?.n ?? 0) >= MAX_FAIL_LOGIN || (f2?.n ?? 0) >= MAX_FAIL_IP) {
    throw new HttpError(429, `Juda ko‘p noto‘g‘ri urinish. ${WINDOW_MIN} daqiqadan keyin qayta urinib ko‘ring`, 'rate_limited')
  }

  const user = await first<any>(db, `SELECT * FROM users WHERE login = ?`, login)
  const ok = user ? await verifyPassword(password, user.password_hash) : await dummyVerify(password)
  const rec = (success: number, reason: string | null) =>
    run(db, `INSERT INTO login_attempts (login, ip, success, reason, user_agent) VALUES (?,?,?,?,?)`, login.toLowerCase(), ip, success, reason, ua.slice(0, 200))

  if (!user || !ok) {
    await rec(0, 'bad_credentials')
    await audit(db, null, { action: 'auth.login_failed', entity: 'user', entityId: user?.id ?? null, details: { login } }, { id: user?.id ?? null, login })
    throw new HttpError(401, 'Login yoki parol noto‘g‘ri', 'bad_credentials')
  }
  if (!user.is_active) {
    await rec(0, 'inactive')
    await audit(db, null, { action: 'auth.login_blocked', entity: 'user', entityId: user.id }, { id: user.id, login: user.login })
    throw new HttpError(403, 'Akkauntingiz faol emas. Administrator bilan bog‘laning', 'inactive')
  }
  await rec(1, null)
  const csrf = await createSession(c, user.id)
  await run(db, `UPDATE users SET last_login_at=? WHERE id=?`, nowIso(), user.id)
  await audit(db, null, { action: 'auth.login', entity: 'user', entityId: user.id }, { id: user.id, login: user.login })
  return c.json({
    user: { id: user.id, login: user.login, role: user.role, first_name: user.first_name, last_name: user.last_name, must_change_password: !!user.must_change_password },
    csrf
  })
})

app.get('/me', requireAuth, async (c) => {
  const u = c.get('user')
  return c.json({ user: { ...u, must_change_password: !!u.must_change_password }, csrf: c.get('csrf') })
})

app.post('/logout', requireAuth, async (c) => {
  const u = c.get('user')
  await run(c.env.DB, `UPDATE sessions SET revoked_at=? WHERE id=?`, nowIso(), c.get('sessionId'))
  await audit(c.env.DB, c, { action: 'auth.logout', entity: 'user', entityId: u.id })
  clearSessionCookie(c)
  return c.json({ ok: true })
})

app.post('/logout-all', requireAuth, async (c) => {
  const u = c.get('user')
  await run(c.env.DB, `UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL`, nowIso(), u.id)
  await audit(c.env.DB, c, { action: 'auth.logout_all', entity: 'user', entityId: u.id })
  clearSessionCookie(c)
  return c.json({ ok: true })
})

app.post('/change-password', requireAuth, async (c) => {
  const { current_password, new_password } = parse(z.object({ current_password: z.string().min(1, 'kiriting'), new_password: z.string().min(1, 'kiriting') }), await body(c))
  const u = c.get('user')
  const row = await first<any>(c.env.DB, `SELECT password_hash FROM users WHERE id=?`, u.id)
  if (!row || !(await verifyPassword(current_password, row.password_hash))) throw new HttpError(400, 'Joriy parol noto‘g‘ri')
  const weak = validatePasswordStrength(new_password)
  if (weak) throw bad(weak)
  if (new_password === current_password) throw bad('Yangi parol joriy paroldan farq qilsin')
  await run(c.env.DB, `UPDATE users SET password_hash=?, must_change_password=0, updated_at=? WHERE id=?`, await hashPassword(new_password), nowIso(), u.id)
  // Boshqa barcha sessiyalar bekor qilinadi, joriysi saqlanadi
  await run(c.env.DB, `UPDATE sessions SET revoked_at=? WHERE user_id=? AND id<>? AND revoked_at IS NULL`, nowIso(), u.id, c.get('sessionId'))
  await audit(c.env.DB, c, { action: 'auth.password_changed', entity: 'user', entityId: u.id })
  return c.json({ ok: true })
})

app.get('/sessions', requireAuth, async (c) => {
  const rows = await all(c.env.DB, `SELECT id, ip, user_agent, created_at, last_seen_at, expires_at FROM sessions WHERE user_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY last_seen_at DESC`, c.get('user').id, nowIso())
  return c.json({ items: rows.map((r: any) => ({ ...r, current: r.id === c.get('sessionId') })) })
})

export default app
