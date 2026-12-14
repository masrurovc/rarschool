# Rar Med School — davomat va to‘lov boshqaruv platformasi

Cloudflare Workers + D1 (SQLite) ustida ishlaydigan, mobilga birinchi navbatda moslangan platforma.
Rollar: **ADMIN** va **TEACHER**. Barcha interfeys matnlari o‘zbek tilida (`src/shared/labels.ts` — yagona yorliqlar fayli, kelajakda boshqa til qo‘shish uchun).

## Texnologiyalar
- **Backend:** Cloudflare Workers, Hono, zod, D1 (`migrations/0001_init.sql`)
- **Frontend:** React 18 + Vite (SPA, Workers Assets orqali xizmat qiladi)
- **Eksport:** PDF (pdf-lib, logotip, KPI, grafik, jadval, sahifa raqami), XLSX (o‘z yozuvchimiz: sarlavha, formatlar, filtr, jami, qo‘shimcha varaq), CSV (UTF‑8 BOM) — hammasi serverda, ruxsat tekshiruvi bilan.

## Lokal ishga tushirish
```bash
npm install
npm run db:migrate:local
ADMIN_PASSWORD='KuchliParol123' npm run create-admin -- admin "" Ism Familiya   # birinchi admin
npm run dev            # http://localhost:8787
```
`create-admin` argumentlari: `login parol [ism] [familiya] [--remote]`. Parol muhit o‘zgaruvchisidan ham olinadi; birinchi kirishda almashtirish majburiy (`KEEP_PASSWORD=1` bilan o‘chiriladi).

## Cloudflare’ga joylash
```bash
npx wrangler login
npx wrangler d1 create rar-med-school        # chiqqan database_id ni wrangler.jsonc ga yozing
npm run db:migrate:remote
ADMIN_PASSWORD='...' npm run create-admin -- admin "" Ism Familiya --remote
npm run deploy
```
- Cron: 00:05 (Toshkent) — oylik majburiyatlarni yaratish; 21:00 — davomat topshirilmagan darslar haqida bildirishnoma.
- **Eslatma:** PBKDF2 (100 000 iteratsiya) va PDF/XLSX eksportlari CPU talab qiladi; Workers **Paid** rejasi tavsiya etiladi.

## Click Business
Kalitlar kiritilmasa avtomatik to‘lov **o‘chiq** turadi (Admin → To‘lovlar → Click bo‘limida shu haqda yoziladi); Click orqali kelgan to‘lovni qo‘lda kiritish ishlayveradi. Ulash:
```bash
npx wrangler secret put CLICK_SERVICE_ID
npx wrangler secret put CLICK_MERCHANT_ID
npx wrangler secret put CLICK_MERCHANT_USER_ID
npx wrangler secret put CLICK_SECRET_KEY
```
Click kabinetida Prepare/Complete URL: `https://<domen>/api/click/callback`. Imzo (MD5) tekshiriladi, qayta chaqiruvlar idempotent (`external_id` UNIQUE). Kalitlar frontendga hech qachon chiqmaydi.

## Xavfsizlik modeli
- Parollar PBKDF2‑SHA256 bilan xeshlanadi; ochiq matn saqlanmaydi va loglanmaydi.
- Server sessiyalari (token xeshi bazada), `HttpOnly` + `SameSite=Strict` (+ `Secure` https da) cookie, CSRF token + Origin/Sec‑Fetch‑Site tekshiruvi, UA bog‘lash, 14 kun/3 kun (idle) muddat, “barcha qurilmalardan chiqish”.
- Brute‑force: login+IP bo‘yicha 5 va IP bo‘yicha 25 ta xato / 15 daqiqa → 429. Kirish tarixi saqlanadi.
- Vaqtinchalik parol bilan kirganda faqat parolni almashtirish mumkin.
- Barcha ruxsatlar **backendda**: o‘qituvchi faqat o‘z guruhlari/o‘quvchilarini ko‘radi (begona ID uchun 404), narx/holat/o‘qituvchilarni o‘zgartira olmaydi, to‘lovlarga tegolmaydi (faqat holat va qarzni ko‘radi).
- SQL — faqat parametrli so‘rovlar; React orqali XSS himoyasi + CSP; CSV formula‑injection himoyasi.
- Audit jurnali SQLite triggerlari bilan o‘zgartirib/o‘chirib bo‘lmaydigan qilingan; maxfiy kalitlar yozilmaydi.
- To‘lov, qaytarish, bekor qilish — alohida yozuvlar (hech narsa o‘chirilmaydi); `idempotency_key` takroriy bosishdan himoya qiladi.

## Hisob‑kitob qoidalari
- Pul butun so‘mda; sanalar `Asia/Tashkent`.
- Oylik majburiyat guruh narxi (yoki o‘quvchining individual narxi) bo‘yicha; narx **kuchga kirish oyi** bo‘yicha qo‘llanadi — eski oylar eski narxda qoladi.
- Qarz = majburiyatlar − tasdiqlangan to‘lovlar (qaytarilganlari ayirilgan). Taqsimot FIFO (eng eski oydan). Holat: to‘langan / chala / to‘lanmagan; muzlatilganda “muzlatilgan”.
- Sozlama: oy o‘rtasida qo‘shilganda `Oylik to‘liq` yoki `Kunlar bo‘yicha` hisob.
- Muzlatish (standart: hisoblanmaydi) muzlatilgan kunlar uchun majburiyatni kamaytiradi.
- Boshqa guruhga ko‘chirilganda ikkala guruh uchun o‘sha oyga majburiyat hosil bo‘lishi mumkin — kerak bo‘lsa individual narx/chegirma bilan tuzatiladi.
- Kelajakdagi narx modellari uchun `groups.price_model` ustuni tayyor. Telegram uchun `src/worker/notify.ts` dagi dispatcher ilgagi tayyor (hozircha faqat tizim ichidagi bildirishnomalar, polling).

## Ommaviy import (Excel / CSV)
Admin → **Import** bo‘limi: o‘qituvchilar, guruhlar, o‘quvchilar, to‘lovlar, xarajatlar. Har bir tur uchun saytdan **shablon (.xlsx)** yuklab olinadi (2-varaqda har ustun uchun yo‘riqnoma), to‘ldirilib qayta yuklanadi: **Tekshirish** (qator-qator xatolar) → **Import qilish** (bo‘laklab yoziladi, katta fayllar ham ishlaydi; xatolar hisoboti CSV sifatida yuklanadi). Tartib: o‘qituvchilar → guruhlar → o‘quvchilar → to‘lovlar. Qatorlar oddiy formalar ishlatadigan API orqali yoziladi — bir xil validatsiya, audit va bildirishnomalar. Takroriy yuklashdan himoya: to‘lovlar fayl xeshi bo‘yicha idempotent, boshqa turlarda mavjud yozuvlar aniqlanadi.

## Testlar
```bash
npm run typecheck
npm test          # 54 ta integratsion test: haqiqiy Worker + lokal D1 (28 majburiy senariy + xavfsizlik, Click, import, eksport)
npm run test:ui   # Chromium: admin (desktop) va o‘qituvchi (mobil 390px) oqimlari, skrinshotlar .tmp/shots/
```
`npm test` Worker ni yangi bazada ishga tushiradi: login/CSRF/brute‑force, fan avtomatik aniqlanishi, davomat (belgilanmagan holat, takroriy sessiya yo‘q), 500 000 majburiyat → 300 000 to‘lov → 200 000 qarz o‘qituvchiga ko‘rinishi → to‘liq to‘lov, ko‘chirish, muzlatish, individual narx, kassa, hisobotlar (PDF/XLSX/CSV), IDOR/rol tekshiruvlari, audit o‘zgarmasligi, Click imzo va idempotentlik, Excel import.

## Ma’lum cheklovlar
- Argon2id Workers’da amaliy emas → PBKDF2 (Web Crypto) ishlatilgan.
- Haqiqiy Cloudflare hisobiga joylash (deploy) bu muhitda bajarilmagan — kalitlar yo‘q; `wrangler deploy` sizda ishga tushiriladi.
- Click bilan jonli (haqiqiy kalitlar) sinov o‘tkazilmagan; imzo va oqim test kalitlari bilan tekshirilgan.

## Ilova sifatida o‘rnatish (PWA)

Sayt "Rar Med Boshqaruv" nomli ilova sifatida o‘rnatiladi (HTTPS orqali, masalan workers.dev):
- **Android / Desktop (Chrome, Edge):** "Ilovani o‘rnatish" tugmasi yoki manzil satridagi o‘rnatish belgisi.
- **iPhone / iPad:** Safari → Ulashish → "Ekranga qo‘shish".
- **Mac Safari:** Fayl → "Dockka qo‘shish".
Service worker `/api/*` so‘rovlarini hech qachon keshlamaydi.

## Qarz va ko‘p oylik to‘lov
- To‘lov oynasi qarzdor oylarni (eng eskisidan) ko‘rsatadi; summa kiritilganda **qaysi oylar yopilishi**, qaysi oy qisman to‘lanishi va qancha **oldindan** to‘lanishi oldindan ko‘rinadi. Tezkor tugmalar: eng eski oy, 2–6 oy, qarz + 1–3 oy oldindan.
- To‘lovlar har doim eng eski majburiyatdan boshlab (FIFO) yopiladi; ortig‘i keyingi oylar uchun oldindan hisoblanadi.
- Tizimdan oldingi yoki noto‘g‘ri hisoblangan qarzni o‘quvchi profilida **"Oldingi qarz / tuzatish"** orqali kiriting (`POST /api/payments/obligations`). Qo‘lda kiritilgan oy avtomatik qayta hisoblashda o‘zgarmaydi (migratsiya `0003`).
- To‘lovni **aniq bir (yoki bir nechta) oyga** yo‘naltirish mumkin: to‘lov oynasida oyni belgilang. Belgilanmasa — eng eski qarzdan boshlab yopiladi (migratsiya `0004`, `payments.period`).
