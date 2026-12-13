import { Hono } from 'hono'
import { zipSync, strToU8 } from 'fflate'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { all, first, run, bad, normalizePhone, todayTk, nowIso, HttpError } from '../util'
import { audit, auditStmt } from '../audit'
import { readXlsx, parseCsv } from '../export/xlsxRead'
import { refreshGroupFullness, refreshStudentStatus } from '../domain'
import { syncObligations } from '../finance'
import { toXlsx } from '../export/xlsx'

const app = new Hono<AppEnv>()
app.use('*', requireAuth, requireRole('ADMIN'))

const MAX_ROWS = 1000
const HEAD: Record<string, string> = { ism: 'first_name', familiya: 'last_name', telefon: 'phone', 'otasining telefoni': 'father_phone', 'onasining telefoni': 'mother_phone', guruh: 'group' }

// Shablon (XLSX)
app.get('/template', async (c) => {
  const bytes = toXlsx({
    key: 'template', title: 'O‘quvchilar importi', from: todayTk(), to: todayTk(), filters: [],
    columns: [{ key: 'first_name', label: 'Ism', type: 'text' }, { key: 'last_name', label: 'Familiya', type: 'text' }, { key: 'phone', label: 'Telefon', type: 'text' }, { key: 'father_phone', label: 'Otasining telefoni', type: 'text' }, { key: 'mother_phone', label: 'Onasining telefoni', type: 'text' }, { key: 'group', label: 'Guruh', type: 'text' }],
    rows: [{ first_name: 'Anvar', last_name: 'Aliyev', phone: '+998901234567', father_phone: '+998931112233', mother_phone: '', group: 'Biologiya 1-guruh' }],
    summary: [{ label: 'Izoh', value: 'Guruh ustuni ixtiyoriy: mavjud guruh nomi yozilsa o‘quvchi o‘sha guruhga biriktiriladi.', type: 'text' }]
  }, new Date().toISOString())
  return new Response(bytes, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="oquvchilar-import-shablon.xlsx"' } })
})

/** POST multipart: file, mode=check|commit */
app.post('/', async (c) => {
  const db = c.env.DB
  const form = await c.req.formData().catch(() => { throw bad('Fayl yuborilmadi') })
  const file = form.get('file') as unknown as File | null
  const mode = form.get('mode') === 'commit' ? 'commit' : 'check'
  if (!file || typeof (file as any).arrayBuffer !== 'function') throw bad('Faylni tanlang')
  if (file.size > 5_000_000) throw bad('Fayl hajmi 5 MB dan oshmasin')
  const buf = new Uint8Array(await file.arrayBuffer())
  let rows: string[][]
  try {
    const name = (file.name || '').toLowerCase()
    rows = name.endsWith('.csv') ? parseCsv(new TextDecoder().decode(buf)) : readXlsx(buf)
  } catch (e: any) { throw bad(e.message || 'Faylni o‘qib bo‘lmadi') }
  if (rows.length < 2) throw bad('Faylda ma‘lumot yo‘q (sarlavhadan keyin kamida 1 qator kerak)')
  if (rows.length - 1 > MAX_ROWS) throw bad(`Bir martada ${MAX_ROWS} tadan ko‘p qator import qilib bo‘lmaydi`)
  const header = rows[0].map(h => HEAD[h.trim().toLowerCase().replace(/[‘’ʻʼ`]/g, '‘')] ?? HEAD[h.trim().toLowerCase().replace(/[‘’ʻʼ`]/g, "'")] ?? HEAD[h.trim().toLowerCase().replace(/[‘’ʻʼ`']/g, '')] ?? null)
  // sarlavha nomlari apostrofsiz ham qabul qilinadi
  const norm = (s: string) => s.trim().toLowerCase().replace(/[‘’ʻʼ`']/g, '')
  const keys: Record<string, string> = Object.fromEntries(Object.entries(HEAD).map(([k, v]) => [norm(k), v]))
  const cols = rows[0].map(h => keys[norm(h)] ?? null)
  if (!cols.includes('first_name') || !cols.includes('last_name')) throw bad('Sarlavhada "Ism" va "Familiya" ustunlari bo‘lishi shart')

  const groups = await all<any>(db, `SELECT id, name, capacity, status FROM groups WHERE status<>'archived'`)
  const gByName = new Map(groups.map(g => [g.name.trim().toLowerCase(), g]))
  const counts = new Map<number, number>()
  for (const r of await all<any>(db, `SELECT group_id, COUNT(*) n FROM student_group_history WHERE left_at IS NULL GROUP BY group_id`)) counts.set(r.group_id, r.n)
  const seen = new Set<string>()
  const report: { row: number; ok: boolean; errors: string[]; warnings: string[]; data?: any }[] = []
  rows.slice(1).forEach((r, i) => {
    const o: Record<string, string> = {}
    cols.forEach((k, ci) => { if (k) o[k] = (r[ci] ?? '').toString().trim() })
    if (!Object.values(o).some(Boolean)) return
    const errors: string[] = [], warnings: string[] = []
    if (!o.first_name) errors.push('Ism kiritilmagan')
    if (!o.last_name) errors.push('Familiya kiritilmagan')
    const ph: Record<string, string | null> = {}
    for (const k of ['phone', 'father_phone', 'mother_phone']) { try { ph[k] = normalizePhone(o[k]) } catch { ph[k] = null; errors.push(`Telefon noto‘g‘ri: "${o[k]}"`) } }
    let group: any = null
    if (o.group) {
      group = gByName.get(o.group.trim().toLowerCase())
      if (!group) errors.push(`Guruh topilmadi: "${o.group}"`)
      else if ((counts.get(group.id) ?? 0) >= group.capacity) errors.push(`"${group.name}" guruhi to‘lgan (${counts.get(group.id)}/${group.capacity})`)
      else counts.set(group.id, (counts.get(group.id) ?? 0) + 1)
    }
    const dupKey = `${o.last_name}|${o.first_name}|${ph.phone ?? ''}`.toLowerCase()
    if (seen.has(dupKey)) errors.push('Faylda takrorlangan qator')
    seen.add(dupKey)
    report.push({ row: i + 2, ok: errors.length === 0, errors, warnings, data: { first_name: o.first_name, last_name: o.last_name, ...ph, group_id: group?.id ?? null, group_name: group?.name ?? null } })
  })
  // bazadagi mavjud o‘quvchilar (ism+familiya+telefon) — ogohlantirish
  for (const rr of report) {
    if (!rr.ok || !rr.data.phone) continue
    const ex = await first(db, `SELECT id FROM students WHERE first_name=? COLLATE NOCASE AND last_name=? COLLATE NOCASE AND phone=? AND status<>'archived'`, rr.data.first_name, rr.data.last_name, rr.data.phone)
    if (ex) { rr.ok = false; rr.errors.push('Bunday o‘quvchi (ism, familiya, telefon) bazada allaqachon bor') }
  }
  const valid = report.filter(r => r.ok), invalid = report.filter(r => !r.ok)
  if (mode === 'check') return c.json({ mode, total: report.length, valid: valid.length, invalid: invalid.length, rows: report })

  // commit: faqat to‘g‘ri qatorlar yoziladi, xatolilar hisobotda qoladi
  const u = c.get('user'), today = todayTk()
  let imported = 0
  for (const v of valid) {
    const d = v.data
    const r = await run(db, `INSERT INTO students (first_name, last_name, phone, father_phone, mother_phone, admitted_at, status, created_by) VALUES (?,?,?,?,?,?, 'unassigned', ?)`, d.first_name, d.last_name, d.phone, d.father_phone, d.mother_phone, today, u.id)
    const sid = r.meta.last_row_id as number
    if (d.group_id) {
      await run(db, `INSERT INTO student_group_history (student_id, group_id, joined_at, note, created_by) VALUES (?,?,?,?,?)`, sid, d.group_id, today, 'Excel import', u.id)
      await refreshStudentStatus(db, sid); await syncObligations(db, { studentId: sid, groupId: d.group_id })
    }
    imported++
  }
  for (const gid of new Set(valid.map(v => v.data.group_id).filter(Boolean))) await refreshGroupFullness(db, gid as number)
  await audit(db, c, { action: 'student.import', entity: 'student', details: { file: file.name, imported, skipped: invalid.length } })
  return c.json({ mode, total: report.length, imported, skipped: invalid.length, errors: invalid.map(r => ({ row: r.row, errors: r.errors })) })
})

export default app
