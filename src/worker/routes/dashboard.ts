import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, todayTk, currentPeriod, inList, startOfTkDayUtc, endOfTkDayUtc, monthEnd, addDays } from '../util'
import { ensureSynced, loadBalances } from '../finance'
import { todayLessons, checkMissedAttendance } from './attendance'
import { currentSchedule } from '../domain'

const app = new Hono<AppEnv>()
app.use('*', requireAuth)

export const NET = `(p.amount - COALESCE((SELECT SUM(r.amount) FROM payment_refunds r WHERE r.payment_id=p.id),0))`

app.get('/admin', requireRole('ADMIN'), async (c) => {
  const db = c.env.DB, today = todayTk(), cur = currentPeriod()
  await ensureSynced(db)
  c.executionCtx.waitUntil(checkMissedAttendance(db).catch(() => {}))
  const one = async (sql: string, ...a: unknown[]) => ((await first<any>(db, sql, ...a)) ?? {}) as any
  const [stu, grp, tch, incToday, incMonth] = await Promise.all([
    one(`SELECT COUNT(*) total, SUM(status='active') active, SUM(status='unassigned') unassigned FROM students WHERE status<>'archived'`),
    one(`SELECT COUNT(*) total, SUM(status IN ('active','full')) active FROM groups WHERE status<>'archived'`),
    one(`SELECT COUNT(*) total, SUM(is_active) active FROM users WHERE role='TEACHER'`),
    one(`SELECT COALESCE(SUM(${NET}),0) s FROM payments p WHERE p.status='confirmed' AND p.paid_at=?`, today),
    one(`SELECT COALESCE(SUM(${NET}),0) s FROM payments p WHERE p.status='confirmed' AND p.paid_at>=? AND p.paid_at<=?`, cur + '-01', monthEnd(cur))
  ])
  const from30 = addDays(today, -29)
  const months: string[] = []; { let [y, m] = cur.split('-').map(Number); for (let i = 0; i < 12; i++) { months.unshift(`${y}-${String(m).padStart(2, '0')}`); m--; if (m === 0) { m = 12; y-- } } }
  const [lessons, balMap, monthly, methods, attDaily, perGroup, recentPayments, recentSessions, notifications] = await Promise.all([
    todayLessons(db), loadBalances(db),
    all<any>(db, `SELECT substr(p.paid_at,1,7) period, COALESCE(SUM(${NET}),0) total FROM payments p WHERE p.status='confirmed' AND p.paid_at>=? GROUP BY 1`, months[0] + '-01'),
    all<any>(db, `SELECT p.method, COALESCE(SUM(${NET}),0) total FROM payments p WHERE p.status='confirmed' AND p.paid_at>=? AND p.paid_at<=? GROUP BY p.method`, cur + '-01', monthEnd(cur)),
    all<any>(db, `SELECT s.lesson_date date, SUM(r.status IN ('present','late')) came, COUNT(r.id) marked FROM attendance_sessions s JOIN attendance_records r ON r.session_id=s.id WHERE s.lesson_date>=? AND s.lesson_date<=? GROUP BY s.lesson_date ORDER BY s.lesson_date`, from30, today),
    all<any>(db, `SELECT g.id, g.name, (SELECT COUNT(*) FROM student_group_history h WHERE h.group_id=g.id AND h.left_at IS NULL) n FROM groups g WHERE g.status<>'archived' ORDER BY n DESC, g.name LIMIT 12`),
    all(db, `SELECT p.id, p.amount, p.method, p.paid_at, p.status, st.first_name, st.last_name, g.name group_name FROM payments p JOIN students st ON st.id=p.student_id JOIN groups g ON g.id=p.group_id ORDER BY p.id DESC LIMIT 6`),
    all(db, `SELECT s.id, s.group_id, s.lesson_date, s.status, g.name group_name, u.first_name, u.last_name, SUM(r.status IN ('present','late')) came, COUNT(r.id) marked FROM attendance_sessions s JOIN groups g ON g.id=s.group_id LEFT JOIN users u ON u.id=s.submitted_by LEFT JOIN attendance_records r ON r.session_id=s.id GROUP BY s.id ORDER BY s.updated_at DESC LIMIT 6`),
    all(db, `SELECT id, type, title, body, link, is_read, created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 6`, c.get('user').id)
  ])
  const marked = lessons.reduce((s, l) => s + l.present + l.late + l.absent + l.excused, 0)
  const came = lessons.reduce((s, l) => s + l.present + l.late, 0)
  const bal = [...balMap.values()]
  const debtTotal = bal.reduce((s, b) => s + b.debt, 0)
  const debtStats = {
    paid: new Set(bal.filter(b => b.status === 'paid').map(b => b.student_id)).size,
    partial: bal.filter(b => b.status === 'partial').length, unpaid: bal.filter(b => b.status === 'unpaid').length,
    partial_sum: bal.filter(b => b.status === 'partial').reduce((s, b) => s + b.debt, 0), unpaid_sum: bal.filter(b => b.status === 'unpaid').reduce((s, b) => s + b.debt, 0)
  }
  // ro‘yxatlar
  const topDebtors = [...bal].filter(b => b.debt > 0).sort((a, b) => b.debt - a.debt).slice(0, 6)
  let debtors: any[] = []
  if (topDebtors.length) {
    const sids = [...new Set(topDebtors.map(b => b.student_id))], gids = [...new Set(topDebtors.map(b => b.group_id))]
    const st = await all<any>(db, `SELECT id, first_name, last_name FROM students WHERE id IN (${inList(sids.length)})`, ...sids)
    const gr = await all<any>(db, `SELECT id, name FROM groups WHERE id IN (${inList(gids.length)})`, ...gids)
    debtors = topDebtors.map(b => ({ student_id: b.student_id, group_id: b.group_id, debt: b.debt, status: b.status, first_name: st.find(s => s.id === b.student_id)?.first_name, last_name: st.find(s => s.id === b.student_id)?.last_name, group_name: gr.find(g => g.id === b.group_id)?.name }))
  }
  const nowTk = new Date(Date.now() + 5 * 3600_000).toISOString().slice(11, 16)
  const missing: any[] = []
  const lateL = lessons.filter(l => l.session_status !== 'finalized' && l.end_time <= nowTk)
  const tsAll = await Promise.all(lateL.map(l => all<any>(db, `SELECT u.first_name, u.last_name FROM group_teachers gt JOIN users u ON u.id=gt.teacher_id WHERE gt.group_id=?`, l.group_id)))
  for (const [i, l] of lateL.entries()) {
    const ts = tsAll[i]
    missing.push({ group_id: l.group_id, group_name: l.name, start_time: l.start_time, end_time: l.end_time, teachers: ts.map(t => `${t.last_name} ${t.first_name}`) })
  }
  return c.json({
    cards: {
      students_total: stu.total ?? 0, students_active: stu.active ?? 0, students_unassigned: stu.unassigned ?? 0,
      groups_total: grp.total ?? 0, groups_active: grp.active ?? 0, teachers_total: tch.total ?? 0, teachers_active: tch.active ?? 0,
      lessons_today: lessons.length, attendance_percent_today: marked ? Math.round((came / marked) * 1000) / 10 : null,
      income_today: incToday.s ?? 0, income_month: incMonth.s ?? 0, debt_total: debtTotal
    },
    charts: {
      monthly_income: months.map(m => ({ period: m, total: monthly.find(x => x.period === m)?.total ?? 0 })),
      methods: methods, attendance: attDaily.map(a => ({ date: a.date, percent: a.marked ? Math.round((a.came / a.marked) * 1000) / 10 : 0 })),
      students_per_group: perGroup, debt: debtStats
    },
    recent_payments: recentPayments, recent_sessions: recentSessions, notifications, debtors, missing_attendance: missing
  })
})

app.get('/teacher', requireRole('TEACHER'), async (c) => {
  const db = c.env.DB, u = c.get('user'), today = todayTk()
  const lessons = await todayLessons(db, { teacherId: u.id })
  const groups = await all<any>(db, `SELECT g.id, g.name, g.status, g.capacity, sb.name subject_name,
      (SELECT COUNT(*) FROM student_group_history h WHERE h.group_id=g.id AND h.left_at IS NULL) students_count
      FROM group_teachers gt JOIN groups g ON g.id=gt.group_id JOIN subjects sb ON sb.id=g.subject_id WHERE gt.teacher_id=? AND g.status<>'archived' ORDER BY g.name`, u.id)
  const gids = groups.map(g => g.id)
  const sch = gids.length ? await all<any>(db, `SELECT group_id, weekday, start_time, end_time FROM group_schedules WHERE group_id IN (${inList(gids.length)}) AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY weekday`, ...gids, today, today) : []
  const marked = lessons.reduce((s, l) => s + l.present + l.late + l.absent + l.excused, 0)
  const came = lessons.reduce((s, l) => s + l.present + l.late, 0)
  const unread = (await first<any>(db, `SELECT COUNT(*) n FROM notifications WHERE user_id=? AND is_read=0`, u.id))!.n
  return c.json({
    date: today, lessons, unread,
    groups: groups.map(g => ({ ...g, schedule: sch.filter(s => s.group_id === g.id), today_lesson: lessons.find(l => l.group_id === g.id) ?? null })),
    summary: {
      lessons: lessons.length, submitted: lessons.filter(l => l.session_status === 'finalized').length, pending: lessons.filter(l => l.session_status !== 'finalized').length,
      students_total: groups.reduce((s, g) => s + g.students_count, 0), marked, came, percent: marked ? Math.round((came / marked) * 1000) / 10 : null
    }
  })
})

export default app
