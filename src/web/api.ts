export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public data?: any) { super(message) }
}
let csrf = ''
export const setCsrf = (t: string) => { csrf = t }

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body) }
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf
  let res: Response
  try { res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' }) }
  catch { throw new ApiError(0, 'Internet aloqasi yo‘q. Ulanishni tekshiring', 'network') }
  const ct = res.headers.get('content-type') || ''
  const data = ct.includes('json') ? await res.json().catch(() => ({})) : null
  if (!res.ok) {
    const code = data?.code
    if (res.status === 401 && !url.startsWith('/api/auth/login')) window.dispatchEvent(new CustomEvent('auth:expired'))
    if (res.status === 403 && code === 'must_change_password') window.dispatchEvent(new CustomEvent('auth:must-change'))
    throw new ApiError(res.status, data?.error || `Xatolik (${res.status})`, code, data)
  }
  return data as T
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
