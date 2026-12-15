import { Hono } from 'hono'
import type { AppEnv, Env } from './env'
import { HttpError } from './util'
import { securityHeaders, originCheck } from './auth'
import auth from './routes/auth'
import teachers, { subjects } from './routes/teachers'
import groups from './routes/groups'
import students from './routes/students'
import attendance, { checkMissedAttendance } from './routes/attendance'
import payments from './routes/payments'
import cash, { expenses } from './routes/cash'
import click from './routes/click'
import notifications, { announcements } from './routes/notifications'
import dashboard from './routes/dashboard'
import admin from './routes/admin'
import importer from './routes/importer'
import reports from './routes/reports'
import waiting from './routes/waiting'
import { syncObligations } from './finance'
import { appRef } from './appRef'

const app = new Hono<AppEnv>()

app.use('/api/*', securityHeaders)
app.use('/api/*', originCheck)

app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }))
app.route('/api/auth', auth)
app.route('/api/teachers', teachers)
app.route('/api/subjects', subjects)
app.route('/api/groups', groups)
app.route('/api/students', students)
app.route('/api/waiting', waiting)
app.route('/api/attendance', attendance)
app.route('/api/payments', payments)
app.route('/api/cash', cash)
app.route('/api/expenses', expenses)
app.route('/api/click', click)
app.route('/api/notifications', notifications)
app.route('/api/announcements', announcements)
app.route('/api/dashboard', dashboard)
app.route('/api/admin', admin)
app.route('/api/import', importer)
app.route('/api/reports', reports)

app.notFound((c) => c.json({ error: 'Topilmadi' }, 404))
app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, code: err.code }, err.status as any)
  const msg = String((err as any)?.message || '')
  if (msg.includes('UNIQUE constraint failed')) return c.json({ error: 'Bunday yozuv allaqachon mavjud', code: 'duplicate' }, 409)
  if (msg.includes('FOREIGN KEY')) return c.json({ error: 'Bog‘langan ma‘lumot topilmadi', code: 'fk' }, 400)
  if (msg.includes('CHECK constraint')) return c.json({ error: 'Kiritilgan qiymat qoidalarga mos emas', code: 'check' }, 400)
  console.error('Server xatosi:', err instanceof Error ? err.stack : err) // parollar hech qachon logga yozilmaydi
  return c.json({ error: 'Server xatosi. Birozdan keyin qayta urinib ko‘ring' }, 500)
})

appRef.fetch = (req, env, ctx) => app.fetch(req, env, ctx)

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (event.cron === '0 16 * * *') ctx.waitUntil(checkMissedAttendance(env.DB, true))
    else ctx.waitUntil((async () => { await syncObligations(env.DB) })())
  }
} satisfies ExportedHandler<Env>
