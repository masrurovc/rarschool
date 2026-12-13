// Guruh, o‘quvchi, jadval bilan bog‘liq umumiy biznes-qoidalar.
import type { Context } from 'hono'
import type { AppEnv } from './env'
import { all, first, run, HttpError, notFound, forbidden, bad, todayTk, isoWeekday, nowIso, addDays } from './util'
import { notifyAdmins } from './notify'

export const isAdminCtx = (c: Context<AppEnv>) => c.get('user').role === 'ADMIN'

/** BOLA/IDOR himoyasi: o‘qituvchi faqat o‘ziga biriktirilgan guruhga kira oladi. */
export async function assertGroupAccess(c: Context<AppEnv>, groupId: number): Promise<any> {
  const g = await first<any>(c.env.DB, `SELECT g.*, s.name subject_name FROM groups g JOIN subjects s ON s.id=g.subject_id WHERE g.id=?`, groupId)
  if (!g) throw notFound('Guruh topilmadi')
  if (!isAdminCtx(c)) {
    const link = await first(c.env.DB, `SELECT 1 x FROM group_teachers WHERE group_id=? AND teacher_id=?`, groupId, c.get('user').id)
    if (!link) throw notFound('Guruh topilmadi') // mavjudligini ham oshkor qilmaymiz
  }
  return g
}

export async function myGroupIds(db: D1Database, teacherId: number): Promise<number[]> {
  return (await all<{ group_id: number }>(db, `SELECT group_id FROM group_teachers WHERE teacher_id=?`, teacherId)).map(r => r.group_id)
}

// ── Jadval ──
export interface ScheduleInput { days: number[]; start_time: string; end_time: string }
export async function currentSchedule(db: D1Database, groupId: number, date = todayTk()) {
  return all<{ id: number; weekday: number; start_time: string; end_time: string; effective_from: string }>(db,
    `SELECT id, weekday, start_time, end_time, effective_from FROM group_schedules
      WHERE group_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY weekday`, groupId, date, date)
}
export function scheduleStmts(db: D1Database, groupId: number, s: ScheduleInput, from: string): D1PreparedStatement[] {
  if (s.end_time <= s.start_time) throw bad('Tugash vaqti boshlanish vaqtidan keyin bo‘lsin')
  const days = [...new Set(s.days)].sort()
  if (!days.length || days.some(d => !Number.isInteger(d) || d < 1 || d > 7)) throw bad('Dars kunlarini tanlang')
  return [
    // bugundan boshlangan (hali hech qanday dars o‘tmagan) qatorlar o‘chiriladi, qolganlari yopiladi — eski davomat tarixi o‘zgarmaydi
    db.prepare(`DELETE FROM group_schedules WHERE group_id=? AND effective_from>=?`).bind(groupId, from),
    db.prepare(`UPDATE group_schedules SET effective_to=? WHERE group_id=? AND effective_to IS NULL AND effective_from<?`).bind(addDays(from, -1), groupId, from),
    ...days.map(d => db.prepare(`INSERT INTO group_schedules (group_id, weekday, start_time, end_time, effective_from) VALUES (?,?,?,?,?)`).bind(groupId, d, s.start_time, s.end_time, from))
  ]
}
export async function hasLesson(db: D1Database, group: { id: number; start_date: string; end_date: string | null }, date: string) {
  if (date < group.start_date || (group.end_date && date > group.end_date)) return false
  const r = await first(db, `SELECT 1 x FROM group_schedules WHERE group_id=? AND weekday=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)`, group.id, isoWeekday(date), date, date)
  return !!r
}

// ── A'zolik / sig‘im ──
export async function activeCount(db: D1Database, groupId: number): Promise<number> {
  return (await first<{ n: number }>(db, `SELECT COUNT(*) n FROM student_group_history WHERE group_id=? AND left_at IS NULL`, groupId))?.n ?? 0
}

/** Sig‘im to‘lsa 'full', bo‘shasa 'active' holatga o‘tkazadi. */
export async function refreshGroupFullness(db: D1Database, groupId: number) {
  const g = await first<any>(db, `SELECT id, name, status, capacity FROM groups WHERE id=?`, groupId)
  if (!g) return
  const n = await activeCount(db, groupId)
  if (g.status === 'active' && n >= g.capacity) {
    await run(db, `UPDATE groups SET status='full', updated_at=? WHERE id=?`, nowIso(), groupId)
    await notifyAdmins(db, { type: 'group_full', title: 'Guruh sig‘imi to‘ldi', body: `"${g.name}" guruhi to‘ldi (${n}/${g.capacity}).`, link: `/admin/groups/${groupId}`, dedupeKey: `full:${groupId}:${n}` })
  } else if (g.status === 'full' && n < g.capacity) {
    await run(db, `UPDATE groups SET status='active', updated_at=? WHERE id=?`, nowIso(), groupId)
  }
}

export async function refreshStudentStatus(db: D1Database, studentId: number) {
  const s = await first<any>(db, `SELECT status FROM students WHERE id=?`, studentId)
  if (!s || s.status === 'archived') return
  const act = await first(db, `SELECT 1 x FROM student_group_history WHERE student_id=? AND left_at IS NULL`, studentId)
  let st = 'unassigned'
  if (act) st = 'active'
  else {
    const last = await first<any>(db, `SELECT end_reason FROM student_group_history WHERE student_id=? ORDER BY id DESC LIMIT 1`, studentId)
    if (last?.end_reason === 'completed') st = 'completed'
  }
  if (st !== s.status) await run(db, `UPDATE students SET status=?, updated_at=? WHERE id=?`, st, nowIso(), studentId)
}

export async function assertCapacity(db: D1Database, group: any, force: boolean) {
  const n = await activeCount(db, group.id)
  if (n >= group.capacity) {
    if (!force) throw new HttpError(409, `Guruh to‘lgan (${n}/${group.capacity}). Limitni oshirib qo‘shish yoki kutish ro‘yxatiga qo‘yish mumkin`, 'capacity_full')
    await run(db, `UPDATE groups SET capacity=?, updated_at=? WHERE id=?`, n + 1, nowIso(), group.id)
  }
}

export async function assertGroupWritable(g: any) {
  if (g.status === 'archived') throw bad('Arxivlangan guruhga o‘zgartirish kiritib bo‘lmaydi');
}

export async function teacherSubjects(db: D1Database, teacherId: number) {
  return all<{ id: number; name: string }>(db, `SELECT s.id, s.name FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id WHERE ts.teacher_id=? ORDER BY s.name`, teacherId)
}

/** Guruh fani o‘qituvchilarning biriktirilgan fanlaridan avtomatik olinadi; mos kelmasa rad etiladi. */
export async function resolveSubject(db: D1Database, teacherIds: number[], requestedSubjectId?: number | null, preferId?: number | null): Promise<number> {
  if (!teacherIds.length) throw bad('Kamida bitta o‘qituvchi tanlang')
  const lists = await Promise.all(teacherIds.map(t => teacherSubjects(db, t)))
  const names = await Promise.all(teacherIds.map(async t => { const u = await first<any>(db, `SELECT first_name, last_name FROM users WHERE id=?`, t); return u ? `${u.last_name} ${u.first_name}` : String(t) }))
  lists.forEach((l, i) => { if (!l.length) throw bad(`${names[i]} o‘qituvchisiga fan biriktirilmagan`) })
  let common = lists[0].map(s => s.id).filter(id => lists.every(l => l.some(s => s.id === id)))
  if (!common.length) throw bad('Tanlangan o‘qituvchilarning fanlari mos kelmaydi. Bir xil fan o‘qitadigan o‘qituvchilarni tanlang')
  if (requestedSubjectId) {
    if (!common.includes(requestedSubjectId)) throw bad('Tanlangan fan o‘qituvchi(lar)ga biriktirilgan fanlarga mos emas')
    return requestedSubjectId
  }
  if (preferId && common.includes(preferId)) return preferId
  if (common.length > 1) throw new HttpError(400, 'O‘qituvchida bir nechta fan bor. Guruh faniga mosini tanlang', 'subject_required')
  return common[0]
}

export function activeTeacherCheck(db: D1Database, ids: number[]) {
  return all<any>(db, `SELECT id FROM users WHERE role='TEACHER' AND is_active=1 AND id IN (${ids.map(() => '?').join(',')})`, ...ids)
}
export { forbidden }
