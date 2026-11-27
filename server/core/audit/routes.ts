import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'

const query = z.object({
  action: z.string().trim().regex(/^[a-z_.]{1,60}$/).optional(),
  actor: z.uuid().optional(),
  targetType: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  targetId: z.string().regex(/^[0-9a-f-]{1,64}$/).optional(),
  /** Entries older than this id: the next page. */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

/** Read-only view of the audit log, for admins. There is no route that changes it. */
export function auditRoutes(db: Db): Router {
  const router = Router()
  router.get('/', async (req, res) => {
    if (!actorOf(req).caps.auditRead) throw forbidden()
    const q = parse(query, req.query)
    const { rows } = await db.query<{ id: string }>(
      `SELECT a.id::text, a.occurred_at AS "occurredAt", a.action, a.target_type AS "targetType", a.target_id AS "targetId",
              a.changes, a.ip, a.actor_id AS "actorId", actor.name AS "actorName", actor.email AS "actorEmail"
         FROM audit_log a
         LEFT JOIN users actor ON actor.id = a.actor_id
        WHERE ($1::text IS NULL OR a.action LIKE $1 || '%')
          AND ($2::uuid IS NULL OR a.actor_id = $2)
          AND ($3::text IS NULL OR a.target_type = $3)
          AND ($4::text IS NULL OR a.target_id = $4)
          AND ($5::bigint IS NULL OR a.id < $5)
        ORDER BY a.id DESC
        LIMIT $6`,
      [q.action ?? null, q.actor ?? null, q.targetType ?? null, q.targetId ?? null, q.before ?? null, q.limit + 1],
    )
    const more = rows.length > q.limit
    const events = rows.slice(0, q.limit)
    res.json({ events, next: more ? Number(events.at(-1)!.id) : null })
  })
  return router
}
