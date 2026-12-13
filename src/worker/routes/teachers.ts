import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, run, body, parse, intParam, pageParams, likeEsc, bad, conflict, notFound, zText, zOptText, normalizePhone, nowIso, todayTk, inList } from '../util'
import { hashPassword, validatePasswordStrength } from '../security'
import { audit, auditStmt } from '../audit'

const app = new Hono<AppEnv>()
app.use('*', requireAuth)

// ── Fanlar ──
export const subjects = new Hono<AppEnv>()
subjects.use('*', requireAuth)
subjects.get('/', async (c) => {
  const admin = c.get('user').role === 'ADMIN'
  const rows = admin
    ? await all(c.env.DB, `SELECT s.id, s.name, (SELECT COUNT(*) FROM teacher_subjects ts WHERE ts.subject_id=s.id) teachers_count, (SELECT COUNT(*) FROM groups g WHERE g.subject_id=s.id AND g.status<>'archived') groups_count FROM subjects s ORDER BY s.name`)
    : await all(c.env.DB, `SELECT s.id, s.name FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id WHERE ts.teacher_id=? ORDER BY s.name`, c.get('user').id)
  return c.json({ items: rows })
})
subjects.patch('/:id', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id')
  const { name } = parse(z.object({ name: zText(80).min(2, 'kamida 2 belgi') }), await body(c))
  const dup = await first(c.env.DB, `SELECT id FROM subjects WHERE name=? AND id<>?`, name, id)
  if (dup) throw conflict('Bunday fan mavjud')
  await run(c.env.DB, `UPDATE subjects SET name=?, updated_at=? WHERE id=?`, name, nowIso(), id)
  await audit(c.env.DB, c, { action: 'subject.rename', entity: 'subject', entityId: id, details: { name } })
  return c.json({ ok: true })
})

async function upsertSubjects(db: D1Database, names: string[]): Promise<number[]> {
  const clean = [...new Map(names.map(n => n.trim().replace(/\s+/g, ' ')).filter(Boolean).map(n => [n.toLowerCase(), n])).values()]
  const ids: number[] = []
  for (const n of clean) {
    await run(db, `INSERT OR IGNORE INTO subjects (name) VALUES (?)`, n)
    ids.push((await first<{ id: number }>(db, `SELECT id FROM subjects WHERE name=?`, n))!.id)
  }
  return ids
}

const teacherBase = z.object({
  first_name: zText(60).min(1, 'kiriting'),
  last_name: zText(60).min(1, 'kiriting'),
  phone: z.string().trim().max(30).optional().nullable(),
  subjects: z.array(zText(80)).min(1, 'kamida bitta fan kiriting').max(10)
})
const loginRe = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,32}$/, 'lotin harflari, raqam, . _ - (3–32 belgi)')

const SELECT_T = `
  SELECT u.id, u.login, u.first_name, u.last_name, u.phone, u.is_active, u.last_login_at, u.created_at,
    (SELECT GROUP_CONCAT(s.name, ', ') FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id WHERE ts.teacher_id=u.id) subjects,
    (SELECT COUNT(*) FROM group_teachers gt JOIN groups g ON g.id=gt.group_id WHERE gt.teacher_id=u.id AND g.status<>'archived') groups_count,
    (SELECT COUNT(DISTINCT h.student_id) FROM group_teachers gt JOIN student_group_history h ON h.group_id=gt.group_id AND h.left_at IS NULL WHERE gt.teacher_id=u.id) students_count
  FROM users u WHERE u.role='TEACHER'`

app.get('/', requireRole('ADMIN'), async (c) => {
  const { page, limit, offset } = pageParams(c)
  const q = c.req.query('q')?.trim(), status = c.req.query('status'), subject = c.req.query('subject_id')
  let where = ''; const args: unknown[] = []
  if (q) { where += ` AND (u.first_name LIKE ? ESCAPE '\\' OR u.last_name LIKE ? ESCAPE '\\' OR u.login LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\')`; args.push(likeEsc(q), likeEsc(q), likeEsc(q), likeEsc(q)) }
  if (status === 'active') where += ` AND u.is_active=1`
  if (status === 'inactive') where += ` AND u.is_active=0`
  if (subject) { where += ` AND EXISTS (SELECT 1 FROM teacher_subjects ts WHERE ts.teacher_id=u.id AND ts.subject_id=?)`; args.push(Number(subject)) }
  const total = (await first<{ n: number }>(c.env.DB, `SELECT COUNT(*) n FROM users u WHERE u.role='TEACHER'${where}`, ...args))!.n
  const items = await all(c.env.DB, `${SELECT_T}${where} ORDER BY u.last_name, u.first_name LIMIT ? OFFSET ?`, ...args, limit, offset)
  return c.json({ items, total, page, limit })
})

// Guruh yaratishda tanlash uchun yengil ro‘yxat (fanlari bilan)
app.get('/options', requireRole('ADMIN'), async (c) => {
  const rows = await all<any>(c.env.DB, `SELECT u.id, u.first_name, u.last_name, u.is_active FROM users u WHERE u.role='TEACHER' ORDER BY u.last_name, u.first_name`)
  const subs = await all<any>(c.env.DB, `SELECT ts.teacher_id, s.id, s.name FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id`)
  return c.json({ items: rows.map(r => ({ ...r, subjects: subs.filter(s => s.teacher_id === r.id).map(s => ({ id: s.id, name: s.name })) })) })
})

app.post('/', requireRole('ADMIN'), async (c) => {
  const d = parse(teacherBase.extend({ login: loginRe, password: z.string().min(1, 'kiriting'), is_active: z.boolean().default(true) }), await body(c))
  const weak = validatePasswordStrength(d.password); if (weak) throw bad(weak)
  if (await first(c.env.DB, `SELECT id FROM users WHERE login=?`, d.login)) throw conflict('Bu login band')
  const phone = normalizePhone(d.phone)
  const subjectIds = await upsertSubjects(c.env.DB, d.subjects)
  const hash = await hashPassword(d.password)
  const r = await run(c.env.DB, `INSERT INTO users (login, password_hash, role, first_name, last_name, phone, is_active, must_change_password, created_by) VALUES (?,?,?,?,?,?,?,1,?)`,
    d.login, hash, 'TEACHER', d.first_name, d.last_name, phone, d.is_active ? 1 : 0, c.get('user').id)
  const id = r.meta.last_row_id as number
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO teacher_profiles (user_id) VALUES (?)`).bind(id),
    ...subjectIds.map(s => c.env.DB.prepare(`INSERT INTO teacher_subjects (teacher_id, subject_id) VALUES (?,?)`).bind(id, s)),
    auditStmt(c.env.DB, c, { action: 'teacher.create', entity: 'user', entityId: id, details: { login: d.login, subjects: d.subjects } })
  ])
  return c.json({ id }, 201)
})

app.get('/:id', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id')
  const t = await first<any>(c.env.DB, `${SELECT_T} AND u.id=?`, id)
  if (!t) throw notFound('O‘qituvchi topilmadi')
  const subjectsList = await all(c.env.DB, `SELECT s.id, s.name FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id WHERE ts.teacher_id=? ORDER BY s.name`, id)
  const groups = await all<any>(c.env.DB, `
    SELECT g.id, g.name, g.status, g.monthly_price, g.capacity, g.created_by, g.created_by_role, gt.is_primary, s.name subject_name,
      (SELECT COUNT(*) FROM student_group_history h WHERE h.group_id=g.id AND h.left_at IS NULL) students_count,
      (SELECT COUNT(*) FROM attendance_sessions a WHERE a.group_id=g.id AND a.status='finalized' AND a.submitted_by=?) sessions_done
    FROM group_teachers gt JOIN groups g ON g.id=gt.group_id JOIN subjects s ON s.id=g.subject_id WHERE gt.teacher_id=? ORDER BY g.status, g.name`, id, id)
  const gids = groups.map(g => g.id)
  const schedule = gids.length ? await all(c.env.DB, `SELECT gs.group_id, gs.weekday, gs.start_time, gs.end_time FROM group_schedules gs WHERE gs.group_id IN (${inList(gids.length)}) AND gs.effective_to IS NULL ORDER BY gs.weekday, gs.start_time`, ...gids) : []
  const att = await first<any>(c.env.DB, `
    SELECT COUNT(DISTINCT s.id) sessions,
      SUM(CASE WHEN r.status IN ('present','late') THEN 1 ELSE 0 END) present, COUNT(r.id) marks
    FROM attendance_sessions s LEFT JOIN attendance_records r ON r.session_id=s.id
    WHERE s.group_id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?) AND s.status='finalized'`, id)
  const lastAtt = await all(c.env.DB, `SELECT s.id, s.lesson_date, g.name group_name, s.status FROM attendance_sessions s JOIN groups g ON g.id=s.group_id WHERE s.submitted_by=? ORDER BY s.lesson_date DESC, s.id DESC LIMIT 10`, id)
  return c.json({
    teacher: t, subjects: subjectsList, groups, schedule,
    created_groups: groups.filter(g => g.created_by === id).length,
    attendance: { sessions: att?.sessions ?? 0, percent: att?.marks ? Math.round((att.present / att.marks) * 1000) / 10 : null },
    recent_sessions: lastAtt
  })
})

app.patch('/:id', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id')
  const cur = await first<any>(c.env.DB, `SELECT * FROM users WHERE id=? AND role='TEACHER'`, id)
  if (!cur) throw notFound('O‘qituvchi topilmadi')
  const d = parse(teacherBase.extend({ login: loginRe }).partial(), await body(c))
  if (d.login && d.login !== cur.login && await first(c.env.DB, `SELECT id FROM users WHERE login=? AND id<>?`, d.login, id)) throw conflict('Bu login band')
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(`UPDATE users SET first_name=?, last_name=?, phone=?, login=?, updated_at=? WHERE id=?`).bind(
      d.first_name ?? cur.first_name, d.last_name ?? cur.last_name, d.phone !== undefined ? normalizePhone(d.phone) : cur.phone, d.login ?? cur.login, nowIso(), id)
  ]
  if (d.subjects) {
    const ids = await upsertSubjects(c.env.DB, d.subjects)
    stmts.push(c.env.DB.prepare(`DELETE FROM teacher_subjects WHERE teacher_id=?`).bind(id))
    ids.forEach(s => stmts.push(c.env.DB.prepare(`INSERT INTO teacher_subjects (teacher_id, subject_id) VALUES (?,?)`).bind(id, s)))
  }
  if (d.login && d.login !== cur.login) {
    // Login o‘zgarsa — eski sessiyalar bekor qilinadi
    stmts.push(c.env.DB.prepare(`UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL`).bind(nowIso(), id))
  }
  stmts.push(auditStmt(c.env.DB, c, { action: 'teacher.update', entity: 'user', entityId: id, details: { ...d } }))
  await c.env.DB.batch(stmts)
  return c.json({ ok: true })
})

app.post('/:id/password', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id')
  const { password } = parse(z.object({ password: z.string().min(1, 'kiriting') }), await body(c))
  const weak = validatePasswordStrength(password); if (weak) throw bad(weak)
  if (!await first(c.env.DB, `SELECT id FROM users WHERE id=? AND role='TEACHER'`, id)) throw notFound('O‘qituvchi topilmadi')
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET password_hash=?, must_change_password=1, updated_at=? WHERE id=?`).bind(await hashPassword(password), nowIso(), id),
    c.env.DB.prepare(`UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL`).bind(nowIso(), id),
    auditStmt(c.env.DB, c, { action: 'teacher.password_reset', entity: 'user', entityId: id })
  ])
  return c.json({ ok: true })
})

const setActive = (active: boolean) => async (c: any) => {
  const id = intParam(c, 'id')
  const t = await first(c.env.DB, `SELECT id FROM users WHERE id=? AND role='TEACHER'`, id)
  if (!t) throw notFound('O‘qituvchi topilmadi')
  const stmts = [
    c.env.DB.prepare(`UPDATE users SET is_active=?, updated_at=? WHERE id=?`).bind(active ? 1 : 0, nowIso(), id),
    auditStmt(c.env.DB, c, { action: active ? 'teacher.activate' : 'teacher.block', entity: 'user', entityId: id })
  ]
  if (!active) stmts.push(c.env.DB.prepare(`UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL`).bind(nowIso(), id))
  await c.env.DB.batch(stmts)
  return c.json({ ok: true })
}
app.post('/:id/block', requireRole('ADMIN'), setActive(false))
app.post('/:id/activate', requireRole('ADMIN'), setActive(true))

export default app
