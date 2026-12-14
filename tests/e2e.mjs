import assert from 'node:assert/strict'
import { zipSync, unzipSync, strFromU8 } from 'fflate'
import { createHash } from 'node:crypto'

const UA = 'RarTest/1.0'
class Client {
  constructor(base, name) { this.base = base; this.name = name; this.cookie = ''; this.csrf = '' }
  async req(method, path, body, opts = {}) {
    const headers = { 'User-Agent': UA, ...(opts.headers || {}) }
    if (this.cookie) headers.Cookie = this.cookie
    if (this.csrf && !opts.noCsrf) headers['X-CSRF-Token'] = this.csrf
    let payload = body
    if (body !== undefined && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body) }
    const res = await fetch(this.base + path, { method, headers, body: payload })
    const sc = res.headers.get('set-cookie')
    if (sc) { const m = /^([^=]+)=([^;]*)/.exec(sc); if (m) this.cookie = m[2] ? `${m[1]}=${m[2]}` : '' }
    const ct = res.headers.get('content-type') || ''
    const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer())
    return { status: res.status, data, headers: res.headers }
  }
  get(p, o) { return this.req('GET', p, undefined, o) }
  post(p, b = {}, o) { return this.req('POST', p, b, o) }
  put(p, b, o) { return this.req('PUT', p, b, o) }
  patch(p, b, o) { return this.req('PATCH', p, b, o) }
  async login(login, password) {
    const r = await this.post('/api/auth/login', { login, password }, { noCsrf: true })
    if (r.status === 200) this.csrf = r.data.csrf
    return r
  }
}

const tashkentToday = () => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10)
const isoWd = (d) => { const x = new Date(d + 'T00:00:00Z').getUTCDay(); return x === 0 ? 7 : x }
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const money = (n) => n

export async function run(base, sql) {
  let passed = 0, failed = 0
  const results = []
  const step = async (name, fn) => {
    try { await fn(); passed++; results.push(['✔', name]); console.log('  ✔', name) }
    catch (e) { failed++; results.push(['✘', name, e]); console.log('  ✘', name, '\n      ', (e && e.message || e).toString().split('\n').slice(0, 6).join('\n       ')) }
  }
  const ok = (r, code = 200) => assert.equal(r.status, code, `Kutilgan ${code}, olindi ${r.status}: ${JSON.stringify(r.data)?.slice(0, 300)}`)

  const admin = new Client(base, 'admin'), teacher = new Client(base, 'teacher'), teacher2 = new Client(base, 'teacher2')
  const today = tashkentToday(), wd = isoWd(today)
  const S = {} // umumiy holat

  console.log('\n— Autentifikatsiya va xavfsizlik —')
  await step('Autentifikatsiyasiz so‘rov 401 qaytaradi', async () => { ok(await new Client(base).get('/api/groups'), 401) })
  await step('Admin tizimga kiradi; parol xeshi javobda yo‘q', async () => {
    const r = await admin.login('admin', 'Admin12345'); ok(r)
    assert.equal(r.data.user.role, 'ADMIN'); assert.ok(!JSON.stringify(r.data).includes('pbkdf2'))
    const set = r.headers.get('set-cookie'); assert.match(set, /HttpOnly/i); assert.match(set, /SameSite=Strict/i)
  })
  await step('CSRF: tokensiz o‘zgartiruvchi so‘rov rad etiladi', async () => {
    const r = await admin.post('/api/subjects/1', {}, { noCsrf: true }); assert.equal(r.status, 403)
    const r2 = await admin.req('POST', '/api/announcements', { title: 'x', body: 'y' }, { noCsrf: true }); assert.equal(r2.status, 403)
  })
  await step('CSRF: boshqa Origin dan kelgan so‘rov rad etiladi', async () => {
    const r = await admin.post('/api/announcements', { title: 'Hujum', body: 'x' }, { headers: { Origin: 'https://evil.example' } }); assert.equal(r.status, 403)
  })
  await step('Brute-force: ko‘p noto‘g‘ri urinishdan keyin 429', async () => {
    const c = new Client(base); let last
    for (let i = 0; i < 7; i++) last = await c.login('bruteuser', 'xato-parol-' + i)
    assert.equal(last.status, 429)
    const good = await new Client(base).login('admin', 'Admin12345'); ok(good) // boshqa login ta'sirlanmaydi
  })
  await step('Noto‘g‘ri login/parol tushunarli xabar beradi', async () => {
    const r = await new Client(base).login('admin', 'Wrong12345'); assert.equal(r.status, 401); assert.match(r.data.error, /noto‘g‘ri/)
  })

  console.log('\n— 1-4. O‘qituvchi va guruh (fan avtomatik) —')
  await step('1-2. Admin o‘qituvchi yaratadi, Biologiya fanini biriktiradi', async () => {
    const r = await admin.post('/api/teachers', { first_name: 'Anvar', last_name: 'Aliyev', phone: '90 123 45 67', login: 'anvar', password: 'Vaqt12345', subjects: ['Biologiya'], is_active: true }); ok(r, 201)
    S.t1 = r.data.id
    const r2 = await admin.post('/api/teachers', { first_name: 'Dilnoza', last_name: 'Karimova', login: 'dilnoza', password: 'Vaqt12345', subjects: ['Kimyo', 'Biologiya'] }); ok(r2, 201)
    S.t2 = r2.data.id
    const dup = await admin.post('/api/teachers', { first_name: 'X', last_name: 'Y', login: 'ANVAR', password: 'Vaqt12345', subjects: ['Fizika'] }); assert.equal(dup.status, 409)
    const weak = await admin.post('/api/teachers', { first_name: 'X', last_name: 'Y', login: 'weakpw', password: '123', subjects: ['Fizika'] }); assert.equal(weak.status, 400)
  })
  await step('Vaqtinchalik parol: birinchi kirishda almashtirish majburiy', async () => {
    const r = await teacher.login('anvar', 'Vaqt12345'); ok(r); assert.equal(r.data.user.must_change_password, true)
    const blocked = await teacher.get('/api/groups'); assert.equal(blocked.status, 403); assert.equal(blocked.data.code, 'must_change_password')
    const bad = await teacher.post('/api/auth/change-password', { current_password: 'Vaqt12345', new_password: 'short' }); assert.equal(bad.status, 400)
    ok(await teacher.post('/api/auth/change-password', { current_password: 'Vaqt12345', new_password: 'Anvar54321' }))
    ok(await teacher.get('/api/groups'))
  })
  await step('3-4. Admin guruh yaratadi — fan avtomatik Biologiya', async () => {
    const r = await admin.post('/api/groups', { name: 'Biologiya A', teacher_ids: [S.t1], monthly_price: 500000, days: [wd], start_time: '09:00', end_time: '10:30', start_date: addDays(today, -40), room: '12', capacity: 3, note: 'test' })
    ok(r, 201); assert.equal(r.data.subject_name, 'Biologiya'); S.g1 = r.data.id
  })
  await step('Mos kelmaydigan fanli o‘qituvchilar bilan guruh yaratib bo‘lmaydi', async () => {
    const t3 = await admin.post('/api/teachers', { first_name: 'Fizik', last_name: 'Fizikov', login: 'fizik', password: 'Vaqt12345', subjects: ['Fizika'] }); ok(t3, 201); S.t3 = t3.data.id
    const r = await admin.post('/api/groups', { name: 'Aralash', teacher_ids: [S.t1, S.t3], monthly_price: 100000, days: [1], start_time: '09:00', end_time: '10:00', start_date: today, capacity: 5 })
    assert.equal(r.status, 400); assert.match(r.data.error, /mos kelmaydi/)
  })
  await step('Admin yaratgan guruhda fan o‘zboshimchalik bilan almashtirib bo‘lmaydi', async () => {
    const r = await admin.post('/api/groups', { name: 'Noto‘g‘ri fan', teacher_ids: [S.t1], subject_id: 999, monthly_price: 1, days: [1], start_time: '09:00', end_time: '10:00', start_date: today, capacity: 5 })
    assert.equal(r.status, 400)
  })

  console.log('\n— 5-9. O‘qituvchi kabineti —')
  await step('5. O‘qituvchi tizimga kiradi va guruhni ko‘radi', async () => {
    const r = await teacher.get('/api/groups'); ok(r); assert.equal(r.data.items.length, 1); assert.equal(r.data.items[0].subject_name, 'Biologiya')
  })
  await step('6. O‘qituvchi mustaqil yangi guruh yaratadi (fan avtomatik, yaratuvchi qayd etiladi)', async () => {
    const arbitrary = await teacher.post('/api/groups', { name: 'Fan almashtirish', monthly_price: 1, days: [1], start_time: '15:00', end_time: '16:00', start_date: today, capacity: 5, subject_id: 99999 })
    assert.equal(arbitrary.status, 400) // o‘zboshimchalik bilan fan belgilab bo‘lmaydi
    const r = await teacher.post('/api/groups', { name: 'Biologiya B (o‘qituvchi)', monthly_price: 400000, days: [wd, ((wd % 7) + 1)], start_time: '15:00', end_time: '16:30', start_date: addDays(today, -10), capacity: 10, teacher_ids: [S.t2] })
    ok(r, 201); S.g2 = r.data.id; assert.equal(r.data.subject_name, 'Biologiya')
    const d = await teacher.get('/api/groups/' + S.g2); ok(d); assert.equal(d.data.group.created_by_role, 'TEACHER'); assert.equal(d.data.group.created_by, S.t1)
    assert.equal(d.data.teachers.length, 1); assert.equal(d.data.teachers[0].id, S.t1) // teacher_ids e'tiborga olinmaydi
  })
  await step('7. Admin yangi guruhni darhol ko‘radi va bildirishnoma oladi', async () => {
    const r = await admin.get('/api/groups?q=o‘qituvchi'); ok(r); assert.equal(r.data.items.length, 1)
    const n = await admin.get('/api/notifications'); ok(n)
    assert.ok(n.data.items.some(x => x.type === 'teacher_group_created'), 'bildirishnoma yo‘q')
  })
  await step('8-9. O‘qituvchi o‘quvchi qo‘shadi — guruh avtomatik biriktiriladi', async () => {
    const r = await teacher.post('/api/students', { first_name: 'Bekzod', last_name: 'Karimov', phone: '+998 90 111 22 33', father_phone: '91 222 33 44', group_id: S.g1 }); ok(r, 201); S.s1 = r.data.id
    const p = await teacher.get('/api/students/' + S.s1); ok(p)
    assert.equal(p.data.memberships.length, 1); assert.equal(p.data.memberships[0].group_id, S.g1); assert.equal(p.data.student.phone, '+998901112233')
    const bad = await teacher.post('/api/students', { first_name: 'A', last_name: 'B', phone: '12', group_id: S.g1 }); assert.equal(bad.status, 400)
    const noGroup = await teacher.post('/api/students', { first_name: 'A', last_name: 'B' }); assert.equal(noGroup.status, 400)
    const n = await admin.get('/api/notifications'); assert.ok(n.data.items.some(x => x.type === 'teacher_student_added'))
  })
  await step('O‘qituvchi guruh sozlamalarida faqat ruxsat etilgan maydonlarni o‘zgartiradi', async () => {
    const forbidden = await teacher.patch('/api/groups/' + S.g1, { monthly_price: 1 }); assert.equal(forbidden.status, 403)
    const forbidden2 = await teacher.patch('/api/groups/' + S.g1, { status: 'archived' }); assert.equal(forbidden2.status, 403)
    ok(await teacher.patch('/api/groups/' + S.g1, { room: '14', note: 'yangilandi' }))
    const g = await admin.get('/api/groups/' + S.g1); assert.equal(g.data.group.room, '14'); assert.equal(g.data.group.monthly_price, 500000)
  })

  console.log('\n— 10. Admin boshqa guruhga o‘quvchi qo‘shadi, kutish ro‘yxati —')
  await step('10. Admin o‘quvchini boshqa guruhga qo‘shadi; sig‘im tekshiriladi', async () => {
    const r = await admin.post('/api/students', { first_name: 'Madina', last_name: 'Rahimova', phone: '93 555 66 77', group_id: S.g2 }); ok(r, 201); S.s2 = r.data.id
    const r3 = await admin.post('/api/students', { first_name: 'Sardor', last_name: 'Aliyev', group_id: S.g1 }); ok(r3, 201); S.s3 = r3.data.id
    const r4 = await admin.post('/api/students', { first_name: 'Zafar', last_name: 'Toshev', group_id: S.g1 }); ok(r4, 201); S.s4 = r4.data.id
    const full = await admin.post('/api/students', { first_name: 'Ortiqcha', last_name: 'Oquvchi', group_id: S.g1 }); assert.equal(full.status, 409); assert.equal(full.data.code, 'capacity_full')
    const tfull = await teacher.post('/api/students', { first_name: 'Ortiqcha', last_name: 'Oquvchi', group_id: S.g1, force_capacity: true }); assert.equal(tfull.status, 409) // o‘qituvchi limitni oshira olmaydi
    const g = await admin.get('/api/groups/' + S.g1); assert.equal(g.data.group.status, 'full')
    const un = await admin.post('/api/students', { first_name: 'Kutuvchi', last_name: 'Talaba' }); ok(un, 201); S.s5 = un.data.id
    const w = await admin.post(`/api/groups/${S.g1}/waiting`, { student_id: S.s5, note: 'joy bo‘shasa' }); ok(w, 201)
    const forced = await admin.post(`/api/students/${S.s5}/join`, { group_id: S.g1, force_capacity: true }); ok(forced)
    const g2 = await admin.get('/api/groups/' + S.g1); assert.equal(g2.data.group.capacity, 4); assert.equal(g2.data.waiting.length, 0)
  })

  console.log('\n— 11-14. Davomat —')
  await step('11-13. O‘qituvchi bugungi davomatni switcherlar orqali belgilaydi va saqlaydi', async () => {
    const sh = await teacher.get(`/api/attendance/sheet?group_id=${S.g1}&date=${today}`); ok(sh)
    assert.equal(sh.data.has_lesson, true); assert.equal(sh.data.students.length, 4)
    assert.ok(sh.data.students.every(s => s.status === null), 'default holat "Belgilanmagan" bo‘lishi kerak')
    const recs = [{ student_id: S.s1, status: 'present' }, { student_id: S.s3, status: 'absent' }, { student_id: S.s4, status: 'late' }]
    const save = await teacher.put('/api/attendance/sheet', { group_id: S.g1, date: today, records: recs }); ok(save); assert.equal(save.data.status, 'draft')
    const fin = await teacher.put('/api/attendance/sheet', { group_id: S.g1, date: today, records: [{ student_id: S.s3, status: 'excused' }], finalize: true }); assert.equal(fin.status, 409); assert.equal(fin.data.code, 'unmarked')
    const fin2 = await teacher.put('/api/attendance/sheet', { group_id: S.g1, date: today, records: [{ student_id: S.s3, status: 'excused' }], finalize: true, confirm_unmarked: true }); ok(fin2); assert.equal(fin2.data.status, 'finalized')
  })
  await step('Dars bo‘lmagan sana va kelajak sanasi rad etiladi', async () => {
    let d = addDays(today, -1); while (isoWd(d) === wd) d = addDays(d, -1)
    const r = await teacher.put('/api/attendance/sheet', { group_id: S.g1, date: d, records: [] }); assert.equal(r.status, 400); assert.equal(r.data.code, 'no_lesson')
    const f = await teacher.put('/api/attendance/sheet', { group_id: S.g1, date: addDays(today, 7), records: [] }); assert.equal(f.status, 400)
  })
  await step('14. Admin davomatni ko‘radi; topshirish haqida bildirishnoma keldi', async () => {
    const sh = await admin.get(`/api/attendance/sheet?group_id=${S.g1}&date=${today}`); ok(sh)
    const by = Object.fromEntries(sh.data.students.map(s => [s.id, s.status]))
    assert.equal(by[S.s1], 'present'); assert.equal(by[S.s3], 'excused'); assert.equal(by[S.s4], 'late'); assert.equal(by[S.s5], null)
    assert.equal(sh.data.session.status, 'finalized')
    const n = await admin.get('/api/notifications'); assert.ok(n.data.items.some(x => x.type === 'attendance_submitted'))
  })
  await step('Takroriy davomat yaratilmaydi (bir guruh + sana = bitta sessiya)', async () => {
    const recs = [{ student_id: S.s1, status: 'present' }]
    await Promise.all([1, 2, 3].map(() => teacher.put('/api/attendance/sheet', { group_id: S.g1, date: today, records: recs })))
    const list = await admin.get(`/api/attendance/sessions?group_id=${S.g1}&from=${today}&to=${today}`); ok(list); assert.equal(list.data.total, 1)
  })
  await step('Yakunlangan davomatni tahrirlash audit logga yoziladi, o‘zgarish tarixi saqlanadi', async () => {
    ok(await teacher.put('/api/attendance/sheet', { group_id: S.g1, date: today, records: [{ student_id: S.s3, status: 'absent' }] }))
    const a = await admin.get('/api/admin/audit?action=attendance.edit'); ok(a); assert.ok(a.data.items.length >= 1)
    const list = await admin.get(`/api/attendance/sessions?group_id=${S.g1}`); const id = list.data.items[0].id
    const d = await admin.get('/api/attendance/sessions/' + id); ok(d); assert.ok(d.data.changes.some(c => c.after_finalize === 1))
    ok(await admin.put('/api/attendance/sheet', { group_id: S.g1, date: today, records: [{ student_id: S.s3, status: 'excused' }] }))
  })

  console.log('\n— 15-20. To‘lovlar va qarz —')
  await step('15. Majburiyat 500 000 so‘m hisoblanadi (bazadan)', async () => {
    const p = await admin.get('/api/students/' + S.s1); ok(p)
    const b = p.data.balances.find(x => x.group_id === S.g1)
    assert.equal(b.obligations, 500000); assert.equal(b.debt, 500000); assert.equal(b.status, 'unpaid'); assert.equal(p.data.totals.debt, 500000)
  })
  await step('16-17. 300 000 to‘lov kiritiladi → Chala to‘lov, qarz 200 000', async () => {
    const key = 'idem-' + Math.random().toString(36).slice(2)
    const r = await admin.post('/api/payments', { student_id: S.s1, group_id: S.g1, amount: 300000, method: 'cash', paid_at: today, idempotency_key: key, note: 'birinchi qism' }); ok(r, 201)
    S.pay1 = r.data.id; assert.equal(r.data.balance.status, 'partial'); assert.equal(r.data.balance.debt, 200000)
    const again = await admin.post('/api/payments', { student_id: S.s1, group_id: S.g1, amount: 300000, method: 'cash', paid_at: today, idempotency_key: key }); ok(again); assert.equal(again.data.duplicate, true)
    const list = await admin.get('/api/payments?student_id=' + S.s1); assert.equal(list.data.total, 1) // takroriy to‘lov yo‘q
  })
  await step('18. O‘qituvchi davomat sahifasida chala to‘lov va 200 000 qarzni ko‘radi (to‘lovni o‘zgartira olmaydi)', async () => {
    const sh = await teacher.get(`/api/attendance/sheet?group_id=${S.g1}&date=${today}`); ok(sh)
    const s = sh.data.students.find(x => x.id === S.s1); assert.equal(s.pay_status, 'partial'); assert.equal(s.debt, 200000)
    const u = sh.data.students.find(x => x.id === S.s3); assert.equal(u.pay_status, 'unpaid'); assert.equal(u.debt, 500000)
    assert.equal((await teacher.post('/api/payments', { student_id: S.s1, group_id: S.g1, amount: 1000, method: 'cash' })).status, 403)
    assert.equal((await teacher.post(`/api/payments/${S.pay1}/void`, { reason: 'hack' })).status, 403)
    assert.equal((await teacher.get('/api/payments')).status, 403)
  })
  await step('19-20. Qolgan 200 000 to‘lanadi → To‘langan', async () => {
    const r = await admin.post('/api/payments', { student_id: S.s1, group_id: S.g1, amount: 200000, method: 'click', paid_at: today, idempotency_key: 'idem2-' + Date.now() }); ok(r, 201)
    assert.equal(r.data.balance.status, 'paid'); assert.equal(r.data.balance.debt, 0)
    const sh = await teacher.get(`/api/attendance/sheet?group_id=${S.g1}&date=${today}`); assert.equal(sh.data.students.find(x => x.id === S.s1).pay_status, 'paid')
  })
  await step('To‘lovni bekor qilish alohida operatsiya (o‘chirilmaydi); sabab majburiy', async () => {
    const r = await admin.post('/api/payments', { student_id: S.s4, group_id: S.g1, amount: 100000, method: 'bank' }); ok(r, 201)
    assert.equal((await admin.post(`/api/payments/${r.data.id}/void`, { reason: '' })).status, 400)
    ok(await admin.post(`/api/payments/${r.data.id}/void`, { reason: 'Xato kiritilgan' }))
    assert.equal((await admin.post(`/api/payments/${r.data.id}/void`, { reason: 'Yana' })).status, 409)
    const d = await admin.get('/api/payments/' + r.data.id); assert.equal(d.data.payment.status, 'voided'); assert.equal(d.data.refunds.length, 1)
    const st = await admin.get('/api/students/' + S.s4); assert.equal(st.data.balances.find(b => b.group_id === S.g1).paid, 0)
    // qisman qaytarish
    const r2 = await admin.post('/api/payments', { student_id: S.s4, group_id: S.g1, amount: 100000, method: 'cash' }); ok(r2, 201)
    ok(await admin.post(`/api/payments/${r2.data.id}/refund`, { reason: 'Qisman qaytarildi', amount: 30000 }))
    assert.equal((await admin.post(`/api/payments/${r2.data.id}/refund`, { reason: 'ortiqcha', amount: 80000 })).status, 400)
    const st2 = await admin.get('/api/students/' + S.s4); assert.equal(st2.data.balances.find(b => b.group_id === S.g1).paid, 70000)
  })

  console.log('\n— 21-23. Ko‘chirish, tarix, muzlatish —')
  await step('21-22. O‘quvchini boshqa guruhga ko‘chirish; eski guruh tarixi saqlanadi', async () => {
    const r = await admin.post(`/api/students/${S.s1}/transfer`, { from_group_id: S.g1, to_group_id: S.g2 }); ok(r)
    const p = await admin.get('/api/students/' + S.s1); ok(p)
    const old = p.data.memberships.find(m => m.group_id === S.g1), cur = p.data.memberships.find(m => m.group_id === S.g2)
    assert.equal(old.left_at, today); assert.equal(old.end_reason, 'transferred'); assert.equal(old.moved_to_group_id, S.g2); assert.equal(cur.left_at, null)
    assert.ok(p.data.attendance.some(a => a.group_id === S.g1 && a.status === 'present'), 'eski davomat saqlanishi kerak')
    assert.ok(p.data.payments.filter(x => x.group_id === S.g1).length >= 2, 'eski to‘lovlar saqlanishi kerak')
    assert.equal(p.data.balances.find(b => b.group_id === S.g1).debt, 0)
    assert.equal(p.data.balances.find(b => b.group_id === S.g2).obligations, 400000) // yangi guruh narxi
    const g1 = await teacher.get('/api/groups/' + S.g1); assert.ok(!g1.data.students.some(s => s.id === S.s1))
  })
  await step('23. O‘quvchini muzlatish va qayta faollashtirish', async () => {
    const f = await admin.post(`/api/students/${S.s2}/freezes`, { start_date: today, end_date: addDays(today, 20), reason: 'Kasallik', billing_rule: 'no_charge' }); ok(f, 201)
    const overlap = await admin.post(`/api/students/${S.s2}/freezes`, { start_date: addDays(today, 5), end_date: addDays(today, 6) }); assert.equal(overlap.status, 409)
    const sh = await teacher.get(`/api/attendance/sheet?group_id=${S.g2}&date=${today}`); ok(sh)
    assert.ok(!sh.data.students.some(s => s.id === S.s2), 'muzlatilgan o‘quvchi faol ro‘yxatda chiqmasin'); assert.ok(sh.data.frozen_students.some(s => s.id === S.s2 && s.pay_status === 'frozen'))
    const grp = await admin.get('/api/groups/' + S.g2); assert.equal(grp.data.students.find(s => s.id === S.s2).pay_status, 'frozen')
    ok(await admin.post(`/api/students/${S.s2}/freezes/${f.data.id}/end`, {}))
    const sh2 = await teacher.get(`/api/attendance/sheet?group_id=${S.g2}&date=${today}`); assert.ok(sh2.data.students.some(s => s.id === S.s2))
  })
  await step('Individual narx va chegirma qo‘llanadi', async () => {
    const r = await admin.post(`/api/students/${S.s2}/pricing`, { group_id: S.g2, price: 300000, reason: 'Chegirma', effective_from: today }); ok(r, 201)
    const p = await admin.get('/api/students/' + S.s2); const b = p.data.balances.find(x => x.group_id === S.g2)
    assert.ok(b.obligations <= 400000 && b.obligations > 0, 'individual narx: ' + b.obligations)
    const cur = p.data.obligations.find(o => o.period === today.slice(0, 7)); assert.equal(cur.amount, Math.round(300000 - 0)) // muzlatish tugatildi → to‘liq 300 000
  })
  await step('Guruh narxi o‘zgarganda avvalgi oylar buzilmaydi', async () => {
    const before = await admin.get('/api/students/' + S.s3); const oldTotal = before.data.balances.find(b => b.group_id === S.g1).obligations
    const nextMonth = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 1)).toISOString().slice(0, 10)
    ok(await admin.patch('/api/groups/' + S.g1, { monthly_price: 600000, price_effective_from: nextMonth }))
    const after = await admin.get('/api/students/' + S.s3); assert.equal(after.data.balances.find(b => b.group_id === S.g1).obligations, oldTotal)
    const g = await admin.get('/api/groups/' + S.g1); assert.equal(g.data.prices.length, 2)
  })

  console.log('\n— Kassa va xarajatlar —')
  await step('Kassa ochish, tushum/xarajat, yopish va qoldiq farqi', async () => {
    assert.equal((await teacher.get('/api/cash/current')).status, 403)
    ok(await admin.post('/api/cash/open', { opening_balance: 1000000 }), 201)
    assert.equal((await admin.post('/api/cash/open', { opening_balance: 5 })).status, 409)
    ok(await admin.post('/api/payments', { student_id: S.s3, group_id: S.g1, amount: 250000, method: 'cash', paid_at: today }), 201)
    ok(await admin.post('/api/payments', { student_id: S.s3, group_id: S.g1, amount: 100000, method: 'click', paid_at: today }), 201)
    ok(await admin.post('/api/expenses', { category: 'rent', amount: 150000, note: 'Ijara' }), 201)
    const cur = await admin.get('/api/cash/current'); ok(cur)
    assert.equal(cur.data.totals.cash_in, 250000); assert.equal(cur.data.totals.click_in, 100000); assert.equal(cur.data.totals.cash_expenses, 150000)
    assert.equal(cur.data.totals.expected_balance, 1000000 + 250000 - 150000)
    const close = await admin.post('/api/cash/close', { actual_balance: 1090000, note: 'sanab chiqildi' }); ok(close); assert.equal(close.data.difference, -10000)
    const daily = await admin.get('/api/cash/daily?date=' + today); ok(daily); assert.ok(daily.data.income.cash >= 250000)
  })

  console.log('\n— Bildirishnomalar —')
  await step('Bildirishnomalar: o‘qilmaganlar soni, o‘qilgan qilish, hammasini o‘qilgan qilish', async () => {
    const c0 = await admin.get('/api/notifications/unread-count'); ok(c0); assert.ok(c0.data.unread > 0)
    const list = await admin.get('/api/notifications?limit=1'); ok(list)
    ok(await admin.post(`/api/notifications/${list.data.items[0].id}/read`))
    const c1 = await admin.get('/api/notifications/unread-count'); assert.equal(c1.data.unread, c0.data.unread - 1)
    assert.equal((await teacher.post(`/api/notifications/${list.data.items[0].id}/read`)).status, 404) // boshqa foydalanuvchiniki
    ok(await admin.post('/api/notifications/read-all')); assert.equal((await admin.get('/api/notifications/unread-count')).data.unread, 0)
  })
  await step('E‘lon: barcha yoki muayyan o‘qituvchiga yuboriladi', async () => {
    const a = await admin.post('/api/announcements', { title: 'Yig‘ilish', body: 'Ertaga soat 10:00 da' }); ok(a, 201); assert.ok(a.data.recipients >= 3)
    const one = await admin.post('/api/announcements', { title: 'Shaxsiy', body: 'Faqat sizga', target_user_id: S.t1 }); ok(one, 201); assert.equal(one.data.recipients, 1)
    const n = await teacher.get('/api/notifications'); ok(n); assert.ok(n.data.items.some(x => x.title === 'Shaxsiy')); assert.ok(n.data.items.some(x => x.type === 'group_assigned' || x.type === 'announcement'))
    assert.equal((await teacher.post('/api/announcements', { title: 'x', body: 'yy' })).status, 403)
  })

  console.log('\n— 24. Hisobotlar va eksport —')
  const reportKeys = ['att_period', 'att_groups', 'att_teachers', 'att_students', 'fin_payments', 'fin_income', 'fin_debts', 'fin_refunds', 'fin_expenses', 'fin_net', 'rep_teachers', 'rep_groups']
  await step('Barcha hisobotlar JSON qaytaradi', async () => {
    for (const k of reportKeys) { const r = await admin.get(`/api/reports/${k}?from=${addDays(today, -30)}&to=${today}`); ok(r); assert.ok(Array.isArray(r.data.rows), k); assert.ok(r.data.columns.length > 0, k) }
    const inc = await admin.get(`/api/reports/fin_income?from=${today.slice(0, 7)}-01&to=${today}&granularity=month`); assert.ok(inc.data.summary[0].value >= 850000, 'tushum: ' + inc.data.summary[0].value)
    const debts = await admin.get('/api/reports/fin_debts'); assert.ok(debts.data.rows.length > 0)
  })
  await step('PDF eksport (logotip, sahifa raqamlari)', async () => {
    for (const k of ['fin_income', 'att_students', 'rep_groups', 'fin_debts']) {
      const r = await admin.get(`/api/reports/${k}?format=pdf&from=${addDays(today, -30)}&to=${today}`); ok(r)
      assert.equal(r.headers.get('content-type'), 'application/pdf'); assert.equal(r.data.slice(0, 5).toString(), '%PDF-'); assert.ok(r.data.length > 5000, 'pdf hajmi: ' + r.data.length)
      if (k === 'fin_income') S.pdf = r.data
    }
  })
  await step('XLSX eksport (sarlavha, formatlar, filtr, jami, alohida varaq)', async () => {
    const r = await admin.get(`/api/reports/fin_payments?format=xlsx&from=${addDays(today, -30)}&to=${today}`); ok(r)
    const z = unzipSync(new Uint8Array(r.data)); assert.ok(z['xl/workbook.xml'] && z['xl/worksheets/sheet1.xml'] && z['xl/worksheets/sheet2.xml'])
    const sheet = strFromU8(z['xl/worksheets/sheet1.xml']); assert.match(sheet, /autoFilter/); assert.match(sheet, /SUBTOTAL/); assert.match(sheet, /O‘quvchi/)
    assert.match(strFromU8(z['xl/styles.xml']), /#,##0/)
  })
  await step('CSV eksport (UTF-8 BOM, o‘zbekcha belgilar)', async () => {
    const r = await admin.get(`/api/reports/rep_groups?format=csv&from=${addDays(today, -30)}&to=${today}`); ok(r)
    assert.equal(r.data[0], 0xEF); assert.equal(r.data[1], 0xBB); assert.equal(r.data[2], 0xBF)
    const text = r.data.toString('utf8'); assert.match(text, /O‘quvchilar/); assert.match(text, /Biologiya B \(o‘qituvchi\)/)
  })
  await step('Eksport faqat ADMIN ga ruxsat etilgan', async () => {
    assert.equal((await teacher.get('/api/reports/fin_income?format=pdf')).status, 403)
    assert.equal((await new Client(base).get('/api/reports/fin_income?format=csv')).status, 401)
  })

  console.log('\n— 25-26. Ruxsatlar (IDOR/BOLA, privilege escalation) —')
  await step('26. O‘qituvchi boshqa o‘qituvchining guruhi/o‘quvchisi/davomatiga API orqali kira olmaydi', async () => {
    const t2g = await admin.post('/api/groups', { name: 'Kimyo 1', teacher_ids: [S.t2], subject_id: undefined, monthly_price: 300000, days: [wd], start_time: '11:00', end_time: '12:00', start_date: addDays(today, -5), capacity: 10 })
    // Dilnozaning ikkita fani bor — fan tanlanmasa xato
    assert.equal(t2g.status, 400); assert.equal(t2g.data.code, 'subject_required')
    const subs = await admin.get('/api/subjects'); const kimyo = subs.data.items.find(s => s.name === 'Kimyo')
    const g = await admin.post('/api/groups', { name: 'Kimyo 1', teacher_ids: [S.t2], subject_id: kimyo.id, monthly_price: 300000, days: [wd], start_time: '11:00', end_time: '12:00', start_date: addDays(today, -5), capacity: 10 }); ok(g, 201); assert.equal(g.data.subject_name, 'Kimyo'); S.g3 = g.data.id
    const st = await admin.post('/api/students', { first_name: 'Begona', last_name: 'Talaba', group_id: S.g3 }); ok(st, 201); S.sx = st.data.id
    assert.equal((await teacher.get('/api/groups/' + S.g3)).status, 404)
    assert.equal((await teacher.patch('/api/groups/' + S.g3, { room: '1' })).status, 404)
    assert.equal((await teacher.get('/api/students/' + S.sx)).status, 404)
    assert.equal((await teacher.get(`/api/attendance/sheet?group_id=${S.g3}&date=${today}`)).status, 404)
    assert.equal((await teacher.put('/api/attendance/sheet', { group_id: S.g3, date: today, records: [{ student_id: S.sx, status: 'present' }] })).status, 404)
    assert.equal((await teacher.post('/api/students', { first_name: 'X', last_name: 'Y', group_id: S.g3 })).status, 404)
    const list = await teacher.get('/api/groups'); assert.ok(!list.data.items.some(x => x.id === S.g3))
    const sl = await teacher.get('/api/students'); assert.ok(!sl.data.items.some(x => x.id === S.sx))
    // o‘z guruhi davomatida boshqa guruh o‘quvchisini belgilab bo‘lmaydi
    assert.equal((await teacher.put('/api/attendance/sheet', { group_id: S.g1, date: today, records: [{ student_id: S.sx, status: 'present' }] })).status, 400)
  })
  await step('25. Rollar: o‘qituvchi admin marshrutlariga kira olmaydi', async () => {
    for (const [m, p, b] of [['GET', '/api/teachers'], ['POST', '/api/teachers', {}], ['GET', '/api/admin/audit'], ['GET', '/api/dashboard/admin'], ['POST', '/api/cash/open', { opening_balance: 1 }], ['GET', '/api/waiting'], ['POST', `/api/students/${S.s1}/transfer`, {}], ['POST', `/api/groups/${S.g1}/archive`, {}], ['PUT', '/api/admin/settings', {}], ['POST', '/api/import/students', new FormData()]]) {
      const r = await teacher.req(m, p, b); assert.equal(r.status, 403, `${m} ${p} → ${r.status}`)
    }
    assert.equal((await admin.get('/api/dashboard/teacher')).status, 403)
  })
  await step('Audit log: muhim amallar yoziladi, parol yozilmaydi', async () => {
    const a = await admin.get('/api/admin/audit?limit=200'); ok(a)
    const actions = new Set(a.data.items.map(x => x.action))
    for (const must of ['auth.login', 'group.create', 'student.create', 'student.transfer', 'student.freeze', 'payment.create', 'payment.void', 'expense.create', 'teacher.create', 'attendance.finalize', 'cash.open']) assert.ok(actions.has(must), 'audit da yo‘q: ' + must)
    assert.ok(!JSON.stringify(a.data).includes('Vaqt12345') && !JSON.stringify(a.data).includes('Anvar54321'))
    assert.equal((await teacher.get('/api/admin/audit')).status, 403)
  })
  await step('Audit log o‘zgartirilmaydi/o‘chirilmaydi (DB trigger)', async () => {
    let blocked = 0
    for (const q of ['UPDATE audit_logs SET action=\'x\' WHERE id=1', 'DELETE FROM audit_logs WHERE id=1']) { try { sql(q) } catch { blocked++ } }
    assert.equal(blocked, 2)
  })

  console.log('\n— Akkauntni boshqarish —')
  await step('Admin parolni tiklaydi → o‘qituvchi yangi vaqtinchalik parol bilan kiradi va almashtiradi', async () => {
    ok(await admin.post(`/api/teachers/${S.t1}/password`, { password: 'Yangi12345' }))
    assert.equal((await teacher.get('/api/groups')).status, 401) // eski sessiya bekor qilingan
    const r = await new Client(base).login('anvar', 'Anvar54321'); assert.equal(r.status, 401)
    const t = new Client(base); const l = await t.login('anvar', 'Yangi12345'); ok(l); assert.equal(l.data.user.must_change_password, true)
    ok(await t.post('/api/auth/change-password', { current_password: 'Yangi12345', new_password: 'Anvar54321' }))
    teacher.cookie = t.cookie; teacher.csrf = t.csrf
  })
  await step('Bloklangan akkaunt kira olmaydi, sessiyasi bekor qilinadi; qayta faollashtiriladi', async () => {
    ok(await admin.post(`/api/teachers/${S.t1}/block`))
    assert.equal((await teacher.get('/api/groups')).status, 401)
    const l = await new Client(base).login('anvar', 'Anvar54321'); assert.equal(l.status, 403)
    ok(await admin.post(`/api/teachers/${S.t1}/activate`))
    const l2 = await teacher.login('anvar', 'Anvar54321'); ok(l2)
  })
  await step('Logout sessiyani serverda bekor qiladi; barcha qurilmalardan chiqish', async () => {
    const a = new Client(base), b = new Client(base)
    ok(await a.login('anvar', 'Anvar54321')); ok(await b.login('anvar', 'Anvar54321'))
    ok(await a.post('/api/auth/logout')); const stolen = a.cookie
    assert.equal((await a.get('/api/auth/me')).status, 401)
    const replay = new Client(base); replay.cookie = (await (async () => { const c = new Client(base); await c.login('anvar', 'Anvar54321'); return c.cookie })())
    ok(await replay.get('/api/auth/me'))
    ok(await b.post('/api/auth/logout-all'))
    assert.equal((await replay.get('/api/auth/me')).status, 401)
    // sessiya boshqa User-Agent bilan ishlatilsa bekor qilinadi
    const c2 = new Client(base); ok(await c2.login('anvar', 'Anvar54321'))
    const hijack = await fetch(base + '/api/auth/me', { headers: { Cookie: c2.cookie, 'User-Agent': 'Attacker/9' } }); assert.equal(hijack.status, 401)
    assert.equal((await c2.get('/api/auth/me')).status, 401)
    await teacher.login('anvar', 'Anvar54321')
  })

  console.log('\n— Click integratsiyasi —')
  await step('Click callback: imzo tekshiriladi, takroriy callback ikki marta yozmaydi', async () => {
    const st = await admin.get('/api/click/status'); assert.equal(st.data.configured, true)
    const inv = await admin.post('/api/click/invoices', { student_id: S.s3, group_id: S.g1, amount: 50000 }); ok(inv, 201); assert.match(inv.data.pay_url, /my\.click\.uz/)
    const md5 = (s) => createHash('md5').update(s).digest('hex')
    const call = async (o, action, prepareId) => {
      const f = { click_trans_id: '77001', service_id: '1001', click_paydoc_id: '5', merchant_trans_id: String(inv.data.id), amount: '50000', action: String(action), error: '0', error_note: 'Success', sign_time: '2026-01-01 10:00:00', ...o }
      if (action === 1) f.merchant_prepare_id = String(prepareId)
      const raw = f.click_trans_id + f.service_id + 'test-secret-key' + f.merchant_trans_id + (action === 1 ? f.merchant_prepare_id : '') + f.amount + f.action + f.sign_time
      f.sign_string = o.sign_string ?? md5(raw)
      const r = await fetch(base + '/api/click/callback', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f) })
      return r.json()
    }
    assert.equal((await call({ sign_string: 'bad' }, 0)).error, -1)
    assert.equal((await call({ amount: '40000' }, 0)).error, -2)
    const before = (await admin.get('/api/payments?student_id=' + S.s3 + '&method=click')).data.total
    const prep = await call({}, 0); assert.equal(prep.error, 0)
    const comp = await call({}, 1, prep.merchant_prepare_id); assert.equal(comp.error, 0)
    const again = await call({}, 1, prep.merchant_prepare_id); assert.equal(again.error, -4)
    const after = (await admin.get('/api/payments?student_id=' + S.s3 + '&method=click')).data.total
    assert.equal(after, before + 1)
  })
  await step('Sozlanmagan holatda soxta to‘lov yaratilmaydi (credential frontendga chiqmaydi)', async () => {
    const st = await admin.get('/api/click/status'); assert.ok(!JSON.stringify(st.data).includes('test-secret-key'))
    assert.equal((await new Client(base).post('/api/click/invoices', {})).status, 401)
  })

  console.log('\n— Import —')
  await step('Excel/CSV import: tekshiruv, xatolar hisoboti, natija', async () => {
    const csv = 'Ism,Familiya,Telefon,Otasining telefoni,Onasining telefoni,Guruh\nAziz,Yo‘ldoshev,+998901000001,,,Biologiya A\nBobur,,901000002,,,\nCamila,Nazarova,12345,,,\nDilshod,Qodirov,901000004,,,Mavjud emas\nElyor,Sattorov,901000005,,,Biologiya B (o‘qituvchi)\n'
    const mk = (mode) => { const f = new FormData(); f.append('file', new Blob([csv], { type: 'text/csv' }), 'oquvchilar.csv'); f.append('mode', mode); return f }
    const chk = await admin.post('/api/import/students', mk('check')); ok(chk); assert.equal(chk.data.valid, 2); assert.equal(chk.data.invalid, 3) // Aziz va Elyor to‘g‘ri; familiyasiz, telefoni noto‘g‘ri va guruhi yo‘q qatorlar xato
    assert.ok(chk.data.invalid >= 3); assert.ok(chk.data.rows.some(r => r.errors.some(e => /Familiya/.test(e)))); assert.ok(chk.data.rows.some(r => r.errors.some(e => /Telefon/.test(e)))); assert.ok(chk.data.rows.some(r => r.errors.some(e => /Guruh topilmadi/.test(e))))
    const com = await admin.post('/api/import/students', mk('commit')); ok(com); assert.equal(com.data.imported, chk.data.valid); assert.equal(com.data.skipped, chk.data.invalid)
    const again = await admin.post('/api/import/students', mk('check')); assert.ok(again.data.rows.some(r => r.errors.some(e => /allaqachon/.test(e)))) // takroriy import aniqlanadi
    const t = await admin.get('/api/import/students/template'); ok(t); assert.equal(t.data.slice(0, 2).toString(), 'PK')
  })

  await step('Barcha ro‘yxatlar importi: shablon → to‘ldirish → yuklash (o‘qituvchi, guruh, o‘quvchi, to‘lov, xarajat)', async () => {
    const hdr = async (type) => { // shablonning birinchi varag‘idagi sarlavhalar (haqiqiy yuklab olingan fayldan)
      const t = await admin.get(`/api/import/${type}/template`); ok(t); assert.equal(t.data.slice(0, 2).toString(), 'PK')
      const sheet = strFromU8(unzipSync(new Uint8Array(t.data))['xl/worksheets/sheet1.xml'])
      return [...sheet.match(/<row r="1"[\s\S]*?<\/row>/)[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(m => m[1])
    }
    const csvOf = (head, rows) => [head, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
    const up = async (type, mode, csv, extra = {}) => { const f = new FormData(); f.append('file', new Blob([csv], { type: 'text/csv' }), type + '.csv'); f.append('mode', mode); for (const [k, v] of Object.entries(extra)) f.append(k, v); return admin.post(`/api/import/${type}`, f) }
    const run = async (type, rows, expectValid) => {
      const csv = csvOf(await hdr(type), rows)
      const chk = await up(type, 'check', csv); ok(chk); assert.equal(chk.data.valid, expectValid, `${type}: ${JSON.stringify(chk.data.rows.filter(r => !r.ok))}`)
      let imported = 0, off = 0, last; const errs = []
      do { last = await up(type, 'commit', csv, { offset: String(off), limit: '2' }); ok(last); imported += last.data.imported; errs.push(...last.data.errors); off = last.data.next_offset } while (!last.data.done)
      assert.equal(imported, expectValid, `${type} import: ${JSON.stringify(errs)}`)
      return csv
    }
    // 1) O‘qituvchilar (bir qator xato: parol zaif)
    await run('teachers', [['Sardor', 'Import', '901112233', 'sardor.i', 'Vaqt12345', 'Fizika', 'ha'], ['Nodira', 'Import', '', 'nodira.i', 'Vaqt12345', 'Fizika, Matematika', ''], ['Xato', 'Qator', '', 'xato.q', '123', 'Fizika', '']], 2)
    // 2) Guruhlar
    const today = tashkentToday(), wd2 = isoWd(today)
    const dayName = ['', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'][wd2]
    await run('groups', [['Fizika Import A', 'sardor.i', '', '400000', `${dayName}, Ju`, '14:00', '15:30', '', '', '10', '5', ''], ['Fizika Import B', 'Import Nodira', 'Fizika', '300 000', 'Du', '0.5', '0.5625', today.split('-').reverse().join('.'), '', '', '', ''], ['Noto‘g‘ri', 'yoq.odam', '', '100000', 'Du', '10:00', '11:00', '', '', '', '', '']], 2)
    const gl = await admin.get('/api/groups?q=Fizika%20Import'); ok(gl); assert.equal(gl.data.total, 2)
    const ga = gl.data.items.find(g => g.name === 'Fizika Import A'); assert.equal(ga.monthly_price, 400000); assert.equal(ga.subject_name, 'Fizika'); assert.equal(ga.capacity, 10)
    const gb = gl.data.items.find(g => g.name === 'Fizika Import B'); assert.equal(gb.monthly_price, 300000); assert.equal(gb.schedule[0].start_time, '12:00')
    // 3) O‘quvchilar guruhga
    await run('students', [['Ali', 'Importov', '901234500', '', '', 'Fizika Import A'], ['Vali', 'Importov', '901234501', '', '', 'Fizika Import A'], ['Guruhsiz', 'Importov', '', '', '', '']], 3)
    // 4) To‘lovlar (bir xil fayl qayta yuklanganda takrorlanmaydi)
    const payCsv = await run('payments', [['Importov Ali', '', 'Fizika Import A', '400000', '', 'Naqd', '', 'import'], ['Importov Vali', '', 'Fizika Import A', '150000', today.split('-').reverse().join('.'), 'Click', 'CH-1', ''], ['Importov Guruhsiz', '', 'Fizika Import A', '1000', '', 'Naqd', '', '']], 2)
    const again = await up('payments', 'commit', payCsv, { offset: '0', limit: '50' }); ok(again); assert.equal(again.data.imported, 0); assert.equal(again.data.duplicates, 2)
    const pl = await admin.get('/api/payments?q=Importov'); ok(pl); assert.equal(pl.data.total, 2); assert.equal(pl.data.sum_confirmed, 550000)
    const sv = await admin.get('/api/students?q=Vali%20Importov'); ok(sv); assert.equal(sv.data.items[0].pay_status, 'partial'); assert.ok(sv.data.items[0].debt > 0)
    // 5) Xarajatlar (qayta yuklash — dublikat sifatida rad etiladi)
    const expCsv = await run('expenses', [['Ijara', '3 000 000', '', 'Kassadan', 'import ijara'], ['Kommunal to‘lovlar', '200000', today.split('-').reverse().join('.'), 'Boshqa', ''], ['Noma’lum tur', '1000', '', '', '']], 2)
    const re = await up('expenses', 'check', expCsv); assert.equal(re.data.valid, 0)
    // Excel serial sana + noto‘g‘ri sarlavha
    const bad = await up('teachers', 'check', 'A,B\n1,2'); assert.equal(bad.status, 400)
    // O‘qituvchi import qila olmaydi
    const f = new FormData(); f.append('file', new Blob(['x'], { type: 'text/csv' }), 'x.csv'); f.append('mode', 'check')
    const tf = await teacher.post('/api/import/teachers', f); assert.equal(tf.status, 403)
    const aud = await admin.get('/api/admin/audit?action=import'); ok(aud); assert.ok(aud.data.total >= 5)
  })

  console.log('\n— Dashboard —')
  await step('Admin va o‘qituvchi dashboardlari real ma’lumot qaytaradi', async () => {
    const d = await admin.get('/api/dashboard/admin'); ok(d)
    assert.ok(d.data.cards.students_total >= 6); assert.ok(d.data.cards.income_month >= 850000); assert.ok(d.data.cards.debt_total > 0); assert.equal(d.data.charts.monthly_income.length, 12)
    assert.ok(d.data.recent_payments.length > 0); assert.ok(d.data.charts.students_per_group.length > 0)
    const t = await teacher.get('/api/dashboard/teacher'); ok(t); assert.ok(t.data.lessons.length >= 1); assert.equal(t.data.lessons[0].session_status, 'finalized'); assert.ok(t.data.summary.students_total >= 3)
  })
  await step('Guruhni arxivlash va qayta faollashtirish (tarix saqlanadi)', async () => {
    ok(await admin.post(`/api/groups/${S.g3}/archive`))
    assert.equal((await admin.get('/api/groups')).data.items.some(g => g.id === S.g3), false)
    assert.equal((await admin.get('/api/groups?status=archived')).data.items.some(g => g.id === S.g3), true)
    assert.equal((await admin.get('/api/students/' + S.sx)).status, 200)
    ok(await admin.post(`/api/groups/${S.g3}/restore`))
  })
  await step('Qidiruv, filtr va pagination', async () => {
    assert.equal((await admin.get('/api/students?q=Karimov')).data.total, 1)
    assert.ok((await admin.get('/api/students?pay_status=unpaid')).data.total >= 1)
    const p = await admin.get('/api/students?limit=2&page=2'); ok(p); assert.equal(p.data.limit, 2); assert.ok(p.data.items.length <= 2)
    const subs = await admin.get('/api/subjects'); const bio = subs.data.items.find(s => s.name === 'Biologiya')
    assert.ok((await admin.get('/api/groups?subject_id=' + bio.id)).data.total >= 2)
    assert.ok((await admin.get(`/api/groups?teacher_id=${S.t1}&day=${wd}`)).data.total >= 1)
    assert.equal((await admin.get('/api/teachers?q=anvar')).data.total, 1)
    assert.equal((await admin.get("/api/students?q=%25")).data.total, 0) // LIKE wildcard in‘ektsiyasi ishlamaydi
  })
  await step('Oldingi qarz va ko‘p oylik to‘lov: eng eski oydan yopiladi, ortig‘i oldindan', async () => {
    const wd2 = ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1
    const g = await admin.post('/api/groups', { name: 'Qarz sinovi', teacher_ids: [S.t1], monthly_price: 300000, days: [wd2], start_time: '17:00', end_time: '18:00', start_date: today, capacity: 5 }); ok(g, 201)
    const st = await admin.post('/api/students', { first_name: 'Qarzdor', last_name: 'Eski', phone: '90 555 11 22', group_id: g.data.id }); ok(st, 201)
    const cur = today.slice(0, 7), prevP = (n) => { const t = Number(cur.slice(0, 4)) * 12 + Number(cur.slice(5, 7)) - 1 - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
    const bad1 = await admin.post('/api/payments/obligations', { student_id: st.data.id, group_id: g.data.id, period: '2999-01', amount: 1 }); assert.equal(bad1.status, 400)
    const o1 = await admin.post('/api/payments/obligations', { student_id: st.data.id, group_id: g.data.id, period: prevP(2), amount: 250000, note: 'Tizimgacha qolgan qarz' }); ok(o1, 201)
    const o2 = await admin.post('/api/payments/obligations', { student_id: st.data.id, group_id: g.data.id, period: prevP(1), amount: 300000 }); ok(o2, 201)
    assert.equal(o2.data.balance.debt, 250000 + 300000 + 300000)
    const o3 = await admin.post('/api/payments/obligations', { student_id: st.data.id, group_id: g.data.id, period: prevP(1), amount: 350000 }); ok(o3, 200) // tuzatish
    assert.equal(o3.data.balance.debt, 250000 + 350000 + 300000)
    // avtomatik qayta hisoblash qo‘lda kiritilganni o‘zgartirmaydi
    await admin.post('/api/payments/_/sync', {}); const pr = await admin.get(`/api/students/${st.data.id}`); ok(pr)
    assert.equal(pr.data.obligations.find(o => o.period === prevP(1)).amount, 350000); assert.equal(pr.data.obligations.find(o => o.period === prevP(1)).manual, 1)
    // 600 000: eng eski ikki oy yopilmaydi — 250 000 (to‘liq) + 350 000 (to‘liq)
    const p1 = await admin.post('/api/payments', { student_id: st.data.id, group_id: g.data.id, amount: 600000, method: 'cash', idempotency_key: 'multi-month-0001' }); ok(p1, 201)
    assert.equal(p1.data.balance.debt, 300000); assert.equal(p1.data.balance.oldest_unpaid_period, cur)
    const pr2 = await admin.get(`/api/students/${st.data.id}`)
    assert.deepEqual(pr2.data.obligations.filter(o => o.debt === 0).map(o => o.period).sort(), [prevP(2), prevP(1)].sort())
    // joriy oy + 2 oy oldindan
    const p2 = await admin.post('/api/payments', { student_id: st.data.id, group_id: g.data.id, amount: 900000, method: 'bank', idempotency_key: 'multi-month-0002' }); ok(p2, 201)
    assert.equal(p2.data.balance.debt, 0); assert.equal(p2.data.balance.credit, 600000); assert.equal(p2.data.balance.status, 'paid')
  })

  await step('Aniq oy uchun to‘lov: tanlangan oy yopiladi, eng eski qarz qoladi', async () => {
    const wd2 = ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1
    const g = await admin.post('/api/groups', { name: 'Oy tanlash', teacher_ids: [S.t1], monthly_price: 200000, days: [wd2], start_time: '19:00', end_time: '20:00', start_date: today, capacity: 5 }); ok(g, 201)
    const st = await admin.post('/api/students', { first_name: 'Tanlov', last_name: 'Oylik', phone: '90 777 11 22', group_id: g.data.id }); ok(st, 201)
    const cur = today.slice(0, 7), prevP = (n) => { const t = Number(cur.slice(0, 4)) * 12 + Number(cur.slice(5, 7)) - 1 - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
    for (const n of [2, 1]) ok(await admin.post('/api/payments/obligations', { student_id: st.data.id, group_id: g.data.id, period: prevP(n), amount: 200000 }), 201)
    const base = { student_id: st.data.id, group_id: g.data.id, method: 'cash' }
    assert.equal((await admin.post('/api/payments', { ...base, amount: 1000, period: '2000-01', idempotency_key: 'tgt-bad-00001' })).status, 400)
    assert.equal((await admin.post('/api/payments', { ...base, amount: 1000, period: '2999-01', idempotency_key: 'tgt-bad-00002' })).status, 400)
    // faqat o‘rtadagi oyni yopamiz (eng eski emas)
    const p1 = await admin.post('/api/payments', { ...base, amount: 200000, period: prevP(1), idempotency_key: 'tgt-month-0001' }); ok(p1, 201)
    assert.equal(p1.data.balance.debt, 400000); assert.equal(p1.data.balance.oldest_unpaid_period, prevP(2))
    const pr = await admin.get(`/api/students/${st.data.id}`)
    assert.equal(pr.data.obligations.find(o => o.period === prevP(1)).debt, 0); assert.equal(pr.data.obligations.find(o => o.period === prevP(2)).debt, 200000)
    // oyni to‘ldirib ortig‘i bo‘lsa — qolgani eng eski qarzga ketadi
    const p2 = await admin.post('/api/payments', { ...base, amount: 250000, period: prevP(1), idempotency_key: 'tgt-month-0002' }); ok(p2, 201)
    assert.equal(p2.data.balance.debt, 150000)
    const pr2 = await admin.get(`/api/students/${st.data.id}`)
    assert.equal(pr2.data.obligations.find(o => o.period === prevP(2)).debt, 0); assert.equal(pr2.data.obligations.find(o => o.period === cur).debt, 150000)
    // bekor qilinsa taqsimot qayta hisoblanadi
    ok(await admin.post(`/api/payments/${p1.data.id}/void`, { reason: 'sinov bekor' }))
    const pr3 = await admin.get(`/api/students/${st.data.id}`)
    assert.equal(pr3.data.totals.debt, 350000)
  })

  await step('SQL in‘ektsiya urinishlari xavfsiz', async () => {
    const r = await admin.get("/api/students?q=' OR 1=1 --"); ok(r); assert.equal(r.data.total, 0)
    const r2 = await admin.get("/api/groups?subject_id=1 OR 1=1"); assert.ok([200, 400].includes(r2.status))
    const r3 = await admin.get("/api/reports/att_groups?group_id=1;DROP TABLE users"); assert.equal(r3.status, 400)
    assert.equal((await admin.get('/api/teachers')).status, 200)
  })

  console.log(`\n══ Natija: ${passed} muvaffaqiyatli, ${failed} xato ══`)
  return failed
}
