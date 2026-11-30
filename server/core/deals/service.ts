import { unlinkMovedActivities } from '../activities/service.ts'
import { accountsEditable, accountsVisible, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { assertOwnerAllowed, requireEditableAccount } from '../accounts/service.ts'
import { audit } from '../audit/audit.ts'
import { conflict, setClause } from '../versioned.ts'
import { assertMoveAllowed } from './moves.ts'
import type { StageKind } from './stages.ts'

/**
 * Deals sit on an account and follow its row rules, like contacts. Amounts are whole centavos in
 * PHP. A deal with no amount keeps NULL, and every total says how many deals it covers.
 */

export interface DealRecord {
  id: string
  account: { id: string; name: string }
  name: string
  owner: { id: string; name: string; isActive: boolean }
  stage: { id: string; name: string; kind: StageKind }
  amountMinor: number | null
  /** High, medium or low. Null is unclassified, which is not the same as low. */
  winnability: 'high' | 'medium' | 'low' | null
  currency: 'PHP'
  expectedCloseOn: string | null
  closedAt: string | null
  lostReason: string | null
  sourceLeadId: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

interface Row {
  id: string
  account_id: string
  account_name: string
  name: string
  owner_id: string
  owner_name: string
  owner_active: boolean
  stage_id: string
  stage_name: string
  stage_kind: StageKind
  amount_minor: string | null
  winnability: 'high' | 'medium' | 'low' | null
  expected_close_on: string | null
  closed_at: Date | null
  lost_reason: string | null
  source_lead_id: string | null
  is_sample: boolean
  version: number
  archived_at: Date | null
  created_at: Date
  updated_at: Date
  can_edit: boolean
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

/** bigint comes back as text. Centavos stay well inside the safe integer range (see MAX_MINOR). */
export const minorFromDb = (v: string | number | null): number | null => (v === null ? null : Number(v))

const toRecord = (r: Row): DealRecord => ({
  id: r.id,
  account: { id: r.account_id, name: r.account_name },
  name: r.name,
  owner: { id: r.owner_id, name: r.owner_name, isActive: r.owner_active },
  stage: { id: r.stage_id, name: r.stage_name, kind: r.stage_kind },
  amountMinor: minorFromDb(r.amount_minor),
  winnability: r.winnability,
  currency: 'PHP',
  expectedCloseOn: r.expected_close_on,
  closedAt: iso(r.closed_at),
  lostReason: r.lost_reason,
  sourceLeadId: r.source_lead_id,
  isSample: r.is_sample,
  version: r.version,
  archivedAt: iso(r.archived_at),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
  canEdit: r.can_edit,
})

const select = (actor: Actor, p: Params) => `
  SELECT d.id, d.account_id, a.name AS account_name, d.name, d.owner_id, o.name AS owner_name, o.is_active AS owner_active,
         d.stage_id, s.name AS stage_name, s.kind AS stage_kind, d.amount_minor::text AS amount_minor, d.winnability,
         to_char(d.expected_close_on, 'YYYY-MM-DD') AS expected_close_on, d.closed_at, d.lost_reason, d.source_lead_id,
         d.is_sample, d.version, d.archived_at, d.created_at, d.updated_at,
         (${accountsEditable(actor, p)}) AS can_edit
    FROM deals d
    JOIN accounts a ON a.id = d.account_id
    JOIN users o ON o.id = d.owner_id
    JOIN deal_stages s ON s.id = d.stage_id`

export interface DealFilter {
  pattern: string | null
  accountId?: string
  stageId?: string
  kind?: StageKind
  archived: boolean
  limit: number
  offset: number
}

/** The WHERE clause of a deal list. Also behind every deal count and total, so they agree. */
export function dealWhere(actor: Actor, p: Params, f: Omit<DealFilter, 'limit' | 'offset'>): string {
  return [
    accountsVisible(actor, p),
    f.archived ? 'd.archived_at IS NOT NULL' : 'd.archived_at IS NULL',
    ...(f.accountId ? [`d.account_id = ${p.add(f.accountId)}`] : f.archived ? [] : ['a.archived_at IS NULL']),
    ...(f.stageId ? [`d.stage_id = ${p.add(f.stageId)}`] : []),
    ...(f.kind ? [`s.kind = ${p.add(f.kind)}`] : []),
    ...(f.pattern ? [`(d.name ILIKE ${p.add(f.pattern)} OR a.name ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

const FROM = 'FROM deals d JOIN accounts a ON a.id = d.account_id JOIN deal_stages s ON s.id = d.stage_id'

export async function listDeals(t: Queryable, actor: Actor, f: DealFilter) {
  const p = new Params()
  const s = select(actor, p)
  const where = dealWhere(actor, p, f)
  const { rows } = await t.query<Row>(
    `${s} WHERE ${where} ORDER BY s.position, d.expected_close_on NULLS LAST, lower(d.name), d.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`,
    p.values,
  )
  const c = new Params()
  const { rows: groups } = await t.query<{ kind: StageKind; deals: number; total: string; with_amount: number }>(
    `SELECT s.kind, count(*)::int AS deals, coalesce(sum(d.amount_minor), 0)::text AS total,
            count(d.amount_minor)::int AS with_amount
       ${FROM} WHERE ${dealWhere(actor, c, f)} GROUP BY s.kind`,
    c.values,
  )
  const totals = Object.fromEntries(groups.map((r) => [r.kind, { deals: r.deals, totalMinor: Number(r.total), withAmount: r.with_amount }]))
  return { deals: rows.map(toRecord), total: groups.reduce((n, r) => n + r.deals, 0), totals }
}

export async function getDeal(t: Queryable, actor: Actor, id: string): Promise<DealRecord> {
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${select(actor, p)} WHERE d.id = $1 AND ${accountsVisible(actor, p)}`, p.values)
  if (!rows[0]) throw notFound('deal')
  return toRecord(rows[0])
}

/**
 * For accounting: a deal the actor can see that belongs to the given account and is open.
 * Another account's deal answers 404 like a missing one.
 */
export async function requireDealOfAccount(t: Queryable, actor: Actor, dealId: string, accountId: string): Promise<DealRecord> {
  const deal = await getDeal(t, actor, dealId)
  if (deal.account.id !== accountId) throw notFound('deal')
  if (deal.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { dealId: 'This deal is archived.' } })
  return deal
}

/**
 * For accounting: deal names in one query, under the same account row rules as getDeal. A deal
 * the actor may not see is missing from the answer.
 */
export async function dealNames(t: Queryable, actor: Actor, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const p = new Params([[...new Set(ids)]])
  const { rows } = await t.query<{ id: string; name: string }>(
    `SELECT d.id, d.name FROM deals d JOIN accounts a ON a.id = d.account_id
      WHERE d.id = ANY($1::uuid[]) AND ${accountsVisible(actor, p)}`, p.values)
  return new Map(rows.map((r) => [r.id, r.name]))
}

async function stageKind(t: Queryable, stageId: string): Promise<StageKind> {
  // Hold the destination active through the deal write.
  const { rows } = await t.query<{ kind: StageKind }>('SELECT kind FROM deal_stages WHERE id = $1 AND archived_at IS NULL FOR SHARE', [stageId])
  if (!rows[0]) throw new HttpError(400, 'The deal stage is unavailable.', { fields: { stageId: 'Pick an active stage or restore the archived stage first.' } })
  return rows[0].kind
}

export interface DealInput {
  accountId: string
  name: string
  ownerId?: string
  stageId: string
  amountMinor: number | null
  expectedCloseOn: string | null
  lostReason: string | null
  winnability?: 'high' | 'medium' | 'low' | null
  sourceLeadId?: string | null
}

export async function createDeal(t: Queryable, actor: Actor, input: DealInput, ip?: string): Promise<DealRecord> {
  const account = await requireEditableAccount(t, actor, input.accountId)
  if (account.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { accountId: 'That account is archived. Restore it first.' } })
  const ownerId = input.ownerId ?? actor.userId
  await assertOwnerAllowed(t, actor, ownerId, actor.caps.accountsWrite)
  const kind = await stageKind(t, input.stageId)
  // A new pursuit meets the same entry rules as a move into that stage.
  await assertMoveAllowed(t, null, input.stageId)
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO deals (account_id, name, owner_id, stage_id, amount_minor, expected_close_on, closed_at, lost_reason, source_lead_id, created_by, winnability)
     VALUES ($1, $2, $3, $4, $5, $6, ${kind === 'open' ? 'NULL' : 'now()'}, $7, $8, $9, $10) RETURNING id`,
    [input.accountId, input.name, ownerId, input.stageId, input.amountMinor, input.expectedCloseOn, kind === 'lost' ? input.lostReason : null, input.sourceLeadId ?? null, actor.userId, input.winnability ?? null],
  )
  const id = rows[0]!.id
  await audit(t, {
    action: 'deal.created',
    actorId: actor.userId,
    targetType: 'deal',
    targetId: id,
    changes: { accountId: [null, input.accountId], stageId: [null, input.stageId], amountMinor: [null, input.amountMinor], ownerId: [null, ownerId], winnability: [null, input.winnability ?? null] },
    ip,
  })
  return getDeal(t, actor, id)
}

const COLUMNS = {
  accountId: 'account_id',
  name: 'name',
  ownerId: 'owner_id',
  stageId: 'stage_id',
  amountMinor: 'amount_minor',
  expectedCloseOn: 'expected_close_on',
  lostReason: 'lost_reason',
  winnability: 'winnability',
}

export async function updateDeal(t: Queryable, actor: Actor, id: string, version: number, patch: Partial<DealInput>, ip?: string) {
  const before = await getDeal(t, actor, id)
  if (!before.canEdit) throw forbidden()
  if (patch.accountId && patch.accountId !== before.account.id) {
    const target = await requireEditableAccount(t, actor, patch.accountId)
    if (target.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { accountId: 'That account is archived.' } })
  }
  if (patch.ownerId && patch.ownerId !== before.owner.id) await assertOwnerAllowed(t, actor, patch.ownerId, actor.caps.accountsWrite)
  const kind = patch.stageId ? await stageKind(t, patch.stageId) : before.stage.kind
  const closing = patch.stageId !== undefined && patch.stageId !== before.stage.id
  if (closing) await assertMoveAllowed(t, before, patch.stageId!)
  const extra = closing ? (kind === 'open' ? ', closed_at = NULL' : ', closed_at = now()') : ''
  const fields = { ...patch }
  delete fields.sourceLeadId
  // A lost reason only belongs on a lost deal.
  if (kind !== 'lost') {
    delete fields.lostReason
    if (closing && before.lostReason !== null) fields.lostReason = null
  }
  const { sql, params } = setClause(fields, COLUMNS)
  // The database logs a stage change in the pursuit thread itself, and needs to know who made it.
  // The setting lasts for this transaction only.
  await t.query(`SELECT set_config('app.actor_id', $1, true)`, [actor.userId])
  const { rows } = await t.query(`UPDATE deals SET ${sql}${extra} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])
  if (!rows[0]) throw conflict(await getDeal(t, actor, id), 'deal')
  if (patch.accountId && patch.accountId !== before.account.id) {
    await unlinkMovedActivities(t, actor.userId, 'deal', id, patch.accountId, ip)
  }
  const changes: Record<string, unknown> = {}
  const old: Record<string, unknown> = {
    accountId: before.account.id,
    name: before.name,
    ownerId: before.owner.id,
    stageId: before.stage.id,
    amountMinor: before.amountMinor,
    expectedCloseOn: before.expectedCloseOn,
    lostReason: before.lostReason,
    winnability: before.winnability,
  }
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && (v ?? null) !== (old[k] ?? null)) changes[k] = [old[k] ?? null, v ?? null]
  const action = closing && Object.keys(changes).every((k) => k === 'stageId' || k === 'lostReason') ? (kind === 'won' ? 'deal.won' : kind === 'lost' ? 'deal.lost' : 'deal.moved') : 'deal.updated'
  await audit(t, { action, actorId: actor.userId, targetType: 'deal', targetId: id, changes, ip })
  return getDeal(t, actor, id)
}

export async function setDealArchived(t: Queryable, actor: Actor, id: string, version: number, archived: boolean, ip?: string) {
  const before = await getDeal(t, actor, id)
  if (!before.canEdit) throw forbidden()
  if (Boolean(before.archivedAt) === archived) {
    if (before.version !== version) throw conflict(before, 'deal')
    return before
  }
  if (!archived) await stageKind(t, before.stage.id)
  const { rows } = await t.query(
    `UPDATE deals SET archived_at = ${archived ? 'now()' : 'NULL'}, archived_by = ${archived ? '$3' : 'NULL'}, version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 RETURNING id`,
    archived ? [id, version, actor.userId] : [id, version],
  )
  if (!rows[0]) throw conflict(await getDeal(t, actor, id), 'deal')
  await audit(t, { action: archived ? 'deal.archived' : 'deal.restored', actorId: actor.userId, targetType: 'deal', targetId: id, ip })
  return getDeal(t, actor, id)
}

// KPIs. Each is defined once, here, and every screen asks for it from here.

export interface AmountTotal {
  /** Deals counted. */
  deals: number
  /** Sum of the amounts that exist, in centavos. */
  totalMinor: number
  /** How many of those deals had an amount. The rest are not in the total. */
  withAmount: number
}

/** Open deals per open stage, inside the person's scope. */
export async function pipelineByStage(t: Queryable, actor: Actor, includeClosed = false) {
  const p = new Params()
  const where = dealWhere(actor, p, { pattern: null, archived: false })
  const { rows } = await t.query<{ stage_id: string; name: string; kind: StageKind; deals: number; total: string; with_amount: number }>(
    `SELECT s.id AS stage_id, s.name, s.kind,
            count(d.id)::int AS deals,
            coalesce(sum(d.amount_minor), 0)::text AS total,
            count(d.amount_minor)::int AS with_amount
       FROM deal_stages s
       LEFT JOIN (SELECT d.* ${FROM} WHERE ${where}) d ON d.stage_id = s.id
      WHERE s.archived_at IS NULL AND (${p.add(includeClosed)} OR s.kind = 'open')
      GROUP BY s.id, s.name, s.kind, s.position
      ORDER BY s.position`,
    p.values,
  )
  return rows.map((r) => ({ stageId: r.stage_id, name: r.name, kind: r.kind, deals: r.deals, totalMinor: Number(r.total), withAmount: r.with_amount }))
}

/**
 * "Won": deals in the Won stage, closed since the start of this calendar month in the company time
 * zone. Not invoiced and not collected: those are Phase 3 and always carry their own labels.
 */
export async function wonThisMonth(t: Queryable, actor: Actor, now: Date, timeZone: string): Promise<AmountTotal & { since: string }> {
  const p = new Params()
  const where = dealWhere(actor, p, { pattern: null, archived: false, kind: 'won' })
  const nowP = p.add(now.toISOString())
  const tzP = p.add(timeZone)
  const { rows } = await t.query<{ deals: number; total: string; with_amount: number; since: Date }>(
    `WITH m AS (SELECT (date_trunc('month', ${nowP}::timestamptz AT TIME ZONE ${tzP}::text) AT TIME ZONE ${tzP}::text) AS since)
     SELECT count(*)::int AS deals, coalesce(sum(d.amount_minor), 0)::text AS total, count(d.amount_minor)::int AS with_amount, (SELECT since FROM m) AS since
       ${FROM} WHERE ${where} AND d.closed_at >= (SELECT since FROM m)`,
    p.values,
  )
  const r = rows[0]!
  return { deals: r.deals, totalMinor: Number(r.total), withAmount: r.with_amount, since: new Date(r.since).toISOString() }
}
