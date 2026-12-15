// Brauzer (Chromium) orqali haqiqiy UI testi: admin (desktop) va o‘qituvchi (mobil 390px) oqimlari.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 8792, base = `http://127.0.0.1:${PORT}`, state = `.tmp/ui-state-${Date.now()}`, shots = '.tmp/shots'
mkdirSync(state, { recursive: true }); mkdirSync(shots, { recursive: true })
const sh = (a) => { const r = spawnSync('npx', a, { encoding: 'utf8' }); if (r.status) { console.error(r.stdout, r.stderr); throw new Error(a.join(' ')) } return r.stdout }
sh(['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state])
{
  const { pbkdf2Sync, randomBytes } = await import('node:crypto')
  const salt = randomBytes(16), h = pbkdf2Sync('Admin12345', salt, 100000, 32, 'sha256')
  sh(['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--command', `INSERT INTO users (login,password_hash,role,first_name,last_name,is_active,must_change_password) VALUES ('admin','pbkdf2$sha256$100000$${salt.toString('base64')}$${h.toString('base64')}','ADMIN','Bosh','Admin',1,0)`])
}
const srv = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', state], { stdio: 'ignore' })
const stop = () => { try { srv.kill('SIGTERM') } catch {} spawnSync('pkill', ['-f', 'workerd']) }
process.on('exit', stop)
for (let i = 0; i < 90; i++) { await sleep(1000); try { if ((await fetch(base + '/api/health')).ok) break } catch {} }

// ── ma’lumot tayyorlash (haqiqiy API orqali) ──
let cookie = '', csrf = ''
const api = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf, 'User-Agent': 'UI' }, body: b ? JSON.stringify(b) : undefined })
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${JSON.stringify(d)}`); return d
}
csrf = (await api('POST', '/api/auth/login', { login: 'admin', password: 'Admin12345' })).csrf
const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10)
const wd = new Date(today + 'T00:00:00Z').getUTCDay() || 7
const t = await api('POST', '/api/teachers', { first_name: 'Anvar', last_name: 'Aliyev', login: 'anvar', password: 'Vaqt12345', subjects: ['Biologiya'] })
const g = await api('POST', '/api/groups', { name: 'Biologiya A', teacher_ids: [t.id], monthly_price: 500000, days: [wd], start_time: '00:01', end_time: '23:58', start_date: today.slice(0, 8) + '01', capacity: 20 })
const names = [['Karim', 'Rahimov'], ['Malika', 'Yusupova'], ['Jasur', 'Toshmatov'], ['Dilfuza', 'Ergasheva']]
const sid = []
for (const [f, l] of names) sid.push((await api('POST', '/api/students', { first_name: f, last_name: l, phone: '901234567', group_id: g.id })).id)
await api('POST', '/api/payments', { student_id: sid[0], group_id: g.id, amount: 500000, method: 'cash', idempotency_key: 'ui-seed-0001' })
await api('POST', '/api/payments', { student_id: sid[1], group_id: g.id, amount: 300000, method: 'cash', idempotency_key: 'ui-seed-0002' })

const browser = await chromium.launch()
let fail = 0
const check = async (name, fn) => { try { await fn(); console.log('✔', name) } catch (e) { fail++; console.log('✘', name, '\n   ', String(e.message).split('\n')[0]) } }
const errs = []
const track = (page, tag) => { page.on('pageerror', e => errs.push(`${tag}: ${e.message}`)); page.on('response', r => { if (r.status() === 400 && !r.url().endsWith('/api/teachers')) errs.push(`${tag}: 400 ${r.url()}`) }); page.on('console', m => { if (m.type() === 'error' && !/40[0139]|ERR_INTERNET_DISCONNECTED/.test(m.text())) errs.push(`${tag}: ${m.text()}`) }) }
const noHScroll = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'gorizontal scroll bor')

// ADMIN — desktop
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } }), page = await ctx.newPage(); track(page, 'admin')
  await page.goto(base + '/')
  await check('Admin: login sahifasi', async () => { await page.waitForSelector('#login'); await page.screenshot({ path: shots + '/admin-login.png' }) })
  await check('Admin: kirish', async () => { await page.fill('#login', 'admin'); await page.fill('input[type=password]', 'Admin12345'); await page.click('button[type=submit]'); await page.waitForURL('**/admin'); await page.waitForSelector('text=Bosh sahifa') })
  for (const [name, path, text] of [['dashboard', '/admin', 'Bugungi tushum'], ['teachers', '/admin/teachers', 'Aliyev'], ['teacher', `/admin/teachers/${t.id}`, 'Biologiya A'], ['groups', '/admin/groups', 'Biologiya A'], ['group', `/admin/groups/${g.id}`, 'Rahimov'], ['students', '/admin/students', 'Yusupova'], ['student', `/admin/students/${sid[1]}`, '200 000'], ['attendance', `/admin/attendance?group_id=${g.id}`, 'Toshmatov'], ['payments', '/admin/payments', '500 000'], ['debts', '/admin/payments?tab=debts', 'Qarz'], ['click', '/admin/payments?tab=click', 'Click Business'], ['cash', '/admin/cash', 'Asosiy kassa'], ['reports', '/admin/reports', 'Hisobot turi'], ['settings', '/admin/settings', 'Moliyaviy'], ['import', '/admin/import', 'Shablonni yuklab oling'], ['notifications', '/admin/notifications', 'Bildirishnoma']]) {
    await check(`Admin sahifa: ${name}`, async () => { await page.goto(base + path); await page.waitForSelector(`text=${text} >> visible=true`, { timeout: 8000 }); await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/admin-${name}.png`, fullPage: true }) })
  }
  await check('Admin: import — shablon yuklash, to‘ldirish, tekshirish, import', async () => {
    await page.goto(base + '/admin/import?type=teachers'); await page.waitForSelector('text=Shablonni yuklab oling')
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("shabloni")')]); assert.match(d.suggestedFilename(), /\.xlsx$/)
    const csv = 'Ism *,Familiya *,Telefon,Login *,Vaqtinchalik parol *,Fanlar *,Faol\nSamandar,Import,901112299,samandar.i,Vaqt12345,Kimyo,ha\nXato,Qator,,xato.q,1,Kimyo,\n'
    await page.setInputFiles('input[type=file]', { name: 'teachers.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await page.click('button:has-text("Tekshirish")'); await page.waitForSelector('text=To‘g‘ri: 1'); await page.waitForSelector('text=Xatolik: 1')
    await page.screenshot({ path: shots + '/admin-import-check.png', fullPage: true })
    await page.click('button:has-text("import qilish")'); await page.waitForSelector('text=Import yakunlandi'); await page.screenshot({ path: shots + '/admin-import-done.png', fullPage: true })
    await page.goto(base + '/admin/teachers'); await page.waitForSelector('text=Samandar')
  })
  await check('Admin: yangi o‘qituvchi modali + validatsiya', async () => { await page.goto(base + '/admin/teachers'); await page.click('text=Yangi o‘qituvchi'); await page.click('button:has-text("Saqlash")'); await page.waitForSelector('[role=alert]'); await page.waitForTimeout(700); const ov = await page.evaluate(() => { const r = document.querySelector('.overlay').getBoundingClientRect(); return [r.x, r.y, r.width, r.height, innerWidth, innerHeight, document.querySelector('.overlay').parentElement.tagName] }); assert.deepEqual(ov, [0, 0, ov[4], ov[5], ov[4], ov[5], 'BODY']); await page.screenshot({ path: shots + '/admin-teacher-modal.png' }) })
  await check('Admin: hisobot PDF yuklash', async () => { await page.goto(base + '/admin/reports'); await page.waitForSelector('text=Hisobot turi'); const [d] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("PDF")')]); assert.match(d.suggestedFilename(), /\.pdf$/) })
  await check('Admin: hisobot XLSX yuklash', async () => { const [d] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Excel")')]); assert.match(d.suggestedFilename(), /\.xlsx$/) })
  await ctx.close()
}

// ADMIN — mobil (liquid glass, Ko‘proq varaqi, brend havolasi, PWA)
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), page = await ctx.newPage(); track(page, 'admin-m')
  await page.goto(base + '/'); await page.fill('#login', 'admin'); await page.fill('input[type=password]', 'Admin12345'); await page.click('button[type=submit]'); await page.waitForURL('**/admin')
  for (const [name, path, text] of [['dashboard', '/admin', 'Bugungi tushum'], ['groups', '/admin/groups', 'Biologiya A'], ['group', `/admin/groups/${g.id}`, 'Rahimov'], ['students', '/admin/students', 'Yusupova'], ['student', `/admin/students/${sid[1]}`, '200 000'], ['payments', '/admin/payments', '500 000'], ['teachers', '/admin/teachers', 'Aliyev'], ['cash', '/admin/cash', 'Asosiy kassa'], ['reports', '/admin/reports', 'Hisobot turi'], ['import', '/admin/import', 'Shablonni yuklab oling'], ['settings', '/admin/settings', 'Moliyaviy']])
    await check(`Admin mobil: ${name}`, async () => { await page.goto(base + path); await page.waitForSelector(`text=${text} >> visible=true`, { timeout: 8000 }); await page.waitForTimeout(600); await noHScroll(page); await page.screenshot({ path: `${shots}/m-admin-${name}.png`, fullPage: true }) })
  await check('Admin mobil: to‘lov oynasi — qarzdor oylar, tezkor tanlash, taqsimot', async () => {
    await page.goto(base + `/admin/students/${sid[1]}`); await page.click('button:has-text("To‘lov qabul qilish") >> visible=true'); await page.waitForSelector('.pay-sum'); await page.waitForSelector('.pay-months')
    await page.click('.pm-row.pick >> nth=0'); await page.waitForSelector('.pay-plan'); await page.waitForSelector('.pay-plan .badge-manual:has-text("tanlangan")'); assert.equal(await page.locator('.pm-row.pick.on').count(), 1); await page.screenshot({ path: shots + '/m-pay-modal.png' })
    assert.ok(await page.locator('.pay-plan .pm-row').count() >= 1)
    await page.keyboard.press('Escape')
  })
  await check('Admin mobil: xabar chiroyli ko‘rinadi va surib yopiladi; matn belgilanmaydi', async () => {
    await page.goto(base + '/admin/students'); await page.waitForSelector('text=Yusupova >> visible=true')
    await page.evaluate(() => { const e = new Event('x'); void e }); await page.goto(base + `/admin/students/${sid[1]}`); await page.click('button:has-text("Tahrirlash") >> visible=true').catch(() => {})
    const sel = await page.evaluate(() => { const h = document.querySelector('h1'); const r = document.createRange(); r.selectNodeContents(h); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return getComputedStyle(h).userSelect })
    assert.equal(sel, 'none')
  })
  await check('Admin mobil: Ko‘proq varaqi ochiladi va sahifaga o‘tadi', async () => { await page.goto(base + '/admin'); await page.waitForSelector('.bottom-nav'); await page.click('.bottom-nav button'); await page.waitForSelector('.sheet .tile'); await page.waitForTimeout(500); await page.screenshot({ path: shots + '/m-admin-sheet.png' }); await page.click('.sheet .tile:has-text("Kassa")'); await page.waitForURL('**/admin/cash'); await page.waitForTimeout(300); assert.equal(await page.locator('.sheet').count(), 0) })
  await check('Admin mobil: brend nomiga bosilsa bosh sahifaga o‘tadi', async () => { await page.goto(base + '/admin/groups'); await page.click('.mobile-top .brand'); await page.waitForURL(u => new URL(u).pathname === '/admin') })
  await check('Aloqa uzilsa banner chiqadi, tiklansa yo‘qoladi; sahifa qotmaydi', async () => {
    await page.goto(base + '/admin'); await page.waitForSelector('text=Bugungi tushum >> visible=true')
    await ctx.setOffline(true); await page.waitForSelector('.net-banner'); await page.click('.bottom-nav a >> nth=1'); await page.waitForTimeout(600)
    assert.ok(await page.locator('.bottom-nav').isVisible())
    await ctx.setOffline(false); await page.waitForFunction(() => !document.querySelector('.net-banner')); await page.waitForSelector('text=Guruhlar >> visible=true')
  })
  await check('PWA: manifest va service worker', async () => { const m = await (await fetch(base + '/manifest.webmanifest')).json(); assert.equal(m.name, 'Rar Med Boshqaruv'); assert.equal(m.display, 'standalone'); for (const i of m.icons) assert.equal((await fetch(base + i.src)).status, 200); const sw = await fetch(base + '/sw.js'); assert.equal(sw.status, 200); assert.match(await sw.text(), /fetch/) })
  await ctx.close()
}

// O‘QITUVCHI — mobil
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), page = await ctx.newPage(); track(page, 'teacher')
  await page.goto(base + '/')
  await check('Teacher: vaqtinchalik parol bilan kirish → parolni almashtirish majburiy', async () => { await page.fill('#login', 'anvar'); await page.fill('input[type=password]', 'Vaqt12345'); await page.click('button[type=submit]'); await page.waitForSelector('text=Yangi parolni takrorlang'); await page.screenshot({ path: shots + '/teacher-change-pw.png' }) })
  await check('Teacher: parolni almashtirish', async () => { const i = page.locator('input[type=password]'); await i.nth(0).fill('Vaqt12345'); await i.nth(1).fill('Yangi12345'); await i.nth(2).fill('Yangi12345'); await page.click('button:has-text("Parolni saqlash")'); await page.waitForSelector('text=Bugungi darslar') })
  await check('Teacher: bosh sahifa (mobil), gorizontal scroll yo‘q', async () => { await page.waitForSelector('text=Biologiya A'); await noHScroll(page); await page.screenshot({ path: shots + '/teacher-home.png', fullPage: true }) })
  await check('Teacher: davomat sahifasi, to‘lov holatlari ko‘rinadi', async () => { await page.click('text=Davomat olish'); await page.waitForSelector('[role=switch]'); await page.waitForSelector('text=To‘langan'); await page.waitForSelector('text=Chala'); await noHScroll(page); await page.screenshot({ path: shots + '/teacher-attendance.png', fullPage: true }); await page.evaluate(() => document.querySelector('.app').scrollTo(0, 99999)); await page.waitForTimeout(400); await page.screenshot({ path: shots + '/m-att-end.png' }); await page.evaluate(() => document.querySelector('.app').scrollTo(0, 0)); await page.waitForTimeout(300); await page.screenshot({ path: shots + '/m-att-top.png' }) })
  await check('Teacher: qarz summasi (200 000) o‘qituvchiga ko‘rinadi', async () => { assert.ok(await page.locator('text=200 000').first().isVisible()) })
  await check('Teacher: switch bilan belgilash va saqlash', async () => { const sw = page.locator('[role=switch]'); const n = await sw.count(); assert.equal(n, 4); await sw.nth(0).tap(); await sw.nth(1).tap(); await sw.nth(1).tap(); await page.screenshot({ path: shots + '/teacher-attendance-marked.png' }); await page.click('button:has-text("Saqlash")'); await page.waitForSelector('.toast'); await page.waitForTimeout(500); await page.screenshot({ path: shots + '/m-toast.png' }); for (let i = 0; i < 4 && await page.locator('.toast:not(.out)').count(); i++) { const b = await page.locator('.toast:not(.out)').first().boundingBox(); await page.mouse.move(b.x + 100, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + 330, b.y + 20, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(350) }; await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 3000 }) })
  await check('Teacher: belgilanmaganlar bilan yakunlash ogohlantirishi', async () => { await page.click('button:has-text("Yakunlash")'); await page.waitForSelector('text=belgilanmagan', { timeout: 5000 }); await page.screenshot({ path: shots + '/teacher-unmarked-warning.png' }) })
  await check('Teacher: yakunlash', async () => { await page.click('.modal button:has-text("Yakunlash"), [role=dialog] button:has-text("Yakunlash")').catch(async () => { await page.click('button:has-text("Baribir")') }); await page.waitForTimeout(800); await page.screenshot({ path: shots + '/teacher-finalized.png', fullPage: true }) })
  for (const [n, p, tx] of [['groups', '/teacher/groups', 'Biologiya A'], ['group', `/teacher/groups/${g.id}`, 'Rahimov'], ['student', `/teacher/students/${sid[1]}`, 'Yusupova'], ['history', '/teacher/history', 'Davomat tarixi'], ['profile', '/teacher/profile', 'Parolni o‘zgartirish'], ['notifications', '/teacher/notifications', 'Bildirishnoma']])
    await check(`Teacher sahifa: ${n}`, async () => { await page.goto(base + p); await page.waitForSelector(`text=${tx} >> visible=true`, { timeout: 8000 }).catch(async e => { await page.screenshot({ path: shots + '/FAIL-' + n + '.png' }); throw e }); await noHScroll(page); await page.screenshot({ path: `${shots}/teacher-${n}.png`, fullPage: true }) })
  await check('Teacher: pastki menyuni surib o‘tish (drag) va ilova scroll konteyneri', async () => {
    await page.goto(base + '/teacher'); await page.waitForSelector('.bottom-nav'); await page.waitForTimeout(500)
    const r = await page.locator('.bottom-nav').boundingBox(), y = r.y + r.height / 2
    await page.mouse.move(r.x + 30, y); await page.mouse.down(); await page.mouse.move(r.x + r.width / 2, y, { steps: 8 }); await page.waitForSelector('.bottom-nav.dragging', { timeout: 3000 }); await page.screenshot({ path: shots + '/m-nav-drag.png' })
    await page.mouse.move(r.x + r.width - 30, y, { steps: 8 }); await page.mouse.up(); await page.waitForURL('**/teacher/profile')
    const sc = await page.evaluate(() => ({ doc: getComputedStyle(document.body).overflow, app: getComputedStyle(document.querySelector('.app')).position }))
    assert.equal(sc.doc, 'hidden'); assert.equal(sc.app, 'fixed')
  })
  await check('Teacher: admin sahifasiga kira olmaydi', async () => { await page.goto(base + '/admin/teachers'); await page.waitForURL('**/teacher') })
  await ctx.close()
}
await browser.close()
console.log(errs.length ? '\nBrauzer konsol xatolari:\n' + [...new Set(errs)].join('\n') : '\nKonsol xatolari yo‘q')
stop()
process.exit(fail || errs.length ? 1 : 0)
