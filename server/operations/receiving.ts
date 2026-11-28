import { createHash } from 'node:crypto'
import { z } from 'zod'
import { formatMilli, MAX_MILLI } from '../../shared/quantity.ts'
import { documentIdForRequest, documentInput, documentStates, createDocument, type DocumentStatus } from '../accounting/documents.ts'
import { audit } from '../core/audit/audit.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { isoDate, line, multiline, uuid } from '../validation.ts'
import { lockStockItems } from './locks.ts'
import { tagNewBill } from './projects.ts'
import { getPurchaseOrder, type PurchaseOrderRecord } from './purchasing.ts'
import { ROUNDING_MESSAGE } from './quotes.ts'
import { recordReceiptMovements } from './stock.ts'

/**
 * Goods receiving. A receipt is posted when it is made: it takes the next number from
 * operations_counters (kind goods_receipt), writes its lines, and adds stock for lines whose item tracks
 * stock, all in one transaction. A receipt never changes afterwards, except for the one-time link to a bill.
 * Received quantity of a PO line never passes the ordered quantity (service check and trigger).
 * Finance turns a receipt into one draft bill through accounting's createDocument, in the same transaction.
 *
 * Lock order for a receive: the request key, the PO row FOR UPDATE, the PO lines by id FOR UPDATE, the stock
 * lock of every line item in hash order (no item row lock before it), the counter, then the receipt, its
 * lines and the stock movements. The counter is taken when the receipt row is inserted, because the number
 * is a column of the receipt and a movement needs a receipt line to point at.
 */

const uuidLower = uuid.transform((v) => v.toLowerCase())

const milli = z
  .string({ error: 'Send the quantity as thousandths of a unit, as text.' })
  .regex(/^[1-9]\d{0,12}$/, 'Enter a quantity above zero.')
  .refine((v) => !/^[1-9]\d{0,12}$/.test(v) || BigInt(v) <= MAX_MILLI, 'That quantity is too large.')

export const MAX_RECEIPT_LINES = 50
/** The memo limit of a document in accounting. The composed bill memo must fit. */
export const MAX_BILL_MEMO = 500

export const receiptInput = z.strictObject({
  requestId: uuidLower,
  receivedOn: isoDate,
  memo: multiline(2000, 'Memo').default(null),
  supplierInvoiceRef: line(100, 'The supplier invoice reference').nullable().default(null),
  lines: z
    .array(z.strictObject({ poLineId: uuidLower, quantityMilli: milli }))
    .min(1, 'Add at least one received line.')
    .max(MAX_RECEIPT_LINES, `A receipt has at most ${MAX_RECEIPT_LINES} lines.`),
})
export type ReceiptInput = z.infer<typeof receiptInput>

export const billReceiptInput = z.strictObject({
  requestId: uuidLower,
  entityId: uuidLower,
  entryOn: isoDate,
  dueOn: isoDate.nullable().optional(),
  taxCode: line(40, 'Tax code').min(1).nullable().optional(),
  memo: line(500, 'Memo').min(1).nullable().optional(),
})
export type BillReceiptInput = z.infer<typeof billReceiptInput>

export interface ReceiptLine {
  id: string
  lineNo: number
  poLineId: string
  poLineNo: number
  itemId: string | null
  itemSku: string | null
  description: string
  quantityMilli: string
  unitPriceMinor: number
  /** Quantity times the agreed price, exact. This is the net of the bill item. */
  lineTotalMinor: string
  /** Whether this line added stock. */
  stockIn: boolean
}

export interface ReceiptBill {
  entityId: string
  documentId: string
  /** The live state of the bill. Null if accounting no longer holds the document. */
  status: DocumentStatus | null
  number: string | null
  totalMinor: string | null
}

export interface ReceiptRecord {
  id: string
  /** The internal reference: a plain number given when the receipt is made. */
  number: string
  po: { id: string; number: string | null; supplier: { id: string; name: string | null } }
  receivedOn: string
  receivedBy: string
  memo: string | null
  supplierInvoiceRef: string | null
  totalMinor: string
  bill: ReceiptBill | null
  isSample: boolean
  version: number
  createdAt: string
  /** Finance staff may turn a receipt with no bill into a draft bill. */
  canBill: boolean
  lines: ReceiptLine[]
}

interface Row {
  id: string
  number: string
  po_id: string
  received_on: string
  received_by: string
  memo: string | null
  supplier_invoice_ref: string | null
  request_hash: string
  bill_entity_id: string | null
  bill_document_id: string | null
  is_sample: boolean
  version: number
  created_at: Date
}

const COLUMNS = `r.id, r.number::text AS number, r.po_id, to_char(r.received_on, 'YYYY-MM-DD') AS received_on, r.received_by, r.memo,
  r.supplier_invoice_ref, r.request_hash, r.bill_entity_id, r.bill_document_id, r.is_sample, r.version, r.created_at`

const fieldError = (field: string, message: string) => new HttpError(400, 'Check the highlighted fields.', { fields: { [field]: message } })

/** Quantity times price over 1000, exact in BigInt. Null when it would need rounding. */
export function exactNet(quantityMilli: bigint | string, unitPriceMinor: bigint | number | string): bigint | null {
  const product = BigInt(quantityMilli) * BigInt(unitPriceMinor)
  return product % 1000n === 0n ? product / 1000n : null
}

async function readLines(t: Queryable, receiptId: string): Promise<ReceiptLine[]> {
  const { rows } = await t.query<{
    id: string; line_no: number; po_line_id: string; po_line_no: number; item_id: string | null; sku: string | null; description: string
    quantity_milli: string; unit_price_minor: string; stock_in: boolean
  }>(
    `SELECT rl.id, rl.line_no, rl.po_line_id, pl.line_no AS po_line_no, pl.item_id, i.sku, pl.description, rl.quantity_milli::text AS quantity_milli,
            pl.unit_price_minor::text AS unit_price_minor,
            EXISTS (SELECT 1 FROM stock_movements m WHERE m.receipt_line_id = rl.id) AS stock_in
       FROM goods_receipt_lines rl
       JOIN purchase_order_lines pl ON pl.id = rl.po_line_id
       LEFT JOIN items i ON i.id = pl.item_id
      WHERE rl.receipt_id = $1 ORDER BY rl.line_no`,
    [receiptId],
  )
  return rows.map((r) => ({
    id: r.id,
    lineNo: r.line_no,
    poLineId: r.po_line_id,
    poLineNo: r.po_line_no,
    itemId: r.item_id,
    itemSku: r.sku,
    description: r.description,
    quantityMilli: r.quantity_milli,
    unitPriceMinor: Number(r.unit_price_minor),
    lineTotalMinor: (exactNet(r.quantity_milli, r.unit_price_minor) ?? 0n).toString(),
    stockIn: r.stock_in,
  }))
}

type States = Map<string, Awaited<ReturnType<typeof documentStates>>>

async function statesOf(t: Queryable, rows: Row[]): Promise<States> {
  const byEntity = new Map<string, string[]>()
  for (const r of rows) {
    if (r.bill_entity_id && r.bill_document_id) byEntity.set(r.bill_entity_id, [...(byEntity.get(r.bill_entity_id) ?? []), r.bill_document_id])
  }
  const out: States = new Map()
  for (const [entity, ids] of byEntity) out.set(entity, await documentStates(t, entity, ids))
  return out
}

async function toRecord(t: Queryable, actor: Actor, r: Row, states: States, po: PurchaseOrderRecord): Promise<ReceiptRecord> {
  const lines = await readLines(t, r.id)
  const totalMinor = lines.reduce((a, l) => a + BigInt(l.lineTotalMinor), 0n)
  const state = r.bill_entity_id && r.bill_document_id ? states.get(r.bill_entity_id)?.get(r.bill_document_id) : undefined
  return {
    id: r.id,
    number: r.number,
    po: { id: po.id, number: po.number, supplier: po.supplier },
    receivedOn: r.received_on,
    receivedBy: r.received_by,
    memo: r.memo,
    supplierInvoiceRef: r.supplier_invoice_ref,
    totalMinor: totalMinor.toString(),
    bill:
      r.bill_entity_id && r.bill_document_id
        ? { entityId: r.bill_entity_id, documentId: r.bill_document_id, status: state?.status ?? null, number: state?.number ?? null, totalMinor: state?.totalMinor ?? null }
        : null,
    isSample: r.is_sample,
    version: r.version,
    createdAt: new Date(r.created_at).toISOString(),
    // A receipt of free goods has nothing to bill.
    canBill: actor.caps.journalPost && actor.caps.purchasingRead && !r.bill_document_id && totalMinor > 0n,
    lines,
  }
}

async function readRow(t: Queryable, id: string, lock: boolean): Promise<Row> {
  // The lock is its own statement and the record is read after it, so a bill link set while we waited is seen.
  if (lock) {
    const { rows: locked } = await t.query('SELECT 1 FROM goods_receipts WHERE id = $1 FOR UPDATE', [id])
    if (!locked[0]) throw notFound('receipt')
  }
  const { rows } = await t.query<Row>(`SELECT ${COLUMNS} FROM goods_receipts r WHERE r.id = $1`, [id])
  if (!rows[0]) throw notFound('receipt')
  return rows[0]
}

/** One receipt with its lines and the live state of its bill. Needs purchasingRead. */
export async function getReceipt(t: Queryable, actor: Actor, id: string, opts: { lock?: boolean } = {}): Promise<ReceiptRecord> {
  if (!actor.caps.purchasingRead) throw forbidden()
  const row = await readRow(t, id, Boolean(opts.lock))
  return toRecord(t, actor, row, await statesOf(t, [row]), await getPurchaseOrder(t, actor, row.po_id))
}

/** The receipts of one PO, oldest first. Needs purchasingRead. */
export async function listReceipts(t: Queryable, actor: Actor, poId: string): Promise<ReceiptRecord[]> {
  if (!actor.caps.purchasingRead) throw forbidden()
  const po = await getPurchaseOrder(t, actor, poId)
  const { rows } = await t.query<Row>(`SELECT ${COLUMNS} FROM goods_receipts r WHERE r.po_id = $1 ORDER BY r.number`, [poId])
  const states = await statesOf(t, rows)
  const out: ReceiptRecord[] = []
  for (const r of rows) out.push(await toRecord(t, actor, r, states, po))
  return out
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')

/** Role and existence check before a body is read: 403 without purchasingWrite, 404 for a missing PO. */
export async function checkReceivable(t: Queryable, actor: Actor, poId: string): Promise<void> {
  if (!actor.caps.purchasingWrite) throw forbidden()
  await getPurchaseOrder(t, actor, poId)
}

/**
 * Receives goods against an approved PO. The supplier is not rechecked: the goods were ordered and have
 * arrived, so an archived supplier does not block recording them. A retry with the same request ID and body
 * returns the same receipt (created false), a different body is 409. A quantity above what is left is 409,
 * and a line whose quantity times price needs rounding is refused up front, so a receipt can always be billed exactly. A receipt of free goods
 * (total zero) is recorded, but it has nothing to bill.
 */
export async function receiveGoods(t: Queryable, actor: Actor, poId: string, input: ReceiptInput, today: string, ip?: string) {
  if (!actor.caps.purchasingWrite) throw forbidden()
  const hash = sha({ poId, ...{ ...input, requestId: undefined } })
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`goods_receipt:${actor.userId}:${input.requestId}`])
  const { rows: prior } = await t.query<{ id: string; request_hash: string }>('SELECT id, request_hash FROM goods_receipts WHERE received_by = $1 AND request_id = $2', [actor.userId, input.requestId])
  if (prior[0]) {
    if (prior[0].request_hash !== hash) throw new HttpError(409, 'Request ID already used for another receipt.')
    return { created: false, receipt: await getReceipt(t, actor, prior[0].id) }
  }
  // The PO first, then its lines by id.
  const po = await getPurchaseOrder(t, actor, poId, { lock: true })
  if (po.status !== 'approved') throw new HttpError(409, `Goods can be received only against an approved purchase order. This one is ${po.status}.`, { current: po })
  if (input.receivedOn > today) throw fieldError('receivedOn', 'The date cannot be in the future.')
  if (input.receivedOn < po.orderedOn) throw fieldError('receivedOn', 'The date cannot be before the purchase order date.')
  const asked = new Set<string>()
  input.lines.forEach((l, i) => {
    if (asked.has(l.poLineId)) throw fieldError(`lines.${i}.poLineId`, `Line ${i + 1}: that purchase order line appears twice.`)
    asked.add(l.poLineId)
  })
  await t.query('SELECT 1 FROM purchase_order_lines WHERE purchase_order_id = $1 ORDER BY id FOR UPDATE', [poId])
  // Read after the line locks, in its own statement, so receipts committed while we waited are counted.
  const { rows: poLines } = await t.query<{ id: string; line_no: number; item_id: string | null; quantity_milli: string; unit_price_minor: string; received_milli: string }>(
    `SELECT l.id, l.line_no, l.item_id, l.quantity_milli::text AS quantity_milli, l.unit_price_minor::text AS unit_price_minor,
            (SELECT coalesce(sum(rl.quantity_milli), 0)::text FROM goods_receipt_lines rl WHERE rl.po_line_id = l.id) AS received_milli
       FROM purchase_order_lines l WHERE l.purchase_order_id = $1 ORDER BY l.id`,
    [poId],
  )
  const byId = new Map(poLines.map((l) => [l.id, l]))
  let total = 0n
  const wanted = input.lines.map((l, i) => {
    const pl = byId.get(l.poLineId)
    if (!pl) throw fieldError(`lines.${i}.poLineId`, `Line ${i + 1}: that line is not on this purchase order.`)
    const qty = BigInt(l.quantityMilli)
    const remaining = BigInt(pl.quantity_milli) - BigInt(pl.received_milli)
    if (qty > remaining) throw new HttpError(409, `Line ${i + 1}: only ${formatMilli(remaining)} left to receive. A receipt cannot pass the quantity ordered.`, { fields: { [`lines.${i}.quantityMilli`]: 'More than what is left to receive.' } })
    const net = exactNet(qty, pl.unit_price_minor)
    if (net === null) throw fieldError(`lines.${i}.quantityMilli`, `Line ${i + 1} ${ROUNDING_MESSAGE}. Receive a quantity whose value is exact, so the receipt can be billed.`)
    total += net
    return { poLineId: pl.id, itemId: pl.item_id, qty: l.quantityMilli }
  })
  // Stock lock of every line item, in hash order, before any item row is read with a lock. The tracking flag is
  // read after it, so a change of tracking (which takes the same lock first) cannot slip in between.
  const itemIds = [...new Set(wanted.flatMap((w) => (w.itemId ? [w.itemId] : [])))]
  if (itemIds.length) await lockStockItems(t, itemIds)
  const { rows: tracked } = itemIds.length ? await t.query<{ id: string }>('SELECT id FROM items WHERE id = ANY($1::uuid[]) AND tracks_stock', [itemIds]) : { rows: [] }
  const trackedSet = new Set(tracked.map((r) => r.id))
  const { rows: sample } = await t.query<{ is_sample: boolean }>('SELECT is_sample FROM purchase_orders WHERE id = $1', [poId])
  // The counter, then the receipt and its lines. The trigger checks the number is the one the counter just gave.
  const { rows: counter } = await t.query<{ last_number: string }>(
    `INSERT INTO operations_counters (kind, last_number) VALUES ('goods_receipt', 1)
     ON CONFLICT (kind) DO UPDATE SET last_number = operations_counters.last_number + 1 RETURNING last_number::text`,
  )
  const number = counter[0]!.last_number
  let receiptId: string
  try {
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO goods_receipts (po_id, number, received_on, received_by, memo, supplier_invoice_ref, request_id, request_hash, is_sample)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [poId, number, input.receivedOn, actor.userId, input.memo, input.supplierInvoiceRef, input.requestId, hash, sample[0]!.is_sample],
    )
    receiptId = rows[0]!.id
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'That receipt was already recorded.')
    throw e
  }
  const lineIds: { id: string; itemId: string | null; qty: string }[] = []
  let lineNo = 0
  for (const w of wanted) {
    lineNo += 1
    const { rows } = await t.query<{ id: string }>('INSERT INTO goods_receipt_lines (receipt_id, line_no, po_line_id, quantity_milli) VALUES ($1, $2, $3, $4) RETURNING id', [
      receiptId, lineNo, w.poLineId, w.qty,
    ])
    lineIds.push({ id: rows[0]!.id, itemId: w.itemId, qty: w.qty })
  }
  const stockLines = lineIds.filter((l) => l.itemId && trackedSet.has(l.itemId)).map((l) => ({ itemId: l.itemId!, qtyMilli: l.qty, receiptLineId: l.id, occurredOn: input.receivedOn }))
  if (stockLines.length) await recordReceiptMovements(t, actor, stockLines, today, ip)
  await audit(t, {
    action: 'goods_receipt.created',
    actorId: actor.userId,
    targetType: 'goods_receipt',
    targetId: receiptId,
    ip,
    changes: {
      poId: [null, poId],
      number: [null, number],
      receivedOn: [null, input.receivedOn],
      memo: [null, input.memo],
      supplierInvoiceRef: [null, input.supplierInvoiceRef],
      lines: [null, input.lines.map((l) => ({ poLineId: l.poLineId, quantityMilli: l.quantityMilli }))],
      totalMinor: [null, total.toString()],
      stockLines: [null, stockLines.length],
    },
  })
  return { created: true, receipt: await getReceipt(t, actor, receiptId) }
}

/** Role check before a body is read: 403 without purchasingRead and journalPost, 404 for a missing receipt. */
export async function checkBillable(t: Queryable, actor: Actor, id: string): Promise<void> {
  if (!actor.caps.journalPost || !actor.caps.purchasingRead) throw forbidden()
  await getReceipt(t, actor, id)
}

/**
 * Turns a receipt into one draft bill. Needs journalPost and purchasingRead. Lock order: the receipt FOR
 * UPDATE, then createDocument (request key, CRM checks, mapping and tax locks, the insert), then the link. One
 * transaction: if createDocument refuses, nothing is written. A retry with the same requestId returns the same
 * bill. Any other requestId on a receipt that has a bill is 409. Each item is the receipt quantity times the
 * agreed PO price, exact. A voided bill leaves the link in place, so a receipt is never billed twice.
 */
export async function billReceipt(t: Queryable, actor: Actor, id: string, input: BillReceiptInput, ip?: string) {
  if (!actor.caps.journalPost || !actor.caps.purchasingRead) throw forbidden()
  const receipt = await getReceipt(t, actor, id, { lock: true })
  if (receipt.bill) {
    const same = receipt.bill.entityId === input.entityId && (await documentIdForRequest(t, input.entityId, actor.userId, input.requestId)) === receipt.bill.documentId
    if (!same) throw new HttpError(409, 'This receipt already has a bill.', { current: receipt })
  }
  const ref = receipt.supplierInvoiceRef ? ` Supplier invoice ${receipt.supplierInvoiceRef}.` : ''
  if (input.memo && input.memo.length + ref.length > MAX_BILL_MEMO) {
    throw fieldError('memo', `The memo can have at most ${MAX_BILL_MEMO - ref.length} characters here, because the supplier invoice reference is added to it.`)
  }
  const items = receipt.lines.map((l) => {
    const net = exactNet(l.quantityMilli, l.unitPriceMinor)
    if (net === null) throw new HttpError(409, `Receipt line ${l.lineNo} ${ROUNDING_MESSAGE}.`)
    return { description: `PO ${receipt.po.number} / ${l.description}`.slice(0, 200), netMinor: net.toString() }
  })
  if (items.every((i) => BigInt(i.netMinor) === 0n)) throw new HttpError(400, 'This receipt has no value (free goods), so there is nothing to bill.')
  const parsed = documentInput.safeParse({
    requestId: input.requestId,
    kind: 'bill',
    accountId: receipt.po.supplier.id,
    entryOn: input.entryOn,
    ...(input.dueOn ? { dueOn: input.dueOn } : {}),
    memo: `${input.memo ?? `Goods receipt ${receipt.number} for PO ${receipt.po.number}.`}${ref}`,
    ...(input.taxCode ? { taxCode: input.taxCode } : {}),
    items,
  })
  if (!parsed.success) throw new HttpError(400, `The receipt cannot be turned into a bill: ${parsed.error.issues[0]?.message ?? 'check the memo, tax code and dates.'}`)
  const made = await createDocument(t, actor, input.entityId, parsed.data, ip)
  if (receipt.bill) return { created: false, receipt: await getReceipt(t, actor, id) }
  // A document that already existed under this request ID is not this receipt's bill.
  if (!made.created) throw new HttpError(409, 'Request ID already used for another document.')
  // A PO with a project tags its bill in this transaction, while the bill is still a draft. A refusal rolls the bill back.
  const { rows: tagged } = await t.query<{ project_id: string | null }>('SELECT project_id FROM purchase_orders WHERE id = $1', [receipt.po.id])
  const projectId = tagged[0]?.project_id ?? null
  if (projectId) await tagNewBill(t, actor, { documentId: made.document.id, entityId: input.entityId, projectId }, ip)
  await t.query('UPDATE goods_receipts SET bill_entity_id = $2, bill_document_id = $3, version = version + 1, updated_at = now() WHERE id = $1', [
    id, input.entityId, made.document.id,
  ])
  await audit(t, {
    action: 'goods_receipt.billed',
    actorId: actor.userId,
    targetType: 'goods_receipt',
    targetId: id,
    ip,
    changes: { billEntityId: [null, input.entityId], billDocumentId: [null, made.document.id], totalMinor: made.document.totalMinor, receiptTotalMinor: receipt.totalMinor },
  })
  return { created: true, receipt: await getReceipt(t, actor, id) }
}
