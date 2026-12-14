// Moliya yadrosi: oylik majburiyatlar (abonement), qarz va to‘lov holati — barchasi bazadagi operatsiyalardan hisoblanadi.
import {
  all, first, run, todayTk, currentPeriod, periodOf, periodsBetween, daysInMonth, monthStart, monthEnd,
  daysBetweenInclusive, addDays, inList, chunk
} from './util'
import { notifyAdmins } from './notify'

export type PayStatus = 'paid' | 'partial' | 'unpaid' | 'frozen'

export async function getSettings(db: D1Database): Promise<Record<string, string>> {
  const rows = await all<{ key: string; value: string }>(db, `SELECT key, value FROM app_settings`)
  return Object.fromEntries(rows.map(r => [r.key, r.value]))
}

interface Membership { student_id: number; group_id: number; joined_at: string; left_at: string | null }
interface PriceRow { price: number; effective_from: string; id: number }
interface IndRow extends PriceRow { group_id: number | null }
interface FreezeRow { start_date: string; end_date: string; billing_rule: string }

/** Davr (oy) uchun amaldagi narx: individual narx bo‘lsa — o‘sha, aks holda guruh narxi. Narx effective_from oyidan boshlab kuchga kiradi. */
export function priceForPeriod(period: string, groupPrices: PriceRow[], ind: IndRow[], groupId: number): number {
  const pick = (rows: PriceRow[]) => {
    let best: PriceRow | null = null
    for (const r of rows) {
      if (periodOf(r.effective_from) > period) continue
      if (!best || r.effective_from > best.effective_from || (r.effective_from === best.effective_from && r.id > best.id)) best = r
    }
    return best
  }
  const i = pick(ind.filter(r => r.group_id === groupId || r.group_id === null))
  if (i) return i.price
  return pick(groupPrices)?.price ?? 0
}

export function computeAmount(period: string, m: { joined_at: string; left_at: string | null }, price: number, freezes: FreezeRow[], proration: string) {
  const M1 = monthStart(period), ML = monthEnd(period), dim = daysInMonth(period)
  if (m.left_at && m.left_at < M1) return null
  const s = m.joined_at > M1 ? m.joined_at : M1
  const e = m.left_at && m.left_at < ML ? m.left_at : ML
  const enrolled = daysBetweenInclusive(s, e)
  if (enrolled <= 0) return null
  let frozen = 0
  const rules = freezes.filter(f => f.billing_rule === 'no_charge')
  if (rules.length) {
    for (let d = s; d <= e; d = addDays(d, 1)) if (rules.some(f => f.start_date <= d && d <= f.end_date)) frozen++
  }
  let amount: number
  if (proration === 'daily') amount = Math.round(price * (enrolled - frozen) / dim)
  else amount = Math.max(0, price - Math.round(price * frozen / dim))
  return { amount, base: price }
}

interface SyncOpts { studentId?: number; groupId?: number; fromPeriod?: string; recompute?: boolean }

async function loadCtx(db: D1Database, ms: Membership[]) {
  const gids = [...new Set(ms.map(m => m.group_id))], sids = [...new Set(ms.map(m => m.student_id))]
  const gp = new Map<number, PriceRow[]>(), ip = new Map<number, IndRow[]>(), fr = new Map<number, FreezeRow[]>()
  for (const part of chunk(gids, 80)) {
    for (const r of await all<any>(db, `SELECT id, group_id, price, effective_from FROM group_prices WHERE group_id IN (${inList(part.length)})`, ...part)) {
      if (!gp.has(r.group_id)) gp.set(r.group_id, []); gp.get(r.group_id)!.push(r)
    }
  }
  for (const part of chunk(sids, 80)) {
    for (const r of await all<any>(db, `SELECT id, student_id, group_id, price, effective_from FROM student_pricing WHERE cancelled_at IS NULL AND student_id IN (${inList(part.length)})`, ...part)) {
      if (!ip.has(r.student_id)) ip.set(r.student_id, []); ip.get(r.student_id)!.push(r)
    }
    for (const r of await all<any>(db, `SELECT student_id, start_date, end_date, billing_rule FROM student_freezes WHERE status IN ('active','ended') AND student_id IN (${inList(part.length)})`, ...part)) {
      if (!fr.has(r.student_id)) fr.set(r.student_id, []); fr.get(r.student_id)!.push(r)
    }
  }
  return { gp, ip, fr }
}

/**
 * Majburiyatlarni yaratadi (mavjudlarini o‘zgartirmaydi) yoki fromPeriod+recompute bilan qayta hisoblaydi.
 * Faqat faol/to‘ldirilgan guruhlar uchun yangi davrlar yaratiladi.
 */
export async function syncObligations(db: D1Database, o: SyncOpts = {}): Promise<{ created: number; updated: number; periods: Set<string> }> {
  const settings = await getSettings(db)
  const cur = currentPeriod()
  let sql = `SELECT h.student_id, h.group_id, h.joined_at, h.left_at, g.status gstatus FROM student_group_history h JOIN groups g ON g.id=h.group_id WHERE 1=1`
  const args: unknown[] = []
  if (o.studentId) { sql += ` AND h.student_id=?`; args.push(o.studentId) }
  if (o.groupId) { sql += ` AND h.group_id=?`; args.push(o.groupId) }
  const ms = (await all<any>(db, sql, ...args)) as (Membership & { gstatus: string })[]
  if (!ms.length) return { created: 0, updated: 0, periods: new Set() }
  const ctx = await loadCtx(db, ms)
  const existing = new Map<string, { id: number; amount: number; manual: number }>()
  const sids = [...new Set(ms.map(m => m.student_id))]
  for (const part of chunk(sids, 80)) {
    for (const r of await all<any>(db, `SELECT id, student_id, group_id, period, amount, manual FROM payment_obligations WHERE student_id IN (${inList(part.length)})`, ...part)) {
      existing.set(`${r.student_id}:${r.group_id}:${r.period}`, r)
    }
  }
  const stmts: D1PreparedStatement[] = []
  let created = 0, updated = 0
  const periodsCreated = new Set<string>()
  for (const m of ms) {
    const billable = m.gstatus === 'active' || m.gstatus === 'full'
    const last = m.left_at && periodOf(m.left_at) < cur ? periodOf(m.left_at) : cur
    const first = periodOf(m.joined_at)
    for (const p of periodsBetween(first, last)) {
      const key = `${m.student_id}:${m.group_id}:${p}`
      const ex = existing.get(key)
      if (ex && (ex.manual || !(o.recompute && o.fromPeriod && p >= o.fromPeriod))) continue
      if (!ex && !billable && p === cur) continue // yopilgan/muzlatilgan guruhga yangi oy yozilmaydi
      const price = priceForPeriod(p, ctx.gp.get(m.group_id) ?? [], ctx.ip.get(m.student_id) ?? [], m.group_id)
      const c = computeAmount(p, m, price, ctx.fr.get(m.student_id) ?? [], settings.proration || 'none')
      if (!c) continue
      if (ex) {
        if (ex.amount !== c.amount) {
          stmts.push(db.prepare(`UPDATE payment_obligations SET amount=?, base_price=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`).bind(c.amount, c.base, ex.id))
          updated++
        }
      } else {
        stmts.push(db.prepare(`INSERT OR IGNORE INTO payment_obligations (student_id, group_id, period, base_price, amount) VALUES (?,?,?,?,?)`).bind(m.student_id, m.group_id, p, c.base, c.amount))
        created++; periodsCreated.add(p)
      }
    }
  }
  if (o.recompute && o.fromPeriod) {
    // a'zolik tugagandan keyingi davrlar uchun qolib ketgan majburiyatlar nolga tushiriladi
    for (const m of ms) {
      if (!m.left_at) continue
      const lastP = periodOf(m.left_at)
      for (const [key, ex] of existing) {
        const [sid, gid, per] = key.split(':')
        if (Number(sid) === m.student_id && Number(gid) === m.group_id && per > lastP && per >= o.fromPeriod && ex.amount !== 0 && !ex.manual) {
          stmts.push(db.prepare(`UPDATE payment_obligations SET amount=0, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`).bind(ex.id)); updated++
        }
      }
    }
  }
  for (const part of chunk(stmts, 90)) await db.batch(part)
  return { created, updated, periods: periodsCreated }
}

/** Oyiga bir marta (lazy) barcha majburiyatlarni yaratadi. Cron ham shuni chaqiradi. */
export async function ensureSynced(db: D1Database) {
  const cur = currentPeriod()
  const row = await first<{ value: string }>(db, `SELECT value FROM app_settings WHERE key='obligations_synced_period'`)
  if (row?.value === cur) return
  // Parallel chaqiruvlar uchun: kalitni avval band qilamiz
  const r = await run(db, `UPDATE app_settings SET value=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key='obligations_synced_period' AND value<>?`, cur, cur)
  if (!r.meta.changes) return
  const res = await syncObligations(db)
  if (res.created > 0) {
    const debtors = await first<{ n: number; total: number }>(db, `SELECT COUNT(DISTINCT student_id) n, COALESCE(SUM(amount),0) total FROM payment_obligations WHERE period=?`, cur)
    await notifyAdmins(db, {
      type: 'debt_created', title: 'Yangi oy majburiyatlari yaratildi',
      body: `${cur} davri uchun ${debtors?.n ?? 0} ta o‘quvchiga jami ${fmt(debtors?.total ?? 0)} so‘m to‘lov majburiyati hisoblandi.`,
      link: '/admin/payments?tab=debts', dedupeKey: `debt:${cur}`
    })
  }
}
export const fmt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

// ───────────── Balans va holat ─────────────
export interface Balance {
  student_id: number; group_id: number
  obligations: number; paid: number; debt: number; credit: number
  status: PayStatus; oldest_unpaid_period: string | null
  targeted?: Record<string, number>; free?: number
}

/**
 * Taqsimot: avval aniq oyga yo‘naltirilgan to‘lovlar (targeted) shu oyni yopadi, ortig‘i va
 * yo‘naltirilmagan to‘lovlar (free) eng eski qarzdan boshlab (FIFO) yopiladi.
 */
export function allocate(rows: { period: string; amount: number }[], targeted: Record<string, number>, free: number) {
  const sorted = [...rows].sort((a, b) => a.period.localeCompare(b.period))
  let pool = Math.max(0, free)
  const out = sorted.map(r => {
    const t = Math.max(0, targeted[r.period] ?? 0), take = Math.min(r.amount, t); pool += t - take
    return { ...r, paid: take, debt: r.amount - take }
  })
  // yo‘naltirilgan, lekin majburiyati yo‘q (kelgusi) oylar to‘lovi ham umumiy zaxiraga qo‘shiladi
  for (const [p, v] of Object.entries(targeted)) if (!sorted.some(r => r.period === p)) pool += Math.max(0, v)
  for (const r of out) { if (r.debt <= 0) continue; const c = Math.min(r.debt, pool); r.paid += c; r.debt -= c; pool -= c }
  return { rows: out, credit: pool }
}
export function statusFromObligations(rows: { period: string; amount: number }[], netPaid: number, targeted: Record<string, number> = {}): { debt: number; status: PayStatus; oldest: string | null } {
  const free = netPaid - Object.values(targeted).reduce((s, v) => s + v, 0)
  const { rows: al } = allocate(rows, targeted, free)
  const debt = al.reduce((s, r) => s + r.debt, 0)
  if (debt === 0) return { debt: 0, status: 'paid', oldest: null }
  const first = al.find(r => r.debt > 0)!
  const anyPaid = al.some(r => r.paid > 0)
  return { debt, status: first.paid > 0 || anyPaid ? 'partial' : 'unpaid', oldest: first.period }
}

export async function loadBalances(db: D1Database, w: { groupId?: number; studentId?: number; studentIds?: number[] } = {}): Promise<Map<string, Balance>> {
  if (w.studentIds && w.studentIds.length > 80) {
    const out = new Map<string, Balance>()
    for (const part of chunk(w.studentIds, 80)) for (const [k, v] of await loadBalances(db, { ...w, studentIds: part })) out.set(k, v)
    return out
  }
  const cond: string[] = []; const args: unknown[] = []
  if (w.groupId) { cond.push('group_id=?'); args.push(w.groupId) }
  if (w.studentId) { cond.push('student_id=?'); args.push(w.studentId) }
  if (w.studentIds) { if (!w.studentIds.length) return new Map(); cond.push(`student_id IN (${inList(w.studentIds.length)})`); args.push(...w.studentIds) }
  const where = cond.length ? ' AND ' + cond.join(' AND ') : ''
  const obl = await all<any>(db, `SELECT student_id, group_id, period, amount FROM payment_obligations WHERE period<=?${where}`, currentPeriod(), ...args)
  const pays = await all<any>(db,
    `SELECT p.student_id, p.group_id, COALESCE(p.period,'') period, SUM(p.amount) - COALESCE(SUM((SELECT SUM(r.amount) FROM payment_refunds r WHERE r.payment_id=p.id)),0) net
       FROM payments p WHERE p.status='confirmed'${where.replace(/group_id/g, 'p.group_id').replace(/student_id/g, 'p.student_id')} GROUP BY p.student_id, p.group_id, COALESCE(p.period,'')`, ...args)
  const byKey = new Map<string, { period: string; amount: number }[]>()
  for (const o of obl) { const k = `${o.student_id}:${o.group_id}`; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k)!.push(o) }
  const paidMap = new Map<string, number>(), tgtMap = new Map<string, Record<string, number>>()
  for (const p of pays) { const k = `${p.student_id}:${p.group_id}`; paidMap.set(k, (paidMap.get(k) ?? 0) + p.net); if (p.period) { const m = tgtMap.get(k) ?? {}; m[p.period] = (m[p.period] ?? 0) + p.net; tgtMap.set(k, m) } }
  const keys = new Set([...byKey.keys(), ...paidMap.keys()])
  const out = new Map<string, Balance>()
  for (const k of keys) {
    const rows = byKey.get(k) ?? [], paid = paidMap.get(k) ?? 0
    const total = rows.reduce((s, r) => s + r.amount, 0)
    const tg = tgtMap.get(k) ?? {}, s = statusFromObligations(rows, paid, tg)
    const [sid, gid] = k.split(':').map(Number)
    out.set(k, { student_id: sid, group_id: gid, obligations: total, paid, debt: s.debt, credit: Math.max(0, paid - total), status: s.status, oldest_unpaid_period: s.oldest, targeted: tg, free: paid - Object.values(tg).reduce((a, v) => a + v, 0) })
  }
  return out
}
export const emptyBalance = (student_id: number, group_id: number): Balance =>
  ({ student_id, group_id, obligations: 0, paid: 0, debt: 0, credit: 0, status: 'paid', oldest_unpaid_period: null })

export async function frozenStudentIds(db: D1Database, ids?: number[], onDate = todayTk()): Promise<Set<number>> {
  const base = `SELECT DISTINCT student_id FROM student_freezes WHERE status='active' AND start_date<=? AND end_date>=?`
  if (!ids) return new Set((await all<{ student_id: number }>(db, base, onDate, onDate)).map(r => r.student_id))
  const out = new Set<number>()
  for (const part of chunk(ids, 80)) {
    for (const r of await all<{ student_id: number }>(db, `${base} AND student_id IN (${inList(part.length)})`, onDate, onDate, ...part)) out.add(r.student_id)
  }
  return out
}

// ───────────── Kassa smenasi hisob-kitobi ─────────────
export async function shiftTotals(db: D1Database, shift: { opened_at: string; closed_at: string | null; opening_balance: number }) {
  const to = shift.closed_at ?? new Date(Date.now() + 1000).toISOString()
  const from = shift.opened_at
  const inc = await all<{ method: string; total: number; n: number }>(db,
    `SELECT method, COALESCE(SUM(amount),0) total, COUNT(*) n FROM payments WHERE created_at>=? AND created_at<=? GROUP BY method`, from, to)
  const refunds = await all<{ method: string; total: number }>(db,
    `SELECT p.method, COALESCE(SUM(r.amount),0) total FROM payment_refunds r JOIN payments p ON p.id=r.payment_id WHERE r.created_at>=? AND r.created_at<=? GROUP BY p.method`, from, to)
  const exp = await first<{ total: number }>(db, `SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE paid_from='cash' AND created_at>=? AND created_at<=?`, from, to)
  const expBack = await first<{ total: number }>(db, `SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE paid_from='cash' AND voided_at>=? AND voided_at<=?`, from, to)
  const otherExp = await first<{ total: number }>(db, `SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE paid_from='other' AND status='active' AND created_at>=? AND created_at<=?`, from, to)
  const m = (arr: { method: string; total: number }[], k: string) => arr.find(x => x.method === k)?.total ?? 0
  const cashIn = m(inc, 'cash'), cashRefund = m(refunds, 'cash')
  const expenses = (exp?.total ?? 0) - (expBack?.total ?? 0)
  return {
    cash_in: cashIn, click_in: m(inc, 'click') - m(refunds, 'click'), bank_in: m(inc, 'bank') - m(refunds, 'bank'),
    cash_refunds: cashRefund, cash_expenses: expenses, other_expenses: otherExp?.total ?? 0,
    expected_balance: shift.opening_balance + cashIn - cashRefund - expenses,
    payments_count: inc.reduce((s, x) => s + x.n, 0)
  }
}

/** Davrlar bo‘yicha to‘lov taqsimoti — o‘quvchi profili uchun. */
export function allocateFifo(rows: { period: string; amount: number }[], b: { paid: number; targeted?: Record<string, number> }) {
  const tg = b.targeted ?? {}
  return allocate(rows, tg, b.paid - Object.values(tg).reduce((s, v) => s + v, 0)).rows
}
