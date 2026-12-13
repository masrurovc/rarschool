// Hisobotlar: bitta qurilish funksiyasi JSON ko‘rinish va PDF/XLSX/CSV eksport uchun umumiy.
import { all, first, bad, todayTk, currentPeriod, monthStart, isDate, addDays, daysBetweenInclusive, startOfTkDayUtc, endOfTkDayUtc } from './util'
import { loadBalances, ensureSynced } from './finance'
import { METHODS, EXPENSE_CATEGORIES, PAY_STATUS, ATT_STATUS, GROUP_STATUS } from '../shared/labels'

export type ColType = 'text' | 'int' | 'money' | 'percent' | 'date'
export interface Col { key: string; label: string; type: ColType; total?: boolean }
export interface ReportResult {
  key: string; title: string; from: string; to: string; filters: { label: string; value: string }[]
  columns: Col[]; rows: Record<string, any>[]
  summary: { label: string; value: number | string; type: ColType }[]
  chart?: { type: 'bar' | 'line'; title: string; labels: string[]; values: number[]; unit?: string }
}
export interface ReportParams { from?: string; to?: string; group_id?: string; teacher_id?: string; subject_id?: string; status?: string; granularity?: string; student_id?: string; method?: string; category?: string; min_absent?: string }

export const REPORTS: { key: string; title: string; group: 'attendance' | 'finance' | 'teachers' | 'groups'; filters: string[] }[] = [
  { key: 'att_period', title: 'Davomat dinamikasi (kun/hafta/oy)', group: 'attendance', filters: ['granularity', 'group_id', 'teacher_id', 'subject_id'] },
  { key: 'att_groups', title: 'Guruhlar bo‘yicha davomat', group: 'attendance', filters: ['subject_id', 'teacher_id'] },
  { key: 'att_teachers', title: 'O‘qituvchilar bo‘yicha davomat', group: 'attendance', filters: ['teacher_id', 'subject_id'] },
  { key: 'att_students', title: 'O‘quvchilar bo‘yicha davomat', group: 'attendance', filters: ['group_id', 'teacher_id', 'subject_id', 'min_absent'] },
  { key: 'fin_payments', title: 'To‘lovlar ro‘yxati (tushum)', group: 'finance', filters: ['group_id', 'teacher_id', 'subject_id', 'method', 'status'] },
  { key: 'fin_income', title: 'Tushum dinamikasi', group: 'finance', filters: ['granularity', 'group_id', 'subject_id'] },
  { key: 'fin_debts', title: 'Qarzdorlik', group: 'finance', filters: ['group_id', 'teacher_id', 'subject_id', 'status'] },
  { key: 'fin_refunds', title: 'Qaytarilgan va bekor qilingan to‘lovlar', group: 'finance', filters: [] },
  { key: 'fin_expenses', title: 'Xarajatlar', group: 'finance', filters: ['category'] },
  { key: 'fin_net', title: 'Sof moliyaviy natija', group: 'finance', filters: ['granularity'] },
  { key: 'rep_teachers', title: 'O‘qituvchilar hisoboti', group: 'teachers', filters: ['teacher_id', 'subject_id'] },
  { key: 'rep_groups', title: 'Guruhlar hisoboti', group: 'groups', filters: ['subject_id', 'teacher_id', 'status'] }
]

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0)
const NET = `(p.amount - COALESCE((SELECT SUM(r.amount) FROM payment_refunds r WHERE r.payment_id=p.id),0))`
const gran = (g: string | undefined, col: string) =>
  g === 'week' ? `date(${col}, '-6 days', 'weekday 1')` : g === 'month' ? `substr(${col},1,7)` : col
const granLabel = (g?: string) => g === 'week' ? 'Hafta boshi' : g === 'month' ? 'Oy' : 'Sana'

export async function buildReport(db: D1Database, key: string, p: ReportParams): Promise<ReportResult> {
  const def = REPORTS.find(r => r.key === key)
  if (!def) throw bad('Noma‘lum hisobot')
  for (const k of ['group_id', 'teacher_id', 'subject_id', 'student_id', 'min_absent'] as const) {
    const v = p[k]; if (v !== undefined && v !== '' && !/^\d{1,9}$/.test(v)) throw bad('Filtr qiymati noto‘g‘ri')
    if (v === '') delete p[k]
  }
  const cur = currentPeriod()
  const from = p.from || monthStart(cur), to = p.to || todayTk()
  if (!isDate(from) || !isDate(to)) throw bad('Sana noto‘g‘ri')
  if (from > to) throw bad('Boshlanish sanasi tugash sanasidan keyin bo‘lishi mumkin emas')
  if (daysBetweenInclusive(from, to) > 800) throw bad('Davr juda uzun (maksimum ~2 yil)')
  const g = ['day', 'week', 'month'].includes(p.granularity || '') ? p.granularity! : (key === 'fin_income' || key === 'fin_net' ? 'month' : 'day')
  const filters: { label: string; value: string }[] = []
  const nameOf = async (sql: string, id?: string) => id ? (await first<any>(db, sql, Number(id)))?.n ?? id : null
  const gName = await nameOf(`SELECT name n FROM groups WHERE id=?`, p.group_id)
  const tName = await nameOf(`SELECT last_name || ' ' || first_name n FROM users WHERE id=?`, p.teacher_id)
  const sName = await nameOf(`SELECT name n FROM subjects WHERE id=?`, p.subject_id)
  if (def.filters.includes('group_id') && gName) filters.push({ label: 'Guruh', value: gName })
  if (def.filters.includes('teacher_id') && tName) filters.push({ label: 'O‘qituvchi', value: tName })
  if (def.filters.includes('subject_id') && sName) filters.push({ label: 'Fan', value: sName })

  const gf = (alias = 'g') => {
    let w = ''; const a: unknown[] = []
    if (def.filters.includes('group_id') && p.group_id) { w += ` AND ${alias}.id=?`; a.push(Number(p.group_id)) }
    if (def.filters.includes('subject_id') && p.subject_id) { w += ` AND ${alias}.subject_id=?`; a.push(Number(p.subject_id)) }
    if (def.filters.includes('teacher_id') && p.teacher_id) { w += ` AND ${alias}.id IN (SELECT group_id FROM group_teachers WHERE teacher_id=?)`; a.push(Number(p.teacher_id)) }
    return { w, a }
  }
  const base = { key, title: def.title, from, to, filters }
  const attAgg = `COUNT(r.id) marks, COALESCE(SUM(r.status='present'),0) present, COALESCE(SUM(r.status='late'),0) late, COALESCE(SUM(r.status='absent'),0) absent, COALESCE(SUM(r.status='excused'),0) excused`
  const attCols: Col[] = [
    { key: 'present', label: 'Keldi', type: 'int', total: true }, { key: 'late', label: 'Kechikdi', type: 'int', total: true },
    { key: 'absent', label: 'Kelmadi', type: 'int', total: true }, { key: 'excused', label: 'Sababli', type: 'int', total: true },
    { key: 'came_pct', label: 'Kelgan %', type: 'percent' }, { key: 'absent_pct', label: 'Kelmagan %', type: 'percent' }
  ]
  const attDerive = (r: any) => ({ ...r, came_pct: pct(r.present + r.late, r.marks), absent_pct: pct(r.absent, r.marks) })
  const attSummary = (rows: any[]) => {
    const t = (k: string) => rows.reduce((s, r) => s + (r[k] || 0), 0)
    return [
      { label: 'Jami belgilar', value: t('marks'), type: 'int' as ColType }, { label: 'Kelgan (kechikkanlar bilan)', value: pct(t('present') + t('late'), t('marks')), type: 'percent' as ColType },
      { label: 'Kelmagan', value: pct(t('absent'), t('marks')), type: 'percent' as ColType }, { label: 'Kechikishlar', value: t('late'), type: 'int' as ColType }, { label: 'Sababli kelmaganlar', value: t('excused'), type: 'int' as ColType }
    ]
  }

  switch (key) {
    case 'att_period': {
      const f = gf()
      const rows = (await all<any>(db, `SELECT ${gran(g, 's.lesson_date')} period, COUNT(DISTINCT s.id) sessions, ${attAgg}
        FROM attendance_sessions s JOIN groups g ON g.id=s.group_id LEFT JOIN attendance_records r ON r.session_id=s.id
        WHERE s.lesson_date>=? AND s.lesson_date<=?${f.w} GROUP BY 1 ORDER BY 1`, from, to, ...f.a)).map(attDerive)
      return { ...base, columns: [{ key: 'period', label: granLabel(g), type: g === 'month' ? 'text' : 'date' }, { key: 'sessions', label: 'Darslar', type: 'int', total: true }, { key: 'marks', label: 'Belgilar', type: 'int', total: true }, ...attCols], rows, summary: [{ label: 'Darslar soni', value: rows.reduce((s, r) => s + r.sessions, 0), type: 'int' }, ...attSummary(rows)], chart: { type: 'line', title: 'Kelgan o‘quvchilar foizi', labels: rows.map(r => r.period), values: rows.map(r => r.came_pct), unit: '%' } }
    }
    case 'att_groups': {
      const f = gf()
      const rows = (await all<any>(db, `SELECT g.id, g.name, sb.name subject, (SELECT group_concat(u.last_name || ' ' || u.first_name, ', ') FROM group_teachers gt JOIN users u ON u.id=gt.teacher_id WHERE gt.group_id=g.id) teachers,
          COUNT(DISTINCT s.id) sessions, ${attAgg}
        FROM groups g JOIN subjects sb ON sb.id=g.subject_id LEFT JOIN attendance_sessions s ON s.group_id=g.id AND s.lesson_date>=? AND s.lesson_date<=? LEFT JOIN attendance_records r ON r.session_id=s.id
        WHERE g.status<>'archived'${f.w} GROUP BY g.id ORDER BY g.name`, from, to, ...f.a)).map(attDerive)
      return { ...base, columns: [{ key: 'name', label: 'Guruh', type: 'text' }, { key: 'subject', label: 'Fan', type: 'text' }, { key: 'teachers', label: 'O‘qituvchi', type: 'text' }, { key: 'sessions', label: 'Darslar', type: 'int', total: true }, ...attCols], rows, summary: attSummary(rows), chart: { type: 'bar', title: 'Guruhlar bo‘yicha kelgan %', labels: rows.map(r => r.name), values: rows.map(r => r.came_pct), unit: '%' } }
    }
    case 'att_teachers': {
      const rows = (await all<any>(db, `SELECT u.id, u.last_name || ' ' || u.first_name name, (SELECT group_concat(DISTINCT sb.name) FROM teacher_subjects ts JOIN subjects sb ON sb.id=ts.subject_id WHERE ts.teacher_id=u.id) subjects,
          COUNT(DISTINCT s.id) sessions, COUNT(DISTINCT CASE WHEN s.submitted_by=u.id THEN s.id END) submitted, ${attAgg}
        FROM users u LEFT JOIN group_teachers gt ON gt.teacher_id=u.id LEFT JOIN groups g ON g.id=gt.group_id ${p.subject_id ? 'AND g.subject_id=' + Number(p.subject_id) : ''}
          LEFT JOIN attendance_sessions s ON s.group_id=g.id AND s.lesson_date>=? AND s.lesson_date<=? LEFT JOIN attendance_records r ON r.session_id=s.id
        WHERE u.role='TEACHER' ${p.teacher_id ? 'AND u.id=' + Number(p.teacher_id) : ''} GROUP BY u.id ORDER BY name`, from, to)).map(attDerive)
      return { ...base, columns: [{ key: 'name', label: 'O‘qituvchi', type: 'text' }, { key: 'subjects', label: 'Fanlar', type: 'text' }, { key: 'sessions', label: 'Darslar', type: 'int', total: true }, { key: 'submitted', label: 'Topshirgan', type: 'int', total: true }, ...attCols], rows, summary: attSummary(rows), chart: { type: 'bar', title: 'O‘qituvchilar bo‘yicha kelgan %', labels: rows.map(r => r.name), values: rows.map(r => r.came_pct), unit: '%' } }
    }
    case 'att_students': {
      const f = gf()
      const minAbs = Number(p.min_absent) || 0
      const rows = (await all<any>(db, `SELECT st.id, st.last_name || ' ' || st.first_name name, g.name group_name, COUNT(DISTINCT s.id) lessons, ${attAgg}
        FROM attendance_records r JOIN attendance_sessions s ON s.id=r.session_id JOIN groups g ON g.id=s.group_id JOIN students st ON st.id=r.student_id
        WHERE s.lesson_date>=? AND s.lesson_date<=?${f.w}${p.student_id ? ' AND st.id=' + Number(p.student_id) : ''} GROUP BY st.id, g.id HAVING SUM(r.status='absent')>=? ORDER BY SUM(r.status='absent') DESC, name LIMIT 2000`, from, to, ...f.a, minAbs)).map(attDerive)
      return { ...base, columns: [{ key: 'name', label: 'O‘quvchi', type: 'text' }, { key: 'group_name', label: 'Guruh', type: 'text' }, { key: 'lessons', label: 'Darslar', type: 'int', total: true }, ...attCols], rows, summary: attSummary(rows), chart: rows.length ? { type: 'bar', title: 'Eng ko‘p dars qoldirganlar (kelmadi)', labels: rows.slice(0, 10).map(r => r.name), values: rows.slice(0, 10).map(r => r.absent) } : undefined }
    }
    case 'fin_payments': {
      const f = gf()
      let w = f.w, a = [...f.a]
      if (p.method && METHODS[p.method]) { w += ' AND p.method=?'; a.push(p.method) }
      if (p.status === 'voided' || p.status === 'confirmed') { w += ' AND p.status=?'; a.push(p.status) }
      const rows = await all<any>(db, `SELECT p.id, p.paid_at, st.last_name || ' ' || st.first_name student, g.name group_name, p.method, p.amount, ${NET} net, p.status, p.receipt_no
        FROM payments p JOIN students st ON st.id=p.student_id JOIN groups g ON g.id=p.group_id WHERE p.paid_at>=? AND p.paid_at<=?${w} ORDER BY p.paid_at, p.id LIMIT 20000`, from, to, ...a)
      const mapped = rows.map(r => ({ ...r, method: METHODS[r.method], status: r.status === 'voided' ? 'Bekor qilingan' : 'Tasdiqlangan', net: r.status === 'voided' ? 0 : r.net }))
      const by = (m: string) => rows.filter(r => r.method === m && r.status === 'confirmed').reduce((s, r) => s + r.net, 0)
      return { ...base, columns: [{ key: 'paid_at', label: 'Sana', type: 'date' }, { key: 'student', label: 'O‘quvchi', type: 'text' }, { key: 'group_name', label: 'Guruh', type: 'text' }, { key: 'method', label: 'Usul', type: 'text' }, { key: 'amount', label: 'Summa', type: 'money' }, { key: 'net', label: 'Sof summa', type: 'money', total: true }, { key: 'status', label: 'Holat', type: 'text' }, { key: 'receipt_no', label: 'Chek №', type: 'text' }], rows: mapped,
        summary: [{ label: 'Umumiy tushum', value: by('cash') + by('click') + by('bank'), type: 'money' }, { label: 'Naqd', value: by('cash'), type: 'money' }, { label: 'Click', value: by('click'), type: 'money' }, { label: 'Bank', value: by('bank'), type: 'money' }, { label: 'To‘lovlar soni', value: rows.filter(r => r.status === 'confirmed').length, type: 'int' }],
        chart: { type: 'bar', title: 'To‘lov usullari bo‘yicha tushum', labels: ['Naqd', 'Click', 'Bank'], values: [by('cash'), by('click'), by('bank')] } }
    }
    case 'fin_income': {
      const f = gf()
      const rows = (await all<any>(db, `SELECT ${gran(g, 'p.paid_at')} period,
          COALESCE(SUM(CASE WHEN p.method='cash' THEN ${NET} END),0) cash, COALESCE(SUM(CASE WHEN p.method='click' THEN ${NET} END),0) click, COALESCE(SUM(CASE WHEN p.method='bank' THEN ${NET} END),0) bank, COUNT(*) n
        FROM payments p JOIN groups g ON g.id=p.group_id WHERE p.status='confirmed' AND p.paid_at>=? AND p.paid_at<=?${f.w} GROUP BY 1 ORDER BY 1`, from, to, ...f.a)).map(r => ({ ...r, total: r.cash + r.click + r.bank }))
      const sum = (k: string) => rows.reduce((s, r) => s + r[k], 0)
      return { ...base, columns: [{ key: 'period', label: granLabel(g), type: g === 'month' ? 'text' : 'date' }, { key: 'n', label: 'To‘lovlar', type: 'int', total: true }, { key: 'cash', label: 'Naqd', type: 'money', total: true }, { key: 'click', label: 'Click', type: 'money', total: true }, { key: 'bank', label: 'Bank', type: 'money', total: true }, { key: 'total', label: 'Jami', type: 'money', total: true }], rows,
        summary: [{ label: 'Umumiy tushum', value: sum('total'), type: 'money' }, { label: 'Naqd', value: sum('cash'), type: 'money' }, { label: 'Click', value: sum('click'), type: 'money' }, { label: 'Bank', value: sum('bank'), type: 'money' }],
        chart: { type: 'bar', title: 'Tushum dinamikasi', labels: rows.map(r => r.period), values: rows.map(r => r.total) } }
    }
    case 'fin_debts': {
      await ensureSynced(db)
      const f = gf()
      const meta = await all<any>(db, `SELECT g.id gid, g.name group_name, sb.name subject FROM groups g JOIN subjects sb ON sb.id=g.subject_id WHERE 1=1${f.w}`, ...f.a)
      const gm = new Map(meta.map(m => [m.gid, m]))
      const bal = [...(await loadBalances(db)).values()].filter(b => b.debt > 0 && gm.has(b.group_id) && (!p.status || b.status === p.status))
      const sids = [...new Set(bal.map(b => b.student_id))]
      const names = new Map<number, any>()
      for (let i = 0; i < sids.length; i += 80) { const part = sids.slice(i, i + 80); for (const r of await all<any>(db, `SELECT id, last_name || ' ' || first_name name, COALESCE(phone, father_phone, mother_phone) phone FROM students WHERE id IN (${part.map(() => '?').join(',')})`, ...part)) names.set(r.id, r) }
      const rows = bal.sort((a, b) => b.debt - a.debt).map(b => ({ name: names.get(b.student_id)?.name, phone: names.get(b.student_id)?.phone, group_name: gm.get(b.group_id).group_name, subject: gm.get(b.group_id).subject, obligations: b.obligations, paid: b.paid, debt: b.debt, status: PAY_STATUS[b.status], since: b.oldest_unpaid_period }))
      return { ...base, columns: [{ key: 'name', label: 'O‘quvchi', type: 'text' }, { key: 'phone', label: 'Telefon', type: 'text' }, { key: 'group_name', label: 'Guruh', type: 'text' }, { key: 'obligations', label: 'Majburiyat', type: 'money', total: true }, { key: 'paid', label: 'To‘langan', type: 'money', total: true }, { key: 'debt', label: 'Qarz', type: 'money', total: true }, { key: 'status', label: 'Holat', type: 'text' }, { key: 'since', label: 'Qarz davri', type: 'text' }], rows,
        summary: [{ label: 'Jami qarzdorlik', value: rows.reduce((s, r) => s + r.debt, 0), type: 'money' }, { label: 'Qarzdorlar soni', value: new Set(bal.map(b => b.student_id)).size, type: 'int' }, { label: 'Chala to‘lovlar', value: bal.filter(b => b.status === 'partial').length, type: 'int' }, { label: 'To‘lov qilmaganlar', value: bal.filter(b => b.status === 'unpaid').length, type: 'int' }],
        chart: rows.length ? { type: 'bar', title: 'Eng katta qarzlar', labels: rows.slice(0, 10).map(r => r.name), values: rows.slice(0, 10).map(r => r.debt) } : undefined }
    }
    case 'fin_refunds': {
      const rows = await all<any>(db, `SELECT r.refunded_at date, st.last_name || ' ' || st.first_name student, g.name group_name, p.method, r.kind, r.amount, r.reason, u.last_name || ' ' || u.first_name by_user
        FROM payment_refunds r JOIN payments p ON p.id=r.payment_id JOIN students st ON st.id=p.student_id JOIN groups g ON g.id=p.group_id JOIN users u ON u.id=r.created_by
        WHERE r.refunded_at>=? AND r.refunded_at<=? ORDER BY r.id`, from, to)
      const mapped = rows.map(r => ({ ...r, method: METHODS[r.method], kind: r.kind === 'void' ? 'Bekor qilish' : 'Qaytarish' }))
      return { ...base, columns: [{ key: 'date', label: 'Sana', type: 'date' }, { key: 'student', label: 'O‘quvchi', type: 'text' }, { key: 'group_name', label: 'Guruh', type: 'text' }, { key: 'method', label: 'Usul', type: 'text' }, { key: 'kind', label: 'Amal', type: 'text' }, { key: 'amount', label: 'Summa', type: 'money', total: true }, { key: 'reason', label: 'Sabab', type: 'text' }, { key: 'by_user', label: 'Bajargan', type: 'text' }], rows: mapped,
        summary: [{ label: 'Jami qaytarilgan', value: rows.reduce((s, r) => s + r.amount, 0), type: 'money' }, { label: 'Amallar soni', value: rows.length, type: 'int' }] }
    }
    case 'fin_expenses': {
      let w = ''; const a: unknown[] = []
      if (p.category && EXPENSE_CATEGORIES[p.category]) { w = ' AND e.category=?'; a.push(p.category); filters.push({ label: 'Kategoriya', value: EXPENSE_CATEGORIES[p.category] }) }
      const rows = (await all<any>(db, `SELECT e.expense_date date, e.category, e.amount, e.paid_from, e.note, u.last_name || ' ' || u.first_name by_user FROM expenses e JOIN users u ON u.id=e.created_by WHERE e.status='active' AND e.expense_date>=? AND e.expense_date<=?${w} ORDER BY e.expense_date, e.id`, from, to, ...a))
      const byCat = Object.keys(EXPENSE_CATEGORIES).map(k => ({ k, v: rows.filter(r => r.category === k).reduce((s, r) => s + r.amount, 0) }))
      const mapped = rows.map(r => ({ ...r, category: EXPENSE_CATEGORIES[r.category], paid_from: r.paid_from === 'cash' ? 'Kassadan' : 'Boshqa' }))
      return { ...base, columns: [{ key: 'date', label: 'Sana', type: 'date' }, { key: 'category', label: 'Kategoriya', type: 'text' }, { key: 'amount', label: 'Summa', type: 'money', total: true }, { key: 'paid_from', label: 'Manba', type: 'text' }, { key: 'note', label: 'Izoh', type: 'text' }, { key: 'by_user', label: 'Kiritgan', type: 'text' }], rows: mapped,
        summary: [{ label: 'Jami xarajat', value: rows.reduce((s, r) => s + r.amount, 0), type: 'money' }, ...byCat.filter(x => x.v).map(x => ({ label: EXPENSE_CATEGORIES[x.k], value: x.v, type: 'money' as ColType }))],
        chart: { type: 'bar', title: 'Kategoriyalar bo‘yicha xarajat', labels: byCat.map(x => EXPENSE_CATEGORIES[x.k]), values: byCat.map(x => x.v) } }
    }
    case 'fin_net': {
      const inc = await all<any>(db, `SELECT ${gran(g, 'p.paid_at')} period, COALESCE(SUM(${NET}),0) total FROM payments p WHERE p.status='confirmed' AND p.paid_at>=? AND p.paid_at<=? GROUP BY 1`, from, to)
      const exp = await all<any>(db, `SELECT ${gran(g, 'e.expense_date')} period, COALESCE(SUM(e.amount),0) total FROM expenses e WHERE e.status='active' AND e.expense_date>=? AND e.expense_date<=? GROUP BY 1`, from, to)
      const ref = await all<any>(db, `SELECT ${gran(g, 'r.refunded_at')} period, COALESCE(SUM(r.amount),0) total FROM payment_refunds r WHERE r.refunded_at>=? AND r.refunded_at<=? GROUP BY 1`, from, to)
      const periods = [...new Set([...inc, ...exp].map(x => x.period))].sort()
      const rows = periods.map(pe => { const i = inc.find(x => x.period === pe)?.total ?? 0, e = exp.find(x => x.period === pe)?.total ?? 0; return { period: pe, income: i, refunds: ref.find(x => x.period === pe)?.total ?? 0, expenses: e, net: i - e } })
      const t = (k: string) => rows.reduce((s, r: any) => s + r[k], 0)
      return { ...base, columns: [{ key: 'period', label: granLabel(g), type: g === 'month' ? 'text' : 'date' }, { key: 'income', label: 'Sof tushum', type: 'money', total: true }, { key: 'refunds', label: 'Qaytarilgan (ma‘lumot)', type: 'money', total: true }, { key: 'expenses', label: 'Xarajat', type: 'money', total: true }, { key: 'net', label: 'Sof natija', type: 'money', total: true }], rows,
        summary: [{ label: 'Sof tushum', value: t('income'), type: 'money' }, { label: 'Xarajatlar', value: t('expenses'), type: 'money' }, { label: 'Sof natija', value: t('net'), type: 'money' }],
        chart: { type: 'bar', title: 'Sof natija', labels: rows.map(r => r.period), values: rows.map(r => r.net) } }
    }
    case 'rep_teachers': {
      const rows = (await all<any>(db, `SELECT u.id, u.last_name || ' ' || u.first_name name, u.is_active,
          (SELECT group_concat(sb.name, ', ') FROM teacher_subjects ts JOIN subjects sb ON sb.id=ts.subject_id WHERE ts.teacher_id=u.id) subjects,
          (SELECT COUNT(*) FROM group_teachers gt JOIN groups g ON g.id=gt.group_id WHERE gt.teacher_id=u.id AND g.status<>'archived'${p.subject_id ? ' AND g.subject_id=' + Number(p.subject_id) : ''}) groups_count,
          (SELECT COUNT(DISTINCT h.student_id) FROM group_teachers gt JOIN student_group_history h ON h.group_id=gt.group_id AND h.left_at IS NULL WHERE gt.teacher_id=u.id) students_count,
          (SELECT COUNT(*) FROM attendance_sessions s WHERE s.group_id IN (SELECT group_id FROM group_teachers WHERE teacher_id=u.id) AND s.lesson_date>=? AND s.lesson_date<=?) lessons,
          (SELECT COUNT(*) FROM attendance_sessions s WHERE s.submitted_by=u.id AND s.status='finalized' AND s.lesson_date>=? AND s.lesson_date<=?) submitted,
          (SELECT COUNT(*) FROM attendance_records r JOIN attendance_sessions s ON s.id=r.session_id WHERE s.group_id IN (SELECT group_id FROM group_teachers WHERE teacher_id=u.id) AND s.lesson_date>=? AND s.lesson_date<=?) marks,
          (SELECT COUNT(*) FROM attendance_records r JOIN attendance_sessions s ON s.id=r.session_id WHERE r.status IN ('present','late') AND s.group_id IN (SELECT group_id FROM group_teachers WHERE teacher_id=u.id) AND s.lesson_date>=? AND s.lesson_date<=?) came
        FROM users u WHERE u.role='TEACHER'${p.teacher_id ? ' AND u.id=' + Number(p.teacher_id) : ''} ORDER BY name`, from, to, from, to, from, to, from, to))
        .map(r => ({ ...r, state: r.is_active ? 'Faol' : 'Nofaol', percent: pct(r.came, r.marks) }))
      return { ...base, columns: [{ key: 'name', label: 'O‘qituvchi', type: 'text' }, { key: 'subjects', label: 'Fanlar', type: 'text' }, { key: 'groups_count', label: 'Guruhlar', type: 'int', total: true }, { key: 'students_count', label: 'O‘quvchilar', type: 'int', total: true }, { key: 'lessons', label: 'O‘tkazilgan darslar', type: 'int', total: true }, { key: 'submitted', label: 'Topshirgan davomat', type: 'int', total: true }, { key: 'percent', label: 'Davomat %', type: 'percent' }, { key: 'state', label: 'Holat', type: 'text' }], rows,
        summary: [{ label: 'O‘qituvchilar', value: rows.length, type: 'int' }, { label: 'Jami darslar', value: rows.reduce((s, r) => s + r.lessons, 0), type: 'int' }, { label: 'Jami o‘quvchilar', value: rows.reduce((s, r) => s + r.students_count, 0), type: 'int' }],
        chart: { type: 'bar', title: 'O‘qituvchilar bo‘yicha davomat %', labels: rows.map(r => r.name), values: rows.map(r => r.percent), unit: '%' } }
    }
    case 'rep_groups': {
      const f = gf()
      let w = f.w, a = [...f.a]
      if (p.status && GROUP_STATUS[p.status]) { w += ' AND g.status=?'; a.push(p.status); filters.push({ label: 'Holat', value: GROUP_STATUS[p.status] }) } else w += ` AND g.status<>'archived'`
      const rows = await all<any>(db, `SELECT g.id, g.name, sb.name subject, g.status, g.monthly_price price, g.capacity,
          (SELECT group_concat(u.last_name || ' ' || u.first_name, ', ') FROM group_teachers gt JOIN users u ON u.id=gt.teacher_id WHERE gt.group_id=g.id) teachers,
          (SELECT COUNT(*) FROM student_group_history h WHERE h.group_id=g.id AND h.left_at IS NULL) students,
          (SELECT COALESCE(SUM(${NET}),0) FROM payments p WHERE p.group_id=g.id AND p.status='confirmed' AND p.paid_at>=? AND p.paid_at<=?) income,
          (SELECT COUNT(*) FROM attendance_records r JOIN attendance_sessions s ON s.id=r.session_id WHERE s.group_id=g.id AND s.lesson_date>=? AND s.lesson_date<=?) marks,
          (SELECT COUNT(*) FROM attendance_records r JOIN attendance_sessions s ON s.id=r.session_id WHERE r.status IN ('present','late') AND s.group_id=g.id AND s.lesson_date>=? AND s.lesson_date<=?) came
        FROM groups g JOIN subjects sb ON sb.id=g.subject_id WHERE 1=1${w} ORDER BY g.name`, from, to, from, to, from, to, ...a)
      const debt = new Map<number, number>()
      for (const b of (await loadBalances(db)).values()) debt.set(b.group_id, (debt.get(b.group_id) ?? 0) + b.debt)
      const mapped = rows.map(r => ({ ...r, debt: debt.get(r.id) ?? 0, percent: pct(r.came, r.marks), status: GROUP_STATUS[r.status] }))
      return { ...base, columns: [{ key: 'name', label: 'Guruh', type: 'text' }, { key: 'subject', label: 'Fan', type: 'text' }, { key: 'teachers', label: 'O‘qituvchi', type: 'text' }, { key: 'students', label: 'O‘quvchilar', type: 'int', total: true }, { key: 'capacity', label: 'Sig‘im', type: 'int', total: true }, { key: 'price', label: 'Narx', type: 'money' }, { key: 'income', label: 'Davr tushumi', type: 'money', total: true }, { key: 'debt', label: 'Qarzdorlik', type: 'money', total: true }, { key: 'percent', label: 'Davomat %', type: 'percent' }, { key: 'status', label: 'Holat', type: 'text' }], rows: mapped,
        summary: [{ label: 'Guruhlar', value: rows.length, type: 'int' }, { label: 'Jami o‘quvchi', value: rows.reduce((s, r) => s + r.students, 0), type: 'int' }, { label: 'Davr tushumi', value: rows.reduce((s, r) => s + r.income, 0), type: 'money' }, { label: 'Jami qarzdorlik', value: mapped.reduce((s, r) => s + r.debt, 0), type: 'money' }],
        chart: { type: 'bar', title: 'Guruhlar bo‘yicha o‘quvchilar soni', labels: rows.map(r => r.name), values: rows.map(r => r.students) } }
    }
  }
  throw bad('Noma‘lum hisobot')
}
