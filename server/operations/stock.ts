import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { formatMilli, MAX_MILLI } from '../../shared/quantity.ts'
import { Params } from '../access/scope.ts'
import { audit } from '../core/audit/audit.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { isoDate, line, uuid } from '../validation.ts'
import { lockStockItems } from './locks.ts'

/**
 * Stock: an append-only movement log and a computed on hand, in quantities only. There is no value, price
 * or cost anywhere. Negative stock is refused for tracked items. A per-item advisory lock serializes
 * the sum and the insert (the insert trigger takes the same lock, so direct SQL is covered too).
 * Receipt movements are written by recordReceiptMovement, called by receiving in slice 4.3b, and are
 * not creatable through the API. A mistake is corrected by an opposite movement.
 */

export const MOVEMENT_KINDS = ['receipt', 'issue', 'adjustment'] as const
export type MovementKind = (typeof MOVEMENT_KINDS)[number]

const uuidLower = uuid.transform((v) => v.toLowerCase())

const qtyMilli = z
  .string({ error: 'Send the quantity as thousandths of a unit, as text.' })
  .regex(/^[1-9]\d{0,12}$/, 'Enter a quantity above zero, as thousandths of a unit, as text.')
  .refine((v) => !/^[1-9]\d{0,12}$/.test(v) || BigInt(v) <= MAX_MILLI, 'That quantity is too large.')

/** An issue or an adjustment. The sign comes from the kind and, for an adjustment, from the direction. */
export const movementInput = z
  .strictObject({
    requestId: uuidLower,
    itemId: uuidLower,
    kind: z.enum(['issue', 'adjustment'], { error: 'Pick issue or adjustment.' }),
    direction: z.enum(['in', 'out'], { error: 'Pick in or out.' }).optional(),
    qtyMilli,
    occurredOn: isoDate,
    reason: line(200, 'The reason').min(1, 'Give a reason.'),
  })
  .superRefine((b, ctx) => {
    if (b.kind === 'adjustment' && !b.direction) ctx.addIssue({ code: 'custom', path: ['direction'], message: 'Say whether the adjustment adds or removes stock.' })
    if (b.kind === 'issue' && b.direction) ctx.addIssue({ code: 'custom', path: ['direction'], message: 'An issue always takes stock out. Leave the direction out.' })
  })
export type MovementInput = z.infer<typeof movementInput>

export interface MovementRecord {
  id: string
  itemId: string
  kind: MovementKind
  /** Thousandths of a unit, signed, as text. */
  qtyDeltaMilli: string
  occurredOn: string
  reason: string | null
  createdBy: string
  createdAt: string
}

export interface StockRow {
  itemId: string
  sku: string
  name: string
  uom: string
  /** Thousandths of a unit, as text. Never a JS number. */
  onHandMilli: string
  reorderLevelMilli: string | null
  belowReorder: boolean
  archived: boolean
}

interface StockSqlRow {
  id: string
  sku: string
  name: string
  uom: string
  on_hand: string
  reorder_level_milli: string | null
  below_reorder: boolean
  archived: boolean
}

const toRow = (r: StockSqlRow): StockRow => ({
  itemId: r.id,
  sku: r.sku,
  name: r.name,
  uom: r.uom,
  onHandMilli: r.on_hand,
  reorderLevelMilli: r.reorder_level_milli,
  belowReorder: r.below_reorder,
  archived: r.archived,
})

/** Tracked items with their on hand. The sum is numeric, so it is exact however large. */
const TRACKED = `(SELECT i.id, i.sku, i.name, i.uom, i.reorder_level_milli, i.archived_at,
                        (SELECT coalesce(sum(m.qty_delta_milli), 0) FROM stock_movements m WHERE m.item_id = i.id) AS on_hand
                   FROM items i WHERE i.tracks_stock) s`

export interface StockFilter {
  pattern: string | null
  /** True: only items below their reorder level. False: only items at or above it, or with no level. */
  belowReorder?: boolean
  includeZero: boolean
  limit: number
  offset: number
}

/** The WHERE of the list and of its count. An archived item shows only while it still has stock. */
function where(p: Params, f: Omit<StockFilter, 'limit' | 'offset'>): string {
  const below = '(s.reorder_level_milli IS NOT NULL AND s.on_hand < s.reorder_level_milli)'
  return [
    '(s.archived_at IS NULL OR s.on_hand <> 0)',
    // Below reorder means exactly that, so an empty item with a level shows whatever includeZero says.
    ...(f.includeZero || f.belowReorder === true ? [] : ['s.on_hand <> 0']),
    ...(f.belowReorder === undefined ? [] : [f.belowReorder ? below : `NOT ${below}`]),
    ...(f.pattern ? [`(s.sku ILIKE ${p.add(f.pattern)} OR s.name ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

const COLUMNS = `s.id, s.sku, s.name, s.uom, s.on_hand::text AS on_hand, s.reorder_level_milli::text AS reorder_level_milli,
  (s.reorder_level_milli IS NOT NULL AND s.on_hand < s.reorder_level_milli) AS below_reorder, (s.archived_at IS NOT NULL) AS archived`

export async function listOnHand(t: Queryable, actor: Actor, f: StockFilter) {
  if (!actor.caps.itemsRead) throw forbidden()
  const p = new Params()
  const w = where(p, f)
  const { rows } = await t.query<StockSqlRow>(`SELECT ${COLUMNS} FROM ${TRACKED} WHERE ${w} ORDER BY lower(s.sku), s.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  const c = new Params()
  const { rows: count } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${TRACKED} WHERE ${where(c, f)}`, c.values)
  return { stock: rows.map(toRow), total: count[0]!.n }
}

async function readStockRow(t: Queryable, itemId: string): Promise<StockRow> {
  const { rows } = await t.query<StockSqlRow>(`SELECT ${COLUMNS} FROM ${TRACKED} WHERE s.id = $1`, [itemId])
  if (!rows[0]) throw notFound('item')
  return toRow(rows[0])
}

interface MovementSqlRow {
  id: string
  item_id: string
  kind: MovementKind
  qty_delta_milli: string
  occurred_on: string
  reason: string | null
  created_by: string
  created_at: Date
}

const MOVEMENT_COLUMNS = `m.id, m.item_id, m.kind, m.qty_delta_milli::text AS qty_delta_milli, to_char(m.occurred_on, 'YYYY-MM-DD') AS occurred_on,
  m.reason, m.created_by, m.created_at`

const toMovement = (r: MovementSqlRow): MovementRecord => ({
  id: r.id,
  itemId: r.item_id,
  kind: r.kind,
  qtyDeltaMilli: r.qty_delta_milli,
  occurredOn: r.occurred_on,
  reason: r.reason,
  createdBy: r.created_by,
  createdAt: new Date(r.created_at).toISOString(),
})

/** The movements of one tracked item, newest first, with the item's on hand. */
export async function listMovements(t: Queryable, actor: Actor, itemId: string, page: { limit: number; offset: number }) {
  if (!actor.caps.itemsRead) throw forbidden()
  const item = await readStockRow(t, itemId)
  const { rows } = await t.query<MovementSqlRow>(
    `SELECT ${MOVEMENT_COLUMNS} FROM stock_movements m WHERE m.item_id = $1 ORDER BY m.occurred_on DESC, m.created_at DESC, m.id DESC LIMIT $2 OFFSET $3`,
    [itemId, page.limit, page.offset],
  )
  const { rows: c } = await t.query<{ n: number }>('SELECT count(*)::int AS n FROM stock_movements WHERE item_id = $1', [itemId])
  return { item, movements: rows.map(toMovement), total: c[0]!.n }
}

const fieldError = (field: string, message: string) => new HttpError(400, 'Check the highlighted fields.', { fields: { [field]: message } })

const onHandOf = async (t: Queryable, itemId: string): Promise<bigint> => {
  const { rows } = await t.query<{ n: string }>('SELECT coalesce(sum(qty_delta_milli), 0)::text AS n FROM stock_movements WHERE item_id = $1', [itemId])
  return BigInt(rows[0]!.n)
}

interface Append {
  itemId: string
  kind: MovementKind
  delta: bigint
  occurredOn: string
  reason: string | null
  receiptLineId: string | null
  requestId: string
  hash: string
}

/**
 * Locks the item's stock, checks it tracks stock and that on hand stays at or above zero, inserts the
 * movement and audits it with on hand before and after. The caller has checked the right and the date, and
 * has already taken the item's stock lock with lockStockItems (a programming error if not). Item checks here
 * come after that lock, never before it.
 */
async function append(t: Queryable, actor: Actor, a: Append, locked: ReadonlySet<string>, ip?: string) {
  if (!locked.has(a.itemId)) throw new Error('Programming error: lockStockItems must lock the item before a stock movement is written.')
  if (a.receiptLineId) {
    const { rows: dup } = await t.query('SELECT 1 FROM stock_movements WHERE receipt_line_id = $1', [a.receiptLineId])
    if (dup.length) throw new HttpError(409, RECEIPT_DONE)
  }
  const { rows: items } = await t.query<{ id: string; kind: string; tracks_stock: boolean; uom: string }>('SELECT id, kind, tracks_stock, uom FROM items WHERE id = $1', [a.itemId])
  const item = items[0]
  if (!item) throw fieldError('itemId', 'That item does not exist.')
  if (!item.tracks_stock) throw fieldError('itemId', item.kind === 'service' ? 'A service has no stock.' : 'This item does not track stock. Turn on stock tracking in Items first.')
  const before = await onHandOf(t, a.itemId)
  const after = before + a.delta
  if (after < 0n) throw new HttpError(409, `Not enough stock. ${formatMilli(before)} ${item.uom} on hand.`)
  let row: MovementSqlRow
  try {
    const { rows } = await t.query<MovementSqlRow>(
      `INSERT INTO stock_movements (item_id, kind, qty_delta_milli, occurred_on, reason, receipt_line_id, request_id, request_hash, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, item_id, kind, qty_delta_milli::text AS qty_delta_milli, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on, reason, created_by, created_at`,
      [a.itemId, a.kind, a.delta.toString(), a.occurredOn, a.reason, a.receiptLineId, a.requestId, a.hash, actor.userId],
    )
    row = rows[0]!
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new HttpError(409, a.receiptLineId ? RECEIPT_DONE : 'That stock movement was already recorded.')
    throw e
  }
  const movement = toMovement(row)
  await audit(t, {
    action: `stock.${a.kind === 'receipt' ? 'received' : a.kind === 'issue' ? 'issued' : 'adjusted'}`,
    actorId: actor.userId,
    targetType: 'stock_movement',
    targetId: movement.id,
    ip,
    changes: {
      itemId: [null, a.itemId],
      kind: [null, a.kind],
      qtyDeltaMilli: [null, movement.qtyDeltaMilli],
      occurredOn: [null, a.occurredOn],
      reason: [null, a.reason],
      receiptLineId: [null, a.receiptLineId],
      onHandMilli: [before.toString(), after.toString()],
    },
  })
  return { movement, onHandMilli: after.toString() }
}

const RECEIPT_DONE = 'That receipt line already added its goods to stock.'
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')

/**
 * Records an issue or an adjustment. A retry with the same requestId and body returns the same
 * movement (created false). A different body is 409. The date is checked against the company's today.
 */
export async function postMovement(t: Queryable, actor: Actor, input: MovementInput, today: string, ip?: string) {
  if (!actor.caps.stockWrite) throw forbidden()
  const delta = BigInt(input.qtyMilli) * (input.kind === 'issue' || input.direction === 'out' ? -1n : 1n)
  const hash = sha({ itemId: input.itemId, kind: input.kind, direction: input.direction ?? null, qtyMilli: input.qtyMilli, occurredOn: input.occurredOn, reason: input.reason })
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`stock_movement:${actor.userId}:${input.requestId}`])
  const { rows: prior } = await t.query<MovementSqlRow & { request_hash: string }>(
    `SELECT ${MOVEMENT_COLUMNS}, m.request_hash FROM stock_movements m WHERE m.created_by = $1 AND m.request_id = $2`,
    [actor.userId, input.requestId],
  )
  if (prior[0]) {
    if (prior[0].request_hash !== hash) throw new HttpError(409, 'Request ID already used for another stock movement.')
    return { created: false, movement: toMovement(prior[0]), onHandMilli: (await onHandOf(t, prior[0].item_id)).toString() }
  }
  if (input.occurredOn > today) throw fieldError('occurredOn', 'The date cannot be in the future.')
  await lockStockItems(t, [input.itemId])
  const out = await append(t, actor, { itemId: input.itemId, kind: input.kind, delta, occurredOn: input.occurredOn, reason: input.reason, receiptLineId: null, requestId: input.requestId, hash }, new Set([input.itemId]), ip)
  return { created: true, ...out }
}

export interface ReceiptMovementInput {
  itemId: string
  /** A positive quantity in thousandths, as text. */
  qtyMilli: string
  receiptLineId: string
  occurredOn: string
}

/**
 * Adds received goods to stock for every line of a receipt. Slice 4.3b calls this inside the receive
 * transaction, after it has locked the PO and its lines, and then writes the counter last. It checks every
 * line first with no database access, then takes the stock lock of all items in hash order, then writes. So
 * item validation in the caller must not take item row locks before this call. One movement per receipt
 * line: a second one is 409. Not exposed by any route. Needs purchasingWrite. The today argument is the
 * company's today, and a later date is refused.
 */
export async function recordReceiptMovements(t: Queryable, actor: Actor, lines: readonly ReceiptMovementInput[], today: string, ip?: string) {
  if (!actor.caps.purchasingWrite) throw forbidden()
  if (!lines.length) throw fieldError('lines', 'Add at least one received line.')
  const parsed = lines.map((l) => {
    if (!/^[1-9]\d{0,12}$/.test(l.qtyMilli) || BigInt(l.qtyMilli) > MAX_MILLI) throw fieldError('qtyMilli', 'Enter a received quantity above zero and within the limit.')
    if (!uuid.safeParse(l.receiptLineId).success || !uuid.safeParse(l.itemId).success) throw fieldError('receiptLineId', 'Unknown record.')
    if (!isoDate.safeParse(l.occurredOn).success) throw fieldError('occurredOn', 'Use a date like 2026-12-31.')
    if (l.occurredOn > today) throw fieldError('occurredOn', 'The date cannot be in the future.')
    return { ...l, itemId: l.itemId.toLowerCase(), receiptLineId: l.receiptLineId.toLowerCase() }
  })
  if (new Set(parsed.map((l) => l.receiptLineId)).size !== parsed.length) throw fieldError('receiptLineId', 'A receipt line appears twice.')
  const itemIds = [...new Set(parsed.map((l) => l.itemId))]
  await lockStockItems(t, itemIds)
  const locked: ReadonlySet<string> = new Set(itemIds)
  const out = []
  for (const l of parsed) {
    const hash = sha({ itemId: l.itemId, qtyMilli: l.qtyMilli, receiptLineId: l.receiptLineId, occurredOn: l.occurredOn })
    out.push(await append(t, actor, { itemId: l.itemId, kind: 'receipt', delta: BigInt(l.qtyMilli), occurredOn: l.occurredOn, reason: null, receiptLineId: l.receiptLineId, requestId: randomUUID(), hash }, locked, ip))
  }
  return out
}

/** For tests only: the internal write with a caller-supplied set of locked items, to check the lock protocol. */
export const appendReceiptForTest = (t: Queryable, actor: Actor, l: ReceiptMovementInput, locked: ReadonlySet<string>) =>
  append(t, actor, { itemId: l.itemId, kind: 'receipt', delta: BigInt(l.qtyMilli), occurredOn: l.occurredOn, reason: null, receiptLineId: l.receiptLineId, requestId: randomUUID(), hash: sha(l) }, locked)
