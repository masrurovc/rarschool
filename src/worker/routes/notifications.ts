import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, run, body, parse, intParam, pageParams, nowIso, zText, notFound, bad } from '../util'
import { audit } from '../audit'
import { notifyUsers } from '../notify'
import { checkMissedAttendance } from './attendance'

const app = new Hono<AppEnv>()
app.use('*', requireAuth)

app.get('/', async (c) => {
  const u = c.get('user'), db = c.env.DB
  if (u.role === 'ADMIN') c.executionCtx.waitUntil(checkMissedAttendance(db).catch(() => {}))
  const { page, limit, offset } = pageParams(c, 20)
  const unread = c.req.query('unread') === '1'
  const sort = c.req.query('sort') === 'asc' ? 'ASC' : 'DESC'
  const type = c.req.query('type')
  let where = ' WHERE user_id=?'; const args: unknown[] = [u.id]
  if (unread) where += ' AND is_read=0'
  if (type) { where += ' AND type=?'; args.push(type) }
  const total = (await first<any>(db, `SELECT COUNT(*) n FROM notifications${where}`, ...args))!.n
  const items = await all(db, `SELECT id, type, title, body, link, is_read, created_at FROM notifications${where} ORDER BY created_at ${sort}, id ${sort} LIMIT ? OFFSET ?`, ...args, limit, offset)
  const unreadCount = (await first<any>(db, `SELECT COUNT(*) n FROM notifications WHERE user_id=? AND is_read=0`, u.id))!.n
  return c.json({ items, total, page, limit, unread: unreadCount })
})

app.get('/unread-count', async (c) => {
  const n = (await first<any>(c.env.DB, `SELECT COUNT(*) n FROM notifications WHERE user_id=? AND is_read=0`, c.get('user').id))!.n
  return c.json({ unread: n })
})

app.post('/read-all', async (c) => {
  await run(c.env.DB, `UPDATE notifications SET is_read=1, read_at=? WHERE user_id=? AND is_read=0`, nowIso(), c.get('user').id)
  return c.json({ ok: true })
})
app.post('/:id/read', async (c) => {
  const id = intParam(c, 'id')
  const r = await run(c.env.DB, `UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE id=? AND user_id=?`, nowIso(), id, c.get('user').id)
  if (!r.meta.changes) throw notFound()
  return c.json({ ok: true })
})

// ── E'lonlar (admin) ──
export const announcements = new Hono<AppEnv>()
announcements.use('*', requireAuth, requireRole('ADMIN'))
announcements.get('/', async (c) => {
  const { page, limit, offset } = pageParams(c, 15)
  const total = (await first<any>(c.env.DB, `SELECT COUNT(*) n FROM announcements`))!.n
  const items = await all(c.env.DB, `SELECT a.id, a.title, a.body, a.created_at, a.target_user_id, t.first_name t_first, t.last_name t_last FROM announcements a LEFT JOIN users t ON t.id=a.target_user_id ORDER BY a.id DESC LIMIT ? OFFSET ?`, limit, offset)
  return c.json({ items, total, page, limit })
})
announcements.post('/', async (c) => {
  const db = c.env.DB, u = c.get('user')
  const d = parse(z.object({ title: zText(120).min(2, 'kamida 2 belgi'), body: zText(2000).min(2, 'kamida 2 belgi'), target_user_id: z.coerce.number().int().positive().nullable().optional() }), await body(c))
  let targets: number[]
  if (d.target_user_id) {
    const t = await first(db, `SELECT id FROM users WHERE id=? AND role='TEACHER'`, d.target_user_id)
    if (!t) throw bad('O‘qituvchi topilmadi')
    targets = [d.target_user_id]
  } else targets = (await all<any>(db, `SELECT id FROM users WHERE role='TEACHER' AND is_active=1`)).map(r => r.id)
  const r = await run(db, `INSERT INTO announcements (title, body, target_user_id, created_by) VALUES (?,?,?,?)`, d.title, d.body, d.target_user_id ?? null, u.id)
  await notifyUsers(db, targets, { type: 'announcement', title: d.title, body: d.body, link: '/teacher/notifications' })
  await audit(db, c, { action: 'announcement.create', entity: 'announcement', entityId: r.meta.last_row_id as number, details: { recipients: targets.length, target: d.target_user_id ?? 'all' } })
  return c.json({ id: r.meta.last_row_id, recipients: targets.length }, 201)
})

export default app
