import type { Context } from 'hono'
import type { AppEnv } from './env'

export interface AuditInput {
  action: string
  entity?: string
  entityId?: number | string | null
  details?: Record<string, unknown>
}

const SENSITIVE = /password|token|secret|hash/i
function scrub(o: unknown): unknown {
  if (Array.isArray(o)) return o.map(scrub)
  if (o && typeof o === 'object') {
    return Object.fromEntries(Object.entries(o as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE.test(k) ? '[yashirildi]' : scrub(v)]))
  }
  return o
}

export function auditStmt(db: D1Database, c: Context<AppEnv> | null, a: AuditInput, actor?: { id: number | null; login: string | null }) {
  const user = c ? c.get('user') : null
  return db.prepare(
    `INSERT INTO audit_logs (user_id, actor_login, action, entity, entity_id, details, ip, user_agent) VALUES (?,?,?,?,?,?,?,?)`
  ).bind(
    actor ? actor.id : user?.id ?? null,
    actor ? actor.login : user?.login ?? null,
    a.action, a.entity ?? null, a.entityId == null ? null : String(a.entityId),
    a.details ? JSON.stringify(scrub(a.details)) : null,
    c ? c.get('ip') : null, c ? (c.get('ua') || '').slice(0, 200) : null
  )
}
export async function audit(db: D1Database, c: Context<AppEnv> | null, a: AuditInput, actor?: { id: number | null; login: string | null }) {
  await auditStmt(db, c, a, actor).run()
}
