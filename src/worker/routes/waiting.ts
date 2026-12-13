import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, run, body, parse, intParam, pageParams, bad, notFound, nowIso, zOptText } from '../util'
import { audit } from '../audit'
import { assertGroupAccess } from '../domain'
import { addMember } from './students'
import { notifyGroupTeachers } from '../notify'

const app = new Hono<AppEnv>()
app.use('*', requireAuth, requireRole('ADMIN'))

app.get('/', async (c) => {
  const { page, limit, offset } = pageParams(c)
  const gid = c.req.query('group_id')
  const where = gid ? ' AND w.group_id=?' : ''; const args = gid ? [Number(gid)] : []
  const total = (await first<any>(c.env.DB, `SELECT COUNT(*) n FROM waiting_list w WHERE w.status='waiting'${where}`, ...args))!.n
  const items = await all(c.env.DB, `SELECT w.id, w.student_id, w.group_id, w.note, w.created_at, st.first_name, st.last_name, st.phone, g.name group_name, g.capacity,
      (SELECT COUNT(*) FROM student_group_history h WHERE h.group_id=g.id AND h.left_at IS NULL) students_count
    FROM waiting_list w JOIN students st ON st.id=w.student_id JOIN groups g ON g.id=w.group_id WHERE w.status='waiting'${where} ORDER BY w.created_at LIMIT ? OFFSET ?`, ...args, limit, offset)
  return c.json({ items, total, page, limit })
})

app.post('/:id/enroll', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const d = parse(z.object({ force_capacity: z.boolean().optional() }), await body(c).catch(() => ({})))
  const w = await first<any>(db, `SELECT * FROM waiting_list WHERE id=? AND status='waiting'`, id)
  if (!w) throw notFound('Kutish ro‘yxatidagi yozuv topilmadi')
  const g = await assertGroupAccess(c, w.group_id)
  await addMember(c, w.student_id, g, { force: d.force_capacity })
  const st = await first<any>(db, `SELECT first_name, last_name FROM students WHERE id=?`, w.student_id)
  await audit(db, c, { action: 'waiting.enroll', entity: 'student', entityId: w.student_id, details: { group_id: w.group_id } })
  await notifyGroupTeachers(db, g.id, { type: 'student_added', title: 'Yangi o‘quvchi qo‘shildi', body: `${st?.last_name} ${st?.first_name} kutish ro‘yxatidan "${g.name}" guruhiga qo‘shildi.`, link: `/teacher/groups/${g.id}` })
  return c.json({ ok: true })
})

app.post('/:id/cancel', async (c) => {
  const id = intParam(c, 'id')
  const r = await run(c.env.DB, `UPDATE waiting_list SET status='cancelled', resolved_at=?, updated_at=? WHERE id=? AND status='waiting'`, nowIso(), nowIso(), id)
  if (!r.meta.changes) throw notFound()
  await audit(c.env.DB, c, { action: 'waiting.cancel', entity: 'waiting', entityId: id })
  return c.json({ ok: true })
})

export default app
