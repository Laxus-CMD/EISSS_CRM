import { accountsEditable, accountsVisible, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { audit } from '../audit/audit.ts'
import { getDeal, type DealRecord } from '../deals/service.ts'
import { parseProfitability, parseTier, rateMargin, rateTier, type ProfitabilityRule, type Rating, type TierRule } from '../../../shared/pursuitRatings.ts'

/**
 * Sales pursuits are deals. This module is the working view over them: filters, board totals, line
 * items and the thread. Every query starts from the account row rules (accountsVisible), exactly as
 * deals do, so no pursuit, count or total crosses what the person may read.
 */

export type DateBasis = 'created' | 'expected_close' | 'customer_po'
export type SortKey = 'newest' | 'oldest' | 'amount' | 'name' | 'customer' | 'stage' | 'follow_up'
export type GroupKey = 'territory_region_customer' | 'territory' | 'region' | 'customer' | 'stage' | 'none'
export const DISCIPLINES = ['automation', 'electrical', 'mechanical', 'asset_optimization'] as const

export interface PursuitFilter {
  pattern: string | null
  /** TL1 to TL3, or 'unassigned' for accounts with no region. */
  territory: string[]
  /** Region ids, or 'unassigned'. */
  region: string[]
  account: string[]
  stage: string[]
  winnability: string[]
  profitability: string[]
  tier: string[]
  /** The four disciplines, or 'unclassified'. */
  discipline: string[]
  year?: number
  month?: number
  basis: DateBasis
  timeZone: string
}

export interface Rules {
  profitability: ProfitabilityRule | null
  tier: TierRule | null
}

/** The configured rating rules. With none configured, every rating is unclassified. */
export async function loadRules(t: Queryable): Promise<Rules> {
  const { rows } = await t.query<{ key: string; value: unknown }>('SELECT key, value FROM classification_config')
  const by = new Map(rows.map((r) => [r.key, r.value]))
  return { profitability: parseProfitability(by.get('profitability')), tier: parseTier(by.get('customer_tier')) }
}

const MARGIN = (rule: ProfitabilityRule | null, p: Params) =>
  rule
    ? `CASE WHEN pl.expected_margin_bp IS NULL THEN 'unclassified' WHEN pl.expected_margin_bp >= ${p.add(rule.highMinBp)} THEN 'high' WHEN pl.expected_margin_bp >= ${p.add(rule.mediumMinBp)} THEN 'medium' ELSE 'low' END`
    : `'unclassified'`

const TIER = (rule: TierRule | null, p: Params) =>
  rule
    ? `CASE WHEN d.amount_minor IS NULL THEN 'unclassified' WHEN d.amount_minor >= ${p.add(rule.highMinMinor)} THEN 'high' WHEN d.amount_minor >= ${p.add(rule.mediumMinMinor)} THEN 'medium' ELSE 'low' END`
    : `'unclassified'`

const PO_DATE = `(SELECT max(c.customer_po_date) FROM sales_orders so JOIN sales_order_customer_pos c ON c.order_id = so.id WHERE so.deal_id = d.id AND so.status <> 'cancelled')`

const FROM = `FROM deals d
  JOIN accounts a ON a.id = d.account_id
  JOIN users o ON o.id = d.owner_id
  JOIN deal_stages s ON s.id = d.stage_id
  LEFT JOIN regions rg ON rg.id = a.region_id
  LEFT JOIN territories tr ON tr.id = rg.territory_id`

/**
 * The WHERE of every pursuit query: rows, board totals and counts all use it, so they agree.
 * `withStage` is off for the board totals, which show every stage under the other filters.
 */
export function pursuitWhere(actor: Actor, p: Params, f: PursuitFilter, rules: Rules, withStage: boolean): string {
  const w: string[] = [accountsVisible(actor, p), 'd.archived_at IS NULL', 'a.archived_at IS NULL']
  if (f.pattern) w.push(`(d.name ILIKE ${p.add(f.pattern)} OR a.name ILIKE ${p.add(f.pattern)})`)
  if (f.territory.length) w.push(`coalesce(rg.territory_id, 'unassigned') = ANY(${p.add(f.territory)}::text[])`)
  if (f.region.length) w.push(`coalesce(a.region_id::text, 'unassigned') = ANY(${p.add(f.region)}::text[])`)
  if (f.account.length) w.push(`d.account_id = ANY(${p.add(f.account)}::uuid[])`)
  if (withStage && f.stage.length) w.push(`d.stage_id = ANY(${p.add(f.stage)}::uuid[])`)
  if (f.winnability.length) w.push(`coalesce(d.winnability, 'unclassified') = ANY(${p.add(f.winnability)}::text[])`)
  if (f.tier.length) w.push(`${TIER(rules.tier, p)} = ANY(${p.add(f.tier)}::text[])`)

  if (f.year !== undefined) {
    if (f.basis === 'customer_po') {
      w.push(
        `EXISTS (SELECT 1 FROM sales_orders so JOIN sales_order_customer_pos c ON c.order_id = so.id
                  WHERE so.deal_id = d.id AND so.status <> 'cancelled'
                    AND EXTRACT(YEAR FROM c.customer_po_date) = ${p.add(f.year)}${f.month !== undefined ? ` AND EXTRACT(MONTH FROM c.customer_po_date) = ${p.add(f.month)}` : ''})`,
      )
    } else {
      const day = f.basis === 'created' ? `(d.created_at AT TIME ZONE ${p.add(f.timeZone)})::date` : 'd.expected_close_on'
      w.push(`EXTRACT(YEAR FROM ${day}) = ${p.add(f.year)}`)
      if (f.month !== undefined) w.push(`EXTRACT(MONTH FROM ${day}) = ${p.add(f.month)}`)
    }
  }

  // Line filters are tested together on the SAME line, in one EXISTS, so a pursuit appears once
  // however many lines match. A pursuit with no lines is unclassified on both counts.
  const lineConds: string[] = []
  if (f.discipline.length) lineConds.push(`coalesce(pl.discipline, 'unclassified') = ANY(${p.add(f.discipline)}::text[])`)
  if (f.profitability.length) lineConds.push(`${MARGIN(rules.profitability, p)} = ANY(${p.add(f.profitability)}::text[])`)
  if (lineConds.length) {
    const noLinesMatch = (!f.discipline.length || f.discipline.includes('unclassified')) && (!f.profitability.length || f.profitability.includes('unclassified'))
    w.push(
      `(EXISTS (SELECT 1 FROM pursuit_lines pl WHERE pl.deal_id = d.id AND ${lineConds.join(' AND ')})` +
        (noLinesMatch ? ` OR NOT EXISTS (SELECT 1 FROM pursuit_lines pl0 WHERE pl0.deal_id = d.id)` : '') +
        ')',
    )
  }
  return w.join(' AND ')
}

const DATE_EXPR: Record<DateBasis, string> = { created: 'd.created_at', expected_close: 'd.expected_close_on', customer_po: PO_DATE }
const GROUP_ORDER: Record<GroupKey, string[]> = {
  territory_region_customer: ['(rg.territory_id IS NULL)', 'rg.territory_id', '(a.region_id IS NULL)', 'rg.name', 'lower(a.name)'],
  territory: ['(rg.territory_id IS NULL)', 'rg.territory_id'],
  region: ['(a.region_id IS NULL)', 'rg.name'],
  customer: ['lower(a.name)'],
  stage: ['s.position'],
  none: [],
}
const NEXT_FOLLOW_UP = `(SELECT min(ac.due_on) FROM activities ac WHERE ac.deal_id = d.id AND ac.done_at IS NULL AND ac.archived_at IS NULL AND ac.due_on IS NOT NULL)`

function orderBy(sort: SortKey, group: GroupKey, basis: DateBasis): string {
  const date = DATE_EXPR[basis]
  const key: Record<SortKey, string> = {
    newest: `${date} DESC NULLS LAST`,
    oldest: `${date} ASC NULLS LAST`,
    amount: 'd.amount_minor DESC NULLS LAST',
    name: 'lower(d.name)',
    customer: 'lower(a.name)',
    stage: 's.position',
    follow_up: `${NEXT_FOLLOW_UP} ASC NULLS LAST`,
  }
  return [...GROUP_ORDER[group], key[sort], 'd.id'].join(', ')
}

export interface PursuitRow {
  id: string
  /** The deal's version, needed to move its stage or change it safely. */
  version: number
  name: string
  account: { id: string; name: string }
  owner: { id: string; name: string; isActive: boolean }
  stage: { id: string; name: string; kind: string; position: number }
  amountMinor: number | null
  winnability: Rating
  expectedCloseOn: string | null
  createdOn: string
  /** The latest customer PO date among its orders that are not cancelled, when there is one. */
  customerPoOn: string | null
  /** The date the active date basis uses, so the screen can show it. */
  dateOn: string | null
  region: { id: string; code: string; name: string } | null
  territory: { id: string; name: string; provisional: boolean } | null
  disciplines: string[]
  profitability: Rating[]
  customerTier: Rating
  lineCount: number
  nextFollowUpOn: string | null
  canEdit: boolean
}

interface RawRow {
  id: string
  version: number
  name: string
  account_id: string
  account_name: string
  owner_id: string
  owner_name: string
  owner_active: boolean
  stage_id: string
  stage_name: string
  stage_kind: string
  stage_position: number
  amount_minor: string | null
  winnability: 'high' | 'medium' | 'low' | null
  expected_close_on: string | null
  created_on: string
  po_on: string | null
  region_id: string | null
  region_code: string | null
  region_name: string | null
  territory_id: string | null
  territory_name: string | null
  territory_provisional: boolean | null
  disciplines: string[]
  margins: (number | null)[]
  line_count: number
  unclassified_lines: number
  next_follow_up: string | null
  can_edit: boolean
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)]

function toRow(r: RawRow, rules: Rules, basis: DateBasis): PursuitRow {
  const amount = r.amount_minor === null ? null : Number(r.amount_minor)
  const unclassifiedLine = r.unclassified_lines > 0
  const lineRatings = r.margins.map((m) => rateMargin(m, rules.profitability))
  return {
    id: r.id,
    version: r.version,
    name: r.name,
    account: { id: r.account_id, name: r.account_name },
    owner: { id: r.owner_id, name: r.owner_name, isActive: r.owner_active },
    stage: { id: r.stage_id, name: r.stage_name, kind: r.stage_kind, position: r.stage_position },
    amountMinor: amount,
    winnability: r.winnability ?? 'unclassified',
    expectedCloseOn: r.expected_close_on,
    createdOn: r.created_on,
    customerPoOn: r.po_on,
    dateOn: basis === 'created' ? r.created_on : basis === 'expected_close' ? r.expected_close_on : r.po_on,
    region: r.region_id ? { id: r.region_id, code: r.region_code!, name: r.region_name! } : null,
    territory: r.territory_id ? { id: r.territory_id, name: r.territory_name!, provisional: r.territory_provisional ?? true } : null,
    disciplines: r.line_count === 0 || unclassifiedLine ? unique([...r.disciplines, 'unclassified']) : r.disciplines,
    profitability: r.line_count === 0 ? ['unclassified'] : unique(lineRatings),
    customerTier: rateTier(amount, rules.tier),
    lineCount: r.line_count,
    nextFollowUpOn: r.next_follow_up,
    canEdit: r.can_edit,
  }
}

export interface PursuitQuery {
  filter: PursuitFilter
  sort: SortKey
  group: GroupKey
  limit: number
  offset: number
}

export async function listPursuits(t: Queryable, actor: Actor, q: PursuitQuery, loaded?: Rules) {
  const rules = loaded ?? (await loadRules(t))
  const p = new Params()
  const editable = accountsEditable(actor, p)
  const where = pursuitWhere(actor, p, q.filter, rules, true)
  const { rows } = await t.query<RawRow>(
    `SELECT d.id, d.version, d.name, d.account_id, a.name AS account_name, d.owner_id, o.name AS owner_name, o.is_active AS owner_active,
            d.stage_id, s.name AS stage_name, s.kind AS stage_kind, s.position AS stage_position,
            d.amount_minor::text AS amount_minor, d.winnability,
            to_char(d.expected_close_on, 'YYYY-MM-DD') AS expected_close_on,
            to_char((d.created_at AT TIME ZONE ${p.add(q.filter.timeZone)})::date, 'YYYY-MM-DD') AS created_on,
            to_char(${PO_DATE}, 'YYYY-MM-DD') AS po_on,
            rg.id AS region_id, rg.code AS region_code, rg.name AS region_name,
            tr.id AS territory_id, tr.name AS territory_name, tr.provisional AS territory_provisional,
            coalesce((SELECT array_agg(DISTINCT pl.discipline) FROM pursuit_lines pl WHERE pl.deal_id = d.id AND pl.discipline IS NOT NULL), '{}') AS disciplines,
            coalesce((SELECT array_agg(pl.expected_margin_bp ORDER BY pl.line_no) FROM pursuit_lines pl WHERE pl.deal_id = d.id), '{}') AS margins,
            (SELECT count(*)::int FROM pursuit_lines pl WHERE pl.deal_id = d.id) AS line_count,
            (SELECT count(*)::int FROM pursuit_lines pl WHERE pl.deal_id = d.id AND pl.discipline IS NULL) AS unclassified_lines,
            to_char(${NEXT_FOLLOW_UP}, 'YYYY-MM-DD') AS next_follow_up,
            (${editable}) AS can_edit
       ${FROM}
      WHERE ${where}
      ORDER BY ${orderBy(q.sort, q.group, q.filter.basis)}
      LIMIT ${p.add(q.limit)} OFFSET ${p.add(q.offset)}`,
    p.values,
  )
  const c = new Params()
  const { rows: total } = await t.query<{ n: number }>(`SELECT count(*)::int AS n ${FROM} WHERE ${pursuitWhere(actor, c, q.filter, rules, true)}`, c.values)
  return { pursuits: rows.map((r) => toRow(r, rules, q.filter.basis)), total: total[0]!.n, dateBasis: q.filter.basis }
}

export interface StageTotal {
  stageId: string
  name: string
  kind: string
  position: number
  pursuits: number
  /** Sum of estimates that exist. A pursuit with no estimate is counted in `pursuits`, not in this sum. */
  totalMinor: number
  withAmount: number
}

/** Count and estimated value per stage, under the same filters as the rows (except the stage filter). */
export async function pursuitStageTotals(t: Queryable, actor: Actor, f: PursuitFilter, loaded?: Rules): Promise<StageTotal[]> {
  const rules = loaded ?? (await loadRules(t))
  const p = new Params()
  const where = pursuitWhere(actor, p, f, rules, false)
  const { rows } = await t.query<{ id: string; name: string; kind: string; position: number; n: number; total: string; with_amount: number }>(
    `SELECT s.id, s.name, s.kind, s.position,
            count(d.id)::int AS n, coalesce(sum(d.amount_minor), 0)::text AS total, count(d.amount_minor)::int AS with_amount
       FROM deal_stages s
       LEFT JOIN (SELECT d.* ${FROM} WHERE ${where}) d ON d.stage_id = s.id
      WHERE s.archived_at IS NULL
      GROUP BY s.id, s.name, s.kind, s.position
      ORDER BY s.position`,
    p.values,
  )
  return rows.map((r) => ({ stageId: r.id, name: r.name, kind: r.kind, position: r.position, pursuits: r.n, totalMinor: Number(r.total), withAmount: r.with_amount }))
}

export interface ThreadEntry {
  id: string
  kind: 'post' | 'stage_change' | 'system'
  body: string | null
  actor: { id: string; name: string }
  fromStage: { id: string; name: string } | null
  toStage: { id: string; name: string } | null
  createdAt: string
}

interface ThreadRow {
  id: string
  kind: 'post' | 'stage_change' | 'system'
  body: string | null
  actor_id: string
  actor_name: string
  from_id: string | null
  from_name: string | null
  to_id: string | null
  to_name: string | null
  created_at: Date
}

const THREAD_SELECT = `SELECT pt.id, pt.kind, pt.body, pt.actor_id, u.name AS actor_name,
            pt.from_stage_id AS from_id, fs.name AS from_name, pt.to_stage_id AS to_id, ts.name AS to_name, pt.created_at
       FROM pursuit_thread pt
       JOIN users u ON u.id = pt.actor_id
       LEFT JOIN deal_stages fs ON fs.id = pt.from_stage_id
       LEFT JOIN deal_stages ts ON ts.id = pt.to_stage_id`

const toEntry = (r: ThreadRow): ThreadEntry => ({
  id: r.id,
  kind: r.kind,
  body: r.body,
  actor: { id: r.actor_id, name: r.actor_name },
  fromStage: r.from_id ? { id: r.from_id, name: r.from_name! } : null,
  toStage: r.to_id ? { id: r.to_id, name: r.to_name! } : null,
  createdAt: new Date(r.created_at).toISOString(),
})

/** How many entries one read returns. A longer thread shows its latest entries, oldest of those first. */
export const THREAD_PAGE = 500

export async function listThread(t: Queryable, actor: Actor, dealId: string): Promise<ThreadEntry[]> {
  await getDeal(t, actor, dealId)
  // Newest first so the latest are never the ones cut off, then back into reading order.
  const { rows } = await t.query<ThreadRow>(`${THREAD_SELECT} WHERE pt.deal_id = $1 ORDER BY pt.created_at DESC, pt.id DESC LIMIT ${THREAD_PAGE}`, [dealId])
  return rows.reverse().map(toEntry)
}

/** A person with edit rights on the deal's account posts to its thread. Others read it. */
export async function postThread(t: Queryable, actor: Actor, dealId: string, body: string, ip?: string): Promise<ThreadEntry> {
  const deal = await getDeal(t, actor, dealId)
  if (!deal.canEdit) throw forbidden()
  if (deal.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { body: 'This pursuit is archived.' } })
  const { rows } = await t.query<{ id: string }>(`INSERT INTO pursuit_thread (deal_id, kind, body, actor_id) VALUES ($1, 'post', $2, $3) RETURNING id`, [dealId, body, actor.userId])
  const id = rows[0]!.id
  await audit(t, { action: 'deal.thread_posted', actorId: actor.userId, targetType: 'deal', targetId: dealId, changes: { entry: [null, id] }, ip })
  // The entry just written, read by its id: it cannot be missing from a capped list.
  const { rows: written } = await t.query<ThreadRow>(`${THREAD_SELECT} WHERE pt.id = $1`, [id])
  return toEntry(written[0]!)
}

export interface LineInput {
  itemId: string | null
  description: string
  discipline: (typeof DISCIPLINES)[number] | null
  estimateMinor: number | null
  expectedMarginBp: number | null
}

export interface PursuitLine extends LineInput {
  id: string
  lineNo: number
  profitability: Rating
}

export async function listLines(t: Queryable, dealId: string, rules: Rules): Promise<PursuitLine[]> {
  const { rows } = await t.query<{ id: string; line_no: number; item_id: string | null; description: string; discipline: LineInput['discipline']; estimate_minor: string | null; expected_margin_bp: number | null }>(
    `SELECT id, line_no, item_id, description, discipline, estimate_minor::text AS estimate_minor, expected_margin_bp FROM pursuit_lines WHERE deal_id = $1 ORDER BY line_no`,
    [dealId],
  )
  return rows.map((r) => ({
    id: r.id,
    lineNo: r.line_no,
    itemId: r.item_id,
    description: r.description,
    discipline: r.discipline,
    estimateMinor: r.estimate_minor === null ? null : Number(r.estimate_minor),
    expectedMarginBp: r.expected_margin_bp,
    profitability: rateMargin(r.expected_margin_bp, rules.profitability),
  }))
}

/** Replaces the line items of a pursuit the actor may edit. Logs how many lines, never their content. */
export async function replaceLines(t: Queryable, actor: Actor, dealId: string, lines: LineInput[], ip?: string): Promise<PursuitLine[]> {
  const deal = await getDeal(t, actor, dealId)
  if (!deal.canEdit) throw forbidden()
  if (deal.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { lines: 'This pursuit is archived.' } })
  const items = unique(lines.map((l) => l.itemId).filter((x): x is string => x !== null))
  if (items.length) {
    const { rows } = await t.query<{ id: string }>('SELECT id FROM items WHERE id = ANY($1::uuid[]) AND archived_at IS NULL', [items])
    if (rows.length !== items.length) throw new HttpError(400, 'Check the highlighted fields.', { fields: { lines: 'A line names an item that does not exist or is archived.' } })
  }
  const locked = await t.query<{ archived_at: Date | null }>('SELECT archived_at FROM deals WHERE id = $1 FOR UPDATE', [dealId])
  if (locked.rows[0]?.archived_at) throw new HttpError(400, 'Check the highlighted fields.', { fields: { lines: 'This pursuit is archived.' } })
  const before = await t.query<{ n: number }>('SELECT count(*)::int AS n FROM pursuit_lines WHERE deal_id = $1', [dealId])
  await t.query('DELETE FROM pursuit_lines WHERE deal_id = $1', [dealId])
  for (const [i, l] of lines.entries()) {
    await t.query(
      `INSERT INTO pursuit_lines (deal_id, line_no, item_id, description, discipline, estimate_minor, expected_margin_bp, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [dealId, i + 1, l.itemId, l.description, l.discipline, l.estimateMinor, l.expectedMarginBp, actor.userId],
    )
  }
  await audit(t, { action: 'deal.lines_changed', actorId: actor.userId, targetType: 'deal', targetId: dealId, changes: { lines: [before.rows[0]!.n, lines.length] }, ip })
  return listLines(t, dealId, await loadRules(t))
}

export interface PursuitDetail {
  deal: DealRecord
  region: PursuitRow['region']
  territory: PursuitRow['territory']
  customerTier: Rating
  lines: PursuitLine[]
  followUps: { id: string; subject: string; dueOn: string | null; assignedTo: string }[]
  /** Quotes and sales orders linked to the deal. Only for people who may read sales documents. */
  quotes: { id: string; number: number | null; status: string }[] | null
  orders: { id: string; number: number | null; status: string; customerPoNo: string | null; customerPoOn: string | null }[] | null
  thread: ThreadEntry[]
}

export async function getPursuit(t: Queryable, actor: Actor, dealId: string): Promise<PursuitDetail> {
  const deal = await getDeal(t, actor, dealId)
  const rules = await loadRules(t)
  const { rows: geo } = await t.query<{ region_id: string | null; code: string | null; name: string | null; territory_id: string | null; territory_name: string | null; provisional: boolean | null }>(
    `SELECT rg.id AS region_id, rg.code, rg.name, tr.id AS territory_id, tr.name AS territory_name, tr.provisional
       FROM accounts a LEFT JOIN regions rg ON rg.id = a.region_id LEFT JOIN territories tr ON tr.id = rg.territory_id WHERE a.id = $1`,
    [deal.account.id],
  )
  const g = geo[0]
  const { rows: fu } = await t.query<{ id: string; subject: string; due_on: string | null; assigned_to: string }>(
    `SELECT ac.id, ac.subject, to_char(ac.due_on, 'YYYY-MM-DD') AS due_on, u.name AS assigned_to
       FROM activities ac JOIN users u ON u.id = ac.assigned_to
      WHERE ac.deal_id = $1 AND ac.done_at IS NULL AND ac.archived_at IS NULL ORDER BY ac.due_on NULLS LAST, ac.created_at LIMIT 20`,
    [dealId],
  )
  let quotes: PursuitDetail['quotes'] = null
  let orders: PursuitDetail['orders'] = null
  if (actor.caps.salesRead) {
    const q = await t.query<{ id: string; number: string | null; status: string }>(`SELECT id, number::text AS number, status FROM quotes WHERE deal_id = $1 ORDER BY created_at`, [dealId])
    quotes = q.rows.map((r) => ({ id: r.id, number: r.number === null ? null : Number(r.number), status: r.status }))
    const o = await t.query<{ id: string; number: string | null; status: string; po_no: string | null; po_on: string | null }>(
      `SELECT so.id, so.number::text AS number, so.status, c.customer_po_no AS po_no, to_char(c.customer_po_date, 'YYYY-MM-DD') AS po_on
         FROM sales_orders so LEFT JOIN sales_order_customer_pos c ON c.order_id = so.id WHERE so.deal_id = $1 ORDER BY so.created_at`,
      [dealId],
    )
    orders = o.rows.map((r) => ({ id: r.id, number: r.number === null ? null : Number(r.number), status: r.status, customerPoNo: r.po_no, customerPoOn: r.po_on }))
  }
  return {
    deal,
    region: g?.region_id ? { id: g.region_id, code: g.code!, name: g.name! } : null,
    territory: g?.territory_id ? { id: g.territory_id, name: g.territory_name!, provisional: g.provisional ?? true } : null,
    customerTier: rateTier(deal.amountMinor, rules.tier),
    lines: await listLines(t, dealId, rules),
    followUps: fu.map((r) => ({ id: r.id, subject: r.subject, dueOn: r.due_on, assignedTo: r.assigned_to })),
    quotes,
    orders,
    thread: await listThread(t, actor, dealId),
  }
}
