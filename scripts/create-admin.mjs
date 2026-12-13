#!/usr/bin/env node
// Birinchi ADMIN akkauntini yaratadi (ochiq ro‘yxatdan o‘tish yo‘q).
// Foydalanish:
//   npm run create-admin -- <login> <parol> [Ism] [Familiya] [--remote]
//   (parol berilmasa ADMIN_PASSWORD muhit o‘zgaruvchisi o‘qiladi — shell tarixida qolmaydi)
// KEEP_PASSWORD=1 bo‘lsa birinchi kirishda parol almashtirish talab qilinmaydi (faqat lokal test uchun).
import { pbkdf2Sync, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const args = process.argv.slice(2).filter(a => !a.startsWith('--'))
const remote = process.argv.includes('--remote')
const [login, passArg, first = 'Admin', last = 'Rar'] = args
const password = passArg || process.env.ADMIN_PASSWORD
if (!login || !password) { console.error('Foydalanish: npm run create-admin -- <login> <parol> [Ism] [Familiya] [--remote]'); process.exit(1) }
if (!/^[a-z0-9._-]{3,32}$/i.test(login)) { console.error('Login: lotin harflari, raqam, . _ - (3–32 belgi)'); process.exit(1) }
if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) { console.error('Parol kamida 8 belgi, harf va raqamdan iborat bo‘lsin'); process.exit(1) }

const salt = randomBytes(16)
const hash = pbkdf2Sync(password, salt, 100000, 32, 'sha256')
const stored = `pbkdf2$sha256$100000$${salt.toString('base64')}$${hash.toString('base64')}`
const q = (s) => `'${String(s).replace(/'/g, "''")}'`
const sql = `INSERT INTO users (login, password_hash, role, first_name, last_name, is_active, must_change_password) VALUES (${q(login.toLowerCase())}, ${q(stored)}, 'ADMIN', ${q(first)}, ${q(last)}, 1, ${process.env.KEEP_PASSWORD ? 0 : 1});`
const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', remote ? '--remote' : '--local', '--command', sql], { stdio: 'inherit' })
if (r.status !== 0) process.exit(r.status ?? 1)
console.log(`\n✔ ADMIN "${login.toLowerCase()}" yaratildi.${process.env.KEEP_PASSWORD ? '' : ' Birinchi kirishda parolni almashtirish talab qilinadi.'}`)
