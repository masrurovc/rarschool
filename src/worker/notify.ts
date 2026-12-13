import { all, run, inList } from './util'

export interface Notif {
  type: string
  title: string
  body?: string | null
  link?: string | null
  dedupeKey?: string | null
}

/** Kelajakda Telegram va boshqa kanallar shu yerga ulanadi (channel_sent_at ustuni tayyor). */
export type Dispatcher = (userIds: number[], n: Notif) => Promise<void>
const dispatchers: Dispatcher[] = []
export const registerDispatcher = (d: Dispatcher) => { dispatchers.push(d) }

export function notifyStmts(db: D1Database, userIds: number[], n: Notif): D1PreparedStatement[] {
  return userIds.map(uid => db.prepare(
    `INSERT OR IGNORE INTO notifications (user_id, type, title, body, link, dedupe_key) VALUES (?,?,?,?,?,?)`
  ).bind(uid, n.type, n.title, n.body ?? null, n.link ?? null, n.dedupeKey ?? null))
}

export async function notifyUsers(db: D1Database, userIds: number[], n: Notif) {
  const ids = [...new Set(userIds)]
  if (!ids.length) return
  await db.batch(notifyStmts(db, ids, n))
  for (const d of dispatchers) { try { await d(ids, n) } catch { /* kanal xatosi asosiy jarayonni to‘xtatmasin */ } }
}

export async function adminIds(db: D1Database): Promise<number[]> {
  return (await all<{ id: number }>(db, `SELECT id FROM users WHERE role='ADMIN' AND is_active=1`)).map(r => r.id)
}
export async function notifyAdmins(db: D1Database, n: Notif, exceptUserId?: number) {
  const ids = (await adminIds(db)).filter(i => i !== exceptUserId)
  await notifyUsers(db, ids, n)
}
export async function groupTeacherIds(db: D1Database, groupId: number): Promise<number[]> {
  return (await all<{ teacher_id: number }>(db, `SELECT teacher_id FROM group_teachers WHERE group_id=?`, groupId)).map(r => r.teacher_id)
}
export async function notifyGroupTeachers(db: D1Database, groupId: number, n: Notif, exceptUserId?: number) {
  await notifyUsers(db, (await groupTeacherIds(db, groupId)).filter(i => i !== exceptUserId), n)
}
export { inList, run }
