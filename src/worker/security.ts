// Parol xeshlash (PBKDF2-HMAC-SHA256, Workers WebCrypto — iteratsiya limiti 100 000), tokenlar, taqqoslash.
const ITER = 100_000
const enc = new TextEncoder()

const b64 = (buf: ArrayBuffer | Uint8Array) => {
  const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''; for (const x of a) s += String.fromCharCode(x)
  return btoa(s)
}
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export const b64url = (buf: ArrayBuffer | Uint8Array) => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function derive(password: string, salt: Uint8Array, iter: number): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256)
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const h = await derive(password, salt, ITER)
  return `pbkdf2$sha256$${ITER}$${b64(salt)}$${b64(h)}`
}

export function timingSafeEqual(a: Uint8Array | string, b: Uint8Array | string): boolean {
  const x = typeof a === 'string' ? enc.encode(a) : a
  const y = typeof b === 'string' ? enc.encode(b) : b
  let diff = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const p = stored.split('$')
  if (p.length !== 5 || p[0] !== 'pbkdf2') return false
  const iter = Math.min(parseInt(p[2]), ITER)
  const h = await derive(password, unb64(p[3]), iter)
  return timingSafeEqual(new Uint8Array(h), unb64(p[4]))
}

// Mavjud bo‘lmagan login uchun ham bir xil vaqt sarflash (login enumeration oldini olish)
const DUMMY = 'pbkdf2$sha256$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
export const dummyVerify = (pw: string) => verifyPassword(pw, DUMMY).then(() => false)

export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)))
export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s))
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')
}
export async function md5Hex(s: string): Promise<string> {
  const d = await (crypto.subtle as any).digest('MD5', enc.encode(s))
  return [...new Uint8Array(d)].map((b: number) => b.toString(16).padStart(2, '0')).join('')
}

export function validatePasswordStrength(pw: string): string | null {
  if (pw.length < 8) return 'Parol kamida 8 ta belgidan iborat bo‘lsin'
  if (pw.length > 128) return 'Parol juda uzun'
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Parol harf va raqamdan iborat bo‘lsin'
  return null
}
