import type { Queryable } from '../../db.ts'
import { HttpError } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { getAccount, requireEditableAccount } from '../accounts/service.ts'
import { audit } from '../audit/audit.ts'
import { conflict } from '../versioned.ts'

/** The territories and the regions inside them, for the pickers. Provisional until the company confirms its boundaries. */
export async function listTerritories(t: Queryable) {
  const { rows } = await t.query<{ tid: string; tname: string; tprov: boolean; rid: string | null; code: string | null; rname: string | null; rprov: boolean | null }>(
    `SELECT tr.id AS tid, tr.name AS tname, tr.provisional AS tprov, rg.id AS rid, rg.code, rg.name AS rname, rg.provisional AS rprov
       FROM territories tr LEFT JOIN regions rg ON rg.territory_id = tr.id AND rg.archived_at IS NULL
      ORDER BY tr.position, rg.code`,
  )
  const out: { id: string; name: string; provisional: boolean; regions: { id: string; code: string; name: string; provisional: boolean }[] }[] = []
  for (const r of rows) {
    let ter = out.find((x) => x.id === r.tid)
    if (!ter) out.push((ter = { id: r.tid, name: r.tname, provisional: r.tprov, regions: [] }))
    if (r.rid) ter.regions.push({ id: r.rid, code: r.code!, name: r.rname!, provisional: r.rprov ?? true })
  }
  return { territories: out }
}

/**
 * Sets the region of an account the actor may edit, or clears it back to Unassigned. The territory
 * follows from the region, so nothing is typed twice. Versioned and logged like any account edit.
 */
export async function setAccountRegion(t: Queryable, actor: Actor, accountId: string, version: number, regionId: string | null, ip?: string) {
  const account = await requireEditableAccount(t, actor, accountId)
  if (account.version !== version) throw conflict(account, 'account')
  if (regionId !== null) {
    const { rows } = await t.query('SELECT 1 FROM regions WHERE id = $1 AND archived_at IS NULL', [regionId])
    if (!rows[0]) throw new HttpError(400, 'Check the highlighted fields.', { fields: { regionId: 'Pick a region from the list.' } })
  }
  const { rows: old } = await t.query<{ region_id: string | null }>('SELECT region_id FROM accounts WHERE id = $1 FOR UPDATE', [accountId])
  const { rows } = await t.query('UPDATE accounts SET region_id = $1, version = version + 1, updated_at = now() WHERE id = $2 AND version = $3 RETURNING id', [regionId, accountId, version])
  if (!rows[0]) throw conflict(await getAccount(t, actor, accountId), 'account')
  await audit(t, { action: 'account.region_set', actorId: actor.userId, targetType: 'account', targetId: accountId, changes: { regionId: [old[0]?.region_id ?? null, regionId] }, ip })
  return getAccount(t, actor, accountId)
}
