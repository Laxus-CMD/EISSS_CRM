import type { Queryable } from '../../db.ts'

/**
 * A system entry in a pursuit's thread: a fact the CRM itself recorded (a conversion, a record
 * link). Written by the service in the same transaction as the change it describes, never by a
 * person's message, and never edited afterwards (the thread is append-only).
 */
export async function addSystemEntry(t: Queryable, dealId: string, actorId: string, body: string): Promise<void> {
  await t.query(`INSERT INTO pursuit_thread (deal_id, kind, body, actor_id) VALUES ($1, 'system', $2, $3)`, [dealId, body, actorId])
}
