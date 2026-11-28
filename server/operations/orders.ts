import { createHash } from 'node:crypto'
import { z } from 'zod'
import { accountsEditable, accountsVisible, Params } from '../access/scope.ts'
import { documentIdForRequest, documentInput, documentStates, createDocument, type DocumentStatus } from '../accounting/documents.ts'
import { requireEditableAccount } from '../core/accounts/service.ts'
import { audit } from '../core/audit/audit.ts'
import { dealNames, requireDealOfAccount } from '../core/deals/service.ts'
import { conflict } from '../core/versioned.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { isoDate, line, multiline, uuid, version } from '../validation.ts'
import { assertItems, computeLines, getQuote, MAX_QUOTE_LINES, quoteLineInput, type ComputedLine, type QuoteLine } from './quotes.ts'

/**
 * Sales orders: a snapshot of lines for a customer, made directly or from an accepted quote. An
 * internal reference is given when the order is confirmed, as the last write. Finance turns a
 * confirmed order into one draft invoice through accounting's createDocument, in the same
 * transaction, and the link is set once. Operations reads documents only through documentStates.
 */

export const ORDER_STATUSES = ['draft', 'confirmed', 'cancelled'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

const uuidLower = uuid.transform((v) => v.toLowerCase())

const header = {
  dealId: uuidLower.nullable().default(null),
  orderedOn: isoDate.optional(),
  memo: multiline(2000, 'Memo').default(null),
}
/** A direct order: the account and the lines are given. */
export const orderCreateInput = z.strictObject({
  requestId: uuidLower,
  accountId: uuidLower,
  ...header,
  lines: z.array(quoteLineInput).max(MAX_QUOTE_LINES, `An order has at most ${MAX_QUOTE_LINES} lines.`),
})
export type OrderCreateInput = z.infer<typeof orderCreateInput>
/** An order from an accepted quote: the account, the deal and the lines come from the quote. */
export const orderFromQuoteInput = z.strictObject({
  requestId: uuidLower,
  quoteId: uuidLower,
  orderedOn: isoDate.optional(),
  memo: multiline(2000, 'Memo').default(null),
})
export type OrderFromQuoteInput = z.infer<typeof orderFromQuoteInput>
export const orderUpdateInput = z.strictObject({
  version,
  dealId: header.dealId,
  orderedOn: isoDate,
  memo: header.memo,
  lines: z.array(quoteLineInput).min(1, 'Add at least one line.').max(MAX_QUOTE_LINES, `An order has at most ${MAX_QUOTE_LINES} lines.`),
})
export type OrderUpdateInput = z.infer<typeof orderUpdateInput>

export const invoiceOrderInput = z.strictObject({
  requestId: uuidLower,
  entityId: uuidLower,
  entryOn: isoDate,
  dueOn: isoDate.nullable().optional(),
  taxCode: line(40, 'Tax code').min(1).nullable().optional(),
  memo: line(500, 'Memo').min(1).nullable().optional(),
})
export type InvoiceOrderInput = z.infer<typeof invoiceOrderInput>

export interface OrderInvoice {
  entityId: string
  documentId: string
  /** The live state of the invoice. Null if accounting no longer holds the document. */
  status: DocumentStatus | null
  number: string | null
  totalMinor: string | null
}

export interface OrderRecord {
  id: string
  /** The internal reference: a plain number given when the order is confirmed, null before. */
  number: string | null
  status: OrderStatus
  account: { id: string; name: string | null }
  deal: { id: string; name: string | null } | null
  quote: { id: string; number: string | null } | null
  orderedOn: string
  memo: string | null
  lineCount: number
  totalMinor: string
  invoice: OrderInvoice | null
  isSample: boolean
  version: number
  createdBy: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
  /** Finance staff may turn a confirmed, not yet invoiced order into a draft invoice. */
  canInvoice: boolean
  lines?: QuoteLine[]
}

interface Row {
  id: string
  number: string | null
  status: OrderStatus
  account_id: string
  account_name: string
  deal_id: string | null
  quote_id: string | null
  quote_number: string | null
  ordered_on: string
  memo: string | null
  line_count: number
  total_minor: string
  invoice_entity_id: string | null
  invoice_document_id: string | null
  is_sample: boolean
  version: number
  created_by: string
  created_at: Date
  updated_at: Date
  can_edit: boolean
}

function select(actor: Actor, p: Params): string {
  return `SELECT o.id, o.number::text AS number, o.status, o.account_id, a.name AS account_name, o.deal_id, o.quote_id,
                 (SELECT q.number::text FROM quotes q WHERE q.id = o.quote_id) AS quote_number,
                 to_char(o.ordered_on, 'YYYY-MM-DD') AS ordered_on, o.memo,
                 (SELECT count(*)::int FROM sales_order_lines l WHERE l.order_id = o.id) AS line_count,
                 (SELECT coalesce(sum(l.line_total_minor), 0)::text FROM sales_order_lines l WHERE l.order_id = o.id) AS total_minor,
                 o.invoice_entity_id, o.invoice_document_id, o.is_sample, o.version, o.created_by, o.created_at, o.updated_at,
                 (${actor.caps.salesWrite ? accountsEditable(actor, p, 'a') : 'false'}) AS can_edit
            FROM sales_orders o JOIN accounts a ON a.id = o.account_id`
}

const iso = (d: Date) => new Date(d).toISOString()

type States = Map<string, Awaited<ReturnType<typeof documentStates>>>

/** The invoice state of many orders: one accounting query per entity (in practice one). */
async function statesOf(t: Queryable, rows: Row[]): Promise<States> {
  const byEntity = new Map<string, string[]>()
  for (const r of rows) {
    if (r.invoice_entity_id && r.invoice_document_id) byEntity.set(r.invoice_entity_id, [...(byEntity.get(r.invoice_entity_id) ?? []), r.invoice_document_id])
  }
  const out: States = new Map()
  for (const [entity, ids] of byEntity) out.set(entity, await documentStates(t, entity, ids))
  return out
}

function toRecord(actor: Actor, r: Row, deals: Map<string, string>, states: States): OrderRecord {
  const state = r.invoice_entity_id && r.invoice_document_id ? states.get(r.invoice_entity_id)?.get(r.invoice_document_id) : undefined
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    account: { id: r.account_id, name: r.account_name },
    deal: r.deal_id ? { id: r.deal_id, name: deals.get(r.deal_id) ?? null } : null,
    quote: r.quote_id ? { id: r.quote_id, number: r.quote_number } : null,
    orderedOn: r.ordered_on,
    memo: r.memo,
    lineCount: r.line_count,
    totalMinor: r.total_minor,
    invoice:
      r.invoice_entity_id && r.invoice_document_id
        ? { entityId: r.invoice_entity_id, documentId: r.invoice_document_id, status: state?.status ?? null, number: state?.number ?? null, totalMinor: state?.totalMinor ?? null }
        : null,
    isSample: r.is_sample,
    version: r.version,
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    canEdit: r.can_edit,
    canInvoice: actor.caps.journalPost && actor.caps.salesRead && r.status === 'confirmed' && !r.invoice_document_id,
  }
}

export interface OrderFilter {
  status?: OrderStatus
  accountId?: string
  invoiced?: boolean
  pattern: string | null
  limit: number
  offset: number
}

/** The WHERE of the list and of its count, so they always agree. Rows follow the account's scope. */
function where(actor: Actor, p: Params, f: Omit<OrderFilter, 'limit' | 'offset'>): string {
  return [
    accountsVisible(actor, p, 'a'),
    ...(f.status ? [`o.status = ${p.add(f.status)}`] : []),
    ...(f.accountId ? [`o.account_id = ${p.add(f.accountId)}`] : []),
    ...(f.invoiced === undefined ? [] : [f.invoiced ? 'o.invoice_document_id IS NOT NULL' : 'o.invoice_document_id IS NULL']),
    ...(f.pattern ? [`(a.name ILIKE ${p.add(f.pattern)} OR o.number::text ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

const dealsOf = (t: Queryable, actor: Actor, rows: Row[]) => dealNames(t, actor, rows.flatMap((r) => (r.deal_id ? [r.deal_id] : [])))

export async function listOrders(t: Queryable, actor: Actor, f: OrderFilter) {
  if (!actor.caps.salesRead) throw forbidden()
  const p = new Params()
  const s = select(actor, p)
  const w = where(actor, p, f)
  const { rows } = await t.query<Row>(`${s} WHERE ${w} ORDER BY o.created_at DESC, o.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  const c = new Params()
  const { rows: count } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM sales_orders o JOIN accounts a ON a.id = o.account_id WHERE ${where(actor, c, f)}`, c.values)
  const [deals, states] = await Promise.all([dealsOf(t, actor, rows), statesOf(t, rows)])
  return { orders: rows.map((r) => toRecord(actor, r, deals, states)), total: count[0]!.n }
}

async function readRow(t: Queryable, actor: Actor, id: string, lock: boolean): Promise<Row> {
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${select(actor, p)} WHERE o.id = $1 AND ${accountsVisible(actor, p, 'a')}${lock ? ' FOR UPDATE OF o' : ''}`, p.values)
  if (!rows[0]) throw notFound('sales order')
  return rows[0]
}

async function readLines(t: Queryable, id: string): Promise<QuoteLine[]> {
  const { rows } = await t.query<{
    line_no: number; item_id: string | null; sku: string | null; description: string; quantity_milli: string; unit_price_minor: string; line_total_minor: string
  }>(
    `SELECT l.line_no, l.item_id, i.sku, l.description, l.quantity_milli::text AS quantity_milli, l.unit_price_minor::text AS unit_price_minor,
            l.line_total_minor::text AS line_total_minor
       FROM sales_order_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.order_id = $1 ORDER BY l.line_no`,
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

/** One order with its lines and invoice state, if the actor may see its account. Out of scope looks like missing. */
export async function getOrder(t: Queryable, actor: Actor, id: string, opts: { lock?: boolean } = {}): Promise<OrderRecord> {
  if (!actor.caps.salesRead) throw forbidden()
  const row = await readRow(t, actor, id, Boolean(opts.lock))
  const [deals, states] = await Promise.all([dealsOf(t, actor, [row]), statesOf(t, [row])])
  return { ...toRecord(actor, row, deals, states), lines: await readLines(t, id) }
}

const fieldError = (field: string, message: string) => new HttpError(400, 'Check the highlighted fields.', { fields: { [field]: message } })

async function insertLines(t: Queryable, orderId: string, lines: ComputedLine[]) {
  for (const l of lines) {
    await t.query(
      `INSERT INTO sales_order_lines (order_id, line_no, item_id, description, quantity_milli, unit_price_minor, line_total_minor)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [orderId, l.lineNo, l.itemId, l.description, l.quantityMilli, String(l.unitPriceMinor), l.lineTotalMinor.toString()],
    )
  }
}

const linesForAudit = (lines: { itemId: string | null; description: string; quantityMilli: string; unitPriceMinor: number; lineTotalMinor: string | bigint }[]) =>
  lines.map((l) => ({ itemId: l.itemId, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, lineTotalMinor: String(l.lineTotalMinor) }))

const sum = (lines: ComputedLine[]) => lines.reduce((a, l) => a + l.lineTotalMinor, 0n).toString()

/** The same body must hash the same, whatever the key order the client used. */
const hashOf = (input: object) => {
  const { requestId: _unused, ...rest } = input as { requestId: string }
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex')
}

/** The account must be open and still a customer. Checked under a FOR SHARE lock when `lock` is set. */
function assertCustomer(account: { archivedAt: string | null; isCustomer: boolean }) {
  if (account.archivedAt) throw fieldError('accountId', 'This account is archived. Restore it first.')
  if (!account.isCustomer) throw fieldError('accountId', 'An order needs an account marked as a customer.')
}

async function priorOrder(t: Queryable, actor: Actor, requestId: string, hash: string) {
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sales_order:${actor.userId}:${requestId}`])
  const { rows } = await t.query<{ id: string; request_hash: string }>('SELECT id, request_hash FROM sales_orders WHERE created_by = $1 AND request_id = $2', [actor.userId, requestId])
  if (!rows[0]) return null
  if (rows[0].request_hash !== hash) throw new HttpError(409, 'Request ID already used for another order.')
  return rows[0].id
}

/** Creates a draft with its own lines. A retry with the same requestId and body returns the same order (created false). */
export async function createOrder(t: Queryable, actor: Actor, input: OrderCreateInput, today: string, ip?: string) {
  if (!actor.caps.salesWrite) throw forbidden()
  const hash = hashOf(input)
  const prior = await priorOrder(t, actor, input.requestId, hash)
  if (prior) return { created: false, order: await getOrder(t, actor, prior) }
  const account = await requireEditableAccount(t, actor, input.accountId)
  assertCustomer(account)
  if (input.dealId) await requireDealOfAccount(t, actor, input.dealId, input.accountId)
  const computed = computeLines(input.lines)
  await assertItems(t, input.lines)
  const orderedOn = input.orderedOn ?? today
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO sales_orders (account_id, deal_id, request_id, request_hash, ordered_on, memo, is_sample, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [input.accountId, input.dealId, input.requestId, hash, orderedOn, input.memo, account.isSample, actor.userId],
  )
  const id = rows[0]!.id
  await insertLines(t, id, computed)
  await audit(t, {
    action: 'sales_order.created',
    actorId: actor.userId,
    targetType: 'sales_order',
    targetId: id,
    ip,
    changes: {
      status: [null, 'draft'],
      accountId: [null, input.accountId],
      dealId: [null, input.dealId],
      orderedOn: [null, orderedOn],
      memo: [null, input.memo],
      lines: [null, linesForAudit(computed)],
      totalMinor: [null, sum(computed)],
    },
  })
  return { created: true, order: await getOrder(t, actor, id) }
}

/**
 * Creates a draft from an accepted quote, copying its lines as a snapshot. The quote is locked
 * FOR UPDATE, so two parallel conversions are serialized and the second sees the first (409).
 * UNIQUE(quote_id) is the backstop. Lock order: the request key, the quote, the account, the writes.
 */
export async function createOrderFromQuote(t: Queryable, actor: Actor, input: OrderFromQuoteInput, today: string, ip?: string) {
  if (!actor.caps.salesWrite) throw forbidden()
  const hash = hashOf(input)
  const prior = await priorOrder(t, actor, input.requestId, hash)
  if (prior) return { created: false, order: await getOrder(t, actor, prior) }
  const quote = await getQuote(t, actor, input.quoteId, today, { lock: true })
  if (!quote.canEdit) throw forbidden()
  if (quote.status !== 'accepted') throw new HttpError(409, `Only an accepted quote can become an order. This quote is ${quote.status}.`)
  const { rows: existing } = await t.query<{ id: string }>('SELECT id FROM sales_orders WHERE quote_id = $1', [quote.id])
  if (existing[0]) throw new HttpError(409, 'This quote already has an order.')
  const account = await requireEditableAccount(t, actor, quote.account.id)
  assertCustomer(account)
  const orderedOn = input.orderedOn ?? today
  const memo = input.memo ?? quote.memo
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO sales_orders (account_id, deal_id, quote_id, request_id, request_hash, ordered_on, memo, is_sample, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [quote.account.id, quote.deal?.id ?? null, quote.id, input.requestId, hash, orderedOn, memo, account.isSample, actor.userId],
  )
  const id = rows[0]!.id
  await t.query(
    `INSERT INTO sales_order_lines (order_id, line_no, item_id, description, quantity_milli, unit_price_minor, line_total_minor)
     SELECT $1, line_no, item_id, description, quantity_milli, unit_price_minor, line_total_minor FROM quote_lines WHERE quote_id = $2 ORDER BY line_no`,
    [id, quote.id],
  )
  await audit(t, {
    action: 'sales_order.created',
    actorId: actor.userId,
    targetType: 'sales_order',
    targetId: id,
    ip,
    changes: {
      status: [null, 'draft'],
      accountId: [null, quote.account.id],
      dealId: [null, quote.deal?.id ?? null],
      quoteId: [null, quote.id],
      orderedOn: [null, orderedOn],
      memo: [null, memo],
      lines: [null, linesForAudit(quote.lines ?? [])],
      totalMinor: [null, quote.totalMinor],
    },
  })
  return { created: true, order: await getOrder(t, actor, id) }
}

/** Role and row check before a body is read: 403 without salesWrite, 404 outside the scope, 403 when the row is not editable. */
export async function checkWritable(t: Queryable, actor: Actor, id: string): Promise<void> {
  if (!actor.caps.salesWrite) throw forbidden()
  const order = await getOrder(t, actor, id)
  if (!order.canEdit) throw forbidden()
}

/** Loads the order FOR UPDATE and checks the actor may write it and the version they saw. */
async function lockForWrite(t: Queryable, actor: Actor, id: string, v: number): Promise<OrderRecord> {
  if (!actor.caps.salesWrite) throw forbidden()
  const order = await getOrder(t, actor, id, { lock: true })
  if (!order.canEdit) throw forbidden()
  if (order.version !== v) throw conflict(order, 'order')
  return order
}

/** Replaces the header fields and every line of a draft, with one version bump. */
export async function replaceOrder(t: Queryable, actor: Actor, id: string, input: OrderUpdateInput, ip?: string) {
  const before = await lockForWrite(t, actor, id, input.version)
  if (before.status !== 'draft') throw new HttpError(409, 'Only a draft order can be edited.', { current: before })
  if (input.dealId) await requireDealOfAccount(t, actor, input.dealId, before.account.id)
  const computed = computeLines(input.lines)
  await assertItems(t, input.lines, new Set((before.lines ?? []).flatMap((l) => (l.itemId ? [l.itemId] : []))))
  await t.query('DELETE FROM sales_order_lines WHERE order_id = $1', [id])
  await insertLines(t, id, computed)
  await t.query('UPDATE sales_orders SET deal_id = $2, ordered_on = $3, memo = $4, version = version + 1, updated_at = now() WHERE id = $1 AND version = $5', [
    id, input.dealId, input.orderedOn, input.memo, input.version,
  ])
  const changes: Record<string, unknown> = {}
  if ((before.deal?.id ?? null) !== input.dealId) changes.dealId = [before.deal?.id ?? null, input.dealId]
  if (before.orderedOn !== input.orderedOn) changes.orderedOn = [before.orderedOn, input.orderedOn]
  if (before.memo !== input.memo) changes.memo = [before.memo, input.memo]
  changes.lines = [linesForAudit(before.lines ?? []), linesForAudit(computed)]
  changes.totalMinor = [before.totalMinor, sum(computed)]
  await audit(t, { action: 'sales_order.updated', actorId: actor.userId, targetType: 'sales_order', targetId: id, changes, ip })
  return getOrder(t, actor, id)
}

type Move = 'confirm' | 'cancel'
const TARGET: Record<Move, OrderStatus> = { confirm: 'confirmed', cancel: 'cancelled' }
const FROM: Record<Move, OrderStatus[]> = { confirm: ['draft'], cancel: ['draft', 'confirmed'] }

/**
 * A status move with a version check. Confirming gives the number from operations_counters as the
 * last write, so a failure earlier never leaves a gap. Cancelling a draft takes no number. An
 * invoiced order cannot be cancelled.
 */
export async function moveOrder(t: Queryable, actor: Actor, id: string, v: number, move: Move, ip?: string) {
  const before = await lockForWrite(t, actor, id, v)
  if (!FROM[move].includes(before.status)) {
    throw new HttpError(409, `A ${before.status} order cannot be ${TARGET[move]}.`, { current: before })
  }
  if (move === 'cancel' && before.invoice) throw new HttpError(409, 'This order has an invoice, so it cannot be cancelled. Void the invoice in accounting instead.', { current: before })
  let number = before.number
  if (move === 'confirm') {
    if (!before.lineCount) throw new HttpError(400, 'Add at least one line before confirming.', { fields: { lines: 'Add at least one line before confirming.' } })
    if (BigInt(before.totalMinor) <= 0n) throw new HttpError(400, 'The order total must be above zero before it is confirmed, because an order with no value cannot be invoiced.', { fields: { lines: 'The order total must be above zero.' } })
    // Order first, then the account. A flag flip or archive waits for this confirm, or this confirm sees it.
    const { rows: acct } = await t.query<{ is_customer: boolean; archived_at: Date | null }>('SELECT is_customer, archived_at FROM accounts WHERE id = $1 FOR SHARE', [before.account.id])
    if (acct[0]?.archived_at) throw new HttpError(400, 'This customer is archived. Restore it before confirming.', { fields: { accountId: 'This customer is archived. Restore it before confirming.' } })
    if (!acct[0]?.is_customer) throw new HttpError(400, 'This account is no longer a customer, so the order cannot be confirmed.', { fields: { accountId: 'This account is no longer a customer.' } })
    const { rows } = await t.query<{ last_number: string }>(
      `INSERT INTO operations_counters (kind, last_number) VALUES ('sales_order', 1)
       ON CONFLICT (kind) DO UPDATE SET last_number = operations_counters.last_number + 1 RETURNING last_number::text`,
    )
    number = rows[0]!.last_number
    await t.query('UPDATE sales_orders SET status = $2, number = $3, version = version + 1, updated_at = now() WHERE id = $1', [id, TARGET[move], number])
  } else {
    await t.query('UPDATE sales_orders SET status = $2, version = version + 1, updated_at = now() WHERE id = $1', [id, TARGET[move]])
  }
  const changes: Record<string, unknown> = { status: [before.status, TARGET[move]], totalMinor: before.totalMinor }
  if (move === 'confirm') changes.number = [null, number]
  else if (number) changes.number = number
  await audit(t, { action: `sales_order.${TARGET[move]}`, actorId: actor.userId, targetType: 'sales_order', targetId: id, changes, ip })
  return getOrder(t, actor, id)
}

/**
 * Turns a confirmed order into one draft invoice. Needs journalPost and salesRead. Lock order: the
 * order FOR UPDATE, then createDocument (request key, CRM checks, mapping and tax locks, the insert),
 * then the link. All in one transaction: if createDocument refuses, nothing is written. A retry with
 * the same requestId returns the same invoice. Any other requestId on a linked order is 409, and so
 * is an order whose invoice was voided (re-invoicing is an open question).
 */
export async function convertOrderToInvoice(t: Queryable, actor: Actor, id: string, input: InvoiceOrderInput, ip?: string) {
  if (!actor.caps.journalPost || !actor.caps.salesRead) throw forbidden()
  const order = await getOrder(t, actor, id, { lock: true })
  if (order.status !== 'confirmed') throw new HttpError(409, `Only a confirmed order can be invoiced. This order is ${order.status}.`, { current: order })
  if (order.invoice) {
    const same = order.invoice.entityId === input.entityId && (await documentIdForRequest(t, input.entityId, actor.userId, input.requestId)) === order.invoice.documentId
    if (!same) throw new HttpError(409, 'This order already has an invoice.', { current: order })
  }
  const lines = order.lines ?? []
  const parsed = documentInput.safeParse({
    requestId: input.requestId,
    kind: 'invoice',
    accountId: order.account.id,
    ...(order.deal ? { dealId: order.deal.id } : {}),
    entryOn: input.entryOn,
    ...(input.dueOn ? { dueOn: input.dueOn } : {}),
    memo: input.memo ?? `Sales order ${order.number}`,
    ...(input.taxCode ? { taxCode: input.taxCode } : {}),
    items: lines.map((l) => ({ description: l.description, netMinor: l.lineTotalMinor })),
  })
  if (!parsed.success) throw new HttpError(400, `The order cannot be turned into an invoice: ${parsed.error.issues[0]?.message ?? 'check the memo, tax code and dates.'}`)
  const made = await createDocument(t, actor, input.entityId, parsed.data, ip)
  if (order.invoice) return { created: false, order: await getOrder(t, actor, id) }
  // A document that already existed under this request ID is not this order's invoice.
  if (!made.created) throw new HttpError(409, 'Request ID already used for another document.')
  await t.query('UPDATE sales_orders SET invoice_entity_id = $2, invoice_document_id = $3, version = version + 1, updated_at = now() WHERE id = $1', [
    id, input.entityId, made.document.id,
  ])
  await audit(t, {
    action: 'sales_order.invoiced',
    actorId: actor.userId,
    targetType: 'sales_order',
    targetId: id,
    ip,
    changes: { invoiceEntityId: [null, input.entityId], invoiceDocumentId: [null, made.document.id], totalMinor: made.document.totalMinor, orderTotalMinor: order.totalMinor },
  })
  return { created: true, order: await getOrder(t, actor, id) }
}
