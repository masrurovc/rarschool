import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { AppEnv } from './env'
import { HttpError, first, run, nowIso } from './util'
import { randomToken, sha256Hex, timingSafeEqual } from './security'

const SESSION_ABSOLUTE_MS = 14 * 86400_000 // 14 kun
const SESSION_IDLE_MS = 3 * 86400_000      // 3 kun faolsizlik
const TOUCH_EVERY_MS = 5 * 60_000

export const isSecureReq = (c: Context) => new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https'
export const cookieName = (c: Context) => (isSecureReq(c) ? '__Host-rar_sid' : 'rar_sid')

export function clientInfo(c: Context) {
  return {
    ip: c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0].trim() || 'local',
    ua: c.req.header('user-agent') || ''
  }
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next()
  const h = c.res.headers
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('X-Frame-Options', 'DENY')
  h.set('Referrer-Policy', 'same-origin')
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  h.set('Cache-Control', 'no-store')
  if (isSecureReq(c)) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
}

/** CSRF qatlam 1: Origin / Sec-Fetch-Site tekshiruvi (kross-sayt so‘rovlarni rad etadi). */
export const originCheck: MiddlewareHandler = async (c, next) => {
  const m = c.req.method
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
    const origin = c.req.header('origin')
    if (origin) {
      let ok = false
      try { ok = new URL(origin).host === new URL(c.req.url).host } catch { ok = false }
      if (!ok) throw new HttpError(403, 'So‘rov manbasi ruxsat etilmagan (CSRF himoyasi)')
    } else {
      const sfs = c.req.header('sec-fetch-site')
      if (sfs && sfs !== 'same-origin' && sfs !== 'none') throw new HttpError(403, 'So‘rov manbasi ruxsat etilmagan (CSRF himoyasi)')
    }
  }
  await next()
}

export async function createSession(c: Context<AppEnv>, userId: number) {
  const { ip, ua } = clientInfo(c)
  const token = randomToken(32)
  const csrf = randomToken(24)
  const exp = new Date(Date.now() + SESSION_ABSOLUTE_MS).toISOString()
  await run(c.env.DB,
    `INSERT INTO sessions (token_hash, user_id, csrf_token, ua_hash, ip, user_agent, expires_at) VALUES (?,?,?,?,?,?,?)`,
    await sha256Hex(token), userId, csrf, await sha256Hex(ua), ip, ua.slice(0, 200), exp)
  setCookie(c, cookieName(c), token, {
    httpOnly: true, secure: isSecureReq(c), sameSite: 'Strict', path: '/', maxAge: SESSION_ABSOLUTE_MS / 1000
  })
  return csrf
}

export function clearSessionCookie(c: Context) {
  deleteCookie(c, cookieName(c), { path: '/', secure: isSecureReq(c) })
}

/** Barcha himoyalangan marshrutlar uchun: server tomonidagi sessiyani tekshiradi. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, cookieName(c))
  if (!token) throw new HttpError(401, 'Tizimga kiring', 'unauthenticated')
  const { ip, ua } = clientInfo(c)
  const row = await first<any>(c.env.DB,
    `SELECT s.id sid, s.csrf_token, s.ua_hash, s.expires_at, s.last_seen_at,
            u.id, u.login, u.role, u.first_name, u.last_name, u.is_active, u.must_change_password
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL`, await sha256Hex(token))
  const now = Date.now()
  if (!row || Date.parse(row.expires_at) < now || now - Date.parse(row.last_seen_at) > SESSION_IDLE_MS) {
    clearSessionCookie(c)
    throw new HttpError(401, 'Sessiya tugagan. Qayta kiring', 'unauthenticated')
  }
  if (!row.is_active) {
    await run(c.env.DB, `UPDATE sessions SET revoked_at=? WHERE id=?`, nowIso(), row.sid)
    clearSessionCookie(c)
    throw new HttpError(401, 'Akkaunt faol emas', 'unauthenticated')
  }
  // Sessiya o‘g‘irlanishidan himoya: boshqa qurilma/brauzer (User-Agent) bilan ishlatilsa bekor qilinadi
  if (row.ua_hash && !timingSafeEqual(row.ua_hash, await sha256Hex(ua))) {
    await run(c.env.DB, `UPDATE sessions SET revoked_at=? WHERE id=?`, nowIso(), row.sid)
    clearSessionCookie(c)
    throw new HttpError(401, 'Sessiya xavfsizlik sababli bekor qilindi', 'unauthenticated')
  }
  // CSRF qatlam 2: har bir o‘zgartiruvchi so‘rovda X-CSRF-Token talab qilinadi
  const m = c.req.method
  if (m !== 'GET' && m !== 'HEAD') {
    const sent = c.req.header('x-csrf-token') || ''
    if (!timingSafeEqual(sent, row.csrf_token)) throw new HttpError(403, 'CSRF token noto‘g‘ri. Sahifani yangilang', 'csrf')
  }
  if (now - Date.parse(row.last_seen_at) > TOUCH_EVERY_MS) {
    c.executionCtx?.waitUntil?.(run(c.env.DB, `UPDATE sessions SET last_seen_at=? WHERE id=?`, nowIso(), row.sid))
  }
  c.set('user', { id: row.id, login: row.login, role: row.role, first_name: row.first_name, last_name: row.last_name, must_change_password: row.must_change_password })
  c.set('sessionId', row.sid)
  c.set('csrf', row.csrf_token)
  c.set('ip', ip); c.set('ua', ua)
  // Vaqtinchalik parol: almashtirmaguncha faqat /api/auth/* ishlaydi
  if (row.must_change_password && !new URL(c.req.url).pathname.startsWith('/api/auth/')) {
    throw new HttpError(403, 'Avval vaqtinchalik parolni almashtiring', 'must_change_password')
  }
  await next()
}

export const requireRole = (role: 'ADMIN' | 'TEACHER'): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (c.get('user').role !== role) throw new HttpError(403, 'Bu amalga ruxsat yo‘q')
  await next()
}
export const isAdmin = (c: Context<AppEnv>) => c.get('user').role === 'ADMIN'
