// Rar Med Boshqaruv — xizmat ko‘rsatuvchi ishchi (service worker).
// Faqat statik fayllarni keshlaydi. /api so‘rovlari HECH QACHON keshlanmaydi (shaxsiy va moliyaviy ma’lumotlar).
const VERSION = 'rar-v2'
const STATIC = ['/logo.png', '/icon-192.png', '/favicon.png']

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(STATIC)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})
// Faqat haqiqiy fayl (HTML emas) keshga yoziladi — yangilanishdan keyin "yo‘q fayl" o‘rniga kelgan index.html keshni buzmasin
const cacheable = (res) => res && res.ok && res.status === 200 && !(res.headers.get('content-type') || '').includes('text/html')
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/') || STATIC.includes(url.pathname)) {
    e.respondWith(caches.open(VERSION).then(async c => {
      const hit = await c.match(req); if (hit) return hit
      const res = await fetch(req); if (cacheable(res)) c.put(req, res.clone()); return res
    }))
    return
  }
  // Sahifa (navigatsiya): tarmoq (4 soniya kutadi), bo‘lmasa oxirgi saqlangan ilova qobig‘i
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000)
        const res = await fetch(req, { signal: ctl.signal }); clearTimeout(t)
        if (res.ok) { const c = await caches.open(VERSION); c.put('/', res.clone()) }
        return res
      } catch {
        return (await caches.match('/')) || new Response('Internet aloqasi yo‘q. Aloqa tiklangach qayta urinib ko‘ring.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
      }
    })())
  }
})
