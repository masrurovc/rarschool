// Rar Med Boshqaruv — xizmat ko‘rsatuvchi ishchi (service worker).
// Faqat statik fayllarni keshlaydi. /api so‘rovlari HECH QACHON keshlanmaydi (shaxsiy va moliyaviy ma’lumotlar).
const VERSION = 'rar-v1'
const STATIC = ['/logo.png', '/icon-192.png', '/favicon.png']

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(STATIC)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  // Hash li fayllar va shriftlar: keshdan, bo‘lmasa tarmoqdan
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/') || STATIC.includes(url.pathname)) {
    e.respondWith(caches.open(VERSION).then(async c => {
      const hit = await c.match(req); if (hit) return hit
      const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res
    }))
    return
  }
  // Sahifa (navigatsiya): avval tarmoq, internet yo‘q bo‘lsa — oxirgi saqlangan ilova qobig‘i
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => { if (res.ok) caches.open(VERSION).then(c => c.put('/', res.clone())); return res })
      .catch(async () => (await caches.match('/')) || new Response('Internet aloqasi yo‘q. Aloqa tiklangach qayta urinib ko‘ring.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })))
  }
})
