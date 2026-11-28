import { createHash } from 'node:crypto'
import { z } from 'zod'
import { MAX_MILLI } from '../../shared/quantity.ts'
import { accountsEditable, accountsVisible, Params } from '../access/scope.ts'
import { requireEditableAccount } from '../core/accounts/service.ts'
import { audit } from '../core/audit/audit.ts'
import { dealNames, requireDealOfAccount } from '../core/deals/service.ts'
import { conflict } from '../core/versioned.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { isoDate, line, multiline, uuid, version } from '../validation.ts'

/**
 * Quotes: an offer to a customer, with lines. Internal reference only, no tax and no cost. A
 * number is given when the quote first leaves draft, as the last write of that transaction.
 * Quantities are thousandths sent as text, money is whole centavos, and a line total is computed
 * with BigInt, never a JS number: the product can pass 2^53 before it is checked against the cap.
 */

export const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'rejected', 'cancelled'] as const
export type QuoteStatus = (typeof QUOTE_STATUSES)[number]
export const MAX_QUOTE_LINES = 50
/** The most one line total may reach, in centavos (one trillion pesos). */
const MAX_LINE_MINOR = 100_000_000_000_000n

export const ROUNDING_MESSAGE = 'needs rounding, set by accountant'

const uuidLower = uuid.transform((v) => v.toLowerCase())

const milli = z
  .string({ error: 'Send the quantity as thousandths of a unit, as text.' })
  .regex(/^[1-9]\d{0,12}$/, 'Enter a quantity above zero.')
  .refine((v) => !/^[1-9]\d{0,12}$/.test(v) || BigInt(v) <= MAX_MILLI, 'That quantity is too large.')

export const quoteLineInput = z.strictObject({
  itemId: uuidLower.nullable().default(null),
  description: line(200, 'Description').min(1, 'Describe the line.'),
  quantityMilli: milli,
  unitPriceMinor: z
    .number({ error: 'Send the price as whole centavos.' })
    .int('Send the price as whole centavos.')
    .min(0, 'Prices cannot be negative.')
    .max(100_000_000_000_000, 'That price is too large.'),
})
export type QuoteLineInput = z.infer<typeof quoteLineInput>

const header = {
  dealId: uuidLower.nullable().default(null),
  validUntil: isoDate.nullable().default(null),
  memo: multiline(2000, 'Memo').default(null),
  lines: z.array(quoteLineInput).max(MAX_QUOTE_LINES, `A quote has at most ${MAX_QUOTE_LINES} lines.`),
}
export const quoteCreateInput = z.strictObject({ requestId: uuidLower, accountId: uuidLower, ...header })
export type QuoteCreateInput = z.infer<typeof quoteCreateInput>
export const quoteUpdateInput = z.strictObject({ version, ...header, lines: header.lines.min(1, 'Add at least one line.') })
export type QuoteUpdateInput = z.infer<typeof quoteUpdateInput>

export interface QuoteLine {
  lineNo: number
  itemId: string | null
  itemSku: string | null
  description: string
  quantityMilli: string
  unitPriceMinor: number
  lineTotalMinor: string
}

export interface QuoteRecord {
  id: string
  /** The internal reference: a plain number given when the quote is sent, null before. */
  number: string | null
  status: QuoteStatus
  /** Computed: sent and past its valid until date. Never stored. */
  expired: boolean
  account: { id: string; name: string | null }
  deal: { id: string; name: string | null } | null
  validUntil: string | null
  memo: string | null
  lineCount: number
  totalMinor: string
  isSample: boolean
  version: number
  createdBy: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
  /** The sales order made from this quote, if any. A quote makes at most one. */
  orderId: string | null
  lines?: QuoteLine[]
}

interface Row {
  id: string
  number: string | null
  status: QuoteStatus
  expired: boolean
  account_id: string
  account_name: string
  deal_id: string | null
  valid_until: string | null
  memo: string | null
  line_count: number
  total_minor: string
  is_sample: boolean
  version: number
  created_by: string
  created_at: Date
  updated_at: Date
  can_edit: boolean
  order_id: string | null
}

function select(actor: Actor, p: Params, today: string): string {
  return `SELECT q.id, q.number::text AS number, q.status,
                 (q.status = 'sent' AND q.valid_until IS NOT NULL AND q.valid_until < ${p.add(today)}::date) AS expired,
                 q.account_id, a.name AS account_name, q.deal_id, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.memo,
                 (SELECT count(*)::int FROM quote_lines l WHERE l.quote_id = q.id) AS line_count,
                 (SELECT coalesce(sum(l.line_total_minor), 0)::text FROM quote_lines l WHERE l.quote_id = q.id) AS total_minor,
                 q.is_sample, q.version, q.created_by, q.created_at, q.updated_at,
                 (SELECT o.id FROM sales_orders o WHERE o.quote_id = q.id) AS order_id,
                 (${actor.caps.salesWrite ? accountsEditable(actor, p, 'a') : 'false'}) AS can_edit
            FROM quotes q JOIN accounts a ON a.id = q.account_id`
}

const iso = (d: Date) => new Date(d).toISOString()

function toRecord(r: Row, deals: Map<string, string>): QuoteRecord {
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    expired: r.expired,
    account: { id: r.account_id, name: r.account_name },
    deal: r.deal_id ? { id: r.deal_id, name: deals.get(r.deal_id) ?? null } : null,
    validUntil: r.valid_until,
    memo: r.memo,
    lineCount: r.line_count,
    totalMinor: r.total_minor,
    isSample: r.is_sample,
    version: r.version,
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    canEdit: r.can_edit,
    orderId: r.order_id,
  }
}

export interface QuoteFilter {
  status?: QuoteStatus | 'expired'
  accountId?: string
  /** True: only quotes that already have an order. False: only those without one. */
  ordered?: boolean
  pattern: string | null
  limit: number
  offset: number
}

/** The WHERE of the list and of its count, so they always agree. Rows follow the account's scope. */
function where(actor: Actor, p: Params, f: Omit<QuoteFilter, 'limit' | 'offset'>, today: string): string {
  const expired = () => `(q.status = 'sent' AND q.valid_until IS NOT NULL AND q.valid_until < ${p.add(today)}::date)`
  return [
    accountsVisible(actor, p, 'a'),
    ...(f.status === 'expired' ? [expired()] : f.status === 'sent' ? [`q.status = 'sent' AND NOT ${expired()}`] : f.status ? [`q.status = ${p.add(f.status)}`] : []),
    ...(f.accountId ? [`q.account_id = ${p.add(f.accountId)}`] : []),
    ...(f.ordered === undefined ? [] : [`${f.ordered ? '' : 'NOT '}EXISTS (SELECT 1 FROM sales_orders o WHERE o.quote_id = q.id)`]),
    ...(f.pattern ? [`(a.name ILIKE ${p.add(f.pattern)} OR q.number::text ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

const dealsOf = (t: Queryable, actor: Actor, rows: Row[]) => dealNames(t, actor, rows.flatMap((r) => (r.deal_id ? [r.deal_id] : [])))

export async function listQuotes(t: Queryable, actor: Actor, f: QuoteFilter, today: string) {
  if (!actor.caps.salesRead) throw forbidden()
  const p = new Params()
  const s = select(actor, p, today)
  const w = where(actor, p, f, today)
  const { rows } = await t.query<Row>(`${s} WHERE ${w} ORDER BY q.created_at DESC, q.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  const c = new Params()
  const { rows: count } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM quotes q JOIN accounts a ON a.id = q.account_id WHERE ${where(actor, c, f, today)}`, c.values)
  const deals = await dealsOf(t, actor, rows)
  return { quotes: rows.map((r) => toRecord(r, deals)), total: count[0]!.n }
}

async function readRow(t: Queryable, actor: Actor, id: string, today: string, lock: boolean): Promise<Row> {
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${select(actor, p, today)} WHERE q.id = $1 AND ${accountsVisible(actor, p, 'a')}${lock ? ' FOR UPDATE OF q' : ''}`, p.values)
  if (!rows[0]) throw notFound('quote')
  return rows[0]
}

async function readLines(t: Queryable, id: string): Promise<QuoteLine[]> {
  const { rows } = await t.query<{
    line_no: number; item_id: string | null; sku: string | null; description: string; quantity_milli: string; unit_price_minor: string; line_total_minor: string
  }>(
    `SELECT l.line_no, l.item_id, i.sku, l.description, l.quantity_milli::text AS quantity_milli, l.unit_price_minor::text AS unit_price_minor,
            l.line_total_minor::text AS line_total_minor
       FROM quote_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.quote_id = $1 ORDER BY l.line_no`,
    [id],
  )
  return rows.map((r) => ({
    lineNo: r.line_no,
    itemId: r.item_id,
    itemSku: r.sku,
    description: r.description,
    quantityMilli: r.quantity_milli,
    unitPriceMinor: Number(r.unit_price_minor),
    lineTotalMinor: r.line_total_minor,
  }))
}

/** One quote with its lines, if the actor may see its account. Out of scope looks like missing. */
export async function getQuote(t: Queryable, actor: Actor, id: string, today: string, opts: { lock?: boolean } = {}): Promise<QuoteRecord> {
  if (!actor.caps.salesRead) throw forbidden()
  const row = await readRow(t, actor, id, today, Boolean(opts.lock))
  const deals = await dealsOf(t, actor, [row])
  return { ...toRecord(row, deals), lines: await readLines(t, id) }
}

const fieldError = (field: string, message: string) => new HttpError(400, 'Check the highlighted fields.', { fields: { [field]: message } })

export interface ComputedLine extends QuoteLineInput {
  lineNo: number
  lineTotalMinor: bigint
}

/**
 * Line totals: quantity (thousandths) times price (centavos) over 1000, in BigInt. A line that
 * would need rounding is refused, so the stored total is exact and the database CHECK holds.
 */
export function computeLines(lines: QuoteLineInput[]): ComputedLine[] {
  return lines.map((l, i) => {
    const product = BigInt(l.quantityMilli) * BigInt(l.unitPriceMinor)
    if (product % 1000n !== 0n) throw fieldError(`lines.${i}.unitPriceMinor`, `Line ${i + 1} ${ROUNDING_MESSAGE}.`)
    const total = product / 1000n
    if (total > MAX_LINE_MINOR) throw fieldError(`lines.${i}.quantityMilli`, `Line ${i + 1} is too large. A line total is at most ₱1,000,000,000,000.00.`)
    return { ...l, lineNo: i + 1, lineTotalMinor: total }
  })
}

/** Items on the lines must exist. They must be open too, unless `keep` holds them (already on the stored draft). Held FOR SHARE so an archive cannot slip in before commit. */
export async function assertItems(t: Queryable, lines: QuoteLineInput[], keep: Set<string> = new Set()) {
  const ids = [...new Set(lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))]
  if (!ids.length) return
  const { rows } = await t.query<{ id: string; archived_at: Date | null }>('SELECT id, archived_at FROM items WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE', [ids])
  const found = new Map(rows.map((r) => [r.id, r]))
  lines.forEach((l, i) => {
    if (!l.itemId) return
    const item = found.get(l.itemId)
    if (!item) throw fieldError(`lines.${i}.itemId`, `Line ${i + 1}: that item does not exist.`)
    // An archived item already on this draft may stay. A new or changed one may not.
    if (item.archived_at && !keep.has(l.itemId)) throw fieldError(`lines.${i}.itemId`, `Line ${i + 1}: that item is archived. Pick another or clear it.`)
  })
}

async function insertLines(t: Queryable, quoteId: string, lines: ComputedLine[]) {
  for (const l of lines) {
    await t.query(
      `INSERT INTO quote_lines (quote_id, line_no, item_id, description, quantity_milli, unit_price_minor, line_total_minor)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [quoteId, l.lineNo, l.itemId, l.description, l.quantityMilli, String(l.unitPriceMinor), l.lineTotalMinor.toString()],
    )
  }
}

const linesForAudit = (lines: { itemId: string | null; description: string; quantityMilli: string; unitPriceMinor: number; lineTotalMinor: string | bigint }[]) =>
  lines.map((l) => ({ itemId: l.itemId, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, lineTotalMinor: String(l.lineTotalMinor) }))

const sum = (lines: ComputedLine[]) => lines.reduce((a, l) => a + l.lineTotalMinor, 0n).toString()

/** The same body must hash the same, whatever the key order the client used. */
const hashOf = (input: QuoteCreateInput) => {
  const { requestId: _unused, ...rest } = input
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex')
}

/**
 * Creates a draft. The account must be one the actor may edit, open, and a customer. A retry with
 * the same requestId and body returns the same quote (created false). A different body is 409.
 * Lock order: the request key, the account checks, the deal check, the items, then the writes.
 */
export async function createQuote(t: Queryable, actor: Actor, input: QuoteCreateInput, today: string, ip?: string) {
  if (!actor.caps.salesWrite) throw forbidden()
  const hash = hashOf(input)
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`quote:${actor.userId}:${input.requestId}`])
  const { rows: prior } = await t.query<{ id: string; request_hash: string }>('SELECT id, request_hash FROM quotes WHERE created_by = $1 AND request_id = $2', [actor.userId, input.requestId])
  if (prior[0]) {
    if (prior[0].request_hash !== hash) throw new HttpError(409, 'Request ID already used for another quote.')
    return { created: false, quote: await getQuote(t, actor, prior[0].id, today) }
  }
  const account = await requireEditableAccount(t, actor, input.accountId)
  if (account.archivedAt) throw fieldError('accountId', 'This account is archived. Restore it first.')
  if (!account.isCustomer) throw fieldError('accountId', 'A quote needs an account marked as a customer.')
  if (input.dealId) await requireDealOfAccount(t, actor, input.dealId, input.accountId)
  const computed = computeLines(input.lines)
  await assertItems(t, input.lines)
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO quotes (account_id, deal_id, request_id, request_hash, valid_until, memo, is_sample, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [input.accountId, input.dealId, input.requestId, hash, input.validUntil, input.memo, account.isSample, actor.userId],
  )
  const id = rows[0]!.id
  await insertLines(t, id, computed)
  await audit(t, {
    action: 'quote.created',
    actorId: actor.userId,
    targetType: 'quote',
    targetId: id,
    ip,
    changes: {
      status: [null, 'draft'],
      accountId: [null, input.accountId],
      dealId: [null, input.dealId],
      validUntil: [null, input.validUntil],
      memo: [null, input.memo],
      lines: [null, linesForAudit(computed)],
      totalMinor: [null, sum(computed)],
    },
  })
  return { created: true, quote: await getQuote(t, actor, id, today) }
}

/** Role and row check before a body is read: 403 without salesWrite, 404 outside the scope, 403 when the row is not editable. */
export async function checkWritable(t: Queryable, actor: Actor, id: string, today: string): Promise<void> {
  if (!actor.caps.salesWrite) throw forbidden()
  const quote = await getQuote(t, actor, id, today)
  if (!quote.canEdit) throw forbidden()
}

/** Loads the quote FOR UPDATE and checks the actor may write it and the version they saw. */
async function lockForWrite(t: Queryable, actor: Actor, id: string, v: number, today: string): Promise<QuoteRecord> {
  if (!actor.caps.salesWrite) throw forbidden()
  const quote = await getQuote(t, actor, id, today, { lock: true })
  if (!quote.canEdit) throw forbidden()
  if (quote.version !== v) throw conflict(quote, 'quote')
  return quote
}

/** Replaces the header fields and every line of a draft, with one version bump. */
export async function replaceQuote(t: Queryable, actor: Actor, id: string, input: QuoteUpdateInput, today: string, ip?: string) {
  const before = await lockForWrite(t, actor, id, input.version, today)
  if (before.status !== 'draft') throw new HttpError(409, 'Only a draft quote can be edited.', { current: before })
  if (input.dealId) await requireDealOfAccount(t, actor, input.dealId, before.account.id)
  const computed = computeLines(input.lines)
  await assertItems(t, input.lines, new Set((before.lines ?? []).flatMap((l) => (l.itemId ? [l.itemId] : []))))
  await t.query('DELETE FROM quote_lines WHERE quote_id = $1', [id])
  await insertLines(t, id, computed)
  await t.query('UPDATE quotes SET deal_id = $2, valid_until = $3, memo = $4, version = version + 1, updated_at = now() WHERE id = $1 AND version = $5', [
    id, input.dealId, input.validUntil, input.memo, input.version,
  ])
  const changes: Record<string, unknown> = {}
  if ((before.deal?.id ?? null) !== input.dealId) changes.dealId = [before.deal?.id ?? null, input.dealId]
  if (before.validUntil !== input.validUntil) changes.validUntil = [before.validUntil, input.validUntil]
  if (before.memo !== input.memo) changes.memo = [before.memo, input.memo]
  changes.lines = [linesForAudit(before.lines ?? []), linesForAudit(computed)]
  changes.totalMinor = [before.totalMinor, sum(computed)]
  await audit(t, { action: 'quote.updated', actorId: actor.userId, targetType: 'quote', targetId: id, changes, ip })
  return getQuote(t, actor, id, today)
}

type Move = 'send' | 'accept' | 'reject' | 'cancel'
const TARGET: Record<Move, QuoteStatus> = { send: 'sent', accept: 'accepted', reject: 'rejected', cancel: 'cancelled' }
const FROM: Record<Move, QuoteStatus[]> = { send: ['draft'], accept: ['sent'], reject: ['sent'], cancel: ['draft', 'sent'] }

/**
 * A status move with a version check. Sending gives the number from operations_counters as the
 * last write, so a failure earlier never leaves a gap. Cancelling a draft takes no number.
 */
export async function moveQuote(t: Queryable, actor: Actor, id: string, v: number, move: Move, today: string, ip?: string) {
  const before = await lockForWrite(t, actor, id, v, today)
  if (!FROM[move].includes(before.status)) {
    throw new HttpError(409, `A ${before.status} quote cannot be ${TARGET[move]}.`, { current: before })
  }
  if (move === 'accept' && before.expired) throw new HttpError(409, 'This quote has expired, so it cannot be accepted.', { current: before })
  if (move === 'send' && !before.lineCount) throw new HttpError(400, 'Add at least one line before sending.', { fields: { lines: 'Add at least one line before sending.' } })
  let number = before.number
  if (move === 'send') {
    if (before.validUntil && before.validUntil < today) {
      throw new HttpError(400, 'Valid until is in the past. Change the date before sending.', { fields: { validUntil: 'Valid until is in the past. Change the date before sending.' } })
    }
    // Quote first, then the account. A flag flip or archive waits for this send, or this send sees it.
    const { rows: acct } = await t.query<{ is_customer: boolean; archived_at: Date | null }>('SELECT is_customer, archived_at FROM accounts WHERE id = $1 FOR SHARE', [before.account.id])
    if (acct[0]?.archived_at) throw new HttpError(400, 'This customer is archived. Restore it before sending.', { fields: { accountId: 'This customer is archived. Restore it before sending.' } })
    if (!acct[0]?.is_customer) throw new HttpError(400, 'This account is no longer a customer, so the quote cannot be sent.', { fields: { accountId: 'This account is no longer a customer.' } })
    const { rows } = await t.query<{ last_number: string }>(
      `INSERT INTO operations_counters (kind, last_number) VALUES ('quote', 1)
       ON CONFLICT (kind) DO UPDATE SET last_number = operations_counters.last_number + 1 RETURNING last_number::text`,
    )
    number = rows[0]!.last_number
    // The audit entry below needs the number, so it follows. It is the same transaction: if it fails
    // the counter rolls back too, so no number is lost.
    await t.query('UPDATE quotes SET status = $2, number = $3, version = version + 1, updated_at = now() WHERE id = $1', [id, TARGET[move], number])
  } else {
    await t.query('UPDATE quotes SET status = $2, version = version + 1, updated_at = now() WHERE id = $1', [id, TARGET[move]])
  }
  const changes: Record<string, unknown> = { status: [before.status, TARGET[move]], totalMinor: before.totalMinor }
  if (move === 'send') changes.number = [null, number]
  else if (number) changes.number = number
  await audit(t, { action: `quote.${TARGET[move]}`, actorId: actor.userId, targetType: 'quote', targetId: id, changes, ip })
  return getQuote(t, actor, id, today)
}
