// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities, ROLES, type Role } from '../../shared/access.ts'
import { todayIn } from '../../shared/dates.ts'
import type { Actor } from '../sessions.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { lockStockItems } from './locks.ts'
import { receiveGoods } from './receiving.ts'
import { postMovement } from './stock.ts'

let h: Harness
let ops: Person, finance: Person, approver: Person, director: Person
const byRole = {} as Record<Role, Person>
let supplier: string
let tracked: string, untracked: string, service: string
let entity: string, plainEntity: string, cfg: string
let opsActor: Actor
let today: string
const NIL = '00000000-0000-4000-8000-000000000000'
const PO = '/operations/purchase-orders'
const RC = '/operations/receipts'
const READERS: Role[] = ['director', 'operations', 'finance_staff', 'finance_approver', 'leadership']

let n = 0
const rid = () => `00000000-0000-4000-a000-${String(++n).padStart(12, '0')}`

type PoLine = { id: string; lineNo: number; quantityMilli: string; receivedMilli: string; remainingMilli: string; tracksStock: boolean }
type Po = { id: string; version: number; number: string; status: string; orderedOn: string; receiving: string | null; lines: PoLine[] }
type Receipt = {
  id: string; number: string; version: number; totalMinor: string; canBill: boolean; supplierInvoiceRef: string | null; memo: string | null
  bill: null | { documentId: string; entityId: string; status: string | null; number: string | null; totalMinor: string | null }
  lines: { id: string; lineNo: number; poLineId: string; quantityMilli: string; lineTotalMinor: string; stockIn: boolean }[]
}

async function approvedPo(lines: Record<string, unknown>[], over: Record<string, unknown> = {}, supplierId = supplier): Promise<Po> {
  const made = await ops.as.post(PO, { requestId: rid(), supplierId, lines, ...over })
  if (made.status !== 201) throw new Error(`create ${made.status} ${JSON.stringify(made.json)}`)
  const sub = await ops.as.post(`${PO}/${made.json.purchaseOrder.id}/submit`, { version: 1 })
  if (sub.status !== 200) throw new Error(`submit ${sub.status} ${JSON.stringify(sub.json)}`)
  const apr = await approver.as.post(`${PO}/${made.json.purchaseOrder.id}/approve`, { version: sub.json.purchaseOrder.version })
  if (apr.status !== 200) throw new Error(`approve ${apr.status} ${JSON.stringify(apr.json)}`)
  return apr.json.purchaseOrder as Po
}
const line = (over: Record<string, unknown> = {}) => ({ description: 'Pallet', quantityMilli: '4000', unitPriceMinor: 2500, ...over })
const getPo = async (id: string) => (await ops.as.get(`${PO}/${id}`)).json.purchaseOrder as Po
const receive = (po: { id: string }, lines: { poLineId: string; quantityMilli: string }[], over: Record<string, unknown> = {}, by: Person = ops) =>
  by.as.post(`${PO}/${po.id}/receipts`, { requestId: rid(), receivedOn: today, lines, ...over })
async function received(po: Po, qty: string[], over: Record<string, unknown> = {}) {
  const res = await receive(po, qty.map((q, i) => ({ poLineId: po.lines[i]!.id, quantityMilli: q })).filter((l) => l.quantityMilli !== '0'), over)
  if (res.status !== 201) throw new Error(`receive ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.receipt as Receipt
}
const bill = (by: Person, r: { id: string }, over: Record<string, unknown> = {}) =>
  by.as.post(`${RC}/${r.id}/bill`, { requestId: rid(), entityId: entity, entryOn: '2026-01-10', ...over })
const getReceipt = async (by: Person, id: string) => (await by.as.get(`${RC}/${id}`)).json.receipt as Receipt
const onHand = async (itemId: string) => (await h.db.query<{ n: string }>('SELECT coalesce(sum(qty_delta_milli), 0)::text AS n FROM stock_movements WHERE item_id = $1', [itemId])).rows[0]!.n
const movements = async (itemId: string) => (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM stock_movements WHERE item_id = $1', [itemId])).rows[0]!.n
const docCount = async () => (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM accounting_documents')).rows[0]!.n
const docAudits = async () => (await h.db.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'document.%'")).rows[0]!.n
const receiptCount = async () => (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM goods_receipts')).rows[0]!.n
const counter = async () => BigInt((await h.db.query<{ n: string }>("SELECT coalesce(max(last_number), 0)::text AS n FROM operations_counters WHERE kind = 'goods_receipt'")).rows[0]!.n)

/** A receipt written by SQL, to prove the triggers without the service in front. Rolls back when a line is refused. */
const rawReceipt = (poId: string, lines: { poLineId: string; qty: string }[], over: { on?: string } = {}) =>
  h.db.tx(async (t) => {
    const c = await t.query<{ n: string }>(
      `INSERT INTO operations_counters (kind, last_number) VALUES ('goods_receipt', 1)
       ON CONFLICT (kind) DO UPDATE SET last_number = operations_counters.last_number + 1 RETURNING last_number::text AS n`,
    )
    const r = await t.query<{ id: string }>(
      "INSERT INTO goods_receipts (po_id, number, received_on, received_by, request_id, request_hash) VALUES ($1, $2, $3, $4, $5, repeat('a', 64)) RETURNING id",
      [poId, c.rows[0]!.n, over.on ?? today, ops.userId, rid()],
    )
    let i = 0
    for (const l of lines) await t.query('INSERT INTO goods_receipt_lines (receipt_id, line_no, po_line_id, quantity_milli) VALUES ($1, $2, $3, $4)', [r.rows[0]!.id, ++i, l.poLineId, l.qty])
    return r.rows[0]!.id
  })

beforeAll(async () => {
  h = await startHarness()
  today = todayIn(h.config.COMPANY_TIMEZONE)
  for (const r of ROLES) byRole[r] = await person(h, [r])
  ops = byRole.operations
  finance = byRole.finance_staff
  approver = byRole.finance_approver
  director = byRole.director
  opsActor = { userId: ops.userId, email: ops.email, name: 'Ops', roles: ['operations'], employeeId: null, hasReports: false, caps: capabilities(['operations'], false) }
  supplier = (await ops.as.post('/accounts', { name: 'Receiving Supplier', isCustomer: false, isSupplier: true })).json.account.id
  const item = async (sku: string, over: Record<string, unknown>) => (await ops.as.post('/operations/items', { sku, name: sku, kind: 'goods', uom: 'pc', ...over })).json.item.id as string
  tracked = await item('RCV-TRACKED', { tracksStock: true })
  untracked = await item('RCV-UNTRACKED', { tracksStock: false })
  service = await item('RCV-SERVICE', { kind: 'service' })

  entity = (await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic receiving entity') RETURNING id")).rows[0]!.id
  plainEntity = (await h.db.query<{ id: string }>("INSERT INTO legal_entities (name, is_sample) VALUES ('Not a sample entity', false) RETURNING id")).rows[0]!.id
  cfg = `/accounting/entities/${entity}`
  await h.db.query("INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-01-01', '2026-01-31')", [entity])
  const acct: Record<string, string> = {}
  for (const key of ['expense', 'payable', 'tax']) {
    acct[key] = (await h.db.query<{ id: string }>('INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, $2, $3) RETURNING id', [entity, key.toUpperCase(), `Fixture ${key}`])).rows[0]!.id
  }
  const mapping = { kind: 'bill', startsOn: '2026-01-05', debitAccountId: acct.expense, creditAccountId: acct.payable, taxAccountId: acct.tax, taxSide: 'debit' }
  expect((await approver.as.post(`${cfg}/posting-mappings`, mapping)).status).toBe(201)
  expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn: '2026-01-01', basisPoints: 1200, roundingScope: 'line', roundingMode: 'half_up' })).status).toBe(201)
})
afterAll(() => h.close())

describe('access matrix', () => {
  it('lets only operations receive, and answers 403 before the body or id is read', async () => {
    const po = await approvedPo([line()])
    const body = { requestId: rid(), receivedOn: today, lines: [{ poLineId: po.lines[0]!.id, quantityMilli: '1000' }] }
    for (const r of ROLES.filter((x) => x !== 'operations')) {
      expect([r, (await byRole[r].as.post(`${PO}/${po.id}/receipts`, body)).status]).toEqual([r, 403])
      expect([r, (await byRole[r].as.post(`${PO}/${po.id}/receipts`, { nonsense: true })).status]).toEqual([r, 403])
      expect([r, (await byRole[r].as.post(`${PO}/bad/receipts`, {})).status]).toEqual([r, 403])
    }
    expect((await ops.as.post(`${PO}/bad/receipts`, {})).status).toBe(404)
    expect((await ops.as.post(`${PO}/${NIL}/receipts`, {})).status).toBe(404)
    expect((await ops.as.post(`${PO}/${po.id}/receipts`, { nonsense: true })).status).toBe(400)
    expect(await getPo(po.id)).toMatchObject({ receiving: 'open' })
  })

  it('lets purchasingRead roles read receipts and answers 403 to the rest', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    for (const role of ROLES) {
      const expected = READERS.includes(role) ? 200 : 403
      expect([role, (await byRole[role].as.get(`${PO}/${po.id}/receipts`)).status]).toEqual([role, expected])
      expect([role, (await byRole[role].as.get(`${RC}/${r.id}`)).status]).toEqual([role, expected])
    }
    expect((await ops.as.get(`${RC}/${NIL}`)).status).toBe(404)
    expect((await ops.as.get(`${RC}/not-an-id`)).status).toBe(404)
    expect((await ops.as.get(`${PO}/${NIL}/receipts`)).status).toBe(404)
    const list = (await finance.as.get(`${PO}/${po.id}/receipts`)).json.receipts as Receipt[]
    expect(list.map((x) => x.id)).toEqual([r.id])
    expect(list[0]).toMatchObject({ canBill: true })
    expect((await ops.as.get(`${RC}/${r.id}`)).json.receipt).toMatchObject({ canBill: false })
  })

  it('lets only finance staff bill, and answers 403 before the body is read', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    for (const role of ROLES.filter((x) => x !== 'finance_staff')) {
      expect([role, (await bill(byRole[role], r)).status]).toEqual([role, 403])
      expect([role, (await byRole[role].as.post(`${RC}/bad/bill`, { nonsense: true })).status]).toEqual([role, 403])
    }
    expect((await finance.as.post(`${RC}/bad/bill`, {})).status).toBe(404)
    expect((await finance.as.post(`${RC}/${NIL}/bill`, {})).status).toBe(404)
    expect((await finance.as.post(`${RC}/${r.id}/bill`, { nonsense: true })).status).toBe(400)
    expect((await getReceipt(finance, r.id)).bill).toBeNull()
  })
})

describe('receiving', () => {
  it('refuses a PO that is not approved', async () => {
    const made = (await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()] })).json.purchaseOrder
    const lineId = (await ops.as.get(`${PO}/${made.id}`)).json.purchaseOrder.lines[0].id
    const attempt = () => receive(made, [{ poLineId: lineId, quantityMilli: '1000' }])
    expect((await attempt()).status).toBe(409)
    const sub = (await ops.as.post(`${PO}/${made.id}/submit`, { version: 1 })).json.purchaseOrder
    expect((await attempt()).status).toBe(409)
    expect((await ops.as.post(`${PO}/${made.id}/cancel`, { version: sub.version })).status).toBe(200)
    expect((await attempt()).status).toBe(409)
  })

  it('derives open, partial and received from receipt lines, and lists by it', async () => {
    const po = await approvedPo([line(), line({ description: 'Second', quantityMilli: '2000' })])
    expect(po.receiving).toBe('open')
    const first = await received(po, ['4000', '0'])
    expect(first.number).toMatch(/^\d+$/)
    const mid = await getPo(po.id)
    expect(mid.receiving).toBe('partial')
    expect(mid.lines[0]).toMatchObject({ receivedMilli: '4000', remainingMilli: '0' })
    expect(mid.lines[1]).toMatchObject({ receivedMilli: '0', remainingMilli: '2000' })
    const ids = async (state: string) => ((await ops.as.get(`${PO}?receiving=${state}&limit=200`)).json.purchaseOrders as { id: string }[]).map((p) => p.id)
    expect(await ids('partial')).toContain(po.id)
    expect(await ids('open')).not.toContain(po.id)
    expect(await ids('received')).not.toContain(po.id)
    await received(po, ['0', '2000'])
    expect((await getPo(po.id)).receiving).toBe('received')
    expect(await ids('received')).toContain(po.id)
    expect(await ids('partial')).not.toContain(po.id)
    const listed = ((await ops.as.get(`${PO}?limit=200`)).json.purchaseOrders as { id: string; receiving: string | null; status: string }[]).find((p) => p.id === po.id)!
    expect(listed.receiving).toBe('received')
    // A PO that is not approved has no receiving state, and the filter never returns it.
    const draft = (await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()] })).json.purchaseOrder
    expect(draft.receiving).toBeNull()
    expect((await ops.as.get(`${PO}?receiving=nonsense`)).status).toBe(400)
  })

  it('adds stock only for tracked items and leaves on hand exact', async () => {
    const before = { tracked: await onHand(tracked), untracked: await movements(untracked), service: await movements(service) }
    const po = await approvedPo([
      line({ itemId: tracked, quantityMilli: '2500', unitPriceMinor: 4000 }),
      line({ itemId: untracked, description: 'Untracked' }),
      line({ itemId: service, description: 'Service' }),
      line({ description: 'No item' }),
    ])
    expect(po.lines.map((l) => l.tracksStock)).toEqual([true, false, false, false])
    const r = await received(po, ['1500', '1000', '1000', '1000'])
    expect(r.lines.map((l) => l.stockIn)).toEqual([true, false, false, false])
    expect(await onHand(tracked)).toBe((BigInt(before.tracked) + 1500n).toString())
    expect(await movements(untracked)).toBe(before.untracked)
    expect(await movements(service)).toBe(before.service)
    const r2 = await received(po, ['1000', '0', '0', '0'])
    expect(await onHand(tracked)).toBe((BigInt(before.tracked) + 2500n).toString())
    const mv = await h.db.query<{ kind: string; receipt_line_id: string; occurred_on: string }>(
      "SELECT kind, receipt_line_id, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on FROM stock_movements WHERE receipt_line_id = ANY($1::uuid[])", [[...r.lines, ...r2.lines].map((l) => l.id)])
    expect(mv.rows).toHaveLength(2)
    expect(mv.rows.every((m) => m.kind === 'receipt' && m.occurred_on === today)).toBe(true)
    // Stock on hand shows the receipt, and the audit trail names both.
    const stock = (await ops.as.get('/operations/stock?q=RCV-TRACKED')).json.stock as { onHandMilli: string }[]
    expect(stock[0]!.onHandMilli).toBe(await onHand(tracked))
    const log = await auditFor(h, r.id)
    expect(log[0]).toMatchObject({ action: 'goods_receipt.created', actor_id: ops.userId })
    expect(log[0]!.changes).toMatchObject({ number: [null, r.number], stockLines: [null, 1] })
  })

  it('refuses more than what is left, in the service and in the database', async () => {
    const po = await approvedPo([line({ quantityMilli: '3000' })])
    const l = po.lines[0]!.id
    const before = await receiptCount()
    const over = await receive(po, [{ poLineId: l, quantityMilli: '3001' }])
    expect(over.status).toBe(409)
    expect(await received(po, ['2000'])).toBeTruthy()
    expect((await receive(po, [{ poLineId: l, quantityMilli: '1001' }])).status).toBe(409)
    expect((await receive(po, [{ poLineId: l, quantityMilli: '1000' }])).status).toBe(201)
    expect((await receive(po, [{ poLineId: l, quantityMilli: '1' }])).status).toBe(409)
    expect(await receiptCount()).toBe(before + 2)
    await expect(rawReceipt(po.id, [{ poLineId: l, qty: '1' }])).rejects.toThrow(/pass the ordered/)
    const two = await approvedPo([line({ quantityMilli: '1000' })])
    await expect(rawReceipt(two.id, [{ poLineId: two.lines[0]!.id, qty: '600' }, { poLineId: two.lines[0]!.id, qty: '600' }])).rejects.toThrow()
    expect(await receiptCount()).toBe(before + 2)
    expect((await getPo(po.id)).lines[0]).toMatchObject({ receivedMilli: '3000', remainingMilli: '0' })
  })

  it('refuses a raw receipt for a PO that is not approved, and a line of another PO', async () => {
    const draft = (await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()] })).json.purchaseOrder
    const draftLine = (await ops.as.get(`${PO}/${draft.id}`)).json.purchaseOrder.lines[0].id
    await expect(rawReceipt(draft.id, [{ poLineId: draftLine, qty: '1' }])).rejects.toThrow(/approved/)
    const a = await approvedPo([line()])
    const b = await approvedPo([line()])
    await expect(rawReceipt(a.id, [{ poLineId: b.lines[0]!.id, qty: '1' }])).rejects.toThrow(/same purchase order/)
    await expect(rawReceipt(a.id, [{ poLineId: a.lines[0]!.id, qty: '1' }], { on: '2000-01-01' })).rejects.toThrow(/before the purchase order date/)
  })

  it('gives gapless receipt numbers, and a failed receive leaves no gap', async () => {
    const po = await approvedPo([line({ quantityMilli: '9000' })])
    const l = po.lines[0]!.id
    const start = await counter()
    const nums: string[] = []
    for (const q of ['1000', '1000']) nums.push((await received(po, [q])).number)
    expect((await receive(po, [{ poLineId: l, quantityMilli: '99000' }])).status).toBe(409)
    expect((await receive(po, [{ poLineId: l, quantityMilli: '1000' }], { receivedOn: '2099-01-01' })).status).toBe(400)
    nums.push((await received(po, ['1000'])).number)
    expect(nums).toEqual([start + 1n, start + 2n, start + 3n].map(String))
    expect(await counter()).toBe(start + 3n)
  })

  it('checks the date: not in the future and not before the PO date', async () => {
    const po = await approvedPo([line()], { orderedOn: '2026-03-10' })
    const l = [{ poLineId: po.lines[0]!.id, quantityMilli: '1000' }]
    const early = await receive(po, l, { receivedOn: '2026-03-09' })
    expect(early.status).toBe(400)
    expect(early.json.fields.receivedOn).toMatch(/before/)
    const future = await receive(po, l, { receivedOn: '2099-01-01' })
    expect(future.status).toBe(400)
    expect(future.json.fields.receivedOn).toMatch(/future/)
    expect((await receive(po, l, { receivedOn: 'tomorrow' })).status).toBe(400)
    expect((await receive(po, l, { receivedOn: '2026-03-10' })).status).toBe(201)
    expect((await receive(po, l, { receivedOn: today })).status).toBe(201)
  })

  it('is idempotent per request ID, and refuses the same ID with another body', async () => {
    const po = await approvedPo([line()])
    const l = po.lines[0]!.id
    const b = { requestId: rid(), receivedOn: today, memo: 'Dock 2', lines: [{ poLineId: l, quantityMilli: '1000' }] }
    const first = await ops.as.post(`${PO}/${po.id}/receipts`, b)
    const again = await ops.as.post(`${PO}/${po.id}/receipts`, b)
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.receipt.id).toBe(first.json.receipt.id)
    expect((await getPo(po.id)).lines[0]!.receivedMilli).toBe('1000')
    expect((await auditFor(h, first.json.receipt.id)).filter((e) => e.action === 'goods_receipt.created')).toHaveLength(1)
    expect((await ops.as.post(`${PO}/${po.id}/receipts`, { ...b, memo: 'Other' })).status).toBe(409)
    expect((await ops.as.post(`${PO}/${po.id}/receipts`, { ...b, lines: [{ poLineId: l, quantityMilli: '2000' }] })).status).toBe(409)
  })

  it('checks the lines: unknown, repeated, empty, another PO and rounding', async () => {
    const po = await approvedPo([line({ quantityMilli: '3000', unitPriceMinor: 1 }), line({ description: 'Free', quantityMilli: '1000', unitPriceMinor: 0 })])
    const other = await approvedPo([line()])
    const [a, free] = po.lines
    const count = await receiptCount()
    expect((await receive(po, [])).status).toBe(400)
    expect((await receive(po, [{ poLineId: NIL, quantityMilli: '1000' }])).status).toBe(400)
    expect((await receive(po, [{ poLineId: other.lines[0]!.id, quantityMilli: '1000' }])).status).toBe(400)
    expect((await receive(po, [{ poLineId: a!.id, quantityMilli: '500' }, { poLineId: a!.id, quantityMilli: '500' }])).status).toBe(400)
    for (const q of ['0', '-5', '1.5', '1000000000001', 'x']) expect([q, (await receive(po, [{ poLineId: a!.id, quantityMilli: q }])).status]).toEqual([q, 400])
    // 1500 thousandths at 1 centavo is 1.5 centavos: it would need rounding, so it is refused up front.
    const rounding = await receive(po, [{ poLineId: a!.id, quantityMilli: '1500' }])
    expect(rounding.status).toBe(400)
    expect(JSON.stringify(rounding.json)).toContain('needs rounding, set by accountant')
    // A receipt of free goods is recorded. It has nothing to bill: canBill is false and billing says why.
    const freeReceipt = await receive(po, [{ poLineId: free!.id, quantityMilli: '1000' }])
    expect(freeReceipt.status).toBe(201)
    expect(freeReceipt.json.receipt).toMatchObject({ totalMinor: '0' })
    expect((await getReceipt(finance, freeReceipt.json.receipt.id)).canBill).toBe(false)
    const docs = await docCount()
    const refused = await bill(finance, freeReceipt.json.receipt)
    expect(refused.status).toBe(400)
    expect(refused.json.error).toMatch(/no value/)
    expect(await docCount()).toBe(docs)
    expect((await receive(po, [{ poLineId: a!.id, quantityMilli: '1000' }])).status).toBe(201)
    expect(await receiptCount()).toBe(count + 2)
  })

  it('still receives goods when the supplier has been archived', async () => {
    const s = (await ops.as.post('/accounts', { name: 'Soon archived supplier', isCustomer: false, isSupplier: true })).json.account.id as string
    const po = await approvedPo([line()], {}, s)
    await h.db.query('UPDATE accounts SET archived_at = now(), archived_by = owner_id WHERE id = $1', [s])
    expect((await receive(po, [{ poLineId: po.lines[0]!.id, quantityMilli: '1000' }])).status).toBe(201)
  })
})

describe('database rules', () => {
  it('keeps a receipt and its lines immutable', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    const q = (text: string, params: unknown[] = [r.id]) => h.db.query(text, params)
    await expect(q("UPDATE goods_receipts SET memo = 'x', version = version + 1 WHERE id = $1")).rejects.toThrow(/cannot change/)
    await expect(q('UPDATE goods_receipts SET received_on = received_on - 1, version = version + 1 WHERE id = $1')).rejects.toThrow(/cannot change/)
    await expect(q('UPDATE goods_receipts SET number = number + 1000, version = version + 1 WHERE id = $1')).rejects.toThrow(/cannot change/)
    await expect(q('UPDATE goods_receipts SET version = version + 1 WHERE id = $1')).rejects.toThrow(/set once/)
    await expect(q('DELETE FROM goods_receipts WHERE id = $1')).rejects.toThrow(/cannot be deleted/)
    await expect(q('TRUNCATE goods_receipts CASCADE')).rejects.toThrow()
    await expect(q('UPDATE goods_receipt_lines SET quantity_milli = 1 WHERE receipt_id = $1')).rejects.toThrow(/cannot be changed/)
    await expect(q('DELETE FROM goods_receipt_lines WHERE receipt_id = $1')).rejects.toThrow(/cannot be changed/)
    await expect(q('TRUNCATE goods_receipt_lines')).rejects.toThrow()
    await expect(q('DELETE FROM stock_movements WHERE receipt_line_id IS NOT NULL')).rejects.toThrow()
    expect(await getReceipt(ops, r.id)).toMatchObject({ version: 1, memo: null })
  })

  it('has a foreign key from receipt movements to receipt lines', async () => {
    await expect(
      h.db.query(
        `INSERT INTO stock_movements (item_id, kind, qty_delta_milli, occurred_on, receipt_line_id, request_id, request_hash, created_by)
         VALUES ($1, 'receipt', 5, $2, $3, $4, repeat('a', 64), $5)`,
        [tracked, today, NIL, rid(), ops.userId],
      ),
    ).rejects.toThrow(/foreign key/)
  })

  it('sets the bill link once, together, with a version bump', async () => {
    const po = await approvedPo([line()])
    const a = await received(po, ['1000'])
    const b = await received(po, ['1000'])
    const made = (await bill(finance, a)).json.receipt as Receipt
    const doc = made.bill!.documentId
    await expect(h.db.query('UPDATE goods_receipts SET bill_document_id = $2, version = version + 1 WHERE id = $1', [b.id, doc])).rejects.toThrow()
    await expect(h.db.query('UPDATE goods_receipts SET bill_entity_id = $2, bill_document_id = $3, version = version + 1 WHERE id = $1', [b.id, entity, doc])).rejects.toThrow(/unique|duplicate/i)
    await expect(h.db.query('UPDATE goods_receipts SET bill_entity_id = NULL, bill_document_id = NULL, version = version + 1 WHERE id = $1', [a.id])).rejects.toThrow(/set once/)
    await expect(h.db.query('UPDATE goods_receipts SET bill_document_id = $2, version = version + 1 WHERE id = $1', [a.id, NIL])).rejects.toThrow()
    expect(made.version).toBe(2)
  })
})

describe('cancel after receiving', () => {
  it('blocks cancelling a PO once anything is received, in the service and in SQL', async () => {
    const po = await approvedPo([line()])
    await received(po, ['1000'])
    const cancel = await ops.as.post(`${PO}/${po.id}/cancel`, { version: po.version })
    expect(cancel.status).toBe(409)
    expect(cancel.json.error).toMatch(/received/)
    await expect(h.db.query("UPDATE purchase_orders SET status = 'cancelled', version = version + 1, updated_at = now() WHERE id = $1", [po.id])).rejects.toMatchObject({ code: 'P0409', message: expect.stringMatching(/goods received/) })
    expect((await getPo(po.id)).status).toBe('approved')
    // Fully received stays blocked, and an approved PO with nothing received can still be cancelled.
    await received(po, ['3000'])
    expect((await ops.as.post(`${PO}/${po.id}/cancel`, { version: po.version })).status).toBe(409)
    const untouched = await approvedPo([line()])
    expect((await ops.as.post(`${PO}/${untouched.id}/cancel`, { version: untouched.version })).status).toBe(200)
    expect((await receive(untouched, [{ poLineId: untouched.lines[0]!.id, quantityMilli: '1000' }])).status).toBe(409)
  })
})

describe('bill from a receipt', () => {
  it('creates one draft bill with items equal to quantity times price, and links it', async () => {
    const po = await approvedPo([
      line({ itemId: tracked, description: 'Tracked goods', quantityMilli: '2500', unitPriceMinor: 4000 }),
      line({ description: 'Second line', quantityMilli: '500', unitPriceMinor: 1000 }),
      line({ description: 'Not received', quantityMilli: '900', unitPriceMinor: 1000 }),
    ])
    const r = await received(po, ['1500', '500', '0'], { supplierInvoiceRef: 'SI-0042', memo: 'Truck 3' })
    expect(r.totalMinor).toBe('6500')
    const before = await docCount()
    const res = await bill(finance, r, { memo: 'Goods bill' })
    expect(res.status).toBe(201)
    expect(await docCount()).toBe(before + 1)
    const made = res.json.receipt as Receipt
    expect(made.bill).toMatchObject({ entityId: entity, status: 'awaiting_approval', number: null, totalMinor: '6500' })
    expect(made).toMatchObject({ version: 2, canBill: false })
    const { rows } = await h.db.query<{ kind: string; account_id: string; total_minor: string; tax_minor: string; payload: { items: { description: string; netMinor: string }[]; memo: string } }>(
      'SELECT kind, account_id, total_minor::text, tax_minor::text, payload FROM accounting_documents WHERE id = $1', [made.bill!.documentId])
    expect(rows[0]).toMatchObject({ kind: 'bill', account_id: supplier, total_minor: '6500', tax_minor: '0' })
    expect(rows[0]!.payload.items).toEqual([
      { description: `PO ${po.number} / Tracked goods`, netMinor: '6000' },
      { description: `PO ${po.number} / Second line`, netMinor: '500' },
    ])
    expect(rows[0]!.payload.memo).toBe('Goods bill Supplier invoice SI-0042.')
    const log = await auditFor(h, r.id)
    expect(log.at(-1)).toMatchObject({ action: 'goods_receipt.billed', actor_id: finance.userId })
    expect(log.at(-1)!.changes).toMatchObject({ billDocumentId: [null, made.bill!.documentId], billEntityId: [null, entity] })
    // A default memo names the receipt and the PO. The supplier reference rides along.
    const r2 = await received(po, ['1000', '0', '0'], { supplierInvoiceRef: 'SI-0043' })
    const second = (await bill(finance, r2, { taxCode: 'SYN-VAT', dueOn: '2026-02-10' })).json.receipt as Receipt
    expect(second.bill).toMatchObject({ totalMinor: '4480' })
    const memo = (await h.db.query<{ memo: string }>("SELECT payload->>'memo' AS memo FROM accounting_documents WHERE id = $1", [second.bill!.documentId])).rows[0]!.memo
    expect(memo).toBe(`Goods receipt ${r2.number} for PO ${po.number}. Supplier invoice SI-0043.`)
  })

  it('answers a retry with the same request ID by returning the same bill, and 409 for another ID', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    const requestId = rid()
    const first = await bill(finance, r, { requestId })
    const again = await bill(finance, r, { requestId })
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.receipt.bill.documentId).toBe(first.json.receipt.bill.documentId)
    const count = await docCount()
    expect((await bill(finance, r)).status).toBe(409)
    expect((await bill(finance, r, { requestId, memo: 'Different' })).status).toBe(409)
    expect(await docCount()).toBe(count)
    expect((await auditFor(h, r.id)).filter((e) => e.action === 'goods_receipt.billed')).toHaveLength(1)
    expect((await getReceipt(finance, r.id)).bill!.documentId).toBe(first.json.receipt.bill.documentId)
  })

  it('writes nothing when there is no mapping, no tax rate, or the entity is not a sample', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    const docs = await docCount()
    const audits = await docAudits()
    const log = (await auditFor(h, r.id)).length
    const noMapping = await bill(finance, r, { entryOn: '2026-01-04' })
    expect(noMapping.status).toBe(409)
    expect(noMapping.json.error).toMatch(/No posting mapping/)
    expect((await bill(finance, r, { taxCode: 'SYN-MISSING' })).status).toBe(409)
    expect((await bill(finance, r, { entityId: plainEntity })).status).toBe(404)
    expect((await bill(finance, r, { entityId: NIL })).status).toBe(404)
    expect((await bill(finance, r, { memo: 'x'.repeat(600) })).status).toBe(400)
    expect(await docCount()).toBe(docs)
    expect(await docAudits()).toBe(audits)
    expect((await auditFor(h, r.id)).length).toBe(log)
    expect(await getReceipt(finance, r.id)).toMatchObject({ version: 1, bill: null, canBill: true })
  })

  it('keeps the composed bill memo within the document limit, and says how many characters are left', async () => {
    const po = await approvedPo([line()])
    const ref = 'R'.repeat(100)
    const r = await received(po, ['1000'], { supplierInvoiceRef: ref })
    const suffix = ` Supplier invoice ${ref}.`
    const room = 500 - suffix.length
    const docs = await docCount()
    const tooLong = await bill(finance, r, { memo: 'm'.repeat(room + 1) })
    expect(tooLong.status).toBe(400)
    expect(tooLong.json.fields.memo).toContain(`at most ${room} characters`)
    expect(await docCount()).toBe(docs)
    const fits = await bill(finance, r, { memo: 'm'.repeat(room) })
    expect(fits.status).toBe(201)
    const memo = (await h.db.query<{ memo: string }>("SELECT payload->>'memo' AS memo FROM accounting_documents WHERE id = $1", [fits.json.receipt.bill.documentId])).rows[0]!.memo
    expect(memo).toHaveLength(500)
  })

  it('refuses when the account is no longer a supplier, and when it is archived', async () => {
    const s = (await ops.as.post('/accounts', { name: 'Flip supplier', isCustomer: false, isSupplier: true })).json.account.id as string
    const po = await approvedPo([line()], {}, s)
    const r = await received(po, ['1000'])
    const docs = await docCount()
    await h.db.query('UPDATE accounts SET is_supplier = false, is_customer = true WHERE id = $1', [s])
    const flipped = await bill(finance, r)
    expect(flipped.status).toBe(400)
    expect(flipped.json.fields.accountId).toMatch(/supplier/)
    await h.db.query('UPDATE accounts SET is_supplier = true, is_customer = false, archived_at = now(), archived_by = owner_id WHERE id = $1', [s])
    expect((await bill(finance, r)).status).toBe(400)
    expect(await docCount()).toBe(docs)
    expect((await getReceipt(finance, r.id)).bill).toBeNull()
    await h.db.query('UPDATE accounts SET archived_at = NULL, archived_by = NULL WHERE id = $1', [s])
    expect((await bill(finance, r)).status).toBe(201)
  })

  it('refuses a receipt line that would need rounding, if one is forced in by SQL', async () => {
    const po = await approvedPo([line({ quantityMilli: '3000', unitPriceMinor: 1 })])
    const id = await rawReceipt(po.id, [{ poLineId: po.lines[0]!.id, qty: '1500' }])
    const docs = await docCount()
    const res = await bill(finance, { id })
    expect(res.status).toBe(409)
    expect(res.json.error).toMatch(/needs rounding, set by accountant/)
    expect(await docCount()).toBe(docs)
  })

  it('sends the bill through approval by someone else, then posting, and the receipt shows each state', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['2000'])
    const made = (await bill(finance, r)).json.receipt as Receipt
    const docUrl = `${cfg}/documents/${made.bill!.documentId}`
    expect((await getReceipt(ops, r.id)).bill!.status).toBe('awaiting_approval')
    // The creator cannot approve or post it before it is approved.
    expect((await finance.as.post(`${docUrl}/approve`, { version: 1 })).status).toBe(403)
    expect((await finance.as.post(`${docUrl}/post`, { version: 1 })).status).toBe(409)
    expect((await approver.as.post(`${docUrl}/approve`, { version: 1 })).status).toBe(200)
    expect((await getReceipt(finance, r.id)).bill!.status).toBe('approved')
    expect((await finance.as.post(`${docUrl}/post`, { version: 2 })).status).toBe(200)
    const after = await getReceipt(director, r.id)
    expect(after.bill).toMatchObject({ status: 'posted', totalMinor: '5000' })
    expect(after.bill!.number).toMatch(/^\d+$/)
    // The receipt itself never changed.
    expect(after.version).toBe(2)
  })

  it('shows a voided bill and still blocks billing again', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    const made = (await bill(finance, r)).json.receipt as Receipt
    const docUrl = `${cfg}/documents/${made.bill!.documentId}`
    const voided = await finance.as.post(`${docUrl}/void`, { requestId: rid(), reason: 'Entered by mistake', voidOn: '2026-01-20', version: 1 })
    expect(voided.status).toBe(200)
    expect((await getReceipt(finance, r.id)).bill!.status).toBe('voided')
    expect((await bill(finance, r)).status).toBe(409)
  })
})

describe('no stray fields', () => {
  it('carries no cost or value fields beyond the agreed price and the exact line total', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    expect(Object.keys(r).filter((k) => /cost|value/i.test(k))).toEqual([])
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('never lets parallel receipts pass the ordered quantity', async () => {
    const po = await approvedPo([line({ quantityMilli: '4000' })])
    const l = po.lines[0]!.id
    const results = await Promise.all(Array.from({ length: 7 }, () => receive(po, [{ poLineId: l, quantityMilli: '1000' }])))
    expect(results.filter((r) => r.status === 201)).toHaveLength(4)
    expect(results.filter((r) => r.status === 409)).toHaveLength(3)
    expect((await getPo(po.id)).lines[0]).toMatchObject({ receivedMilli: '4000', remainingMilli: '0' })
  })

  it('gives parallel receipts unique gapless numbers', async () => {
    const po = await approvedPo([line({ quantityMilli: '8000' })])
    const l = po.lines[0]!.id
    const start = await counter()
    const results = await Promise.all(Array.from({ length: 8 }, () => receive(po, [{ poLineId: l, quantityMilli: '1000' }])))
    expect(results.every((r) => r.status === 201)).toBe(true)
    const numbers = results.map((r) => BigInt(r.json.receipt.number)).sort((a, b) => (a < b ? -1 : 1))
    expect(numbers).toEqual(Array.from({ length: 8 }, (_, i) => start + 1n + BigInt(i)))
  })

  it('runs a receive and a stock adjustment over the same two items in opposite order without deadlock', async () => {
    const a = (await ops.as.post('/operations/items', { sku: 'RCV-RACE-A', name: 'Race A', kind: 'goods', tracksStock: true })).json.item.id as string
    const b = (await ops.as.post('/operations/items', { sku: 'RCV-RACE-B', name: 'Race B', kind: 'goods', tracksStock: true })).json.item.id as string
    const adj = (itemId: string, direction: 'in' | 'out') => ({ requestId: rid(), itemId, kind: 'adjustment' as const, direction, qtyMilli: '100', occurredOn: today, reason: 'Race' })
    for (const id of [a, b]) expect((await ops.as.post('/operations/stock/movements', adj(id, 'in'))).status).toBe(201)
    for (let i = 0; i < 6; i++) {
      const po = await approvedPo([line({ itemId: a, quantityMilli: '1000' }), line({ itemId: b, quantityMilli: '1000' })])
      const input = { requestId: rid(), receivedOn: today, memo: null, supplierInvoiceRef: null, lines: po.lines.map((l) => ({ poLineId: l.id, quantityMilli: '100' })) }
      const receiveTx = h.db.tx((t) => receiveGoods(t, opsActor, po.id, input, today))
      const adjustTx = h.db.tx(async (t) => {
        await lockStockItems(t, [b, a])
        await postMovement(t, opsActor, adj(b, 'out'), today)
        await postMovement(t, opsActor, adj(a, 'out'), today)
      })
      await Promise.all([receiveTx, adjustTx])
    }
    // Each round: +100 received and -100 adjusted per item, on top of the 100 put in first.
    expect(await onHand(a)).toBe('100')
    expect(await onHand(b)).toBe('100')
  })

  it('makes one bill from parallel conversions of one receipt, with the same request ID', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    const requestId = rid()
    const before = await docCount()
    const results = await Promise.all(Array.from({ length: 5 }, () => bill(finance, r, { requestId })))
    expect(results.map((x) => x.status).sort()).toEqual([200, 200, 200, 200, 201])
    expect(await docCount()).toBe(before + 1)
    expect(new Set(results.map((x) => x.json.receipt.bill.documentId)).size).toBe(1)
    expect((await auditFor(h, r.id)).filter((e) => e.action === 'goods_receipt.billed')).toHaveLength(1)
  })

  it('makes one bill from parallel conversions of one receipt, with different request IDs', async () => {
    const po = await approvedPo([line()])
    const r = await received(po, ['1000'])
    const before = await docCount()
    const results = await Promise.all(Array.from({ length: 5 }, () => bill(finance, r)))
    expect(results.map((x) => x.status).sort()).toEqual([201, 409, 409, 409, 409])
    expect(await docCount()).toBe(before + 1)
  })

  it('lets exactly one of a receive and a cancel of an approved PO win', async () => {
    for (let i = 0; i < 4; i++) {
      const po = await approvedPo([line()])
      const [rec, can] = await Promise.all([
        receive(po, [{ poLineId: po.lines[0]!.id, quantityMilli: '1000' }]),
        ops.as.post(`${PO}/${po.id}/cancel`, { version: po.version }),
      ])
      expect([rec.status, can.status]).toEqual(rec.status === 201 ? [201, 409] : [409, 200])
      const n = (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM goods_receipts WHERE po_id = $1', [po.id])).rows[0]!.n
      expect((await getPo(po.id)).status).toBe(rec.status === 201 ? 'approved' : 'cancelled')
      expect(n).toBe(rec.status === 201 ? 1 : 0)
    }
  })
})
