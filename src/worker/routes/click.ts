// Click Business (SHOP API) integratsiyasi. Kalitlar sozlanmasa — avtomatik to‘lov o‘chiq, qo‘lda Click to‘lovi esa ishlayveradi.
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv, Env } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, run, body, parse, intParam, pageParams, bad, notFound, todayTk, zMoneyPos } from '../util'
import { audit } from '../audit'
import { md5Hex, timingSafeEqual } from '../security'
import { notifyAdmins } from '../notify'
import { fmt } from '../finance'

const app = new Hono<AppEnv>()

export const clickConfigured = (e: Env) => !!(e.CLICK_SERVICE_ID && e.CLICK_MERCHANT_ID && e.CLICK_SECRET_KEY)

// ── Admin: holat va to‘lov havolasi ──
app.get('/status', requireAuth, requireRole('ADMIN'), (c) => {
  const u = new URL(c.req.url)
  return c.json({ configured: clickConfigured(c.env), callback_url: `${u.origin}/api/click/callback` })
})

app.post('/invoices', requireAuth, requireRole('ADMIN'), async (c) => {
  if (!clickConfigured(c.env)) throw bad('Click sozlanmagan. README dagi "Click ulash" bo‘limiga qarang')
  const d = parse(z.object({ student_id: z.coerce.number().int().positive(), group_id: z.coerce.number().int().positive(), amount: zMoneyPos }), await body(c))
  if (!await first(c.env.DB, `SELECT 1 x FROM student_group_history WHERE student_id=? AND group_id=?`, d.student_id, d.group_id)) throw bad('O‘quvchi bu guruhga biriktirilmagan')
  const r = await run(c.env.DB, `INSERT INTO click_invoices (student_id, group_id, amount, created_by) VALUES (?,?,?,?)`, d.student_id, d.group_id, d.amount, c.get('user').id)
  const id = r.meta.last_row_id as number
  const e = c.env
  const url = `https://my.click.uz/services/pay?service_id=${encodeURIComponent(e.CLICK_SERVICE_ID!)}&merchant_id=${encodeURIComponent(e.CLICK_MERCHANT_ID!)}&amount=${d.amount}&transaction_param=${id}`
  await audit(c.env.DB, c, { action: 'click.invoice_create', entity: 'click_invoice', entityId: id, details: d })
  return c.json({ id, pay_url: url }, 201)
})

app.get('/invoices', requireAuth, requireRole('ADMIN'), async (c) => {
  const { page, limit, offset } = pageParams(c)
  const total = (await first<any>(c.env.DB, `SELECT COUNT(*) n FROM click_invoices`))!.n
  const items = await all(c.env.DB, `SELECT i.id, i.amount, i.status, i.created_at, i.payment_id, st.first_name, st.last_name, g.name group_name FROM click_invoices i JOIN students st ON st.id=i.student_id JOIN groups g ON g.id=i.group_id ORDER BY i.id DESC LIMIT ? OFFSET ?`, limit, offset)
  return c.json({ items, total, page, limit })
})

// ── Click serveridan keluvchi callback (cookie/CSRF yo‘q; imzo bilan tekshiriladi) ──
const E = { OK: 0, SIGN: -1, AMOUNT: -2, ACTION: -3, PAID: -4, NO_USER: -5, NO_TX: -6, UPDATE: -7, REQUEST: -8, CANCELLED: -9 }

async function handle(c: any) {
  const env = c.env as Env
  if (!clickConfigured(env)) return c.json({ error: E.REQUEST, error_note: 'Click sozlanmagan' }, 503)
  let f: Record<string, string> = {}
  try {
    const ct = c.req.header('content-type') || ''
    if (ct.includes('json')) f = Object.fromEntries(Object.entries(await c.req.json()).map(([k, v]) => [k, String(v)]))
    else for (const [k, v] of (await c.req.formData()).entries()) f[k] = String(v)
  } catch { return c.json({ error: E.REQUEST, error_note: 'Noto‘g‘ri so‘rov' }) }
  const g = (k: string) => f[k] ?? ''
  const action = Number(g('action'))
  const base = { click_trans_id: g('click_trans_id'), merchant_trans_id: g('merchant_trans_id') }
  const reply = (error: number, note: string, extra: Record<string, unknown> = {}) => c.json({ ...base, ...extra, error, error_note: note })

  if (g('service_id') !== env.CLICK_SERVICE_ID) return reply(E.REQUEST, 'service_id mos emas')
  if (action !== 0 && action !== 1) return reply(E.ACTION, 'Action not found')
  const raw = action === 0
    ? g('click_trans_id') + g('service_id') + env.CLICK_SECRET_KEY + g('merchant_trans_id') + g('amount') + g('action') + g('sign_time')
    : g('click_trans_id') + g('service_id') + env.CLICK_SECRET_KEY + g('merchant_trans_id') + g('merchant_prepare_id') + g('amount') + g('action') + g('sign_time')
  if (!timingSafeEqual(await md5Hex(raw), g('sign_string').toLowerCase())) return reply(E.SIGN, 'SIGN CHECK FAILED!')

  const db = env.DB
  const invId = Number(g('merchant_trans_id'))
  const inv = Number.isInteger(invId) ? await first<any>(db, `SELECT * FROM click_invoices WHERE id=?`, invId) : null
  if (!inv) return reply(E.NO_USER, 'Invoice not found')
  if (Math.abs(Number(g('amount')) - inv.amount) > 0.001) return reply(E.AMOUNT, 'Incorrect parameter amount')
  const log = (error: number) => run(db, `INSERT OR IGNORE INTO click_transactions (click_trans_id, action, invoice_id, amount, error, payload) VALUES (?,?,?,?,?,?)`, g('click_trans_id'), action, inv.id, g('amount'), error, JSON.stringify({ click_paydoc_id: g('click_paydoc_id'), error: g('error'), sign_time: g('sign_time') }))

  if (action === 0) { // PREPARE
    if (inv.status === 'paid') return reply(E.PAID, 'Already paid')
    if (inv.status === 'cancelled') return reply(E.CANCELLED, 'Transaction cancelled')
    await run(db, `UPDATE click_invoices SET status='prepared', click_trans_id=?, updated_at=? WHERE id=? AND status IN ('pending','prepared')`, g('click_trans_id'), new Date().toISOString(), inv.id)
    await log(0)
    return reply(E.OK, 'Success', { merchant_prepare_id: inv.id })
  }
  // COMPLETE
  if (Number(g('merchant_prepare_id')) !== inv.id || inv.click_trans_id !== g('click_trans_id')) return reply(E.NO_TX, 'Transaction does not exist')
  if (inv.status === 'paid') return reply(E.PAID, 'Already paid')
  if (inv.status === 'cancelled') return reply(E.CANCELLED, 'Transaction cancelled')
  if (Number(g('error')) < 0) {
    await run(db, `UPDATE click_invoices SET status='cancelled', updated_at=? WHERE id=?`, new Date().toISOString(), inv.id)
    await log(Number(g('error')))
    return reply(E.CANCELLED, 'Transaction cancelled')
  }
  try {
    // external_id UNIQUE: takroriy callback ikkinchi to‘lov yaratmaydi
    const res = await db.batch([
      db.prepare(`INSERT INTO payments (student_id, group_id, amount, paid_at, method, source, receipt_no, note, external_id) VALUES (?,?,?,?, 'click','click', ?, ?, ?)`)
        .bind(inv.student_id, inv.group_id, inv.amount, todayTk(), 'CLICK-' + g('click_trans_id'), 'Click orqali avtomatik to‘lov', 'click:' + g('click_trans_id')),
      db.prepare(`UPDATE click_invoices SET status='paid', payment_id=last_insert_rowid(), updated_at=? WHERE id=?`).bind(new Date().toISOString(), inv.id)
    ])
    await log(0)
    const st = await first<any>(db, `SELECT first_name, last_name FROM students WHERE id=?`, inv.student_id)
    await notifyAdmins(db, { type: 'payment_received', title: 'Click orqali to‘lov qabul qilindi', body: `${st?.last_name} ${st?.first_name} — ${fmt(inv.amount)} so‘m (Click).`, link: `/admin/students/${inv.student_id}` })
    return reply(E.OK, 'Success', { merchant_confirm_id: res[0].meta.last_row_id })
  } catch (e: any) {
    if (String(e?.message).includes('UNIQUE')) return reply(E.PAID, 'Already paid')
    return reply(E.UPDATE, 'Failed to update user')
  }
}
app.post('/callback', handle)
app.post('/prepare', handle)
app.post('/complete', handle)

export default app
