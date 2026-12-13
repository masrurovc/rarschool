import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import {
  all, first, run, body, parse, intParam, pageParams, likeEsc, bad, forbidden, notFound, nowIso, todayTk, inList,
  zText, zOptText, zMoney, zDate, zTime, currentPeriod, periodOf
} from '../util'
import { audit, auditStmt } from '../audit'
import { notifyAdmins, notifyUsers, notifyGroupTeachers } from '../notify'
import {
  assertGroupAccess, isAdminCtx, currentSchedule, scheduleStmts, resolveSubject, refreshGroupFullness, activeCount, activeTeacherCheck
} from '../domain'
import { ensureSynced, loadBalances, frozenStudentIds, emptyBalance, syncObligations } from '../finance'

const app = new Hono<AppEnv>()
app.use('*', requireAuth)

const days = z.array(z.number().int().min(1).max(7)).min(1, 'kamida bitta kun tanlang').max(7)
const statusEnum = z.enum(['active', 'full', 'frozen', 'completed', 'archived'])

const createSchema = z.object({
  name: zText(100).min(2, 'kamida 2 belgi'),
  teacher_ids: z.array(z.coerce.number().int().positive()).optional(),
  primary_teacher_id: z.coerce.number().int().positive().optional().nullable(),
  subject_id: z.coerce.number().int().positive().optional().nullable(),
  monthly_price: zMoney,
  days, start_time: zTime, end_time: zTime,
  start_date: zDate, end_date: zDate.optional().nullable().or(z.literal('').transform(() => null)),
  room: zOptText(60).optional(),
  capacity: z.coerce.number().int().min(1, 'kamida 1').max(500),
  note: zOptText(1000).optional(),
  status: statusEnum.optional()
})

async function listSchedules(db: D1Database, ids: number[]) {
  if (!ids.length) return new Map<number, any[]>()
  const rows = await all<any>(db, `SELECT group_id, weekday, start_time, end_time FROM group_schedules WHERE group_id IN (${inList(ids.length)}) AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY weekday`, ...ids, todayTk(), todayTk())
  const m = new Map<number, any[]>()
  for (const r of rows) { if (!m.has(r.group_id)) m.set(r.group_id, []); m.get(r.group_id)!.push(r) }
  return m
}
async function listTeachers(db: D1Database, ids: number[]) {
  if (!ids.length) return new Map<number, any[]>()
  const rows = await all<any>(db, `SELECT gt.group_id, gt.is_primary, u.id, u.first_name, u.last_name FROM group_teachers gt JOIN users u ON u.id=gt.teacher_id WHERE gt.group_id IN (${inList(ids.length)}) ORDER BY gt.is_primary DESC, u.last_name`, ...ids)
  const m = new Map<number, any[]>()
  for (const r of rows) { if (!m.has(r.group_id)) m.set(r.group_id, []); m.get(r.group_id)!.push(r) }
  return m
}

app.get('/', async (c) => {
  const u = c.get('user')
  const { page, limit, offset } = pageParams(c)
  const q = c.req.query('q')?.trim(), subject = c.req.query('subject_id'), teacher = c.req.query('teacher_id')
  const status = c.req.query('status'), day = c.req.query('day')
  const pmin = c.req.query('price_min'), pmax = c.req.query('price_max'), smin = c.req.query('students_min'), smax = c.req.query('students_max')
  let where = ' WHERE 1=1'; const args: unknown[] = []
  if (u.role === 'TEACHER') { where += ` AND g.id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?)`; args.push(u.id) }
  else if (teacher) { where += ` AND g.id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?)`; args.push(Number(teacher)) }
  if (q) { where += ` AND (g.name LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')`; args.push(likeEsc(q), likeEsc(q)) }
  if (subject) { where += ` AND g.subject_id=?`; args.push(Number(subject)) }
  if (status) { where += ` AND g.status=?`; args.push(status) }
  else if (c.req.query('include_archived') !== '1') where += ` AND g.status<>'archived'`
  if (day) { where += ` AND EXISTS (SELECT 1 FROM group_schedules gs WHERE gs.group_id=g.id AND gs.weekday=? AND gs.effective_to IS NULL)`; args.push(Number(day)) }
  if (pmin) { where += ` AND g.monthly_price>=?`; args.push(Number(pmin)) }
  if (pmax) { where += ` AND g.monthly_price<=?`; args.push(Number(pmax)) }
  const cnt = `(SELECT COUNT(*) FROM student_group_history h WHERE h.group_id=g.id AND h.left_at IS NULL)`
  if (smin) { where += ` AND ${cnt}>=?`; args.push(Number(smin)) }
  if (smax) { where += ` AND ${cnt}<=?`; args.push(Number(smax)) }
  const from = ` FROM groups g JOIN subjects s ON s.id=g.subject_id${where}`
  const total = (await first<{ n: number }>(c.env.DB, `SELECT COUNT(*) n${from}`, ...args))!.n
  const items = await all<any>(c.env.DB,
    `SELECT g.id, g.name, g.subject_id, s.name subject_name, g.monthly_price, g.capacity, g.room, g.status, g.start_date, g.end_date, g.created_by, g.created_by_role, ${cnt} students_count${from} ORDER BY g.status='archived', g.name LIMIT ? OFFSET ?`, ...args, limit, offset)
  const ids = items.map(i => i.id)
  const [sch, tch] = await Promise.all([listSchedules(c.env.DB, ids), listTeachers(c.env.DB, ids)])
  return c.json({ items: items.map(i => ({ ...i, schedule: sch.get(i.id) ?? [], teachers: tch.get(i.id) ?? [] })), total, page, limit })
})

// ── Yaratish (ADMIN va TEACHER) ──
app.post('/', async (c) => {
  const u = c.get('user'), db = c.env.DB
  const d = parse(createSchema, await body(c))
  if (d.end_date && d.end_date < d.start_date) throw bad('Tugash sanasi boshlanish sanasidan oldin bo‘lishi mumkin emas')
  let teacherIds: number[], primary: number
  if (u.role === 'TEACHER') {
    teacherIds = [u.id]; primary = u.id // o‘qituvchi faqat o‘zi uchun yaratadi
  } else {
    teacherIds = [...new Set(d.teacher_ids ?? [])]
    if (!teacherIds.length) throw bad('Kamida bitta o‘qituvchi tanlang')
    primary = d.primary_teacher_id && teacherIds.includes(d.primary_teacher_id) ? d.primary_teacher_id : teacherIds[0]
    const ok = await activeTeacherCheck(db, teacherIds)
    if (ok.length !== teacherIds.length) throw bad('Tanlangan o‘qituvchilardan biri faol emas yoki topilmadi')
  }
  const subjectId = await resolveSubject(db, teacherIds, d.subject_id) // fan: o‘qituvchi fanidan avtomatik
  const status = u.role === 'ADMIN' ? (d.status ?? 'active') : 'active'
  const r = await run(db, `INSERT INTO groups (name, subject_id, monthly_price, capacity, room, start_date, end_date, status, note, created_by, created_by_role) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    d.name, subjectId, d.monthly_price, d.capacity, d.room ?? null, d.start_date, d.end_date ?? null, status, d.note ?? null, u.id, u.role)
  const gid = r.meta.last_row_id as number
  await db.batch([
    ...teacherIds.map(t => db.prepare(`INSERT INTO group_teachers (group_id, teacher_id, is_primary) VALUES (?,?,?)`).bind(gid, t, t === primary ? 1 : 0)),
    db.prepare(`INSERT INTO group_prices (group_id, price, effective_from, created_by) VALUES (?,?,?,?)`).bind(gid, d.monthly_price, '0001-01-01', u.id),
    ...scheduleStmts(db, gid, { days: d.days, start_time: d.start_time, end_time: d.end_time }, d.start_date < todayTk() ? d.start_date : d.start_date),
    auditStmt(db, c, { action: 'group.create', entity: 'group', entityId: gid, details: { name: d.name, subject_id: subjectId, teachers: teacherIds, price: d.monthly_price } })
  ])
  const subj = await first<any>(db, `SELECT name FROM subjects WHERE id=?`, subjectId)
  if (u.role === 'TEACHER') {
    await notifyAdmins(db, { type: 'teacher_group_created', title: 'O‘qituvchi yangi guruh yaratdi', body: `${u.last_name} ${u.first_name} "${d.name}" (${subj?.name}) guruhini yaratdi.`, link: `/admin/groups/${gid}` })
  } else {
    await notifyAdmins(db, { type: 'group_created', title: 'Yangi guruh yaratildi', body: `"${d.name}" (${subj?.name}) guruhi yaratildi.`, link: `/admin/groups/${gid}` }, u.id)
    await notifyUsers(db, teacherIds, { type: 'group_assigned', title: 'Sizga yangi guruh biriktirildi', body: `"${d.name}" (${subj?.name}) guruhi.`, link: `/teacher/groups/${gid}` })
  }
  return c.json({ id: gid, subject_id: subjectId, subject_name: subj?.name }, 201)
})

// ── Batafsil ──
export async function groupStudentsWithStatus(db: D1Database, groupId: number, onlyActive = true) {
  await ensureSynced(db)
  const rows = await all<any>(db, `
    SELECT st.id, st.first_name, st.last_name, st.phone, st.father_phone, st.mother_phone, st.admitted_at, st.status student_status,
           h.joined_at, h.left_at
      FROM student_group_history h JOIN students st ON st.id=h.student_id
     WHERE h.group_id=?${onlyActive ? ' AND h.left_at IS NULL' : ''} ORDER BY st.last_name, st.first_name`, groupId)
  const ids = rows.map(r => r.id)
  const [bal, frozen] = await Promise.all([loadBalances(db, { groupId }), frozenStudentIds(db, ids)])
  return rows.map(r => {
    const b = bal.get(`${r.id}:${groupId}`) ?? emptyBalance(r.id, groupId)
    const isFrozen = frozen.has(r.id)
    return { ...r, frozen: isFrozen, pay_status: isFrozen ? 'frozen' : b.status, debt: b.debt, paid: b.paid, credit: b.credit, oldest_unpaid_period: b.oldest_unpaid_period }
  })
}

app.get('/:id', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const g = await assertGroupAccess(c, id)
  const admin = isAdminCtx(c)
  const [teachers, schedule, students, att, prices] = await Promise.all([
    listTeachers(db, [id]).then(m => m.get(id) ?? []),
    currentSchedule(db, id),
    groupStudentsWithStatus(db, id),
    first<any>(db, `SELECT COUNT(DISTINCT s.id) sessions, SUM(CASE WHEN r.status IN ('present','late') THEN 1 ELSE 0 END) present, COUNT(r.id) marks,
        SUM(CASE WHEN r.status='absent' THEN 1 ELSE 0 END) absent, SUM(CASE WHEN r.status='late' THEN 1 ELSE 0 END) late, SUM(CASE WHEN r.status='excused' THEN 1 ELSE 0 END) excused
        FROM attendance_sessions s LEFT JOIN attendance_records r ON r.session_id=s.id WHERE s.group_id=? AND s.status='finalized'`, id),
    all(db, `SELECT id, price, effective_from, created_at FROM group_prices WHERE group_id=? ORDER BY effective_from DESC, id DESC`, id)
  ])
  const waiting = admin ? await all(db, `SELECT w.id, w.student_id, w.note, w.created_at, st.first_name, st.last_name, st.phone FROM waiting_list w JOIN students st ON st.id=w.student_id WHERE w.group_id=? AND w.status='waiting' ORDER BY w.created_at`, id) : []
  const creator = await first<any>(db, `SELECT first_name, last_name FROM users WHERE id=?`, g.created_by)
  const debtTotal = students.reduce((s, x) => s + x.debt, 0)
  return c.json({
    group: { ...g, creator_name: creator ? `${creator.last_name} ${creator.first_name}` : null },
    teachers, schedule, students, waiting, prices: admin ? prices : [],
    stats: {
      students_count: students.length, sessions: att?.sessions ?? 0,
      attendance_percent: att?.marks ? Math.round((att.present / att.marks) * 1000) / 10 : null,
      present: att?.present ?? 0, absent: att?.absent ?? 0, late: att?.late ?? 0, excused: att?.excused ?? 0,
      debt_total: debtTotal, debtors: students.filter(s => s.debt > 0).length
    },
    can_edit_full: admin
  })
})

// ── Tahrirlash ──
const adminPatch = createSchema.partial().extend({ price_effective_from: zDate.optional() })
const teacherPatch = z.object({
  name: zText(100).min(2, 'kamida 2 belgi').optional(), room: zOptText(60).optional(), note: zOptText(1000).optional(),
  capacity: z.coerce.number().int().min(1).max(500).optional(),
  days: days.optional(), start_time: zTime.optional(), end_time: zTime.optional()
}).strict()
const TEACHER_ALLOWED = ['name', 'room', 'note', 'capacity', 'days', 'start_time', 'end_time']

app.patch('/:id', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB, u = c.get('user')
  const g = await assertGroupAccess(c, id)
  const raw = (await body(c)) as Record<string, unknown>
  const admin = u.role === 'ADMIN'
  if (!admin) {
    const bad_keys = Object.keys(raw).filter(k => !TEACHER_ALLOWED.includes(k))
    if (bad_keys.length) throw forbidden('Bu maydonlarni o‘zgartirish huquqingiz yo‘q: ' + bad_keys.join(', '))
  }
  if (g.status === 'archived' && !(admin && raw.status && raw.status !== 'archived')) throw bad('Arxivlangan guruhni tahrirlab bo‘lmaydi. Avval qayta faollashtiring')
  const d: any = admin ? parse(adminPatch, raw) : parse(teacherPatch, raw)
  const n = await activeCount(db, id)
  if (d.capacity !== undefined && d.capacity < n) throw bad(`Sig‘im hozirgi o‘quvchilar sonidan (${n}) kam bo‘lishi mumkin emas`)
  const stmts: D1PreparedStatement[] = []
  const changes: Record<string, unknown> = {}
  let scheduleChanged = false, teachersChanged = false, statusChanged = false, priceRecalcFrom: string | null = null

  // Admin: o‘qituvchilar va fan
  let newTeacherIds: number[] | null = null
  if (admin && (d.teacher_ids || d.subject_id)) {
    const cur = (await all<any>(db, `SELECT teacher_id, is_primary FROM group_teachers WHERE group_id=?`, id))
    const ids = d.teacher_ids ? [...new Set<number>(d.teacher_ids)] : cur.map((x: any) => x.teacher_id)
    if (!ids.length) throw bad('Kamida bitta o‘qituvchi bo‘lishi kerak')
    const newly = ids.filter((t: number) => !cur.some((x: any) => x.teacher_id === t))
    if (newly.length) {
      const ok = await activeTeacherCheck(db, newly)
      if (ok.length !== newly.length) throw bad('Tanlangan o‘qituvchi faol emas yoki topilmadi')
    }
    const subjectId = await resolveSubject(db, ids, d.subject_id, g.subject_id)
    if (subjectId !== g.subject_id) { stmts.push(db.prepare(`UPDATE groups SET subject_id=? WHERE id=?`).bind(subjectId, id)); changes.subject_id = subjectId }
    if (d.teacher_ids) {
      const primary = d.primary_teacher_id && ids.includes(d.primary_teacher_id) ? d.primary_teacher_id : (cur.find((x: any) => x.is_primary && ids.includes(x.teacher_id))?.teacher_id ?? ids[0])
      stmts.push(db.prepare(`DELETE FROM group_teachers WHERE group_id=?`).bind(id))
      ids.forEach((t: number) => stmts.push(db.prepare(`INSERT INTO group_teachers (group_id, teacher_id, is_primary) VALUES (?,?,?)`).bind(id, t, t === primary ? 1 : 0)))
      newTeacherIds = newly; teachersChanged = true; changes.teachers = ids
    } else if (d.primary_teacher_id) {
      stmts.push(db.prepare(`UPDATE group_teachers SET is_primary=CASE WHEN teacher_id=? THEN 1 ELSE 0 END WHERE group_id=?`).bind(d.primary_teacher_id, id))
    }
  } else if (admin && d.primary_teacher_id) {
    stmts.push(db.prepare(`UPDATE group_teachers SET is_primary=CASE WHEN teacher_id=? THEN 1 ELSE 0 END WHERE group_id=?`).bind(d.primary_teacher_id, id))
  }

  const sets: string[] = [], vals: unknown[] = []
  for (const k of ['name', 'room', 'note', 'capacity', 'start_date', 'end_date'] as const) {
    if (d[k] !== undefined) { sets.push(`${k}=?`); vals.push(d[k] ?? null); changes[k] = d[k] }
  }
  if (admin && d.status && d.status !== g.status) {
    if (d.status === 'full' && n < (d.capacity ?? g.capacity)) throw bad('"To‘ldirilgan" holati faqat sig‘im to‘lganda qo‘yiladi')
    sets.push('status=?'); vals.push(d.status); changes.status = d.status; statusChanged = true
  }
  if (admin && d.monthly_price !== undefined && d.monthly_price !== g.monthly_price) {
    const eff = d.price_effective_from ?? todayTk()
    stmts.push(db.prepare(`INSERT INTO group_prices (group_id, price, effective_from, created_by) VALUES (?,?,?,?)`).bind(id, d.monthly_price, eff, u.id))
    // groups.monthly_price — joriy oy uchun amaldagi narx
    if (periodOf(eff) <= currentPeriod()) { sets.push('monthly_price=?'); vals.push(d.monthly_price) }
    changes.price = { price: d.monthly_price, effective_from: eff }; priceRecalcFrom = periodOf(eff)
  }
  if (sets.length) stmts.push(db.prepare(`UPDATE groups SET ${sets.join(', ')}, updated_at=? WHERE id=?`).bind(...vals, nowIso(), id))

  if (d.days || d.start_time || d.end_time) {
    const cur = await currentSchedule(db, id)
    const s = { days: d.days ?? cur.map(x => x.weekday), start_time: d.start_time ?? cur[0]?.start_time, end_time: d.end_time ?? cur[0]?.end_time }
    if (!s.start_time || !s.end_time) throw bad('Dars vaqtini kiriting')
    const eff = todayTk() < g.start_date ? g.start_date : todayTk()
    stmts.push(...scheduleStmts(db, id, s, eff)); scheduleChanged = true; changes.schedule = s
  }
  if (!stmts.length) return c.json({ ok: true, unchanged: true })
  stmts.push(auditStmt(db, c, { action: statusChanged && d.status === 'archived' ? 'group.archive' : 'group.update', entity: 'group', entityId: id, details: changes }))
  await db.batch(stmts)

  if (priceRecalcFrom) await syncObligations(db, { groupId: id, fromPeriod: priceRecalcFrom, recompute: true })
  await refreshGroupFullness(db, id)
  const name = d.name ?? g.name
  if (scheduleChanged) {
    const msg = { type: 'schedule_changed', title: 'Guruh jadvali o‘zgartirildi', body: `"${name}" guruhining dars jadvali yangilandi.` }
    await notifyAdmins(db, { ...msg, link: `/admin/groups/${id}` }, u.id)
    await notifyGroupTeachers(db, id, { ...msg, link: `/teacher/groups/${id}` }, u.id)
  }
  if (statusChanged && (d.status === 'frozen' || d.status === 'archived' || d.status === 'completed')) {
    await notifyGroupTeachers(db, id, { type: 'group_status', title: d.status === 'frozen' ? 'Guruh muzlatildi' : d.status === 'archived' ? 'Guruh arxivlandi' : 'Guruh yakunlandi', body: `"${name}" guruhi.`, link: `/teacher/groups/${id}` }, u.id)
  }
  if (teachersChanged && newTeacherIds?.length) {
    await notifyUsers(db, newTeacherIds, { type: 'group_assigned', title: 'Sizga yangi guruh biriktirildi', body: `"${name}" guruhi.`, link: `/teacher/groups/${id}` })
  }
  return c.json({ ok: true })
})

app.post('/:id/archive', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const g = await assertGroupAccess(c, id)
  if (g.status === 'archived') throw bad('Guruh allaqachon arxivlangan')
  await db.batch([
    db.prepare(`UPDATE groups SET status='archived', updated_at=? WHERE id=?`).bind(nowIso(), id),
    auditStmt(db, c, { action: 'group.archive', entity: 'group', entityId: id, details: { previous_status: g.status } })
  ])
  await notifyGroupTeachers(db, id, { type: 'group_status', title: 'Guruh arxivlandi', body: `"${g.name}" guruhi arxivlandi.`, link: `/teacher/groups/${id}` })
  return c.json({ ok: true })
})
app.post('/:id/restore', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const g = await assertGroupAccess(c, id)
  if (g.status !== 'archived') throw bad('Guruh arxivda emas')
  await db.batch([
    db.prepare(`UPDATE groups SET status='active', updated_at=? WHERE id=?`).bind(nowIso(), id),
    auditStmt(db, c, { action: 'group.restore', entity: 'group', entityId: id })
  ])
  await refreshGroupFullness(db, id)
  return c.json({ ok: true })
})

// ── Kutish ro‘yxati ──
app.post('/:id/waiting', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  await assertGroupAccess(c, id)
  const d = parse(z.object({ student_id: z.coerce.number().int().positive(), note: zOptText(300).optional() }), await body(c))
  if (!await first(db, `SELECT id FROM students WHERE id=?`, d.student_id)) throw notFound('O‘quvchi topilmadi')
  if (await first(db, `SELECT 1 x FROM student_group_history WHERE student_id=? AND group_id=? AND left_at IS NULL`, d.student_id, id)) throw bad('O‘quvchi allaqachon shu guruhda')
  if (await first(db, `SELECT 1 x FROM waiting_list WHERE student_id=? AND group_id=? AND status='waiting'`, d.student_id, id)) throw bad('O‘quvchi allaqachon kutish ro‘yxatida')
  const r = await run(db, `INSERT INTO waiting_list (student_id, group_id, note, created_by) VALUES (?,?,?,?)`, d.student_id, id, d.note ?? null, c.get('user').id)
  await audit(db, c, { action: 'waiting.add', entity: 'group', entityId: id, details: { student_id: d.student_id } })
  return c.json({ id: r.meta.last_row_id }, 201)
})

export default app
