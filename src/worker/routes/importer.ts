// Ommaviy import: o‘qituvchilar, guruhlar, o‘quvchilar, to‘lovlar, xarajatlar.
// Har bir qator mavjud API orqali yoziladi (bir xil validatsiya, audit, bildirishnomalar). Avval "check", keyin "commit".
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, bad, normalizePhone, todayTk } from '../util'
import { audit } from '../audit'
import { readXlsx, parseCsv } from '../export/xlsxRead'
import { toXlsx } from '../export/xlsx'
import { validatePasswordStrength } from '../security'
import { appRef } from '../appRef'
import { EXPENSE_CATEGORIES } from '../../shared/labels'

const app = new Hono<AppEnv>()
app.use('*', requireAuth, requireRole('ADMIN'))

const MAX_ROWS = 5000
type Row = Record<string, string>
interface ColDef { key: string; label: string; required?: boolean; hint: string; example: string }
interface Prepared { errors: string[]; label: string; req?: { path: string; body: unknown } }
interface Def {
  key: string; title: string; filename: string; batch: number; cols: ColDef[]; notes: string[]
  load(db: D1Database): Promise<any>
  prepare(r: Row, x: any, rowNo: number, ctx: { fileHash: string }): Prepared
}

// ── yordamchilar ──
const norm = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[*‘’ʻʼ`'".,:;]/g, '').replace(/\s+/g, ' ').trim()
const lc = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const digits = (s: string) => s.replace(/\D/g, '')
const yes = (s: string) => ['ha', 'yes', 'true', '1', '+', 'faol'].includes(lc(s))
const no = (s: string) => ['yoq', 'yo‘q', "yo'q", 'no', 'false', '0', '-', 'bloklangan'].includes(lc(s))

/** Sana: yyyy-mm-dd, dd.mm.yyyy, dd/mm/yyyy yoki Excel seriya raqami. */
function parseDate(s: string): string | null {
  s = s.trim(); if (!s) return null
  let m: RegExpExecArray | null
  const valid = (y: number, mo: number, d: number) => { const dt = new Date(Date.UTC(y, mo - 1, d)); return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100 ? `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null }
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return valid(+m[1], +m[2], +m[3])
  if ((m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s))) return valid(+m[3], +m[2], +m[1])
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date((Math.floor(Number(s)) - 25569) * 86400000).toISOString().slice(0, 10)
  return null
}
/** Vaqt: HH:MM yoki Excel kasr (0.375 = 09:00). */
function parseTime(s: string): string | null {
  s = s.trim(); let m: RegExpExecArray | null
  if ((m = /^(\d{1,2})[:.](\d{2})(:\d{2})?$/.exec(s))) { const h = +m[1], mi = +m[2]; return h < 24 && mi < 60 ? `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}` : null }
  if (/^0?\.\d+$/.test(s)) { const t = Math.round(Number(s) * 1440); return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` }
  return null
}
const money = (s: string): number | null => { const d = s.replace(/[\s,.]/g, '').replace(/so.?m$/i, ''); return /^\d{1,12}$/.test(d) ? Number(d) : null }
const DAYS: Record<string, number> = { du: 1, se: 2, ch: 3, pa: 4, ju: 5, sh: 6, ya: 7 }
function parseDays(s: string): number[] | null {
  const out = new Set<number>()
  for (const part of s.split(/[,;/\s]+/).filter(Boolean)) {
    const p = part.toLowerCase()
    const n = /^[1-7]$/.test(p) ? Number(p) : DAYS[p.slice(0, 2)]
    if (!n) return null
    out.add(n)
  }
  return out.size ? [...out].sort() : null
}
const phoneOf = (s: string, errors: string[], label: string): string | null => { try { return normalizePhone(s || null) } catch { errors.push(`${label} noto‘g‘ri: "${s}"`); return null } }
const requireCols = (r: Row, errors: string[], defs: ColDef[]) => { for (const c of defs) if (c.required && !r[c.key]) errors.push(`"${c.label.replace(/ \*$/, '')}" kiritilmagan`) }
const dupIn = (seen: Set<string>, key: string, errors: string[], msg: string) => { if (seen.has(key)) errors.push(msg); seen.add(key) }

// ── Ta’riflar ──
const teachers: Def = {
  key: 'teachers', title: 'O‘qituvchilar', filename: 'oqituvchilar', batch: 15,
  cols: [
    { key: 'first_name', label: 'Ism *', required: true, hint: 'Majburiy', example: 'Anvar' },
    { key: 'last_name', label: 'Familiya *', required: true, hint: 'Majburiy', example: 'Aliyev' },
    { key: 'phone', label: 'Telefon', hint: 'Ixtiyoriy. Format: +998 90 123 45 67 yoki 901234567', example: '+998901234567' },
    { key: 'login', label: 'Login *', required: true, hint: 'Majburiy. Lotin harflari, raqam, nuqta, pastki chiziq, tire (3–32 belgi). Takrorlanmasin', example: 'anvar.a' },
    { key: 'password', label: 'Vaqtinchalik parol *', required: true, hint: 'Majburiy. Kamida 8 belgi, harf va raqam. O‘qituvchi birinchi kirishda almashtiradi', example: 'Vaqt12345' },
    { key: 'subjects', label: 'Fanlar *', required: true, hint: 'Majburiy. Bir nechta bo‘lsa vergul bilan ajrating', example: 'Biologiya, Kimyo' },
    { key: 'active', label: 'Faol', hint: 'Ixtiyoriy: ha / yo‘q. Bo‘sh bo‘lsa — faol', example: 'ha' }
  ],
  notes: ['Mavjud login bilan o‘qituvchi qo‘shilmaydi (qator xato deb belgilanadi).', 'Fan bazada bo‘lmasa avtomatik yaratiladi.'],
  async load(db) { return { logins: new Set((await all<any>(db, `SELECT login FROM users`)).map(u => u.login.toLowerCase())), seen: new Set<string>() } },
  prepare(r, x) {
    const errors: string[] = []; requireCols(r, errors, this.cols)
    const login = lc(r.login || '')
    if (login && !/^[a-z0-9._-]{3,32}$/.test(login)) errors.push('Login noto‘g‘ri (lotin harflari, raqam, . _ -; 3–32 belgi)')
    if (login && x.logins.has(login)) errors.push(`Login band: "${login}"`)
    if (login) dupIn(x.seen, login, errors, 'Faylda takrorlangan login')
    if (r.password) { const w = validatePasswordStrength(r.password); if (w) errors.push(w) }
    const phone = phoneOf(r.phone, errors, 'Telefon')
    const subjects = (r.subjects || '').split(/[,;]/).map(s => s.trim()).filter(Boolean)
    let active = true
    if (r.active) { if (no(r.active)) active = false; else if (!yes(r.active)) errors.push('"Faol" ustuni: ha yoki yo‘q yozing') }
    return { errors, label: `${r.last_name} ${r.first_name}`.trim(), req: { path: '/api/teachers', body: { first_name: r.first_name, last_name: r.last_name, phone, login, password: r.password, subjects, is_active: active } } }
  }
}

const groups: Def = {
  key: 'groups', title: 'Guruhlar', filename: 'guruhlar', batch: 30,
  cols: [
    { key: 'name', label: 'Guruh nomi *', required: true, hint: 'Majburiy. Takrorlanmasin', example: 'Biologiya A' },
    { key: 'teachers', label: 'O‘qituvchi(lar) *', required: true, hint: 'Majburiy. O‘qituvchi logini (yoki "Familiya Ism"). Bir nechta bo‘lsa vergul bilan; birinchisi asosiy. Fan o‘qituvchi fanidan avtomatik olinadi', example: 'anvar.a' },
    { key: 'subject', label: 'Fan', hint: 'Ixtiyoriy. O‘qituvchining bitta fani bo‘lsa avtomatik olinadi; bir nechta fani bo‘lsa shu yerga yozing', example: 'Biologiya' },
    { key: 'price', label: 'Oylik narx *', required: true, hint: 'Majburiy. So‘mda, butun son', example: '500000' },
    { key: 'days', label: 'Dars kunlari *', required: true, hint: 'Majburiy. Du, Se, Ch, Pa, Ju, Sh, Ya — vergul bilan', example: 'Du, Ch, Ju' },
    { key: 'start_time', label: 'Boshlanish vaqti *', required: true, hint: 'Majburiy. 09:00', example: '09:00' },
    { key: 'end_time', label: 'Tugash vaqti *', required: true, hint: 'Majburiy. 10:30', example: '10:30' },
    { key: 'start_date', label: 'Boshlanish sanasi', hint: 'Ixtiyoriy: kk.oo.yyyy. Bo‘sh bo‘lsa — bugun', example: '01.09.2026' },
    { key: 'end_date', label: 'Tugash sanasi', hint: 'Ixtiyoriy', example: '' },
    { key: 'capacity', label: 'Sig‘im', hint: 'Ixtiyoriy: maksimal o‘quvchi soni. Bo‘sh bo‘lsa — 20', example: '20' },
    { key: 'room', label: 'Xona', hint: 'Ixtiyoriy', example: '12' },
    { key: 'note', label: 'Izoh', hint: 'Ixtiyoriy', example: '' }
  ],
  notes: ['O‘qituvchilar avval tizimda bo‘lishi kerak (avval "O‘qituvchilar" importini bajaring).', 'Bir xil nomli faol guruh qo‘shilmaydi.'],
  async load(db) {
    const t = await all<any>(db, `SELECT id, login, first_name, last_name, is_active FROM users WHERE role='TEACHER'`)
    const byKey = new Map<string, any>()
    for (const u of t) { byKey.set(lc(u.login), u); byKey.set(lc(`${u.last_name} ${u.first_name}`), u); byKey.set(lc(`${u.first_name} ${u.last_name}`), u) }
    const g = await all<any>(db, `SELECT name FROM groups WHERE status<>'archived'`)
    const subj = new Map((await all<any>(db, `SELECT id, name FROM subjects`)).map(v => [lc(v.name), v.id]))
    return { byKey, subj, names: new Set(g.map(v => lc(v.name))), seen: new Set<string>() }
  },
  prepare(r, x) {
    const errors: string[] = []; requireCols(r, errors, this.cols)
    if (r.name) { if (x.names.has(lc(r.name))) errors.push(`"${r.name}" nomli guruh allaqachon bor`); dupIn(x.seen, lc(r.name), errors, 'Faylda takrorlangan guruh nomi') }
    const ids: number[] = []
    for (const part of (r.teachers || '').split(/[,;]/).map(s => s.trim()).filter(Boolean)) {
      const u = x.byKey.get(lc(part))
      if (!u) errors.push(`O‘qituvchi topilmadi: "${part}"`); else if (!u.is_active) errors.push(`O‘qituvchi faol emas: "${part}"`); else if (!ids.includes(u.id)) ids.push(u.id)
    }
    let subjectId: number | null = null
    if (r.subject) { subjectId = x.subj.get(lc(r.subject)) ?? null; if (!subjectId) errors.push(`Fan topilmadi: "${r.subject}"`) }
    const price = r.price ? money(r.price) : null; if (r.price && price === null) errors.push('Narx noto‘g‘ri (faqat raqam)')
    const days = r.days ? parseDays(r.days) : null; if (r.days && !days) errors.push('Dars kunlari noto‘g‘ri (Du, Se, Ch, Pa, Ju, Sh, Ya)')
    const st = r.start_time ? parseTime(r.start_time) : null, et = r.end_time ? parseTime(r.end_time) : null
    if (r.start_time && !st) errors.push('Boshlanish vaqti noto‘g‘ri (09:00)')
    if (r.end_time && !et) errors.push('Tugash vaqti noto‘g‘ri (10:30)')
    if (st && et && et <= st) errors.push('Tugash vaqti boshlanishdan keyin bo‘lsin')
    const sd = r.start_date ? parseDate(r.start_date) : todayTk(); if (!sd) errors.push('Boshlanish sanasi noto‘g‘ri (kk.oo.yyyy)')
    const ed = r.end_date ? parseDate(r.end_date) : null; if (r.end_date && !ed) errors.push('Tugash sanasi noto‘g‘ri')
    const cap = r.capacity ? Number(r.capacity) : 20; if (!Number.isInteger(cap) || cap < 1 || cap > 500) errors.push('Sig‘im 1–500 oralig‘ida butun son bo‘lsin')
    return { errors, label: r.name || '', req: { path: '/api/groups', body: { name: r.name, teacher_ids: ids, primary_teacher_id: ids[0], subject_id: subjectId, monthly_price: price, days, start_time: st, end_time: et, start_date: sd, end_date: ed, capacity: cap, room: r.room || null, note: r.note || null } } }
  }
}

const students: Def = {
  key: 'students', title: 'O‘quvchilar', filename: 'oquvchilar', batch: 60,
  cols: [
    { key: 'first_name', label: 'Ism *', required: true, hint: 'Majburiy', example: 'Karim' },
    { key: 'last_name', label: 'Familiya *', required: true, hint: 'Majburiy', example: 'Rahimov' },
    { key: 'phone', label: 'Telefon', hint: 'Ixtiyoriy', example: '+998901234567' },
    { key: 'father_phone', label: 'Otasining telefoni', hint: 'Ixtiyoriy', example: '+998931112233' },
    { key: 'mother_phone', label: 'Onasining telefoni', hint: 'Ixtiyoriy', example: '' },
    { key: 'group', label: 'Guruh', hint: 'Ixtiyoriy. Mavjud guruh nomi; bo‘sh bo‘lsa o‘quvchi guruhsiz qo‘shiladi', example: 'Biologiya A' }
  ],
  notes: ['Guruh avval tizimda bo‘lishi kerak. Guruh to‘lgan bo‘lsa, qator xato deb belgilanadi.', 'Ism + familiya + telefon bir xil bo‘lgan o‘quvchi qayta qo‘shilmaydi.'],
  async load(db) {
    const g = await all<any>(db, `SELECT id, name, capacity FROM groups WHERE status<>'archived'`)
    const cnt = new Map<number, number>(); for (const r of await all<any>(db, `SELECT group_id, COUNT(*) n FROM student_group_history WHERE left_at IS NULL GROUP BY group_id`)) cnt.set(r.group_id, r.n)
    const ex = new Set((await all<any>(db, `SELECT first_name, last_name, phone FROM students WHERE status<>'archived'`)).map(s => `${lc(s.last_name)}|${lc(s.first_name)}|${s.phone ?? ''}`))
    return { g: new Map(g.map(v => [lc(v.name), v])), cnt, ex, seen: new Set<string>() }
  },
  prepare(r, x) {
    const errors: string[] = []; requireCols(r, errors, this.cols)
    const phone = phoneOf(r.phone, errors, 'Telefon'), fp = phoneOf(r.father_phone, errors, 'Otasining telefoni'), mp = phoneOf(r.mother_phone, errors, 'Onasining telefoni')
    let gid: number | null = null
    if (r.group) {
      const g = x.g.get(lc(r.group))
      if (!g) errors.push(`Guruh topilmadi: "${r.group}"`)
      else if ((x.cnt.get(g.id) ?? 0) >= g.capacity) errors.push(`"${g.name}" guruhi to‘lgan (${x.cnt.get(g.id)}/${g.capacity})`)
      else { gid = g.id; x.cnt.set(g.id, (x.cnt.get(g.id) ?? 0) + 1) }
    }
    const key = `${lc(r.last_name || '')}|${lc(r.first_name || '')}|${phone ?? ''}`
    if (x.ex.has(key)) errors.push('Bunday o‘quvchi (ism, familiya, telefon) bazada allaqachon bor')
    dupIn(x.seen, key, errors, 'Faylda takrorlangan qator')
    return { errors, label: `${r.last_name} ${r.first_name}`.trim(), req: { path: '/api/students', body: { first_name: r.first_name, last_name: r.last_name, phone, father_phone: fp, mother_phone: mp, group_id: gid } } }
  }
}

const METHOD_KEYS: Record<string, string> = { naqd: 'cash', cash: 'cash', click: 'click', bank: 'bank', 'bank otkazmasi': 'bank', 'bank o‘tkazmasi': 'bank' }
const payments: Def = {
  key: 'payments', title: 'To‘lovlar', filename: 'tolovlar', batch: 30,
  cols: [
    { key: 'student', label: 'O‘quvchi (Familiya Ism) *', required: true, hint: 'Majburiy. Tizimdagi o‘quvchi: "Familiya Ism"', example: 'Rahimov Karim' },
    { key: 'student_phone', label: 'O‘quvchi telefoni', hint: 'Ixtiyoriy. Bir xil ismli o‘quvchilar bo‘lsa ajratish uchun', example: '' },
    { key: 'group', label: 'Guruh *', required: true, hint: 'Majburiy. O‘quvchi shu guruhga biriktirilgan bo‘lishi shart', example: 'Biologiya A' },
    { key: 'amount', label: 'Summa *', required: true, hint: 'Majburiy. So‘mda', example: '500000' },
    { key: 'date', label: 'Sana', hint: 'Ixtiyoriy: kk.oo.yyyy, bugundan keyin bo‘lmasin. Bo‘sh bo‘lsa — bugun', example: '05.12.2026' },
    { key: 'method', label: 'To‘lov usuli *', required: true, hint: 'Majburiy: Naqd / Click / Bank', example: 'Naqd' },
    { key: 'receipt_no', label: 'Chek raqami', hint: 'Ixtiyoriy. Bo‘sh bo‘lsa avtomatik beriladi', example: '' },
    { key: 'note', label: 'Izoh', hint: 'Ixtiyoriy', example: '' }
  ],
  notes: ['O‘quvchi va guruh avval tizimda bo‘lishi kerak.', 'Bir xil faylni qayta yuklasangiz, avval qo‘shilgan to‘lovlar takrorlanmaydi.', 'Qarz va to‘lov holati o‘quvchining oylik majburiyatlariga qarab avtomatik hisoblanadi.'],
  async load(db) {
    const st = await all<any>(db, `SELECT id, first_name, last_name, phone, father_phone, mother_phone FROM students`)
    const by = new Map<string, any[]>(); for (const s of st) for (const k of [lc(`${s.last_name} ${s.first_name}`), lc(`${s.first_name} ${s.last_name}`)]) by.set(k, [...(by.get(k) ?? []), s])
    const g = new Map((await all<any>(db, `SELECT id, name FROM groups`)).map(v => [lc(v.name), v]))
    const mem = new Set((await all<any>(db, `SELECT DISTINCT student_id, group_id FROM student_group_history`)).map(m => `${m.student_id}:${m.group_id}`))
    return { by, g, mem }
  },
  prepare(r, x, rowNo, ctx) {
    const errors: string[] = []; requireCols(r, errors, this.cols)
    let cand: any[] = [...new Map((x.by.get(lc(r.student || '')) ?? []).map((s: any) => [s.id, s])).values()]
    const ph = digits(r.student_phone || '').slice(-9)
    if (ph && cand.length > 1) cand = cand.filter(s => [s.phone, s.father_phone, s.mother_phone].some(p => p && digits(p).endsWith(ph)))
    if (r.student && cand.length === 0) errors.push(`O‘quvchi topilmadi: "${r.student}"`)
    else if (cand.length > 1) errors.push(`"${r.student}" nomli bir nechta o‘quvchi bor — "O‘quvchi telefoni" ni kiriting`)
    const g = x.g.get(lc(r.group || '')); if (r.group && !g) errors.push(`Guruh topilmadi: "${r.group}"`)
    if (cand.length === 1 && g && !x.mem.has(`${cand[0].id}:${g.id}`)) errors.push('O‘quvchi bu guruhga biriktirilmagan')
    const amount = r.amount ? money(r.amount) : null; if (r.amount && (amount === null || amount <= 0)) errors.push('Summa noto‘g‘ri (musbat butun son)')
    const date = r.date ? parseDate(r.date) : todayTk()
    if (!date) errors.push('Sana noto‘g‘ri (kk.oo.yyyy)'); else if (date > todayTk()) errors.push('To‘lov sanasi kelajakda bo‘lmasin')
    const method = METHOD_KEYS[lc(r.method || '')]; if (r.method && !method) errors.push('To‘lov usuli: Naqd, Click yoki Bank')
    return { errors, label: `${r.student} — ${r.amount}`, req: { path: '/api/payments', body: { student_id: cand[0]?.id, group_id: g?.id, amount, paid_at: date, method, receipt_no: r.receipt_no || null, note: r.note || null, idempotency_key: `imp-${ctx.fileHash}-${rowNo}` } } }
  }
}

const CAT: Record<string, string> = {}
for (const [k, v] of Object.entries(EXPENSE_CATEGORIES)) { CAT[lc(v)] = k; CAT[k] = k }
CAT['kommunal'] = 'utilities'; CAT['maosh'] = 'salary'
const expenses: Def = {
  key: 'expenses', title: 'Xarajatlar', filename: 'xarajatlar', batch: 60,
  cols: [
    { key: 'category', label: 'Turi *', required: true, hint: 'Majburiy: Ijara / Kommunal to‘lovlar / Oylik maosh / Jihozlar / Boshqa xarajatlar', example: 'Ijara' },
    { key: 'amount', label: 'Summa *', required: true, hint: 'Majburiy. So‘mda', example: '3000000' },
    { key: 'date', label: 'Sana', hint: 'Ixtiyoriy: kk.oo.yyyy. Bo‘sh bo‘lsa — bugun', example: '01.12.2026' },
    { key: 'source', label: 'Manba', hint: 'Ixtiyoriy: Kassadan / Boshqa. Bo‘sh bo‘lsa — kassadan', example: 'Kassadan' },
    { key: 'note', label: 'Izoh', hint: 'Ixtiyoriy', example: 'Dekabr oyi ijarasi' }
  ],
  notes: ['Bazada sana + tur + summa + izoh bir xil bo‘lgan faol xarajat qayta qo‘shilmaydi.'],
  async load(db) {
    return { ex: new Set((await all<any>(db, `SELECT category, amount, expense_date, COALESCE(note,'') note FROM expenses WHERE status='active'`)).map(e => `${e.expense_date}|${e.category}|${e.amount}|${lc(e.note)}`)), seen: new Set<string>() }
  },
  prepare(r, x) {
    const errors: string[] = []; requireCols(r, errors, this.cols)
    const cat = CAT[lc(r.category || '')]; if (r.category && !cat) errors.push('Tur noto‘g‘ri (Ijara, Kommunal to‘lovlar, Oylik maosh, Jihozlar, Boshqa xarajatlar)')
    const amount = r.amount ? money(r.amount) : null; if (r.amount && (amount === null || amount <= 0)) errors.push('Summa noto‘g‘ri')
    const date = r.date ? parseDate(r.date) : todayTk()
    if (!date) errors.push('Sana noto‘g‘ri (kk.oo.yyyy)'); else if (date > todayTk()) errors.push('Sana kelajakda bo‘lmasin')
    const src = r.source ? (lc(r.source).startsWith('kassa') ? 'cash' : lc(r.source).startsWith('boshqa') ? 'other' : null) : 'cash'; if (!src) errors.push('Manba: Kassadan yoki Boshqa')
    const key = `${date}|${cat}|${amount}|${lc(r.note || '')}`
    if (x.ex.has(key)) errors.push('Bunday xarajat bazada allaqachon bor')
    dupIn(x.seen, key, errors, 'Faylda takrorlangan qator')
    return { errors, label: `${r.category} — ${r.amount}`, req: { path: '/api/expenses', body: { category: cat, amount, expense_date: date, paid_from: src, note: r.note || null } } }
  }
}

const DEFS: Record<string, Def> = { teachers, groups, students, payments, expenses }

// ── Fayl o‘qish ──
function readTable(def: Def, name: string, buf: Uint8Array): { rows: { no: number; r: Row }[] } {
  const raw = name.toLowerCase().endsWith('.csv') ? parseCsv(new TextDecoder().decode(buf)) : readXlsx(buf)
  if (raw.length < 2) throw bad('Faylda ma‘lumot yo‘q (sarlavhadan keyin kamida 1 qator kerak)')
  if (raw.length - 1 > MAX_ROWS) throw bad(`Bir faylda ${MAX_ROWS} tadan ko‘p qator bo‘lmasin`)
  const map = new Map<string, string>(); for (const c of def.cols) { map.set(norm(c.label), c.key); map.set(norm(c.key), c.key) }
  const cols = raw[0].map(h => map.get(norm(h ?? '')) ?? null)
  const missing = def.cols.filter(c => c.required && !cols.includes(c.key)).map(c => c.label.replace(/ \*$/, ''))
  if (missing.length) throw bad(`Sarlavhada ustun yetishmaydi: ${missing.join(', ')}. Shablonni yuklab olib, undan foydalaning`)
  const rows: { no: number; r: Row }[] = []
  raw.slice(1).forEach((line, i) => {
    const r: Row = {}; cols.forEach((k, ci) => { if (k) r[k] = String(line[ci] ?? '').trim() })
    if (Object.values(r).some(Boolean)) rows.push({ no: i + 2, r })
  })
  if (!rows.length) throw bad('Faylda to‘ldirilgan qator topilmadi')
  return { rows }
}

// ── Shablon ──
app.get('/:type/template', async (c) => {
  const def = DEFS[c.req.param('type')]; if (!def) throw bad('Noma‘lum import turi')
  const bytes = toXlsx({
    key: 'template_' + def.key, title: `${def.title} importi — shablon`, from: todayTk(), to: todayTk(), filters: [],
    columns: def.cols.map(x => ({ key: x.key, label: x.label, type: 'text' as const })), rows: [],
    summary: [
      { label: '1. Qanday to‘ldiriladi', value: 'Birinchi varaqdagi sarlavhalarni o‘zgartirmang. Ma’lumotlarni 2-qatordan boshlab yozing. * belgili ustunlar majburiy.', type: 'text' as const },
      ...def.cols.map(x => ({ label: x.label, value: `${x.hint}${x.example ? `. Masalan: ${x.example}` : ''}`, type: 'text' as const })),
      ...def.notes.map((n, i) => ({ label: `Eslatma ${i + 1}`, value: n, type: 'text' as const })),
      { label: 'Yuklash', value: 'Saytda: Import bo‘limi → tegishli tur → faylni tanlang → Tekshirish → Import qilish.', type: 'text' as const }
    ]
  }, new Date().toISOString())
  return new Response(bytes, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${def.filename}-import-shablon.xlsx"`, 'Cache-Control': 'no-store' } })
})

app.get('/', (c) => c.json({ items: Object.values(DEFS).map(d => ({ key: d.key, title: d.title, batch: d.batch, columns: d.cols.map(x => ({ label: x.label, required: !!x.required })) })) }))

// ── Ichki API chaqiruvi (bir xil validatsiya va audit) ──
async function callApi(c: Context<AppEnv>, path: string, body: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  const url = new URL(path, c.req.url)
  const h = new Headers({ 'Content-Type': 'application/json', Origin: url.origin })
  for (const k of ['cookie', 'x-csrf-token', 'user-agent', 'cf-connecting-ip', 'x-forwarded-for']) { const v = c.req.header(k); if (v) h.set(k, v) }
  let ctx: any; try { ctx = c.executionCtx } catch { ctx = undefined }
  const res = await appRef.fetch!(new Request(url, { method: 'POST', headers: h, body: JSON.stringify(body) }), c.env, ctx)
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) }
}

const sha = async (buf: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')

/** POST multipart: file, mode=check|commit, offset/limit (commit uchun, bo‘lak-bo‘lak yozish) */
app.post('/:type', async (c) => {
  const def = DEFS[c.req.param('type')]; if (!def) throw bad('Noma‘lum import turi')
  const db = c.env.DB
  const form = await c.req.formData().catch(() => { throw bad('Fayl yuborilmadi') })
  const file = form.get('file') as unknown as File | null
  const mode = form.get('mode') === 'commit' ? 'commit' : 'check'
  if (!file || typeof (file as any).arrayBuffer !== 'function') throw bad('Faylni tanlang')
  if (file.size > 8_000_000) throw bad('Fayl hajmi 8 MB dan oshmasin')
  const buf = new Uint8Array(await file.arrayBuffer())
  let table: ReturnType<typeof readTable>
  try { table = readTable(def, file.name || '', buf) } catch (e: any) { throw e?.status ? e : bad(e?.message || 'Faylni o‘qib bo‘lmadi') }

  const x = await def.load(db), fileHash = await sha(buf)
  const prepared = table.rows.map(({ no, r }) => ({ no, p: def.prepare(r, x, no, { fileHash }) }))

  if (mode === 'check') {
    const rows = prepared.map(({ no, p }) => ({ row: no, ok: p.errors.length === 0, errors: p.errors, label: p.label, data: { first_name: '', last_name: p.label, group_name: null } }))
    const valid = rows.filter(r => r.ok).length
    return c.json({ mode, type: def.key, total: rows.length, valid, invalid: rows.length - valid, batch: def.batch, rows })
  }

  const offset = Math.max(0, parseInt(String(form.get('offset') ?? '0')) || 0)
  const limit = Math.max(1, Math.min(200, parseInt(String(form.get('limit') ?? '')) || def.batch))
  const slice = prepared.slice(offset, offset + limit)
  let imported = 0, duplicates = 0
  const errors: { row: number; errors: string[] }[] = []
  for (const { no, p } of slice) {
    if (p.errors.length || !p.req) { errors.push({ row: no, errors: p.errors }); continue }
    try {
      const res = await callApi(c, p.req.path, p.req.body)
      if (!res.ok) errors.push({ row: no, errors: [res.data?.error || `Xatolik (${res.status})`] })
      else if (res.data?.duplicate) duplicates++
      else imported++
    } catch (e: any) { errors.push({ row: no, errors: [e?.message || 'Kutilmagan xatolik'] }) }
  }
  const next = offset + slice.length, done = next >= prepared.length
  if (slice.length) await audit(db, c, { action: 'import.batch', entity: 'import', entityId: def.key, details: { file: file.name, offset, imported, failed: errors.length, duplicates } })
  return c.json({ mode, type: def.key, total: prepared.length, imported, skipped: errors.length, duplicates, errors, next_offset: next, done })
})

export default app
