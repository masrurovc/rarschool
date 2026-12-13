// Real backend + real (lokal D1/SQLite) baza bilan integratsion testlar.
// wrangler dev ni yangi bazada ishga tushiradi, senariylarni bajaradi va to‘xtatadi.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, existsSync, cpSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const PORT = 8791
const base = `http://127.0.0.1:${PORT}`
const state = `.tmp/test-state-${Date.now()}`
mkdirSync(state, { recursive: true })
if (!existsSync('dist/client/index.html')) {
  mkdirSync('dist/client', { recursive: true }); cpSync('public', 'dist/client', { recursive: true })
  writeFileSync('dist/client/index.html', '<!doctype html><title>test</title>')
}
const sh = (args, env = {}) => {
  const r = spawnSync('npx', args, { encoding: 'utf8', env: { ...process.env, ...env } })
  if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error('Buyruq bajarilmadi: ' + args.join(' ')) }
  return r.stdout
}
console.log('▶ Migratsiyalar qo‘llanmoqda…')
sh(['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state])
const sql = (q) => sh(['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--command', q])
globalThis.__sql = sql
console.log('▶ Admin yaratilmoqda…')
// create-admin skripti bilan bir xil xeshlash; test uchun to‘g‘ridan-to‘g‘ri shu holat papkasiga yozamiz
{
  const { pbkdf2Sync, randomBytes } = await import('node:crypto')
  const salt = randomBytes(16), h = pbkdf2Sync('Admin12345', salt, 100000, 32, 'sha256')
  sql(`INSERT OR IGNORE INTO users (login, password_hash, role, first_name, last_name, is_active, must_change_password) VALUES ('admin','pbkdf2$sha256$100000$${salt.toString('base64')}$${h.toString('base64')}','ADMIN','Bosh','Admin',1,0);`)
}
console.log('▶ Server ishga tushmoqda…')
const srv = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', state, '--var', 'CLICK_SERVICE_ID:1001', '--var', 'CLICK_MERCHANT_ID:2002', '--var', 'CLICK_MERCHANT_USER_ID:3003', '--var', 'CLICK_SECRET_KEY:test-secret-key'], { stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d)
const stop = () => { try { srv.kill('SIGTERM') } catch {} spawnSync('pkill', ['-f', 'workerd']) }
process.on('exit', stop)
let ready = false
for (let i = 0; i < 90 && !ready; i++) {
  await sleep(1000)
  try { ready = (await fetch(base + '/api/health')).ok } catch {}
}
if (!ready) { console.error(log); stop(); process.exit(2) }
let failed = 0
try {
  const mod = await import('./e2e.mjs')
  failed = await mod.run(base, sql)
} catch (e) { console.error('Test ishga tushirishda xato:', e); failed = 1 }
stop()
process.exit(failed ? 1 : 0)
