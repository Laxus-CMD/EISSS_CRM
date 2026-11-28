import { createHash } from 'node:crypto'
import { z } from 'zod'
import { Params } from '../access/scope.ts'
import { accountNames, requireBillableAccount } from '../core/accounts/service.ts'
import { audit } from '../core/audit/audit.ts'
import { conflict } from '../core/versioned.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { isoDate, multiline, uuid, version } from '../validation.ts'
import { requireLinkableProject } from './projects.ts'
import { assertItems, computeLines, quoteLineInput, MAX_QUOTE_LINES, type ComputedLine } from './quotes.ts'

/**
 * Purchase orders: an order to a supplier at agreed unit prices. Internal reference only, no tax.
 * The price on a line is what the supplier agreed to, not a cost. A number is given when the PO
 * is first submitted, as the last write of that transaction. A PO is approved or rejected by
 * someone who is neither its creator nor its submitter (service check and a database CHECK).
 * Lines reuse the quote line rules: thousandths as text, BigInt totals, no rounding.
 */

export const PO_STATUSES = ['draft', 'submitted', 'approved', 'rejected', 'cancelled'] as const
export type PoStatus = (typeof PO_STATUSES)[number]

const uuidLower = uuid.transform((v) => v.toLowerCase())

const header = {
  orderedOn: isoDate.optional(),
  expectedOn: isoDate.nullable().default(null),
  memo: multiline(2000, 'Memo').default(null),
  projectId: uuidLower.nullable().default(null),
  lines: z.array(quoteLineInput).max(MAX_QUOTE_LINES, `A purchase order has at most ${MAX_QUOTE_LINES} lines.`),
}
export const poCreateInput = z.strictObject({ requestId: uuidLower, supplierId: uuidLower, ...header })
export type PoCreateInput = z.infer<typeof poCreateInput>
// projectId in a PUT: left out keeps the link, null clears it, an id sets it.
export const poUpdateInput = z.strictObject({ version, ...header, projectId: uuidLower.nullable().optional(), orderedOn: isoDate, lines: header.lines.min(1, 'Add at least one line.') })
export type PoUpdateInput = z.infer<typeof poUpdateInput>
export const rejectInput = z.strictObject({ version, reason: z.string({ error: 'Give a reason.' }).trim().min(1, 'Give a reason.').max(500, 'Keep the reason under 500 characters.') })

export interface PoLine {
  lineNo: number
  itemId: string | null
  itemSku: string | null
  description: string
  quantityMilli: string
  unitPriceMinor: number
  lineTotalMinor: string
  /** The PO line id. A receipt names its lines by it. */
  id: string
  /** Total received so far on this line, thousandths as text. Never stored: summed from receipt lines. */
  receivedMilli: string
  /** Ordered minus received, thousandths as text. */
  remainingMilli: string
  /** The item tracks stock, so receiving adds to stock. False for no item, a service or an untracked item. */
  tracksStock: boolean
}

export const RECEIVING_STATES = ['open', 'partial', 'received'] as const
export type ReceivingState = (typeof RECEIVING_STATES)[number]

export interface PurchaseOrderRecord {
  id: string
  /** The internal reference: a plain number given when the PO is submitted, null before. */
  number: string | null
  status: PoStatus
  supplier: { id: string; name: string | null }
  /** The project this PO's cost belongs to, or null. Only a draft can change it. */
  project: { id: string; code: string; name: string } | null
  orderedOn: string
  expectedOn: string | null
  memo: string | null
  lineCount: number
  totalMinor: string
  /** Derived from receipt lines against ordered quantities, never stored. Null unless the PO is approved. */
  receiving: ReceivingState | null
  submittedBy: string | null
  submittedAt: string | null
  /** Who decided, for an approval or a rejection. The status says which. */
  decidedBy: string | null
  decidedAt: string | null
  rejectReason: string | null
  isSample: boolean
  version: number
  createdBy: string
  createdAt: string
  updatedAt: string
  /** The actor holds purchasingWrite. Edit, submit and cancel also depend on the status. */
  canEdit: boolean
  /** The actor may approve or reject this PO now: right held, submitted, and neither the creator nor the submitter. */
  canDecide: boolean
  lines?: PoLine[]
}

interface Row {
  id: string
  number: string | null
  status: PoStatus
  supplier_id: string
  project_id: string | null
  project_code: string | null
  project_name: string | null
  ordered_on: string
  expected_on: string | null
  memo: string | null
  line_count: number
  total_minor: string
  ordered_milli: string
  received_milli: string
  submitted_by: string | null
  submitted_at: Date | null
  approved_by: string | null
  approved_at: Date | null
  reject_reason: string | null
  is_sample: boolean
  version: number
  created_by: string
  created_at: Date
  updated_at: Date
}

/** Ordered and received quantities of a PO, summed. Receiving status is derived from these, never stored. */
const ORDERED_N = `(SELECT coalesce(sum(l.quantity_milli), 0) FROM purchase_order_lines l WHERE l.purchase_order_id = p.id)`
const RECEIVED_N = `(SELECT coalesce(sum(rl.quantity_milli), 0) FROM goods_receipt_lines rl JOIN goods_receipts gr ON gr.id = rl.receipt_id WHERE gr.po_id = p.id)`

function receivingOf(r: Pick<Row, 'status' | 'ordered_milli' | 'received_milli'>): ReceivingState | null {
  if (r.status !== 'approved') return null
  const received = BigInt(r.received_milli)
  if (received === 0n) return 'open'
  return received >= BigInt(r.ordered_milli) ? 'received' : 'partial'
}

const RECEIVE_WHERE: Record<ReceivingState, string> = {
  open: `${RECEIVED_N} = 0`,
  partial: `${RECEIVED_N} > 0 AND ${RECEIVED_N} < ${ORDERED_N}`,
  received: `${RECEIVED_N} >= ${ORDERED_N}`,
}

const SELECT = `SELECT p.id, p.number::text AS number, p.status, p.supplier_id, p.project_id, pr.code AS project_code, pr.name AS project_name,
                       to_char(p.ordered_on, 'YYYY-MM-DD') AS ordered_on, to_char(p.expected_on, 'YYYY-MM-DD') AS expected_on, p.memo,
                       (SELECT count(*)::int FROM purchase_order_lines l WHERE l.purchase_order_id = p.id) AS line_count,
                       (SELECT coalesce(sum(l.line_total_minor), 0)::text FROM purchase_order_lines l WHERE l.purchase_order_id = p.id) AS total_minor,
                       ${ORDERED_N}::text AS ordered_milli, ${RECEIVED_N}::text AS received_milli,
                       p.submitted_by, p.submitted_at, p.approved_by, p.approved_at, p.reject_reason,
                       p.is_sample, p.version, p.created_by, p.created_at, p.updated_at
                  FROM purchase_orders p JOIN accounts a ON a.id = p.supplier_id LEFT JOIN projects pr ON pr.id = p.project_id`

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

/** Whether this actor may decide this PO now. The same rule the service enforces. */
const mayDecide = (actor: Actor, r: Pick<Row, 'status' | 'created_by' | 'submitted_by'>) =>
  actor.caps.purchasingApprove && r.status === 'submitted' && r.created_by !== actor.userId && r.submitted_by !== actor.userId

function toRecord(actor: Actor, r: Row, names: Map<string, string>): PurchaseOrderRecord {
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    supplier: { id: r.supplier_id, name: names.get(r.supplier_id) ?? null },
    project: r.project_id ? { id: r.project_id, code: r.project_code!, name: r.project_name! } : null,
    orderedOn: r.ordered_on,
    expectedOn: r.expected_on,
    memo: r.memo,
    lineCount: r.line_count,
    totalMinor: r.total_minor,
    receiving: receivingOf(r),
    submittedBy: r.submitted_by,
    submittedAt: iso(r.submitted_at),
    decidedBy: r.approved_by,
    decidedAt: iso(r.approved_at),
    rejectReason: r.reject_reason,
    isSample: r.is_sample,
    version: r.version,
    createdBy: r.created_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    canEdit: actor.caps.purchasingWrite,
    canDecide: mayDecide(actor, r),
  }
}

export interface PoFilter {
  status?: PoStatus
  /** Approved POs by receiving state, worked out from receipt lines. */
  receiving?: ReceivingState
  supplierId?: string
  /** Only POs this actor may approve or reject now: submitted, and not made or submitted by them. */
  decidable?: boolean
  pattern: string | null
  limit: number
  offset: number
}

/** The WHERE of the list and of its count, so they always agree. Rows are not scoped: reads are for all. */
function where(actor: Actor, p: Params, f: Omit<PoFilter, 'limit' | 'offset'>): string {
  return [
    'true',
    ...(f.status ? [`p.status = ${p.add(f.status)}`] : []),
    ...(f.receiving ? [`p.status = 'approved' AND ${RECEIVE_WHERE[f.receiving]}`] : []),
    ...(f.supplierId ? [`p.supplier_id = ${p.add(f.supplierId)}`] : []),
    ...(f.decidable ? [`p.status = 'submitted' AND p.created_by <> ${p.add(actor.userId)} AND p.submitted_by <> ${p.add(actor.userId)}`] : []),
    ...(f.pattern ? [`(a.name ILIKE ${p.add(f.pattern)} OR p.number::text ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

export async function listPurchaseOrders(t: Queryable, actor: Actor, f: PoFilter) {
  if (!actor.caps.purchasingRead) throw forbidden()
  if (f.decidable && !actor.caps.purchasingApprove) throw forbidden()
  const p = new Params()
  const w = where(actor, p, f)
  const { rows } = await t.query<Row>(`${SELECT} WHERE ${w} ORDER BY p.created_at DESC, p.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  const c = new Params()
  const { rows: count } = await t.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM purchase_orders p JOIN accounts a ON a.id = p.supplier_id WHERE ${where(actor, c, f)}`,
    c.values,
  )
  const names = await accountNames(t, actor, rows.map((r) => r.supplier_id))
  return { purchaseOrders: rows.map((r) => toRecord(actor, r, names)), total: count[0]!.n }
}

async function readRow(t: Queryable, id: string, lock: boolean): Promise<Row> {
  if (lock) {
    // The lock is its own statement. The record, with its derived receiving state, is read in a second statement
    // that takes its snapshot after the lock is held, so a receipt committed while we waited is counted.
    const { rows: locked } = await t.query('SELECT 1 FROM purchase_orders WHERE id = $1 FOR UPDATE', [id])
    if (!locked[0]) throw notFound('purchase order')
  }
  const { rows } = await t.query<Row>(`${SELECT} WHERE p.id = $1`, [id])
  if (!rows[0]) throw notFound('purchase order')
  return rows[0]
}

async function readLines(t: Queryable, id: string): Promise<PoLine[]> {
  const { rows } = await t.query<{
    id: string; line_no: number; item_id: string | null; sku: string | null; tracks_stock: boolean | null; description: string; quantity_milli: string
    unit_price_minor: string; line_total_minor: string; received_milli: string
  }>(
    `SELECT l.id, l.line_no, l.item_id, i.sku, i.tracks_stock, l.description, l.quantity_milli::text AS quantity_milli, l.unit_price_minor::text AS unit_price_minor,
            l.line_total_minor::text AS line_total_minor,
            (SELECT coalesce(sum(rl.quantity_milli), 0)::text FROM goods_receipt_lines rl WHERE rl.po_line_id = l.id) AS received_milli
       FROM purchase_order_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.purchase_order_id = $1 ORDER BY l.line_no`,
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
    id: r.id,
    receivedMilli: r.received_milli,
    remainingMilli: (BigInt(r.quantity_milli) - BigInt(r.received_milli)).toString(),
    tracksStock: r.tracks_stock === true,
  }))
}

/** One purchase order with its lines. Needs purchasingRead. */
export async function getPurchaseOrder(t: Queryable, actor: Actor, id: string, opts: { lock?: boolean } = {}): Promise<PurchaseOrderRecord> {
  if (!actor.caps.purchasingRead) throw forbidden()
  const row = await readRow(t, id, Boolean(opts.lock))
  const names = await accountNames(t, actor, [row.supplier_id])
  return { ...toRecord(actor, row, names), lines: await readLines(t, id) }
}

const fieldError = (field: string, message: string) => new HttpError(400, 'Check the highlighted fields.', { fields: { [field]: message } })

async function insertLines(t: Queryable, poId: string, lines: ComputedLine[]) {
  for (const l of lines) {
    await t.query(
      `INSERT INTO purchase_order_lines (purchase_order_id, line_no, item_id, description, quantity_milli, unit_price_minor, line_total_minor)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [poId, l.lineNo, l.itemId, l.description, l.quantityMilli, String(l.unitPriceMinor), l.lineTotalMinor.toString()],
    )
  }
}

const linesForAudit = (lines: { itemId: string | null; description: string; quantityMilli: string; unitPriceMinor: number; lineTotalMinor: string | bigint }[]) =>
  lines.map((l) => ({ itemId: l.itemId, description: l.description, quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, lineTotalMinor: String(l.lineTotalMinor) }))

const sum = (lines: ComputedLine[]) => lines.reduce((a, l) => a + l.lineTotalMinor, 0n).toString()

const hashOf = (input: PoCreateInput) => {
  const { requestId: _unused, ...rest } = input
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex')
}

/**
 * Creates a draft. The supplier must be an open account marked as a supplier. A retry with the
 * same requestId and body returns the same PO (created false). A different body is 409.
 */
export async function createPurchaseOrder(t: Queryable, actor: Actor, input: PoCreateInput, today: string, ip?: string) {
  if (!actor.caps.purchasingWrite) throw forbidden()
  const hash = hashOf(input)
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`purchase_order:${actor.userId}:${input.requestId}`])
  const { rows: prior } = await t.query<{ id: string; request_hash: string }>('SELECT id, request_hash FROM purchase_orders WHERE created_by = $1 AND request_id = $2', [actor.userId, input.requestId])
  if (prior[0]) {
    if (prior[0].request_hash !== hash) throw new HttpError(409, 'Request ID already used for another purchase order.')
    return { created: false, purchaseOrder: await getPurchaseOrder(t, actor, prior[0].id) }
  }
  const supplier = await requireBillableAccount(t, actor, input.supplierId, 'supplier')
  const orderedOn = input.orderedOn ?? today
  if (input.expectedOn && input.expectedOn < orderedOn) throw fieldError('expectedOn', 'The expected date cannot be before the order date.')
  const computed = computeLines(input.lines)
  await assertItems(t, input.lines)
  if (input.projectId) await requireLinkableProject(t, actor, input.projectId)
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO purchase_orders (supplier_id, request_id, request_hash, ordered_on, expected_on, memo, is_sample, created_by, project_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [input.supplierId, input.requestId, hash, orderedOn, input.expectedOn, input.memo, supplier.isSample, actor.userId, input.projectId],
  )
  const id = rows[0]!.id
  await insertLines(t, id, computed)
  await audit(t, {
    action: 'purchase_order.created',
    actorId: actor.userId,
    targetType: 'purchase_order',
    targetId: id,
    ip,
    changes: {
      status: [null, 'draft'],
      supplierId: [null, input.supplierId],
      projectId: [null, input.projectId],
      orderedOn: [null, orderedOn],
      expectedOn: [null, input.expectedOn],
      memo: [null, input.memo],
      lines: [null, linesForAudit(computed)],
      totalMinor: [null, sum(computed)],
    },
  })
  return { created: true, purchaseOrder: await getPurchaseOrder(t, actor, id) }
}

/** Role check before a body is read: 403 without purchasingWrite, 404 for a missing PO. */
export async function checkWritable(t: Queryable, actor: Actor, id: string): Promise<void> {
  if (!actor.caps.purchasingWrite) throw forbidden()
  await getPurchaseOrder(t, actor, id)
}

async function lockForWrite(t: Queryable, actor: Actor, id: string, v: number): Promise<PurchaseOrderRecord> {
  if (!actor.caps.purchasingWrite) throw forbidden()
  const po = await getPurchaseOrder(t, actor, id, { lock: true })
  if (po.version !== v) throw conflict(po, 'purchase order')
  return po
}

/** Replaces the header fields and every line of a draft, with one version bump. */
export async function replacePurchaseOrder(t: Queryable, actor: Actor, id: string, input: PoUpdateInput, ip?: string) {
  const before = await lockForWrite(t, actor, id, input.version)
  if (before.status !== 'draft') throw new HttpError(409, 'Only a draft purchase order can be edited.', { current: before })
  if (input.expectedOn && input.expectedOn < input.orderedOn) throw fieldError('expectedOn', 'The expected date cannot be before the order date.')
  const computed = computeLines(input.lines)
  await assertItems(t, input.lines, new Set((before.lines ?? []).flatMap((l) => (l.itemId ? [l.itemId] : []))))
  // An unchanged project is kept even if it has closed since. A new one must be active (read FOR SHARE after the PO lock).
  const projectId = input.projectId === undefined ? (before.project?.id ?? null) : input.projectId
  if (projectId && projectId !== before.project?.id) await requireLinkableProject(t, actor, projectId)
  await t.query('DELETE FROM purchase_order_lines WHERE purchase_order_id = $1', [id])
  await insertLines(t, id, computed)
  await t.query('UPDATE purchase_orders SET ordered_on = $2, expected_on = $3, memo = $4, project_id = $6, version = version + 1, updated_at = now() WHERE id = $1 AND version = $5', [
    id, input.orderedOn, input.expectedOn, input.memo, input.version, projectId,
  ])
  const changes: Record<string, unknown> = {}
  if (before.orderedOn !== input.orderedOn) changes.orderedOn = [before.orderedOn, input.orderedOn]
  if (before.expectedOn !== input.expectedOn) changes.expectedOn = [before.expectedOn, input.expectedOn]
  if (before.memo !== input.memo) changes.memo = [before.memo, input.memo]
  if ((before.project?.id ?? null) !== projectId) changes.projectId = [before.project?.id ?? null, projectId]
  changes.lines = [linesForAudit(before.lines ?? []), linesForAudit(computed)]
  changes.totalMinor = [before.totalMinor, sum(computed)]
  await audit(t, { action: 'purchase_order.updated', actorId: actor.userId, targetType: 'purchase_order', targetId: id, changes, ip })
  return getPurchaseOrder(t, actor, id)
}

type Move = 'submit' | 'approve' | 'reject' | 'cancel'
const TARGET: Record<Move, PoStatus> = { submit: 'submitted', approve: 'approved', reject: 'rejected', cancel: 'cancelled' }
const FROM: Record<Move, PoStatus[]> = { submit: ['draft'], approve: ['submitted'], reject: ['submitted'], cancel: ['draft', 'submitted', 'approved'] }
export const SELF_DECISION_MESSAGE = 'You cannot approve or reject a purchase order you created or submitted. Another approver must decide it.'

/**
 * A status move with a version check, on a row locked FOR UPDATE, so approve racing cancel has
 * exactly one winner. Submitting gives the number from operations_counters as the last write, so a
 * failure earlier never leaves a gap. Cancelling a draft takes no number. An approved PO with
 * anything received cannot be cancelled (here and in the database).
 */
export async function movePurchaseOrder(t: Queryable, actor: Actor, id: string, v: number, move: Move, reason?: string, ip?: string) {
  if (move === 'approve' || move === 'reject') {
    if (!actor.caps.purchasingApprove) throw forbidden()
  } else if (!actor.caps.purchasingWrite) throw forbidden()
  const before = await getPurchaseOrder(t, actor, id, { lock: true })
  // Maker and checker comes before the version check: the answer is the same whatever the version.
  if ((move === 'approve' || move === 'reject') && (before.createdBy === actor.userId || before.submittedBy === actor.userId)) throw new HttpError(403, SELF_DECISION_MESSAGE)
  if (before.version !== v) throw conflict(before, 'purchase order')
  if (!FROM[move].includes(before.status)) {
    throw new HttpError(409, `A ${before.status} purchase order cannot be ${TARGET[move]}.`, { current: before })
  }
  // The record was read after the PO row lock, in its own statement, and a receipt takes the same lock first, so a
  // receipt cannot appear between this check and the commit. The trigger in migration 016 is the backstop.
  if (move === 'cancel' && before.receiving && before.receiving !== 'open') {
    throw new HttpError(409, 'Goods were received against this purchase order, so it cannot be cancelled.', { current: before })
  }
  const changes: Record<string, unknown> = { status: [before.status, TARGET[move]], totalMinor: before.totalMinor }
  if (move === 'submit') {
    if (!before.lineCount) throw new HttpError(400, 'Add at least one line before submitting.', { fields: { lines: 'Add at least one line before submitting.' } })
    if (BigInt(before.totalMinor) <= 0n) throw new HttpError(400, 'The total must be above zero before submitting.', { fields: { lines: 'The total must be above zero before submitting.' } })
    // PO first, then the supplier. A flag flip or archive waits for this submit, or this submit sees it.
    await recheckSupplier(t, before.supplier.id, 'submitted')
    const { rows } = await t.query<{ last_number: string }>(
      `INSERT INTO operations_counters (kind, last_number) VALUES ('purchase_order', 1)
       ON CONFLICT (kind) DO UPDATE SET last_number = operations_counters.last_number + 1 RETURNING last_number::text`,
    )
    const number = rows[0]!.last_number
    // Same transaction as the audit below: if that fails the counter rolls back, so no number is lost.
    await t.query(
      'UPDATE purchase_orders SET status = $2, number = $3, submitted_by = $4, submitted_at = now(), version = version + 1, updated_at = now() WHERE id = $1',
      [id, TARGET[move], number, actor.userId],
    )
    changes.number = [null, number]
    changes.submittedBy = [null, actor.userId]
  } else if (move === 'approve' || move === 'reject') {
    if (move === 'approve') await recheckSupplier(t, before.supplier.id, 'approved')
    await t.query(
      'UPDATE purchase_orders SET status = $2, approved_by = $3, approved_at = now(), reject_reason = $4, version = version + 1, updated_at = now() WHERE id = $1',
      [id, TARGET[move], actor.userId, move === 'reject' ? reason : null],
    )
    changes.decidedBy = [null, actor.userId]
    if (move === 'reject') changes.rejectReason = [null, reason]
    if (before.number) changes.number = before.number
  } else {
    try {
      await t.query('UPDATE purchase_orders SET status = $2, version = version + 1, updated_at = now() WHERE id = $1', [id, TARGET[move]])
    } catch (e) {
      // The 016 trigger refuses a cancel once a receipt exists, with its own SQLSTATE.
      if ((e as { code?: string }).code === 'P0409') throw new HttpError(409, 'Goods were received against this purchase order, so it cannot be cancelled.')
      throw e
    }
    if (before.number) changes.number = before.number
  }
  await audit(t, { action: `purchase_order.${TARGET[move]}`, actorId: actor.userId, targetType: 'purchase_order', targetId: id, changes, ip })
  return getPurchaseOrder(t, actor, id)
}

/**
 * The supplier must still be open and still carry the supplier flag (a both-flag account is fine).
 * Read FOR SHARE after the PO lock, so a flag flip or archive waits for this move, or this move sees it.
 * Reject and cancel never call this: they must work whatever happens to the supplier.
 */
async function recheckSupplier(t: Queryable, supplierId: string, verb: 'submitted' | 'approved') {
  const { rows } = await t.query<{ is_supplier: boolean; archived_at: Date | null }>('SELECT is_supplier, archived_at FROM accounts WHERE id = $1 FOR SHARE', [supplierId])
  if (rows[0]?.archived_at) throw new HttpError(400, `This supplier is archived. Restore it before the purchase order is ${verb}.`, { fields: { supplierId: 'This supplier is archived.' } })
  if (!rows[0]?.is_supplier) throw new HttpError(400, `This account is no longer a supplier, so the purchase order cannot be ${verb}.`, { fields: { supplierId: 'This account is no longer a supplier.' } })
}
