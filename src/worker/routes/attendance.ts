import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth } from '../auth'
import {
  all, first, run, body, parse, intParam, pageParams, bad, forbidden, notFound, HttpError, nowIso, todayTk, inList, zDate, isDate, isoWeekday, chunk
} from '../util'
import { audit, auditStmt } from '../audit'
import { notifyAdmins } from '../notify'
import { assertGroupAccess, isAdminCtx, hasLesson, currentSchedule, myGroupIds } from '../domain'
import { ensureSynced, loadBalances, emptyBalance, getSettings } from '../finance'

const app = new Hono<AppEnv>()
app.use('*', requireAuth)

/** Bugungi darslar (o‘qituvchi: faqat o‘zining; admin: hammasi). */
export async function todayLessons(db: D1Database, opts: { teacherId?: number; date?: string } = {}) {
  const date = opts.date ?? todayTk()
  const wd = isoWeekday(date)
  const args: unknown[] = [date, date, wd, date, date, date, date]
  let extra = ''
  if (opts.teacherId) { extra = ` AND g.id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?)`; args.push(opts.teacherId) }
  const rows = await all<any>(db, `
    SELECT g.id group_id, g.name, g.status gstatus, sb.name subject_name, gs.start_time, gs.end_time, g.room,
      (SELECT COUNT(*) FROM student_group_history h WHERE h.group_id=g.id AND h.joined_at<=? AND (h.left_at IS NULL OR h.left_at>=?)) students_count,
      s.id session_id, s.status session_status, s.submitted_by, s.finalized_at,
      (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id AND r.status='present') present,
      (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id AND r.status='late') late,
      (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id AND r.status='absent') absent,
      (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id AND r.status='excused') excused,
      (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id=s.id) marked
    FROM group_schedules gs JOIN groups g ON g.id=gs.group_id JOIN subjects sb ON sb.id=g.subject_id
    LEFT JOIN attendance_sessions s ON s.group_id=g.id AND s.lesson_date='${date}'
    WHERE gs.weekday=? AND gs.effective_from<=? AND (gs.effective_to IS NULL OR gs.effective_to>=?)
      AND g.start_date<=? AND (g.end_date IS NULL OR g.end_date>=?) AND g.status IN ('active','full')${extra}
    ORDER BY gs.start_time, g.name`, ...args)
  return rows
}
app.get('/today', async (c) => {
  const u = c.get('user'), db = c.env.DB
  const lessons = await todayLessons(db, { teacherId: u.role === 'TEACHER' ? u.id : undefined })
  const marked = lessons.reduce((s, l) => s + l.present + l.late + l.absent + l.excused, 0)
  const came = lessons.reduce((s, l) => s + l.present + l.late, 0)
  return c.json({
    date: todayTk(), lessons,
    summary: {
      lessons: lessons.length, submitted: lessons.filter(l => l.session_status === 'finalized').length,
      pending: lessons.filter(l => l.session_status !== 'finalized').length,
      students_total: lessons.reduce((s, l) => s + l.students_count, 0),
      marked, came, percent: marked ? Math.round((came / marked) * 1000) / 10 : null
    }
  })
})

/** Dars vaqti o‘tib ketgan, lekin davomat topshirilmagan guruhlar uchun admin bildirishnomasi. */
let lastMissedCheck = 0
/** Tez-tez chaqirilsa ham og‘ir emas: bir isolate ichida 2 daqiqada bir marta ishlaydi. */
export async function checkMissedAttendance(db: D1Database, force = false) {
  if (!force && Date.now() - lastMissedCheck < 120_000) return
  lastMissedCheck = Date.now()
  const nowTk = new Date(Date.now() + 5 * 3600_000).toISOString()
  const date = nowTk.slice(0, 10), time = nowTk.slice(11, 16)
  const lessons = await todayLessons(db)
  for (const l of lessons) {
    if (l.session_status === 'finalized' || l.end_time > time) continue
    await notifyAdmins(db, { type: 'attendance_missing', title: 'Davomat hali topshirilmadi', body: `"${l.name}" (${l.start_time}–${l.end_time}) guruhi uchun ${date} sanasidagi davomat topshirilmagan.`, link: `/admin/attendance?group_id=${l.group_id}&date=${date}`, dedupeKey: `missed:${l.group_id}:${date}` })
  }
}

async function eligibleStudents(db: D1Database, groupId: number, date: string) {
  const rows = await all<any>(db, `SELECT st.id, st.first_name, st.last_name, st.phone, h.joined_at
      FROM student_group_history h JOIN students st ON st.id=h.student_id
     WHERE h.group_id=? AND h.joined_at<=? AND (h.left_at IS NULL OR h.left_at>=?) GROUP BY st.id ORDER BY st.last_name, st.first_name`, groupId, date, date)
  const frozen = new Set<number>()
  for (const part of chunk(rows.map(r => r.id), 80)) {
    for (const r of await all<any>(db, `SELECT DISTINCT student_id FROM student_freezes WHERE status IN ('active','ended') AND start_date<=? AND end_date>=? AND student_id IN (${inList(part.length)})`, date, date, ...part)) frozen.add(r.student_id)
  }
  return { active: rows.filter(r => !frozen.has(r.id)), frozen: rows.filter(r => frozen.has(r.id)) }
}

app.get('/sheet', async (c) => {
  const db = c.env.DB
  const groupId = Number(c.req.query('group_id')); const date = c.req.query('date') || todayTk()
  if (!groupId) throw bad('Guruhni tanlang')
  if (!isDate(date)) throw bad('Sana noto‘g‘ri')
  const g = await assertGroupAccess(c, groupId)
  await ensureSynced(db)
  const session = await first<any>(db, `SELECT s.*, u.first_name sb_first, u.last_name sb_last FROM attendance_sessions s LEFT JOIN users u ON u.id=s.submitted_by WHERE s.group_id=? AND s.lesson_date=?`, groupId, date)
  const { active, frozen } = await eligibleStudents(db, groupId, date)
  const recs = session ? await all<any>(db, `SELECT student_id, status FROM attendance_records WHERE session_id=?`, session.id) : []
  const recMap = new Map(recs.map(r => [r.student_id, r.status]))
  // yozuvi bor, lekin endi ro‘yxatda yo‘q o‘quvchilar (ko‘chirilgan) ham ko‘rinadi
  const known = new Set(active.map(a => a.id).concat(frozen.map(f => f.id)))
  const extraIds = recs.map(r => r.student_id).filter(id => !known.has(id))
  const extra = extraIds.length ? await all<any>(db, `SELECT id, first_name, last_name, phone FROM students WHERE id IN (${inList(extraIds.length)})`, ...extraIds) : []
  const bal = await loadBalances(db, { groupId })
  const mk = (s: any, isFrozen: boolean) => {
    const b = bal.get(`${s.id}:${groupId}`) ?? emptyBalance(s.id, groupId)
    return { id: s.id, first_name: s.first_name, last_name: s.last_name, status: recMap.get(s.id) ?? null, frozen: isFrozen, pay_status: isFrozen ? 'frozen' : b.status, debt: b.debt }
  }
  const sched = (await currentSchedule(db, groupId, date)).filter(s => s.weekday === isoWeekday(date))
  const settings = await getSettings(db)
  const finalized = session?.status === 'finalized'
  return c.json({
    group: { id: g.id, name: g.name, subject_name: g.subject_name, status: g.status },
    date, today: todayTk(), has_lesson: await hasLesson(db, g, date), lesson_time: sched[0] ? { start: sched[0].start_time, end: sched[0].end_time } : null,
    session: session ? { id: session.id, status: session.status, is_extra: !!session.is_extra, submitted_by: session.submitted_by, submitted_by_name: session.sb_last ? `${session.sb_last} ${session.sb_first}` : null, finalized_at: session.finalized_at } : null,
    students: [...active.map(s => mk(s, false)), ...extra.map(s => mk(s, false))],
    frozen_students: frozen.map(s => mk(s, true)),
    can_edit: isAdminCtx(c) || !finalized || settings.teacher_edit_attendance === '1'
  })
})

const putSchema = z.object({
  group_id: z.coerce.number().int().positive(), date: zDate,
  records: z.array(z.object({ student_id: z.coerce.number().int().positive(), status: z.enum(['present', 'late', 'absent', 'excused']).nullable() })).max(500),
  finalize: z.boolean().optional(), confirm_unmarked: z.boolean().optional(), extra: z.boolean().optional()
})

app.put('/sheet', async (c) => {
  const db = c.env.DB, u = c.get('user'), admin = u.role === 'ADMIN'
  const d = parse(putSchema, await body(c))
  const g = await assertGroupAccess(c, d.group_id)
  if (g.status === 'archived') throw bad('Arxivlangan guruh uchun davomat olib bo‘lmaydi')
  if (d.date > todayTk()) throw bad('Kelajak sanasi uchun davomat olib bo‘lmaydi')
  const lesson = await hasLesson(db, g, d.date)
  if (!lesson && !(admin && d.extra)) throw new HttpError(400, 'Tanlangan sanada bu guruhda dars yo‘q', 'no_lesson')
  const settings = await getSettings(db)
  let session = await first<any>(db, `SELECT * FROM attendance_sessions WHERE group_id=? AND lesson_date=?`, d.group_id, d.date)
  const wasFinal = session?.status === 'finalized'
  if (wasFinal && !admin && settings.teacher_edit_attendance !== '1') throw forbidden('Yakunlangan davomatni faqat administrator tuzata oladi')

  const { active } = await eligibleStudents(db, d.group_id, d.date)
  const eligible = new Set(active.map(a => a.id))
  const existingIds = session ? (await all<any>(db, `SELECT student_id FROM attendance_records WHERE session_id=?`, session.id)).map(r => r.student_id) : []
  for (const r of d.records) if (!eligible.has(r.student_id) && !existingIds.includes(r.student_id)) throw bad('Ro‘yxatda bo‘lmagan yoki muzlatilgan o‘quvchi uchun davomat belgilab bo‘lmaydi')
  // takroriy student_id ni oxirgisi bilan almashtiramiz
  const incoming = new Map<number, string | null>(d.records.map(r => [r.student_id, r.status]))

  if (!session) {
    await run(db, `INSERT OR IGNORE INTO attendance_sessions (group_id, lesson_date, status, is_extra, submitted_by) VALUES (?,?,'draft',?,?)`, d.group_id, d.date, lesson ? 0 : 1, u.id)
    session = await first<any>(db, `SELECT * FROM attendance_sessions WHERE group_id=? AND lesson_date=?`, d.group_id, d.date)
  }
  const sid = session.id
  const old = new Map((await all<any>(db, `SELECT student_id, status FROM attendance_records WHERE session_id=?`, sid)).map(r => [r.student_id, r.status as string]))

  if (d.finalize) {
    const unmarked = [...eligible].filter(id => !(incoming.has(id) ? incoming.get(id) : old.get(id)))
    if (unmarked.length && !d.confirm_unmarked) throw new HttpError(409, `${unmarked.length} ta o‘quvchi belgilanmagan. Davomatni baribir yakunlaysizmi?`, 'unmarked')
  }

  const stmts: D1PreparedStatement[] = []
  const diffs: { student_id: number; from: string | null; to: string | null }[] = []
  for (const [studentId, status] of incoming) {
    const before = old.get(studentId) ?? null
    if (before === status) continue
    diffs.push({ student_id: studentId, from: before, to: status })
    if (status === null) stmts.push(db.prepare(`DELETE FROM attendance_records WHERE session_id=? AND student_id=?`).bind(sid, studentId))
    else stmts.push(db.prepare(`INSERT INTO attendance_records (session_id, student_id, status, marked_by) VALUES (?,?,?,?)
        ON CONFLICT(session_id, student_id) DO UPDATE SET status=excluded.status, marked_by=excluded.marked_by, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(sid, studentId, status, u.id))
    stmts.push(db.prepare(`INSERT INTO attendance_changes (session_id, student_id, old_status, new_status, changed_by, after_finalize) VALUES (?,?,?,?,?,?)`).bind(sid, studentId, before, status, u.id, wasFinal ? 1 : 0))
  }
  const firstFinalize = !!d.finalize && !wasFinal
  if (firstFinalize) stmts.push(db.prepare(`UPDATE attendance_sessions SET status='finalized', finalized_by=?, finalized_at=?, submitted_by=COALESCE(submitted_by, ?), updated_at=? WHERE id=?`).bind(u.id, nowIso(), u.id, nowIso(), sid))
  else stmts.push(db.prepare(`UPDATE attendance_sessions SET updated_at=? WHERE id=?`).bind(nowIso(), sid))
  if (diffs.length || firstFinalize) {
    stmts.push(auditStmt(db, c, {
      action: wasFinal ? 'attendance.edit' : firstFinalize ? 'attendance.finalize' : 'attendance.save', entity: 'attendance_session', entityId: sid,
      details: { group_id: d.group_id, date: d.date, changes: diffs.length, diffs: wasFinal ? diffs : undefined }
    }))
  }
  for (const part of chunk(stmts, 90)) await db.batch(part)

  if (firstFinalize) {
    const cnt = await first<any>(db, `SELECT SUM(status='present') p, SUM(status='late') l, SUM(status='absent') a, SUM(status='excused') e FROM attendance_records WHERE session_id=?`, sid)
    await notifyAdmins(db, {
      type: 'attendance_submitted', title: 'Davomat topshirildi',
      body: `${u.last_name} ${u.first_name} — "${g.name}", ${d.date}: keldi ${cnt?.p ?? 0}, kechikdi ${cnt?.l ?? 0}, kelmadi ${cnt?.a ?? 0}, sababli ${cnt?.e ?? 0}.`,
      link: `/admin/attendance?group_id=${d.group_id}&date=${d.date}`, dedupeKey: `att_final:${sid}`
    })
  }
  return c.json({ ok: true, session_id: sid, changed: diffs.length, status: firstFinalize || wasFinal ? 'finalized' : 'draft' })
})

// ── Tarix ──
app.get('/sessions', async (c) => {
  const db = c.env.DB, u = c.get('user')
  const { page, limit, offset } = pageParams(c)
  let where = ' WHERE 1=1'; const args: unknown[] = []
  if (u.role === 'TEACHER') { where += ` AND s.group_id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?)`; args.push(u.id) }
  else if (c.req.query('teacher_id')) { where += ` AND s.group_id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?)`; args.push(Number(c.req.query('teacher_id'))) }
  const f = (k: string, sql: string) => { const v = c.req.query(k); if (v) { where += sql; args.push(v) } }
  f('group_id', ' AND s.group_id=?'); f('from', ' AND s.lesson_date>=?'); f('to', ' AND s.lesson_date<=?'); f('status', ' AND s.status=?')
  if (c.req.query('subject_id')) { where += ` AND g.subject_id=?`; args.push(Number(c.req.query('subject_id'))) }
  const total = (await first<any>(db, `SELECT COUNT(*) n FROM attendance_sessions s JOIN groups g ON g.id=s.group_id${where}`, ...args))!.n
  const items = await all(db, `SELECT s.id, s.group_id, g.name group_name, sb.name subject_name, s.lesson_date, s.status, s.finalized_at, u.first_name sb_first, u.last_name sb_last,
      SUM(r.status='present') present, SUM(r.status='late') late, SUM(r.status='absent') absent, SUM(r.status='excused') excused, COUNT(r.id) marked
    FROM attendance_sessions s JOIN groups g ON g.id=s.group_id JOIN subjects sb ON sb.id=g.subject_id LEFT JOIN users u ON u.id=s.submitted_by LEFT JOIN attendance_records r ON r.session_id=s.id${where}
    GROUP BY s.id ORDER BY s.lesson_date DESC, s.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset)
  return c.json({ items, total, page, limit })
})

app.get('/sessions/:id', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const s = await first<any>(db, `SELECT * FROM attendance_sessions WHERE id=?`, id)
  if (!s) throw notFound()
  const g = await assertGroupAccess(c, s.group_id)
  const records = await all(db, `SELECT r.student_id, st.first_name, st.last_name, r.status, r.marked_by, r.updated_at FROM attendance_records r JOIN students st ON st.id=r.student_id WHERE r.session_id=? ORDER BY st.last_name, st.first_name`, id)
  const changes = await all(db, `SELECT ch.old_status, ch.new_status, ch.changed_at, ch.after_finalize, st.first_name, st.last_name, u.first_name u_first, u.last_name u_last FROM attendance_changes ch JOIN students st ON st.id=ch.student_id JOIN users u ON u.id=ch.changed_by WHERE ch.session_id=? ORDER BY ch.id DESC LIMIT 200`, id)
  return c.json({ session: s, group: { id: g.id, name: g.name, subject_name: g.subject_name }, records, changes })
})

export default app
