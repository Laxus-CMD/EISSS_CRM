import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { audit } from '../audit/audit.ts'
import { conflict } from '../versioned.ts'

/**
 * Deal stages are data, not code. Open stages can be added, renamed, reordered and archived.
 * The Won and Lost outcomes can be renamed and never go away.
 */

export type StageKind = 'open' | 'won' | 'lost'

export interface StageRecord {
  id: string
  name: string
  kind: StageKind
  position: number
  version: number
  archivedAt: string | null
  openDeals: number
}

export async function listStages(t: Queryable, includeArchived = false): Promise<StageRecord[]> {
  const { rows } = await t.query<{ id: string; name: string; kind: StageKind; position: number; version: number; archived_at: Date | null; open_deals: number }>(
    `SELECT s.id, s.name, s.kind, s.position, s.version, s.archived_at,
            (SELECT count(*)::int FROM deals d WHERE d.stage_id = s.id AND d.archived_at IS NULL) AS open_deals
       FROM deal_stages s
      WHERE $1 OR s.archived_at IS NULL
      ORDER BY s.archived_at IS NOT NULL, s.position, lower(s.name)`,
    [includeArchived],
  )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    position: r.position,
    version: r.version,
    archivedAt: r.archived_at ? new Date(r.archived_at).toISOString() : null,
    openDeals: r.open_deals,
  }))
}

export async function getStage(t: Queryable, id: string): Promise<StageRecord> {
  const s = (await listStages(t, true)).find((x) => x.id === id)
  if (!s) throw notFound('stage')
  return s
}

const need = (actor: Actor) => {
  if (!actor.caps.stagesManage) throw forbidden()
}

const uniqueName = (err: unknown) =>
  (err as { code?: string }).code === '23505' ? new HttpError(409, 'Another stage already has this name.', { fields: { name: 'Already in use.' } }) : err

export async function createStage(t: Queryable, actor: Actor, name: string, ip?: string) {
  need(actor)
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO deal_stages (name, kind, position)
       VALUES ($1, 'open', (SELECT coalesce(max(position), 0) + 1 FROM deal_stages WHERE kind = 'open')) RETURNING id`,
      [name],
    )
    id = rows[0]!.id
  } catch (err) {
    throw uniqueName(err)
  }
  await audit(t, { action: 'stage.created', actorId: actor.userId, targetType: 'deal_stage', targetId: id, changes: { name: [null, name] }, ip })
  return getStage(t, id)
}

export async function updateStage(t: Queryable, actor: Actor, id: string, version: number, patch: { name?: string; position?: number }, ip?: string) {
  need(actor)
  const before = await getStage(t, id)
  if (patch.position !== undefined && before.kind !== 'open') throw new HttpError(400, 'Won and Lost always come last.')
  let rows
  try {
    rows = (
      await t.query(
        `UPDATE deal_stages SET name = coalesce($3, name), position = coalesce($4, position), version = version + 1, updated_at = now()
          WHERE id = $1 AND version = $2 RETURNING id`,
        [id, version, patch.name ?? null, patch.position ?? null],
      )
    ).rows
  } catch (err) {
    throw uniqueName(err)
  }
  if (!rows[0]) throw conflict(await getStage(t, id), 'stage')
  const changes: Record<string, unknown> = {}
  if (patch.name !== undefined && patch.name !== before.name) changes.name = [before.name, patch.name]
  if (patch.position !== undefined && patch.position !== before.position) changes.position = [before.position, patch.position]
  await audit(t, { action: 'stage.updated', actorId: actor.userId, targetType: 'deal_stage', targetId: id, changes, ip })
  return getStage(t, id)
}

/** An open stage with deals in it cannot be archived: they would have nowhere to show. */
export async function setStageArchived(t: Queryable, actor: Actor, id: string, version: number, archived: boolean, ip?: string) {
  need(actor)
  const before = await getStage(t, id)
  if (before.kind !== 'open') throw new HttpError(400, 'Won and Lost cannot be archived. Rename them instead.')
  if (archived && before.openDeals > 0) throw new HttpError(400, `Move the ${before.openDeals} deals in this stage first.`)
  let rows
  try {
    rows = (
      await t.query(
        `UPDATE deal_stages SET archived_at = ${archived ? 'now()' : 'NULL'}, version = version + 1, updated_at = now()
          WHERE id = $1 AND version = $2 RETURNING id`,
        [id, version],
      )
    ).rows
  } catch (err) {
    throw uniqueName(err)
  }
  if (!rows[0]) throw conflict(await getStage(t, id), 'stage')
  if (archived) {
    const { rows: left } = await t.query<{ n: number }>("SELECT count(*)::int AS n FROM deal_stages WHERE kind = 'open' AND archived_at IS NULL")
    if (left[0]!.n === 0) throw new HttpError(400, 'Keep at least one open stage.')
  }
  await audit(t, { action: archived ? 'stage.archived' : 'stage.restored', actorId: actor.userId, targetType: 'deal_stage', targetId: id, ip })
  return getStage(t, id)
}
