export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public data?: any) { super(message) }
}
let csrf = ''
export const setCsrf = (t: string) => { csrf = t }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const TIMEOUT_MS = 25_000
const netMsg = () => (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'Internet aloqasi yo‘q. Ulanishni tekshiring' : 'Server bilan aloqa uzildi. Birozdan so‘ng qayta urinib ko‘ring'
/** Oxirgi muvaffaqiyatli GET javoblari: sahifa qayta ochilganda darhol ko‘rsatiladi (so‘ng yangilanadi). */
const cache = new Map<string, unknown>()
export const peek = <T = any>(url: string): T | undefined => cache.get(url) as T | undefined
export const clearCache = () => cache.clear()
const inflight = new Map<string, Promise<any>>()

async function once<T>(method: string, url: string, headers: Record<string, string>, payload?: BodyInit): Promise<T> {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  let res: Response
  try { res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', signal: ctl.signal }) }
  catch { clearTimeout(to); throw new ApiError(0, netMsg(), 'network') }
  clearTimeout(to)
  const ct = res.headers.get('content-type') || ''
  let data: any = null
  try { data = ct.includes('json') ? await res.json().catch(() => ({})) : null } catch { throw new ApiError(0, netMsg(), 'network') }
  if (!res.ok) {
    const code = data?.code
    if (res.status === 401 && !url.startsWith('/api/auth/login')) window.dispatchEvent(new CustomEvent('auth:expired'))
    if (res.status === 403 && code === 'must_change_password') window.dispatchEvent(new CustomEvent('auth:must-change'))
    throw new ApiError(res.status, data?.error || (res.status >= 500 ? 'Server vaqtincha javob bermadi. Qayta urinib ko‘ring' : `Xatolik (${res.status})`), code, data)
  }
  return data as T
}
const transient = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504 || (e.status >= 520 && e.status <= 530))

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body) }
  if (method !== 'GET') { headers['X-CSRF-Token'] = csrf; return once<T>(method, url, headers, payload) }
  // GET: bir xil so‘rovlar birlashtiriladi; vaqtinchalik uzilishda 2 marta qayta uriniladi
  const hit = inflight.get(url); if (hit) return hit
  const job = (async () => {
    for (let i = 0; ; i++) {
      try { const d = await once<T>('GET', url, headers); cache.set(url, d); return d }
      catch (e) { if (i >= 2 || !transient(e)) throw e; await sleep(500 * (i + 1) ** 2) }
    }
  })().finally(() => inflight.delete(url))
  inflight.set(url, job); return job
}
export const api = {
  get: <T = any>(url: string) => request<T>('GET', url),
  post: <T = any>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T = any>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
  patch: <T = any>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  upload: <T = any>(url: string, form: FormData) => request<T>('POST', url, form)
}

/** Faylni yuklab olish (server tomonida ruxsat tekshiriladi). */
export async function download(url: string, fallbackName: string) {
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) {
    const d = await res.json().catch(() => ({}))
    throw new ApiError(res.status, d.error || 'Yuklab bo‘lmadi')
  }
  const cd = res.headers.get('content-disposition') || ''
  const name = /filename="([^"]+)"/.exec(cd)?.[1] || fallbackName
  const blob = await res.blob()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString(); return s ? '?' + s : ''
}
