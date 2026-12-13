import { z, ZodTypeAny } from 'zod'
import type { Context } from 'hono'

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message) }
}
export const bad = (m: string) => new HttpError(400, m)
export const forbidden = (m = 'Bu amalga ruxsat yo‘q') => new HttpError(403, m)
export const notFound = (m = 'Topilmadi') => new HttpError(404, m)
export const conflict = (m: string) => new HttpError(409, m)

// ── Sana / vaqt (Asia/Tashkent = UTC+5, DST yo‘q) ──
const TZ_OFFSET_MS = 5 * 3600 * 1000
export const nowIso = () => new Date().toISOString()
export const todayTk = (): string => new Date(Date.now() + TZ_OFFSET_MS).toISOString().slice(0, 10)
export const periodOf = (date: string) => date.slice(0, 7)
export const currentPeriod = () => todayTk().slice(0, 7)
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'))
export const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
export const isoWeekday = (date: string) => { const d = new Date(date + 'T00:00:00Z').getUTCDay(); return d === 0 ? 7 : d }
export const daysInMonth = (period: string) => { const [y, m] = period.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate() }
export const monthStart = (period: string) => period + '-01'
export const monthEnd = (period: string) => `${period}-${String(daysInMonth(period)).padStart(2, '0')}`
export const nextPeriod = (p: string) => { let [y, m] = p.split('-').map(Number); m++; if (m > 12) { m = 1; y++ } return `${y}-${String(m).padStart(2, '0')}` }
export function periodsBetween(from: string, to: string): string[] {
  const out: string[] = []; let p = from
  while (p <= to && out.length < 240) { out.push(p); p = nextPeriod(p) }
  return out
}
export const daysBetweenInclusive = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1)
export const startOfTkDayUtc = (date: string) => new Date(Date.parse(date + 'T00:00:00Z') - TZ_OFFSET_MS).toISOString()
export const endOfTkDayUtc = (date: string) => new Date(Date.parse(date + 'T00:00:00Z') + 86400000 - TZ_OFFSET_MS).toISOString()

// ── Telefon ──
export function normalizePhone(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const s = String(raw).trim()
  if (!s) return null
  const d = s.replace(/[^\d]/g, '')
  if (d.length === 9) return '+998' + d
  if (d.length === 12 && d.startsWith('998')) return '+' + d
  throw bad('Telefon raqami noto‘g‘ri. Format: +998 90 123 45 67')
}

// ── Validatsiya ──
const FIELD_LABELS: Record<string, string> = {
  first_name: 'Ism', last_name: 'Familiya', phone: 'Telefon', login: 'Login', password: 'Parol', name: 'Nomi',
  monthly_price: 'Oylik narx', capacity: 'Sig‘im', start_date: 'Boshlanish sanasi', end_date: 'Tugash sanasi',
  amount: 'Summa', paid_at: 'Sana', method: 'To‘lov usuli', reason: 'Sabab', date: 'Sana', group_id: 'Guruh', student_id: 'O‘quvchi',
  title: 'Sarlavha', body: 'Matn', category: 'Kategoriya', start_time: 'Boshlanish vaqti', end_time: 'Tugash vaqti'
}
export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data)
  if (r.success) return r.data
  const issue = r.error.issues[0]
  const key = String(issue.path[issue.path.length - 1] ?? '')
  const label = FIELD_LABELS[key] || key || 'Ma‘lumot'
  const msg = issue.message && !/^(Invalid|Required|Expected|String must|Number must)/i.test(issue.message) ? issue.message : 'noto‘g‘ri yoki to‘ldirilmagan'
  throw bad(`${label}: ${msg}`)
}
export async function body(c: Context): Promise<unknown> {
  try { return await c.req.json() } catch { throw bad('So‘rov tanasi noto‘g‘ri (JSON kutilgan)') }
}
export const zId = z.coerce.number().int().positive()
export const zDate = z.string().refine(isDate, 'sana noto‘g‘ri (YYYY-MM-DD)')
export const zMoney = z.coerce.number({ invalid_type_error: 'son kiriting' }).int('butun son bo‘lishi kerak').min(0, 'manfiy bo‘lishi mumkin emas').max(10_000_000_000, 'juda katta qiymat')
export const zMoneyPos = zMoney.refine(v => v > 0, 'noldan katta bo‘lishi kerak')
export const zText = (max = 500) => z.string().trim().max(max, `${max} belgidan oshmasin`)
export const zOptText = (max = 500) => z.preprocess(v => (v === '' || v === undefined ? null : v), zText(max).nullable())
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'vaqt noto‘g‘ri (HH:MM)')

export function intParam(c: Context, name: string): number {
  const v = Number(c.req.param(name))
  if (!Number.isInteger(v) || v <= 0) throw notFound()
  return v
}

// ── Pagination / qidiruv ──
export function pageParams(c: Context, defLimit = 20) {
  const page = Math.max(1, parseInt(c.req.query('page') || '1') || 1)
  const limit = Math.min(200, Math.max(1, parseInt(c.req.query('limit') || String(defLimit)) || defLimit))
  return { page, limit, offset: (page - 1) * limit }
}
export const likeEsc = (s: string) => '%' + s.replace(/[\\%_]/g, m => '\\' + m) + '%'

// ── DB yordamchilari ──
export async function all<T = any>(db: D1Database, sql: string, ...args: unknown[]): Promise<T[]> {
  const r = await db.prepare(sql).bind(...args).all<T>()
  return r.results
}
export async function first<T = any>(db: D1Database, sql: string, ...args: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...args).first<T>()) ?? null
}
export async function run(db: D1Database, sql: string, ...args: unknown[]) {
  return db.prepare(sql).bind(...args).run()
}
export const inList = (n: number) => Array(n).fill('?').join(',')
export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}
export const fullName = (f: string, l: string) => `${l} ${f}`.trim()
