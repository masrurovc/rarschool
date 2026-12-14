import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import {
  all, first, run, body, parse, intParam, pageParams, likeEsc, bad, notFound, conflict, HttpError, nowIso, todayTk, inList,
  zText, zOptText, zDate, zMoney, zMoneyPos, startOfTkDayUtc, endOfTkDayUtc, currentPeriod
} from '../util'
import { auditStmt, audit } from '../audit'
import { notifyAdmins, notifyUsers, groupTeacherIds } from '../notify'
import { ensureSynced, loadBalances, syncObligations, fmt, frozenStudentIds } from '../finance'
import { METHODS } from '../../shared/labels'

const app = new Hono<AppEnv>()
app.use('*', requireAuth, requireRole('ADMIN'))

const baseSelect = `
  SELECT p.id, p.student_id, st.first_name, st.last_name, p.group_id, g.name group_name, p.amount, p.paid_at, p.method, p.source, p.status, p.receipt_no, p.note, p.created_at, p.period,
    u.first_name cb_first, u.last_name cb_last,
    COALESCE((SELECT SUM(r.amount) FROM payment_refunds r WHERE r.payment_id=p.id),0) refunded
  FROM payments p JOIN students st ON st.id=p.student_id JOIN groups g ON g.id=p.group_id LEFT JOIN users u ON u.id=p.created_by`

app.get('/', async (c) => {
  const db = c.env.DB
  const { page, limit, offset } = pageParams(c)
  let where = ' WHERE 1=1'; const args: unknown[] = []
  const q = c.req.query('q')?.trim()
  if (q) { where += ` AND (st.first_name LIKE ? ESCAPE '\\' OR st.last_name LIKE ? ESCAPE '\\' OR p.receipt_no LIKE ? ESCAPE '\\' OR g.name LIKE ? ESCAPE '\\')`; args.push(likeEsc(q), likeEsc(q), likeEsc(q), likeEsc(q)) }
  const f = (k: string, sql: string) => { const v = c.req.query(k); if (v) { where += sql; args.push(v) } }
  f('group_id', ' AND p.group_id=?'); f('student_id', ' AND p.student_id=?'); f('method', ' AND p.method=?'); f('status', ' AND p.status=?')
  f('from', ' AND p.paid_at>=?'); f('to', ' AND p.paid_at<=?'); f('subject_id', ' AND g.subject_id=?')
  if (c.req.query('teacher_id')) { where += ` AND p.group_id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?)`; args.push(Number(c.req.query('teacher_id'))) }
  const total = (await first<any>(db, `SELECT COUNT(*) n FROM payments p JOIN students st ON st.id=p.student_id JOIN groups g ON g.id=p.group_id${where}`, ...args))!.n
  const sum = await first<any>(db, `SELECT COALESCE(SUM(CASE WHEN p.status='confirmed' THEN p.amount ELSE 0 END),0) total FROM payments p JOIN students st ON st.id=p.student_id JOIN groups g ON g.id=p.group_id${where}`, ...args)
  const items = await all(db, `${baseSelect}${where} ORDER BY p.paid_at DESC, p.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset)
  return c.json({ items, total, page, limit, sum_confirmed: sum?.total ?? 0 })
})

const paySchema = z.object({
  student_id: z.coerce.number().int().positive(), group_id: z.coerce.number().int().positive(),
  amount: zMoneyPos, paid_at: zDate.optional(), method: z.enum(['cash', 'click', 'bank']),
  note: zOptText(300).optional(), receipt_no: zOptText(60).optional(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'oy YYYY-MM ko‘rinishida bo‘lsin').nullish(),
  idempotency_key: z.string().trim().min(8).max(80).optional()
})

app.post('/', async (c) => {
  const db = c.env.DB, u = c.get('user')
  const d = parse(paySchema, await body(c))
  const paidAt = d.paid_at ?? todayTk()
  if (paidAt > todayTk()) throw bad('To‘lov sanasi kelajakda bo‘lishi mumkin emas')
  const st = await first<any>(db, `SELECT id, first_name, last_name FROM students WHERE id=?`, d.student_id)
  if (!st) throw notFound('O‘quvchi topilmadi')
  const g = await first<any>(db, `SELECT id, name FROM groups WHERE id=?`, d.group_id)
  if (!g) throw notFound('Guruh topilmadi')
  if (!await first(db, `SELECT 1 x FROM student_group_history WHERE student_id=? AND group_id=?`, d.student_id, d.group_id)) throw bad('O‘quvchi bu guruhga biriktirilmagan')
  await ensureSynced(db)
  await syncObligations(db, { studentId: d.student_id, groupId: d.group_id })

  if (d.period) {
    if (d.period > currentPeriod()) throw bad('Kelgusi oyni alohida tanlab bo‘lmaydi — summani avtomatik rejimda kiriting (oldindan to‘lov)')
    if (!await first(db, `SELECT 1 x FROM payment_obligations WHERE student_id=? AND group_id=? AND period=? AND amount>0`, d.student_id, d.group_id, d.period)) throw bad('Tanlangan oy uchun majburiyat yo‘q')
  }
  // Takroriy so‘rov himoyasi: bir xil idempotency_key bilan ikkinchi marta yozilmaydi
  if (d.idempotency_key) {
    const ex = await first<any>(db, `SELECT id FROM payments WHERE idempotency_key=?`, d.idempotency_key)
    if (ex) return c.json({ id: ex.id, duplicate: true })
  }
  let id: number
  try {
    const r = await db.prepare(`INSERT INTO payments (student_id, group_id, amount, paid_at, method, source, receipt_no, note, idempotency_key, created_by, period)
      VALUES (?,?,?,?,?,'manual', COALESCE(NULLIF(?,''), 'RMS-' || printf('%06d', (SELECT COALESCE(MAX(id),0)+1 FROM payments))), ?,?,?,?)`)
      .bind(d.student_id, d.group_id, d.amount, paidAt, d.method, d.receipt_no ?? '', d.note ?? null, d.idempotency_key ?? null, u.id, d.period ?? null).run()
    id = r.meta.last_row_id as number
  } catch (e: any) {
    if (String(e?.message).includes('UNIQUE') && d.idempotency_key) {
      const ex = await first<any>(db, `SELECT id FROM payments WHERE idempotency_key=?`, d.idempotency_key)
      if (ex) return c.json({ id: ex.id, duplicate: true })
    }
    throw e
  }
  await audit(db, c, { action: 'payment.create', entity: 'payment', entityId: id, details: { student_id: d.student_id, group_id: d.group_id, amount: d.amount, method: d.method, paid_at: paidAt } })
  const bal = (await loadBalances(db, { studentId: d.student_id })).get(`${d.student_id}:${d.group_id}`)
  await notifyAdmins(db, { type: 'payment_received', title: 'To‘lov qabul qilindi', body: `${st.last_name} ${st.first_name} — ${fmt(d.amount)} so‘m (${METHODS[d.method]}), "${g.name}". Qolgan qarz: ${fmt(bal?.debt ?? 0)} so‘m.`, link: `/admin/students/${d.student_id}` })
  return c.json({ id, balance: bal ?? null }, 201)
})


// ── Oldingi / qo‘lda qarz: o‘tgan oy uchun majburiyatni kiritish yoki tuzatish ──
const oblSchema = z.object({
  student_id: z.coerce.number().int().positive(), group_id: z.coerce.number().int().positive(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'oy YYYY-MM ko‘rinishida bo‘lsin'),
  amount: zMoney, note: zOptText(300).optional()
})
app.post('/obligations', async (c) => {
  const db = c.env.DB
  const d = parse(oblSchema, await body(c))
  if (d.period > currentPeriod()) throw bad('Kelgusi oy uchun qarz kiritib bo‘lmaydi')
  const st = await first<any>(db, `SELECT id FROM students WHERE id=?`, d.student_id)
  if (!st) throw notFound('O‘quvchi topilmadi')
  if (!await first(db, `SELECT 1 x FROM student_group_history WHERE student_id=? AND group_id=?`, d.student_id, d.group_id)) throw bad('O‘quvchi bu guruhga biriktirilmagan')
  const ex = await first<any>(db, `SELECT id, amount FROM payment_obligations WHERE student_id=? AND group_id=? AND period=?`, d.student_id, d.group_id, d.period)
  const note = d.note ?? 'Qo‘lda kiritilgan'
  if (ex) await run(db, `UPDATE payment_obligations SET amount=?, note=?, manual=1, updated_at=? WHERE id=?`, d.amount, note, nowIso(), ex.id)
  else await run(db, `INSERT INTO payment_obligations (student_id, group_id, period, base_price, amount, note, manual) VALUES (?,?,?,?,?,?,1)`, d.student_id, d.group_id, d.period, d.amount, d.amount, note)
  await audit(db, c, { action: 'obligation.manual', entity: 'student', entityId: d.student_id, details: { group_id: d.group_id, period: d.period, amount: d.amount, before: ex?.amount ?? null, note } })
  const bal = (await loadBalances(db, { studentId: d.student_id })).get(`${d.student_id}:${d.group_id}`)
  return c.json({ ok: true, balance: bal ?? null }, ex ? 200 : 201)
})

app.get('/:id', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const p = await first<any>(db, `${baseSelect} WHERE p.id=?`, id)
  if (!p) throw notFound('To‘lov topilmadi')
  const refunds = await all(db, `SELECT r.id, r.amount, r.kind, r.reason, r.refunded_at, r.created_at, u.first_name, u.last_name FROM payment_refunds r JOIN users u ON u.id=r.created_by WHERE r.payment_id=? ORDER BY r.id`, id)
  return c.json({ payment: p, refunds })
})

const refundSchema = z.object({ reason: zText(300).min(3, 'sababni yozing (kamida 3 belgi)'), amount: zMoneyPos.optional() })

async function doRefund(c: any, kind: 'void' | 'refund') {
  const id = intParam(c, 'id'), db = c.env.DB, u = c.get('user')
  const d = parse(refundSchema, await body(c))
  const p = await first<any>(db, `SELECT p.*, st.first_name, st.last_name, g.name group_name FROM payments p JOIN students st ON st.id=p.student_id JOIN groups g ON g.id=p.group_id WHERE p.id=?`, id)
  if (!p) throw notFound('To‘lov topilmadi')
  if (p.status === 'voided') throw conflict('To‘lov allaqachon bekor qilingan')
  const done = (await first<any>(db, `SELECT COALESCE(SUM(amount),0) s FROM payment_refunds WHERE payment_id=?`, id))!.s
  const remaining = p.amount - done
  if (remaining <= 0) throw conflict('To‘lov to‘liq qaytarilgan')
  const amount = kind === 'void' ? remaining : (d.amount ?? remaining)
  if (amount > remaining) throw bad(`Qaytariladigan summa qoldiqdan (${fmt(remaining)} so‘m) oshmasin`)
  const stmts = [
    db.prepare(`INSERT INTO payment_refunds (payment_id, amount, kind, reason, refunded_at, created_by) VALUES (?,?,?,?,?,?)`).bind(id, amount, kind, d.reason, todayTk(), u.id),
    auditStmt(db, c, { action: kind === 'void' ? 'payment.void' : 'payment.refund', entity: 'payment', entityId: id, details: { amount, reason: d.reason } })
  ]
  if (kind === 'void') stmts.splice(1, 0, db.prepare(`UPDATE payments SET status='voided', voided_at=?, updated_at=? WHERE id=?`).bind(nowIso(), nowIso(), id))
  await db.batch(stmts)
  await notifyAdmins(db, { type: 'payment_voided', title: kind === 'void' ? 'To‘lov bekor qilindi' : 'To‘lov qaytarildi', body: `${p.last_name} ${p.first_name}: ${fmt(amount)} so‘m (${p.group_name}). Sabab: ${d.reason}. Bajardi: ${u.last_name} ${u.first_name}.`, link: `/admin/students/${p.student_id}` })
  return c.json({ ok: true, amount })
}
app.post('/:id/void', (c) => doRefund(c, 'void'))
app.post('/:id/refund', (c) => doRefund(c, 'refund'))

// ── Qarzdorlar ──
app.get('/_/debts', async (c) => {
  const db = c.env.DB
  await ensureSynced(db)
  const { page, limit, offset } = pageParams(c)
  const status = c.req.query('status'), groupId = c.req.query('group_id'), subject = c.req.query('subject_id'), teacher = c.req.query('teacher_id'), q = c.req.query('q')?.trim().toLowerCase()
  const bal = [...(await loadBalances(db)).values()].filter(b => b.debt > 0)
  if (!bal.length) return c.json({ items: [], total: 0, page, limit, total_debt: 0 })
  const sids = [...new Set(bal.map(b => b.student_id))], gids = [...new Set(bal.map(b => b.group_id))]
  const stu = new Map<number, any>(), grp = new Map<number, any>()
  for (let i = 0; i < sids.length; i += 80) for (const r of await all<any>(db, `SELECT id, first_name, last_name, phone, father_phone, mother_phone FROM students WHERE id IN (${inList(sids.slice(i, i + 80).length)})`, ...sids.slice(i, i + 80))) stu.set(r.id, r)
  for (let i = 0; i < gids.length; i += 80) for (const r of await all<any>(db, `SELECT g.id, g.name, g.subject_id, sb.name subject_name FROM groups g JOIN subjects sb ON sb.id=g.subject_id WHERE g.id IN (${inList(gids.slice(i, i + 80).length)})`, ...gids.slice(i, i + 80))) grp.set(r.id, r)
  const tg = teacher ? new Set((await all<any>(db, `SELECT group_id FROM group_teachers WHERE teacher_id=?`, Number(teacher))).map(r => r.group_id)) : null
  const frozen = await frozenStudentIds(db, sids)
  let rows = bal.map(b => ({ ...b, student: stu.get(b.student_id), group: grp.get(b.group_id), frozen: frozen.has(b.student_id) })).filter(r => r.student && r.group)
  if (status) rows = rows.filter(r => r.status === status)
  if (groupId) rows = rows.filter(r => r.group_id === Number(groupId))
  if (subject) rows = rows.filter(r => r.group.subject_id === Number(subject))
  if (tg) rows = rows.filter(r => tg.has(r.group_id))
  if (q) rows = rows.filter(r => `${r.student.last_name} ${r.student.first_name}`.toLowerCase().includes(q) || `${r.student.first_name} ${r.student.last_name}`.toLowerCase().includes(q))
  rows.sort((a, b) => b.debt - a.debt)
  const totalDebt = rows.reduce((s, r) => s + r.debt, 0)
  const items = rows.slice(offset, offset + limit).map(r => ({
    student_id: r.student_id, first_name: r.student.first_name, last_name: r.student.last_name, phone: r.student.phone || r.student.father_phone || r.student.mother_phone,
    group_id: r.group_id, group_name: r.group.name, subject_name: r.group.subject_name, obligations: r.obligations, paid: r.paid, debt: r.debt, status: r.status, oldest_unpaid_period: r.oldest_unpaid_period, frozen: r.frozen
  }))
  return c.json({ items, total: rows.length, page, limit, total_debt: totalDebt })
})

app.post('/_/sync', async (c) => {
  const r = await syncObligations(c.env.DB)
  await audit(c.env.DB, c, { action: 'finance.sync_obligations', details: { created: r.created, updated: r.updated } })
  return c.json({ created: r.created, updated: r.updated })
})

export default app
