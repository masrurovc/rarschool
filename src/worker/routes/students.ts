import { Hono } from 'hono'
import { z } from 'zod'
import type { Context } from 'hono'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import {
  all, first, run, body, parse, intParam, pageParams, likeEsc, bad, forbidden, notFound, conflict, nowIso, todayTk, inList,
  zText, zOptText, zDate, zMoney, normalizePhone, currentPeriod, periodOf, addDays
} from '../util'
import { audit, auditStmt } from '../audit'
import { notifyAdmins, notifyGroupTeachers } from '../notify'
import {
  assertGroupAccess, isAdminCtx, refreshGroupFullness, refreshStudentStatus, assertCapacity, myGroupIds
} from '../domain'
import { ensureSynced, loadBalances, frozenStudentIds, syncObligations, allocateFifo, emptyBalance } from '../finance'

const app = new Hono<AppEnv>()
app.use('*', requireAuth)

const phoneField = z.string().trim().max(30).optional().nullable()
const studentSchema = z.object({
  first_name: zText(60).min(1, 'kiriting'), last_name: zText(60).min(1, 'kiriting'),
  phone: phoneField, father_phone: phoneField, mother_phone: phoneField
})

/** O‘quvchini guruhga a'zo qiladi (sig‘im tekshiruvi bilan). Boshqa marshrutlar ham foydalanadi. */
export async function addMember(c: Context<AppEnv>, studentId: number, group: any, opts: { force?: boolean; date?: string; note?: string } = {}) {
  const db = c.env.DB
  if (group.status === 'archived') throw bad('Arxivlangan guruhga o‘quvchi qo‘shib bo‘lmaydi')
  if (await first(db, `SELECT 1 x FROM student_group_history WHERE student_id=? AND group_id=? AND left_at IS NULL`, studentId, group.id)) throw conflict('O‘quvchi allaqachon shu guruhda')
  await assertCapacity(db, group, !!opts.force)
  const date = opts.date ?? todayTk()
  await db.batch([
    db.prepare(`INSERT INTO student_group_history (student_id, group_id, joined_at, note, created_by) VALUES (?,?,?,?,?)`).bind(studentId, group.id, date, opts.note ?? null, c.get('user').id),
    db.prepare(`UPDATE waiting_list SET status='enrolled', resolved_at=?, updated_at=? WHERE student_id=? AND group_id=? AND status='waiting'`).bind(nowIso(), nowIso(), studentId, group.id)
  ])
  await refreshStudentStatus(db, studentId)
  await refreshGroupFullness(db, group.id)
  await syncObligations(db, { studentId, groupId: group.id })
}

async function studentAccess(c: Context<AppEnv>, id: number) {
  const st = await first<any>(c.env.DB, `SELECT * FROM students WHERE id=?`, id)
  if (!st) throw notFound('O‘quvchi topilmadi')
  if (!isAdminCtx(c)) {
    const gids = await myGroupIds(c.env.DB, c.get('user').id)
    const ok = gids.length && await first(c.env.DB, `SELECT 1 x FROM student_group_history WHERE student_id=? AND left_at IS NULL AND group_id IN (${inList(gids.length)})`, id, ...gids)
    if (!ok) throw notFound('O‘quvchi topilmadi')
  }
  return st
}

// ── Ro‘yxat ──
app.get('/', async (c) => {
  const db = c.env.DB, u = c.get('user')
  await ensureSynced(db)
  const { page, limit, offset } = pageParams(c)
  const q = c.req.query('q')?.trim(), group = c.req.query('group_id'), subject = c.req.query('subject_id'), teacher = c.req.query('teacher_id')
  const status = c.req.query('status'), pay = c.req.query('pay_status'), from = c.req.query('from'), to = c.req.query('to')
  let where = ' WHERE 1=1'; const args: unknown[] = []
  let myGids: number[] | null = null
  if (u.role === 'TEACHER') {
    myGids = await myGroupIds(db, u.id)
    if (!myGids.length) return c.json({ items: [], total: 0, page, limit })
    where += ` AND EXISTS (SELECT 1 FROM student_group_history h WHERE h.student_id=s.id AND h.left_at IS NULL AND h.group_id IN (${myGids.join(',')}))`
  }
  if (q) { where += ` AND (s.first_name LIKE ? ESCAPE '\\' OR s.last_name LIKE ? ESCAPE '\\' OR (s.last_name || ' ' || s.first_name) LIKE ? ESCAPE '\\' OR (s.first_name || ' ' || s.last_name) LIKE ? ESCAPE '\\' OR s.phone LIKE ? ESCAPE '\\' OR s.father_phone LIKE ? ESCAPE '\\' OR s.mother_phone LIKE ? ESCAPE '\\')`; const l = likeEsc(q); args.push(l, l, l, l, l, l, l) }
  if (group) { where += ` AND EXISTS (SELECT 1 FROM student_group_history h WHERE h.student_id=s.id AND h.left_at IS NULL AND h.group_id=?)`; args.push(Number(group)) }
  if (subject) { where += ` AND EXISTS (SELECT 1 FROM student_group_history h JOIN groups g ON g.id=h.group_id WHERE h.student_id=s.id AND h.left_at IS NULL AND g.subject_id=?)`; args.push(Number(subject)) }
  if (teacher && u.role === 'ADMIN') { where += ` AND EXISTS (SELECT 1 FROM student_group_history h JOIN group_teachers gt ON gt.group_id=h.group_id WHERE h.student_id=s.id AND h.left_at IS NULL AND gt.teacher_id=?)`; args.push(Number(teacher)) }
  if (from) { where += ` AND s.admitted_at>=?`; args.push(from) }
  if (to) { where += ` AND s.admitted_at<=?`; args.push(to) }
  if (status === 'frozen') where += ` AND EXISTS (SELECT 1 FROM student_freezes f WHERE f.student_id=s.id AND f.status='active' AND f.start_date<='${todayTk()}' AND f.end_date>='${todayTk()}')`
  else if (status) { where += ` AND s.status=?`; args.push(status) }
  else where += ` AND s.status<>'archived'`
  if (pay && (pay === 'paid' || pay === 'partial' || pay === 'unpaid')) {
    const bal = await loadBalances(db)
    const ids = new Set<number>()
    for (const b of bal.values()) {
      if (myGids && !myGids.includes(b.group_id)) continue
      if (b.status === pay) ids.add(b.student_id)
    }
    if (!ids.size) return c.json({ items: [], total: 0, page, limit })
    where += ` AND s.id IN (${[...ids].map(Number).join(',')})`
  }
  const total = (await first<{ n: number }>(db, `SELECT COUNT(*) n FROM students s${where}`, ...args))!.n
  const rows = await all<any>(db, `SELECT s.id, s.first_name, s.last_name, s.phone, s.father_phone, s.mother_phone, s.admitted_at, s.status FROM students s${where} ORDER BY s.last_name, s.first_name LIMIT ? OFFSET ?`, ...args, limit, offset)
  const ids = rows.map(r => r.id)
  let memberships: any[] = [], bal = new Map<string, any>(), frozen = new Set<number>()
  if (ids.length) {
    memberships = await all(db, `SELECT h.student_id, h.group_id, g.name group_name, sb.name subject_name FROM student_group_history h JOIN groups g ON g.id=h.group_id JOIN subjects sb ON sb.id=g.subject_id WHERE h.left_at IS NULL AND h.student_id IN (${inList(ids.length)})`, ...ids)
    bal = await loadBalances(db, { studentIds: ids }); frozen = await frozenStudentIds(db, ids)
  }
  const items = rows.map(r => {
    const gs = memberships.filter(m => m.student_id === r.id && (!myGids || myGids.includes(m.group_id)))
    const bs = gs.map(g => bal.get(`${r.id}:${g.group_id}`) ?? emptyBalance(r.id, g.group_id))
    const debt = bs.reduce((s, b) => s + b.debt, 0)
    const worst = bs.some(b => b.status === 'unpaid') ? 'unpaid' : bs.some(b => b.status === 'partial') ? 'partial' : 'paid'
    return { ...r, groups: gs.map(g => ({ id: g.group_id, name: g.group_name, subject: g.subject_name })), debt, pay_status: frozen.has(r.id) ? 'frozen' : (gs.length ? worst : 'none'), frozen: frozen.has(r.id) }
  })
  return c.json({ items, total, page, limit })
})

// ── Yaratish ──
app.post('/', async (c) => {
  const db = c.env.DB, u = c.get('user'), admin = u.role === 'ADMIN'
  const raw = (await body(c)) as any
  const d = parse(studentSchema.extend({ group_id: z.coerce.number().int().positive().optional().nullable(), force_capacity: z.boolean().optional() }), raw)
  let group: any = null
  if (u.role === 'TEACHER') {
    if (!d.group_id) throw bad('Guruh ko‘rsatilmagan')
    group = await assertGroupAccess(c, d.group_id) // faqat o‘z guruhiga
  } else if (d.group_id) {
    group = await assertGroupAccess(c, d.group_id)
  }
  const phones = [normalizePhone(d.phone), normalizePhone(d.father_phone), normalizePhone(d.mother_phone)]
  const today = todayTk()
  if (group) { // oldindan tekshirish: o‘quvchi yaratilib, keyin sig‘im xatosi chiqib qolmasin
    if (group.status === 'archived') throw bad('Arxivlangan guruhga o‘quvchi qo‘shib bo‘lmaydi')
    const n = (await first<{ n: number }>(db, `SELECT COUNT(*) n FROM student_group_history WHERE group_id=? AND left_at IS NULL`, group.id))!.n
    if (n >= group.capacity && !(admin && d.force_capacity)) throw new (await import('../util')).HttpError(409, `Guruh to‘lgan (${n}/${group.capacity})`, 'capacity_full')
  }
  const r = await run(db, `INSERT INTO students (first_name, last_name, phone, father_phone, mother_phone, admitted_at, status, created_by) VALUES (?,?,?,?,?,?,?,?)`,
    d.first_name, d.last_name, phones[0], phones[1], phones[2], today, 'unassigned', u.id)
  const sid = r.meta.last_row_id as number
  await audit(db, c, { action: 'student.create', entity: 'student', entityId: sid, details: { name: `${d.last_name} ${d.first_name}`, group_id: group?.id ?? null } })
  if (group) {
    await addMember(c, sid, group, { force: admin && d.force_capacity })
    const nm = `${d.last_name} ${d.first_name}`
    if (u.role === 'TEACHER') await notifyAdmins(db, { type: 'teacher_student_added', title: 'O‘qituvchi yangi o‘quvchi qo‘shdi', body: `${u.last_name} ${u.first_name}: ${nm} → "${group.name}"`, link: `/admin/students/${sid}` })
    else await notifyGroupTeachers(db, group.id, { type: 'student_added', title: 'Yangi o‘quvchi qo‘shildi', body: `${nm} "${group.name}" guruhiga qo‘shildi.`, link: `/teacher/groups/${group.id}` })
  }
  return c.json({ id: sid }, 201)
})

// ── Profil ──
app.get('/:id', async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB, admin = isAdminCtx(c)
  const st = await studentAccess(c, id)
  await ensureSynced(db)
  let gidFilter: number[] | null = admin ? null : await myGroupIds(db, c.get('user').id)
  const inScope = (gid: number) => !gidFilter || gidFilter.includes(gid)
  const memberships = (await all<any>(db, `SELECT h.id, h.group_id, h.joined_at, h.left_at, h.end_reason, h.moved_to_group_id, h.note, g.name group_name, g.monthly_price, sb.name subject_name, g2.name moved_to_name
      FROM student_group_history h JOIN groups g ON g.id=h.group_id JOIN subjects sb ON sb.id=g.subject_id LEFT JOIN groups g2 ON g2.id=h.moved_to_group_id WHERE h.student_id=? ORDER BY h.joined_at DESC, h.id DESC`, id)).filter(m => inScope(m.group_id))
  const bal = await loadBalances(db, { studentId: id })
  const frozen = await frozenStudentIds(db, [id])
  const balances = [...bal.values()].filter(b => inScope(b.group_id)).map(b => ({ ...b, group_name: memberships.find(m => m.group_id === b.group_id)?.group_name }))
  const att = await all<any>(db, `SELECT r.status, s.lesson_date, s.group_id, g.name group_name, r.updated_at FROM attendance_records r JOIN attendance_sessions s ON s.id=r.session_id JOIN groups g ON g.id=s.group_id WHERE r.student_id=? ORDER BY s.lesson_date DESC LIMIT 120`, id)
  const attSummary = await first<any>(db, `SELECT COUNT(*) total, SUM(status='present') present, SUM(status='late') late, SUM(status='absent') absent, SUM(status='excused') excused FROM attendance_records WHERE student_id=?`, id)
  const out: any = {
    student: { id: st.id, first_name: st.first_name, last_name: st.last_name, phone: st.phone, father_phone: st.father_phone, mother_phone: st.mother_phone, admitted_at: st.admitted_at, status: st.status, ...(admin ? { internal_note: st.internal_note } : {}) },
    frozen_now: frozen.has(id), memberships, balances,
    attendance: att.filter(a => inScope(a.group_id)), attendance_summary: attSummary,
    totals: { paid: balances.reduce((s, b) => s + b.paid, 0), debt: balances.reduce((s, b) => s + b.debt, 0) }
  }
  out.freezes = await all(db, `SELECT id, start_date, end_date, reason, note, billing_rule, status, created_at FROM student_freezes WHERE student_id=? ORDER BY start_date DESC`, id)
  if (admin) {
    out.payments = await all(db, `SELECT p.id, p.group_id, g.name group_name, p.amount, p.paid_at, p.method, p.source, p.status, p.receipt_no, p.note, p.created_at, p.period,
        COALESCE((SELECT SUM(r.amount) FROM payment_refunds r WHERE r.payment_id=p.id),0) refunded FROM payments p JOIN groups g ON g.id=p.group_id WHERE p.student_id=? ORDER BY p.paid_at DESC, p.id DESC`, id)
    const obl = await all<any>(db, `SELECT group_id, period, base_price, amount, manual, note FROM payment_obligations WHERE student_id=? AND period<=? ORDER BY period`, id, currentPeriod())
    out.obligations = [...bal.values()].flatMap(b => allocateFifo(obl.filter(o => o.group_id === b.group_id), b).map(o => ({ ...o, group_id: b.group_id }))).sort((a, b) => b.period.localeCompare(a.period))
    out.pricing = await all(db, `SELECT p.id, p.group_id, g.name group_name, p.price, p.reason, p.effective_from, p.cancelled_at FROM student_pricing p LEFT JOIN groups g ON g.id=p.group_id WHERE p.student_id=? ORDER BY p.effective_from DESC, p.id DESC`, id)
    out.waiting = await all(db, `SELECT w.id, w.group_id, g.name group_name, w.created_at FROM waiting_list w JOIN groups g ON g.id=w.group_id WHERE w.student_id=? AND w.status='waiting'`, id)
  }
  return c.json(out)
})

app.patch('/:id', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const st = await studentAccess(c, id)
  const d = parse(studentSchema.partial().extend({ internal_note: zOptText(2000).optional() }), await body(c))
  const v = (k: 'phone' | 'father_phone' | 'mother_phone') => d[k] !== undefined ? normalizePhone(d[k]) : st[k]
  await db.batch([
    db.prepare(`UPDATE students SET first_name=?, last_name=?, phone=?, father_phone=?, mother_phone=?, internal_note=?, updated_at=? WHERE id=?`).bind(
      d.first_name ?? st.first_name, d.last_name ?? st.last_name, v('phone'), v('father_phone'), v('mother_phone'), d.internal_note !== undefined ? d.internal_note : st.internal_note, nowIso(), id),
    auditStmt(db, c, { action: 'student.update', entity: 'student', entityId: id, details: d })
  ])
  return c.json({ ok: true })
})

// ── Guruhga qo‘shish / ko‘chirish / chiqarish ──
app.post('/:id/join', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const st = await studentAccess(c, id)
  if (st.status === 'archived') throw bad('Avval o‘quvchini arxivdan qaytaring')
  const d = parse(z.object({ group_id: z.coerce.number().int().positive(), force_capacity: z.boolean().optional(), date: zDate.optional() }), await body(c))
  const g = await assertGroupAccess(c, d.group_id)
  await addMember(c, id, g, { force: d.force_capacity, date: d.date })
  await audit(db, c, { action: 'student.join_group', entity: 'student', entityId: id, details: { group_id: g.id, forced: !!d.force_capacity } })
  await notifyGroupTeachers(db, g.id, { type: 'student_added', title: 'Yangi o‘quvchi qo‘shildi', body: `${st.last_name} ${st.first_name} "${g.name}" guruhiga qo‘shildi.`, link: `/teacher/groups/${g.id}` })
  return c.json({ ok: true })
})

app.post('/:id/transfer', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const st = await studentAccess(c, id)
  const d = parse(z.object({ from_group_id: z.coerce.number().int().positive(), to_group_id: z.coerce.number().int().positive(), date: zDate.optional(), force_capacity: z.boolean().optional(), note: zOptText(300).optional() }), await body(c))
  if (d.from_group_id === d.to_group_id) throw bad('Boshqa guruhni tanlang')
  const date = d.date ?? todayTk()
  const cur = await first<any>(db, `SELECT * FROM student_group_history WHERE student_id=? AND group_id=? AND left_at IS NULL`, id, d.from_group_id)
  if (!cur) throw bad('O‘quvchi ko‘rsatilgan guruhda emas')
  if (date < cur.joined_at) throw bad('Ko‘chirish sanasi guruhga kirgan sanadan oldin bo‘lishi mumkin emas')
  const to = await assertGroupAccess(c, d.to_group_id)
  const from = await assertGroupAccess(c, d.from_group_id)
  if (to.status === 'archived') throw bad('Arxivlangan guruhga ko‘chirib bo‘lmaydi')
  await assertCapacity(db, to, !!d.force_capacity)
  await db.batch([
    db.prepare(`UPDATE student_group_history SET left_at=?, end_reason='transferred', moved_to_group_id=?, updated_at=? WHERE id=?`).bind(date, to.id, nowIso(), cur.id),
    db.prepare(`INSERT INTO student_group_history (student_id, group_id, joined_at, note, created_by) VALUES (?,?,?,?,?)`).bind(id, to.id, date, d.note ?? `"${from.name}" guruhidan ko‘chirildi`, c.get('user').id),
    auditStmt(db, c, { action: 'student.transfer', entity: 'student', entityId: id, details: { from: from.id, to: to.id, date } })
  ])
  await syncObligations(db, { studentId: id, groupId: from.id, fromPeriod: periodOf(date), recompute: true })
  await syncObligations(db, { studentId: id, groupId: to.id })
  await refreshGroupFullness(db, from.id); await refreshGroupFullness(db, to.id)
  const nm = `${st.last_name} ${st.first_name}`
  await notifyGroupTeachers(db, from.id, { type: 'student_left', title: 'O‘quvchi guruhdan chiqdi', body: `${nm} "${from.name}" guruhidan "${to.name}" ga ko‘chirildi.`, link: `/teacher/groups/${from.id}` })
  await notifyGroupTeachers(db, to.id, { type: 'student_added', title: 'Yangi o‘quvchi qo‘shildi', body: `${nm} "${to.name}" guruhiga ko‘chirildi.`, link: `/teacher/groups/${to.id}` })
  await notifyAdmins(db, { type: 'student_left', title: 'O‘quvchi guruhdan chiqarildi', body: `${nm}: "${from.name}" → "${to.name}" (ko‘chirildi).`, link: `/admin/students/${id}` })
  return c.json({ ok: true })
})

app.post('/:id/remove', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const st = await studentAccess(c, id)
  const d = parse(z.object({ group_id: z.coerce.number().int().positive(), reason: z.enum(['removed', 'completed']), date: zDate.optional(), note: zOptText(300).optional() }), await body(c))
  const cur = await first<any>(db, `SELECT * FROM student_group_history WHERE student_id=? AND group_id=? AND left_at IS NULL`, id, d.group_id)
  if (!cur) throw bad('O‘quvchi bu guruhda emas')
  const date = d.date ?? todayTk()
  if (date < cur.joined_at) throw bad('Sana guruhga kirgan sanadan oldin bo‘lishi mumkin emas')
  const g = await assertGroupAccess(c, d.group_id)
  await db.batch([
    db.prepare(`UPDATE student_group_history SET left_at=?, end_reason=?, note=COALESCE(?, note), updated_at=? WHERE id=?`).bind(date, d.reason, d.note ?? null, nowIso(), cur.id),
    auditStmt(db, c, { action: d.reason === 'completed' ? 'student.complete' : 'student.remove', entity: 'student', entityId: id, details: { group_id: d.group_id, date } })
  ])
  await syncObligations(db, { studentId: id, groupId: d.group_id, fromPeriod: periodOf(date), recompute: true })
  await refreshStudentStatus(db, id); await refreshGroupFullness(db, d.group_id)
  await notifyAdmins(db, { type: 'student_left', title: d.reason === 'completed' ? 'O‘quvchi kursni tugatdi' : 'O‘quvchi guruhdan chiqarildi', body: `${st.last_name} ${st.first_name} — "${g.name}"`, link: `/admin/students/${id}` })
  await notifyGroupTeachers(db, d.group_id, { type: 'student_left', title: 'O‘quvchi guruhdan chiqdi', body: `${st.last_name} ${st.first_name} "${g.name}" guruhidan chiqarildi.`, link: `/teacher/groups/${d.group_id}` })
  return c.json({ ok: true })
})

app.post('/:id/archive', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const st = await studentAccess(c, id)
  const open = await all<any>(db, `SELECT id, group_id FROM student_group_history WHERE student_id=? AND left_at IS NULL`, id)
  const date = todayTk()
  await db.batch([
    ...open.map(h => db.prepare(`UPDATE student_group_history SET left_at=?, end_reason='archived', updated_at=? WHERE id=?`).bind(date, nowIso(), h.id)),
    db.prepare(`UPDATE student_freezes SET status='cancelled', updated_at=? WHERE student_id=? AND status='active' AND start_date>?`).bind(nowIso(), id, date),
    db.prepare(`UPDATE students SET status='archived', updated_at=? WHERE id=?`).bind(nowIso(), id),
    auditStmt(db, c, { action: 'student.archive', entity: 'student', entityId: id })
  ])
  for (const h of open) { await syncObligations(db, { studentId: id, groupId: h.group_id, fromPeriod: periodOf(date), recompute: true }); await refreshGroupFullness(db, h.group_id) }
  return c.json({ ok: true })
})
app.post('/:id/restore', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  await studentAccess(c, id)
  await db.batch([
    db.prepare(`UPDATE students SET status='unassigned', updated_at=? WHERE id=?`).bind(nowIso(), id),
    auditStmt(db, c, { action: 'student.restore', entity: 'student', entityId: id })
  ])
  await refreshStudentStatus(db, id)
  return c.json({ ok: true })
})

// ── Muzlatish ──
app.post('/:id/freezes', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  const st = await studentAccess(c, id)
  const d = parse(z.object({ start_date: zDate, end_date: zDate, reason: zOptText(200).optional(), note: zOptText(500).optional(), billing_rule: z.enum(['no_charge', 'charge']).default('no_charge') }), await body(c))
  if (d.end_date < d.start_date) throw bad('Tugash sanasi boshlanish sanasidan oldin bo‘lishi mumkin emas')
  const overlap = await first(db, `SELECT 1 x FROM student_freezes WHERE student_id=? AND status='active' AND start_date<=? AND end_date>=?`, id, d.end_date, d.start_date)
  if (overlap) throw conflict('Bu davrda o‘quvchi allaqachon muzlatilgan')
  const r = await run(db, `INSERT INTO student_freezes (student_id, start_date, end_date, reason, note, billing_rule, created_by) VALUES (?,?,?,?,?,?,?)`, id, d.start_date, d.end_date, d.reason ?? null, d.note ?? null, d.billing_rule, c.get('user').id)
  await audit(db, c, { action: 'student.freeze', entity: 'student', entityId: id, details: d })
  await syncObligations(db, { studentId: id, fromPeriod: periodOf(d.start_date), recompute: true })
  await notifyAdmins(db, { type: 'student_frozen', title: 'O‘quvchi muzlatildi', body: `${st.last_name} ${st.first_name}: ${d.start_date} — ${d.end_date}${d.reason ? ' (' + d.reason + ')' : ''}`, link: `/admin/students/${id}` })
  const gs = await all<any>(db, `SELECT group_id FROM student_group_history WHERE student_id=? AND left_at IS NULL`, id)
  for (const g of gs) await notifyGroupTeachers(db, g.group_id, { type: 'student_frozen', title: 'O‘quvchi muzlatildi', body: `${st.last_name} ${st.first_name} vaqtincha muzlatildi.`, link: `/teacher/groups/${g.group_id}` })
  return c.json({ id: r.meta.last_row_id }, 201)
})

app.post('/:id/freezes/:fid/end', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), fid = intParam(c, 'fid'), db = c.env.DB
  await studentAccess(c, id)
  const f = await first<any>(db, `SELECT * FROM student_freezes WHERE id=? AND student_id=?`, fid, id)
  if (!f || f.status !== 'active') throw notFound('Faol muzlatish topilmadi')
  const today = todayTk()
  if (f.end_date < today) throw bad('Muzlatish allaqachon tugagan')
  if (f.start_date >= today) await run(db, `UPDATE student_freezes SET status='cancelled', ended_at=?, updated_at=? WHERE id=?`, nowIso(), nowIso(), fid)
  else await run(db, `UPDATE student_freezes SET status='ended', end_date=?, ended_at=?, updated_at=? WHERE id=?`, addDays(today, -1), nowIso(), nowIso(), fid)
  await audit(db, c, { action: 'student.unfreeze', entity: 'student', entityId: id, details: { freeze_id: fid } })
  await syncObligations(db, { studentId: id, fromPeriod: periodOf(f.start_date), recompute: true })
  return c.json({ ok: true })
})

// ── Individual narx ──
app.post('/:id/pricing', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), db = c.env.DB
  await studentAccess(c, id)
  const d = parse(z.object({ group_id: z.coerce.number().int().positive().optional().nullable(), price: zMoney, reason: zOptText(200).optional(), effective_from: zDate.optional() }), await body(c))
  if (d.group_id && !await first(db, `SELECT 1 x FROM student_group_history WHERE student_id=? AND group_id=?`, id, d.group_id)) throw bad('O‘quvchi bu guruhda bo‘lmagan')
  const eff = d.effective_from ?? todayTk()
  const r = await run(db, `INSERT INTO student_pricing (student_id, group_id, price, reason, effective_from, created_by) VALUES (?,?,?,?,?,?)`, id, d.group_id ?? null, d.price, d.reason ?? null, eff, c.get('user').id)
  await audit(db, c, { action: 'student.pricing', entity: 'student', entityId: id, details: { ...d, effective_from: eff } })
  await syncObligations(db, { studentId: id, fromPeriod: periodOf(eff), recompute: true })
  return c.json({ id: r.meta.last_row_id }, 201)
})
app.post('/:id/pricing/:pid/cancel', requireRole('ADMIN'), async (c) => {
  const id = intParam(c, 'id'), pid = intParam(c, 'pid'), db = c.env.DB
  const p = await first<any>(db, `SELECT * FROM student_pricing WHERE id=? AND student_id=? AND cancelled_at IS NULL`, pid, id)
  if (!p) throw notFound('Narx topilmadi')
  await run(db, `UPDATE student_pricing SET cancelled_at=? WHERE id=?`, nowIso(), pid)
  await audit(db, c, { action: 'student.pricing_cancel', entity: 'student', entityId: id, details: { pricing_id: pid } })
  await syncObligations(db, { studentId: id, fromPeriod: periodOf(p.effective_from), recompute: true })
  return c.json({ ok: true })
})

export default app
