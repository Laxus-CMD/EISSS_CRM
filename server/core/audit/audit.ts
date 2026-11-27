import type { Queryable } from '../../db.ts'

/**
 * The append-only audit log. Every service writes its entry with the same transaction object it
 * used for the change, so both commit or neither does. The table refuses UPDATE and DELETE.
 */

export interface AuditEntry {
  action: `${string}.${string}`
  actorId: string | null
  targetType?: string
  targetId?: string
  /** Field name to [before, after]. Only fields that are safe to keep. */
  changes?: Record<string, unknown>
  ip?: string
}

/** Never logged, whatever a caller passes. A key that looks like one of these is a bug. */
const SECRET_KEY = /pass(word)?|token|secret|hash|cookie|session|credential/i

export function assertSafe(value: unknown, path = 'changes'): void {
  if (value === null || typeof value !== 'object') return
  for (const [key, v] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) throw new Error(`Refusing to write ${path}.${key} to the audit log.`)
    assertSafe(v, `${path}.${key}`)
  }
}

export async function audit(t: Queryable, e: AuditEntry): Promise<void> {
  assertSafe(e.changes)
  await t.query(
    'INSERT INTO audit_log (action, actor_id, target_type, target_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [e.action, e.actorId, e.targetType ?? null, e.targetId ?? null, JSON.stringify(e.changes ?? {}), e.ip ?? null],
  )
}

/** The fields that differ between two versions of a record, as { field: [before, after] }. */
export function diff<T extends object>(before: T, after: Partial<T>, fields: readonly (keyof T)[]): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {}
  for (const f of fields) {
    if (!(f in after)) continue
    const a = before[f] ?? null
    const b = after[f] ?? null
    if (JSON.stringify(a) !== JSON.stringify(b)) out[f as string] = [a, b]
  }
  return out
}
