import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, run, body, parse, intParam, pageParams, bad, notFound, conflict, nowIso, todayTk, zText, zOptText, zDate, zMoney, zMoneyPos, isDate, startOfTkDayUtc, endOfTkDayUtc } from '../util'
import { audit, auditStmt } from '../audit'
import { shiftTotals, fmt } from '../finance'
import { notifyAdmins } from '../notify'

const app = new Hono<AppEnv>()
app.use('*', requireAuth, requireRole('ADMIN'))

async function register(db: D1Database) { return (await first<any>(db, `SELECT * FROM cash_registers WHERE is_active=1 ORDER BY id LIMIT 1`))! }
async function openShift(db: D1Database) {
  return first<any>(db, `SELECT s.*, u.first_name, u.last_name FROM cash_shifts s JOIN users u ON u.id=s.opened_by WHERE s.status='open' ORDER BY s.id DESC LIMIT 1`)
}

app.get('/current', async (c) => {
  const db = c.env.DB
  const reg = await register(db), shift = await openShift(db)
  if (!shift) {
    const last = await first<any>(db, `SELECT closed_at, actual_balance FROM cash_shifts WHERE status='closed' ORDER BY id DESC LIMIT 1`)
    return c.json({ register: reg, shift: null, last_closed: last })
  }
  return c.json({ register: reg, shift, totals: await shiftTotals(db, shift) })
})

app.post('/open', async (c) => {
  const db = c.env.DB
  const d = parse(z.object({ opening_balance: zMoney }), await body(c))
  const reg = await register(db)
  if (await openShift(db)) throw conflict('Kassa allaqachon ochiq')
  try {
    const r = await run(db, `INSERT INTO cash_shifts (register_id, opened_by, opened_at, opening_balance) VALUES (?,?,?,?)`, reg.id, c.get('user').id, nowIso(), d.opening_balance)
    await audit(db, c, { action: 'cash.open', entity: 'cash_shift', entityId: r.meta.last_row_id as number, details: d })
    return c.json({ id: r.meta.last_row_id }, 201)
  } catch (e: any) { if (String(e?.message).includes('UNIQUE')) throw conflict('Kassa allaqachon ochiq'); throw e }
})

app.post('/close', async (c) => {
  const db = c.env.DB
  const d = parse(z.object({ actual_balance: zMoney, note: zOptText(300).optional() }), await body(c))
  const shift = await openShift(db)
  if (!shift) throw bad('Ochiq kassa yo‘q')
  const closedAt = nowIso()
  const t = await shiftTotals(db, { ...shift, closed_at: closedAt })
  const diff = d.actual_balance - t.expected_balance
  await db.batch([
    db.prepare(`UPDATE cash_shifts SET status='closed', closed_by=?, closed_at=?, expected_balance=?, actual_balance=?, difference=?, note=?, updated_at=? WHERE id=? AND status='open'`)
      .bind(c.get('user').id, closedAt, t.expected_balance, d.actual_balance, diff, d.note ?? null, closedAt, shift.id),
    auditStmt(db, c, { action: 'cash.close', entity: 'cash_shift', entityId: shift.id, details: { expected: t.expected_balance, actual: d.actual_balance, difference: diff } })
  ])
  if (diff !== 0) await notifyAdmins(db, { type: 'cash_diff', title: 'Kassada farq aniqlandi', body: `Kassa yopildi: tizimda ${fmt(t.expected_balance)}, haqiqatda ${fmt(d.actual_balance)} so‘m (farq ${diff > 0 ? '+' : ''}${fmt(diff)}).`, link: '/admin/cash' })
  return c.json({ ok: true, expected: t.expected_balance, actual: d.actual_balance, difference: diff })
})

app.get('/shifts', async (c) => {
  const db = c.env.DB
  const { page, limit, offset } = pageParams(c, 15)
  const total = (await first<any>(db, `SELECT COUNT(*) n FROM cash_shifts`))!.n
  const items = await all(db, `SELECT s.*, u.first_name, u.last_name FROM cash_shifts s JOIN users u ON u.id=s.opened_by ORDER BY s.id DESC LIMIT ? OFFSET ?`, limit, offset)
  return c.json({ items, total, page, limit })
})

app.get('/shifts/:id', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const shift = await first<any>(db, `SELECT * FROM cash_shifts WHERE id=?`, id)
  if (!shift) throw notFound()
  const to = shift.closed_at ?? new Date(Date.now() + 1000).toISOString()
  return c.json({
    shift, totals: await shiftTotals(db, shift),
    payments: await all(db, `SELECT p.id, p.amount, p.method, p.created_at, st.first_name, st.last_name FROM payments p JOIN students st ON st.id=p.student_id WHERE p.created_at>=? AND p.created_at<=? ORDER BY p.id`, shift.opened_at, to),
    expenses: await all(db, `SELECT id, category, amount, note, status FROM expenses WHERE created_at>=? AND created_at<=? ORDER BY id`, shift.opened_at, to)
  })
})

/** Kunlik kassa hisoboti (Asia/Tashkent sutkasi bo‘yicha). */
export async function dailyCashReport(db: D1Database, date: string) {
  const from = startOfTkDayUtc(date), to = endOfTkDayUtc(date)
  const inc = await all<any>(db, `SELECT method, COALESCE(SUM(amount),0) total, COUNT(*) n FROM payments WHERE created_at>=? AND created_at<? GROUP BY method`, from, to)
  const ref = await all<any>(db, `SELECT p.method, COALESCE(SUM(r.amount),0) total FROM payment_refunds r JOIN payments p ON p.id=r.payment_id WHERE r.created_at>=? AND r.created_at<? GROUP BY p.method`, from, to)
  const exp = await all<any>(db, `SELECT category, paid_from, COALESCE(SUM(amount),0) total FROM expenses WHERE status='active' AND created_at>=? AND created_at<? GROUP BY category, paid_from`, from, to)
  const m = (rows: any[], k: string) => rows.find(r => r.method === k)?.total ?? 0
  const shifts = await all(db, `SELECT id, opened_at, closed_at, opening_balance, expected_balance, actual_balance, difference, status FROM cash_shifts WHERE opened_at<? AND (closed_at IS NULL OR closed_at>=?) ORDER BY id`, to, from)
  const income = { cash: m(inc, 'cash'), click: m(inc, 'click'), bank: m(inc, 'bank') }
  const refunds = { cash: m(ref, 'cash'), click: m(ref, 'click'), bank: m(ref, 'bank') }
  const expenses = exp.reduce((s, e) => s + e.total, 0)
  const total = income.cash + income.click + income.bank - refunds.cash - refunds.click - refunds.bank
  return { date, income, refunds, expenses_by_category: exp, expenses_total: expenses, income_total: total, net: total - expenses, shifts }
}
app.get('/daily', async (c) => {
  const date = c.req.query('date') || todayTk()
  if (!isDate(date)) throw bad('Sana noto‘g‘ri')
  return c.json(await dailyCashReport(c.env.DB, date))
})

// ── Xarajatlar ──
export const expenses = new Hono<AppEnv>()
expenses.use('*', requireAuth, requireRole('ADMIN'))
expenses.get('/', async (c) => {
  const db = c.env.DB
  const { page, limit, offset } = pageParams(c)
  let where = ' WHERE 1=1'; const args: unknown[] = []
  const f = (k: string, sql: string) => { const v = c.req.query(k); if (v) { where += sql; args.push(v) } }
  f('category', ' AND e.category=?'); f('from', ' AND e.expense_date>=?'); f('to', ' AND e.expense_date<=?'); f('status', ' AND e.status=?')
  const total = (await first<any>(db, `SELECT COUNT(*) n FROM expenses e${where}`, ...args))!.n
  const sum = await first<any>(db, `SELECT COALESCE(SUM(amount),0) s FROM expenses e${where} AND e.status='active'`, ...args)
  const items = await all(db, `SELECT e.*, u.first_name, u.last_name FROM expenses e JOIN users u ON u.id=e.created_by${where} ORDER BY e.expense_date DESC, e.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset)
  return c.json({ items, total, page, limit, sum_active: sum?.s ?? 0 })
})
expenses.post('/', async (c) => {
  const db = c.env.DB
  const d = parse(z.object({ category: z.enum(['rent', 'utilities', 'salary', 'equipment', 'other']), amount: zMoneyPos, expense_date: zDate.optional(), note: zOptText(300).optional(), paid_from: z.enum(['cash', 'other']).default('cash') }), await body(c))
  const date = d.expense_date ?? todayTk()
  if (date > todayTk()) throw bad('Sana kelajakda bo‘lishi mumkin emas')
  const r = await run(db, `INSERT INTO expenses (category, amount, expense_date, paid_from, note, created_by) VALUES (?,?,?,?,?,?)`, d.category, d.amount, date, d.paid_from, d.note ?? null, c.get('user').id)
  await audit(db, c, { action: 'expense.create', entity: 'expense', entityId: r.meta.last_row_id as number, details: { ...d, expense_date: date } })
  return c.json({ id: r.meta.last_row_id }, 201)
})
expenses.post('/:id/void', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const d = parse(z.object({ reason: zText(300).min(3, 'sababni yozing') }), await body(c))
  const e = await first<any>(db, `SELECT * FROM expenses WHERE id=?`, id)
  if (!e) throw notFound('Xarajat topilmadi')
  if (e.status === 'voided') throw conflict('Xarajat allaqachon bekor qilingan')
  await db.batch([
    db.prepare(`UPDATE expenses SET status='voided', voided_by=?, voided_at=?, void_reason=?, updated_at=? WHERE id=?`).bind(c.get('user').id, nowIso(), d.reason, nowIso(), id),
    auditStmt(db, c, { action: 'expense.void', entity: 'expense', entityId: id, details: { reason: d.reason, amount: e.amount } })
  ])
  return c.json({ ok: true })
})

export default app
