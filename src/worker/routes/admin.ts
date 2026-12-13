import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, run, body, parse, pageParams, likeEsc, nowIso, bad } from '../util'
import { audit } from '../audit'
import { getSettings } from '../finance'

const app = new Hono<AppEnv>()
app.use('*', requireAuth, requireRole('ADMIN'))

app.get('/audit', async (c) => {
  const { page, limit, offset } = pageParams(c, 30)
  let where = ' WHERE 1=1'; const args: unknown[] = []
  const f = (k: string, sql: string) => { const v = c.req.query(k); if (v) { where += sql; args.push(v) } }
  f('user_id', ' AND a.user_id=?'); f('entity', ' AND a.entity=?')
  const act = c.req.query('action'); if (act) { where += ` AND a.action LIKE ? ESCAPE '\\'`; args.push(likeEsc(act).replace(/^%|%$/g, '') + '%') }
  const from = c.req.query('from'), to = c.req.query('to')
  if (from) { where += ' AND a.created_at>=?'; args.push(new Date(Date.parse(from + 'T00:00:00Z') - 5 * 3600_000).toISOString()) }
  if (to) { where += ' AND a.created_at<?'; args.push(new Date(Date.parse(to + 'T00:00:00Z') + 19 * 3600_000).toISOString()) }
  const q = c.req.query('q')?.trim(); if (q) { where += ` AND (a.details LIKE ? ESCAPE '\\' OR a.actor_login LIKE ? ESCAPE '\\')`; args.push(likeEsc(q), likeEsc(q)) }
  const total = (await first<any>(c.env.DB, `SELECT COUNT(*) n FROM audit_logs a${where}`, ...args))!.n
  const items = await all(c.env.DB, `SELECT a.id, a.user_id, a.actor_login, a.action, a.entity, a.entity_id, a.details, a.ip, a.created_at FROM audit_logs a${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset)
  return c.json({ items, total, page, limit })
})

app.get('/login-attempts', async (c) => {
  const { page, limit, offset } = pageParams(c, 30)
  const total = (await first<any>(c.env.DB, `SELECT COUNT(*) n FROM login_attempts`))!.n
  const items = await all(c.env.DB, `SELECT id, login, ip, success, reason, created_at FROM login_attempts ORDER BY id DESC LIMIT ? OFFSET ?`, limit, offset)
  return c.json({ items, total, page, limit })
})

app.get('/settings', async (c) => {
  const s = await getSettings(c.env.DB)
  return c.json({ center_name: s.center_name, proration: s.proration, teacher_edit_attendance: s.teacher_edit_attendance === '1' })
})
app.put('/settings', async (c) => {
  const d = parse(z.object({ proration: z.enum(['none', 'daily']).optional(), teacher_edit_attendance: z.boolean().optional() }), await body(c))
  const set = (k: string, v: string) => run(c.env.DB, `UPDATE app_settings SET value=?, updated_by=?, updated_at=? WHERE key=?`, v, c.get('user').id, nowIso(), k)
  if (d.proration) await set('proration', d.proration)
  if (d.teacher_edit_attendance !== undefined) await set('teacher_edit_attendance', d.teacher_edit_attendance ? '1' : '0')
  await audit(c.env.DB, c, { action: 'settings.update', entity: 'settings', details: d })
  return c.json({ ok: true })
})

// Faol sessiyalar (xavfsizlik nazorati)
app.get('/sessions', async (c) => {
  const items = await all(c.env.DB, `SELECT s.id, s.ip, s.user_agent, s.created_at, s.last_seen_at, u.login, u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked_at IS NULL AND s.expires_at>? ORDER BY s.last_seen_at DESC LIMIT 100`, nowIso())
  return c.json({ items })
})
app.post('/sessions/:id/revoke', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) throw bad('ID noto‘g‘ri')
  await run(c.env.DB, `UPDATE sessions SET revoked_at=? WHERE id=?`, nowIso(), id)
  await audit(c.env.DB, c, { action: 'session.revoke', entity: 'session', entityId: id })
  return c.json({ ok: true })
})

export default app
