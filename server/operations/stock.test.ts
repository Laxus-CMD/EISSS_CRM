// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities, ROLES, type Role } from '../../shared/access.ts'
import { todayIn } from '../../shared/dates.ts'
import type { Actor } from '../sessions.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { lockStockItems } from './locks.ts'
import { appendReceiptForTest, postMovement, recordReceiptMovements, type MovementInput, type ReceiptMovementInput } from './stock.ts'

let h: Harness
let ops: Person
let opsActor: Actor
const byRole = {} as Record<Role, Person>
const READERS: Role[] = ['sales_rep', 'sales_manager', 'director', 'operations', 'finance_staff', 'finance_approver', 'leadership']
const NIL = '00000000-0000-4000-8000-000000000000'
const STOCK = '/operations/stock'
let today: string
let n = 0
const uid = () => `00000000-0000-4000-b000-${String(++n).padStart(12, '0')}`
// One receipt line through the public function, as 4.3b calls it.
const recordReceiptMovement = async (t: Parameters<typeof recordReceiptMovements>[0], actor: Actor, l: ReceiptMovementInput & { today?: string }) =>
  (await recordReceiptMovements(t, actor, [l], l.today ?? today))[0]!
const plusDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)

beforeAll(async () => {
  h = await startHarness()
  for (const r of ROLES) byRole[r] = await person(h, [r])
  ops = byRole.operations
  today = todayIn(h.config.COMPANY_TIMEZONE)
  opsActor = { userId: ops.userId, email: ops.email, name: 'Ops', roles: ['operations'], employeeId: null, hasReports: false, caps: capabilities(['operations'], false) }
})
afterAll(() => h.close())

let skuN = 0
async function item(over: Record<string, unknown> = {}) {
  const res = await ops.as.post('/operations/items', { sku: `STK-${++skuN}`, name: `Stock item ${skuN}`, kind: 'goods', uom: 'pc', tracksStock: true, ...over })
  if (res.status !== 201) throw new Error(`item ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.item as { id: string; version: number; sku: string }
}
const move = (itemId: string, over: Record<string, unknown> = {}) =>
  ops.as.post(`${STOCK}/movements`, { requestId: uid(), itemId, kind: 'adjustment', direction: 'in', qtyMilli: '10000', occurredOn: today, reason: 'Opening count', ...over })
async function put(itemId: string, qty: string) {
  const res = await move(itemId, { qtyMilli: qty })
  if (res.status !== 201) throw new Error(`put ${res.status} ${JSON.stringify(res.json)}`)
  return res.json
}

// Real receipt lines, made through the API on untracked goods, so stock tests can point movements at them.
async function realLines(count: number): Promise<string[]> {
  const approver = byRole.finance_approver
  const supplier = (await ops.as.post('/accounts', { name: `Stock supplier ${++skuN}`, isCustomer: false, isSupplier: true })).json.account.id as string
  const lines = Array.from({ length: count }, (_, i) => ({ description: `Line ${i + 1}`, quantityMilli: '1000', unitPriceMinor: 1000 }))
  const po = (await ops.as.post('/operations/purchase-orders', { requestId: uid(), supplierId: supplier, lines })).json.purchaseOrder
  const sub = (await ops.as.post(`/operations/purchase-orders/${po.id}/submit`, { version: po.version })).json.purchaseOrder
  const apr = await approver.as.post(`/operations/purchase-orders/${po.id}/approve`, { version: sub.version })
  if (apr.status !== 200) throw new Error(`approve ${apr.status}`)
  const rec = await ops.as.post(`/operations/purchase-orders/${po.id}/receipts`, {
    requestId: uid(), receivedOn: today, lines: apr.json.purchaseOrder.lines.map((l: { id: string }) => ({ poLineId: l.id, quantityMilli: '1000' })),
  })
  if (rec.status !== 201) throw new Error(`receive ${rec.status} ${JSON.stringify(rec.json)}`)
  return rec.json.receipt.lines.map((l: { id: string }) => l.id)
}
const onHand = async (itemId: string) => (await h.db.query<{ n: string }>('SELECT coalesce(sum(qty_delta_milli), 0)::text AS n FROM stock_movements WHERE item_id = $1', [itemId])).rows[0]!.n
const insertSql = (itemId: string, kind: string, delta: string | number, over: { reason?: string | null; line?: string | null; on?: string } = {}) =>
  h.db.query(
    `INSERT INTO stock_movements (item_id, kind, qty_delta_milli, occurred_on, reason, receipt_line_id, request_id, request_hash, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, repeat('a', 64), $8)`,
    [itemId, kind, String(delta), over.on ?? today, over.reason === undefined ? 'Direct' : over.reason, over.line ?? null, uid(), ops.userId],
  )

describe('access matrix', () => {
  it('lets itemsRead roles read and only operations write, with 403 before the body or id is read', async () => {
    const it1 = await item()
    await put(it1.id, '1000')
    for (const r of ROLES) {
      const list = await byRole[r].as.get(STOCK)
      const mv = await byRole[r].as.get(`${STOCK}/items/${it1.id}/movements`)
      expect([r, list.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
      expect([r, mv.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
    }
    for (const r of ROLES.filter((x) => x !== 'operations')) {
      expect([r, (await byRole[r].as.post(`${STOCK}/movements`, { nonsense: true })).status]).toEqual([r, 403])
      expect([r, (await byRole[r].as.post(`${STOCK}/movements`, { requestId: uid(), itemId: it1.id, kind: 'issue', qtyMilli: '1', occurredOn: today, reason: 'x' })).status]).toEqual([r, 403])
    }
  })

  it('answers 404 for a bad or missing item id when reading movements', async () => {
    expect((await ops.as.get(`${STOCK}/items/not-an-id/movements`)).status).toBe(404)
    expect((await ops.as.get(`${STOCK}/items/${NIL}/movements`)).status).toBe(404)
    const untracked = await item({ tracksStock: false })
    expect((await ops.as.get(`${STOCK}/items/${untracked.id}/movements`)).status).toBe(404)
  })
})

describe('issues and adjustments', () => {
  it('moves stock, returns on hand and audits before and after', async () => {
    const it1 = await item()
    const a = await move(it1.id, { qtyMilli: '12500', reason: 'Count' })
    expect(a.status).toBe(201)
    expect(a.json).toMatchObject({ movement: { kind: 'adjustment', qtyDeltaMilli: '12500', itemId: it1.id, reason: 'Count' }, onHandMilli: '12500' })
    const i = await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '2500', reason: 'Job 4' })
    expect(i.status).toBe(201)
    expect(i.json).toMatchObject({ movement: { kind: 'issue', qtyDeltaMilli: '-2500' }, onHandMilli: '10000' })
    const out = await move(it1.id, { direction: 'out', qtyMilli: '500', reason: 'Damaged' })
    expect(out.json.movement.qtyDeltaMilli).toBe('-500')
    const log = await auditFor(h, i.json.movement.id)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'stock.issued', actor_id: ops.userId })
    expect(log[0]!.changes).toMatchObject({ onHandMilli: ['12500', '10000'], qtyDeltaMilli: [null, '-2500'], reason: [null, 'Job 4'] })
    const list = await ops.as.get(`${STOCK}/items/${it1.id}/movements`)
    expect(list.json.total).toBe(3)
    expect(list.json.item.onHandMilli).toBe('9500')
    expect(list.json.movements[0].id).toBe(out.json.movement.id)
  })

  it('rejects bad input with field messages, and unknown keys such as cost or value', async () => {
    const it1 = await item()
    const bad: Record<string, unknown>[] = [
      { kind: 'receipt' },
      { direction: undefined },
      { kind: 'issue' },
      { qtyMilli: '0' },
      { qtyMilli: '-5' },
      { qtyMilli: 5 },
      { qtyMilli: '1000000000001' },
      { qtyMilli: '1.5' },
      { reason: '' },
      { reason: '   ' },
      { reason: 'x'.repeat(201) },
      { reason: undefined },
      { occurredOn: '2026-02-30' },
      { itemId: 'nope' },
      { requestId: 'nope' },
      { unitCostMinor: 5 },
      { valueMinor: 5 },
      { receiptLineId: uid() },
    ]
    for (const over of bad) {
      const res = await move(it1.id, over)
      expect([JSON.stringify(over), res.status]).toEqual([JSON.stringify(over), 400])
    }
    expect(await onHand(it1.id)).toBe('0')
  })

  it('refuses a future date and takes today', async () => {
    const it1 = await item()
    const res = await move(it1.id, { occurredOn: plusDays(3) })
    expect(res.status).toBe(400)
    expect(res.json.fields.occurredOn).toMatch(/future/)
    expect((await move(it1.id, { occurredOn: today })).status).toBe(201)
    expect((await move(it1.id, { occurredOn: '2020-01-01' })).status).toBe(201)
  })

  it('refuses untracked goods, services and unknown items', async () => {
    const goods = await item({ tracksStock: false })
    const service = await item({ kind: 'service', tracksStock: false })
    const g = await move(goods.id)
    expect(g.status).toBe(400)
    expect(g.json.fields.itemId).toMatch(/does not track stock/)
    const s = await move(service.id)
    expect(s.status).toBe(400)
    expect(s.json.fields.itemId).toMatch(/service/)
    expect((await move(NIL)).status).toBe(400)
    expect((await h.db.query('SELECT 1 FROM stock_movements WHERE item_id = ANY($1::uuid[])', [[goods.id, service.id]])).rows).toHaveLength(0)
  })

  it('lets an archived item be issued and adjusted', async () => {
    const it1 = await item()
    await put(it1.id, '5000')
    expect((await ops.as.post(`/operations/items/${it1.id}/archive`, { version: 1 })).status).toBe(200)
    expect((await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '1000' })).status).toBe(201)
    expect((await move(it1.id, { direction: 'in', qtyMilli: '1000' })).status).toBe(201)
  })
})

describe('negative stock', () => {
  it('refuses an issue or adjustment that would go below zero, and allows exactly zero', async () => {
    const it1 = await item({ uom: 'kg' })
    await put(it1.id, '3000')
    const over = await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '3001' })
    expect(over.status).toBe(409)
    expect(over.json.error).toMatch(/^Not enough stock\. 3 kg on hand/)
    expect((await move(it1.id, { direction: 'out', qtyMilli: '3001' })).status).toBe(409)
    expect((await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '3000' })).status).toBe(201)
    expect(await onHand(it1.id)).toBe('0')
    expect((await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '1' })).status).toBe(409)
  })

  it('refuses direct SQL that would go negative', async () => {
    const it1 = await item()
    await insertSql(it1.id, 'adjustment', 1000)
    await expect(insertSql(it1.id, 'issue', -1001)).rejects.toThrow(/Not enough stock/)
    await insertSql(it1.id, 'issue', -1000)
    expect(await onHand(it1.id)).toBe('0')
  })
})

describe('exact sums', () => {
  it('keeps on hand exact with values far past 2^53', async () => {
    const it1 = await item()
    for (let i = 0; i < 4; i++) await put(it1.id, '1000000000000')
    await put(it1.id, '1')
    expect(await onHand(it1.id)).toBe('4000000000001')
    const list = await ops.as.get(`${STOCK}?q=${it1.sku}`)
    expect(list.json.stock[0]).toMatchObject({ itemId: it1.id, onHandMilli: '4000000000001' })
    const out = await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '1000000000000' })
    expect(out.json.onHandMilli).toBe('3000000000001')
  })
})

describe('idempotency', () => {
  it('returns the same movement for the same request and 409 for a different body', async () => {
    const it1 = await item()
    const body = { requestId: uid(), itemId: it1.id, kind: 'adjustment', direction: 'in', qtyMilli: '7000', occurredOn: today, reason: 'Count' }
    const first = await ops.as.post(`${STOCK}/movements`, body)
    const again = await ops.as.post(`${STOCK}/movements`, body)
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.movement.id).toBe(first.json.movement.id)
    expect(await onHand(it1.id)).toBe('7000')
    expect((await ops.as.post(`${STOCK}/movements`, { ...body, qtyMilli: '7001' })).status).toBe(409)
    expect((await ops.as.post(`${STOCK}/movements`, { ...body, reason: 'Other' })).status).toBe(409)
    expect(await auditFor(h, first.json.movement.id)).toHaveLength(1)
    expect(await onHand(it1.id)).toBe('7000')
  })
})

describe('database rules', () => {
  it('checks signs, reasons, size and receipt lines in SQL', async () => {
    const it1 = await item()
    await insertSql(it1.id, 'adjustment', 5000)
    await expect(insertSql(it1.id, 'adjustment', 0)).rejects.toThrow()
    await expect(insertSql(it1.id, 'receipt', -5, { line: uid(), reason: null })).rejects.toThrow()
    await expect(insertSql(it1.id, 'issue', 5)).rejects.toThrow()
    await expect(insertSql(it1.id, 'issue', -5, { reason: null })).rejects.toThrow()
    await expect(insertSql(it1.id, 'adjustment', 5, { reason: null })).rejects.toThrow()
    await expect(insertSql(it1.id, 'adjustment', 5, { reason: '' })).rejects.toThrow()
    await expect(insertSql(it1.id, 'adjustment', 5, { reason: '   ' })).rejects.toThrow(/reason/)
    await expect(insertSql(it1.id, 'adjustment', 5, { reason: 'x'.repeat(201) })).rejects.toThrow()
    await expect(insertSql(it1.id, 'adjustment', '1000000000001')).rejects.toThrow()
    await expect(insertSql(it1.id, 'adjustment', '-1000000000001')).rejects.toThrow()
    await expect(insertSql(it1.id, 'receipt', 5, { reason: null })).rejects.toThrow()
    await expect(insertSql(it1.id, 'adjustment', 5, { line: uid() })).rejects.toThrow()
    await expect(insertSql(it1.id, 'sale', 5)).rejects.toThrow()
    const line = (await realLines(1))[0]!
    await insertSql(it1.id, 'receipt', 5, { line, reason: null })
    await expect(insertSql(it1.id, 'receipt', 5, { line, reason: null })).rejects.toThrow()
    expect(await onHand(it1.id)).toBe('5005')
  })

  it('refuses a future date, an untracked item and a service in SQL', async () => {
    const it1 = await item()
    await expect(insertSql(it1.id, 'adjustment', 5, { on: plusDays(3) })).rejects.toThrow(/future/)
    await insertSql(it1.id, 'adjustment', 5, { on: plusDays(-400) })
    const untracked = await item({ tracksStock: false })
    await expect(insertSql(untracked.id, 'adjustment', 5)).rejects.toThrow(/tracks stock/)
    const service = await item({ kind: 'service', tracksStock: false })
    await expect(insertSql(service.id, 'adjustment', 5)).rejects.toThrow(/tracks stock/)
  })

  it('is append-only: no update, delete or truncate', async () => {
    const it1 = await item()
    await insertSql(it1.id, 'adjustment', 5)
    await expect(h.db.query('UPDATE stock_movements SET reason = $1 WHERE item_id = $2', ['changed', it1.id])).rejects.toThrow(/append-only/)
    await expect(h.db.query('UPDATE stock_movements SET qty_delta_milli = 9 WHERE item_id = $1', [it1.id])).rejects.toThrow(/append-only/)
    await expect(h.db.query('DELETE FROM stock_movements WHERE item_id = $1', [it1.id])).rejects.toThrow(/append-only/)
    await expect(h.db.exec('TRUNCATE stock_movements')).rejects.toThrow(/append-only/)
    expect(await onHand(it1.id)).toBe('5')
  })

  it('has no value, price or cost column', async () => {
    const { rows } = await h.db.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'stock_movements'")
    expect(rows.map((r) => r.column_name).filter((c) => /cost|price|value|amount|minor|total/.test(c))).toEqual([])
  })
})

describe('item lock after movements', () => {
  it('refuses a change of tracksStock or uom once a movement exists, in the service and in SQL', async () => {
    const it1 = await item({ uom: 'pc' })
    // Before any movement both may change.
    const free = await ops.as.patch(`/operations/items/${it1.id}`, { version: 1, uom: 'box' })
    expect(free.status).toBe(200)
    expect(free.json.item.hasMovements).toBe(false)
    await put(it1.id, '1000')
    const row = (await ops.as.get(`/operations/items/${it1.id}`)).json.item
    expect(row.hasMovements).toBe(true)
    const t = await ops.as.patch(`/operations/items/${it1.id}`, { version: row.version, tracksStock: false })
    expect(t.status).toBe(400)
    expect(t.json.fields.tracksStock).toMatch(/stock movements/)
    const u = await ops.as.patch(`/operations/items/${it1.id}`, { version: row.version, uom: 'kg' })
    expect(u.status).toBe(400)
    expect(u.json.fields.uom).toMatch(/stock movements/)
    // The same values are not a change. Other fields still edit.
    const ok = await ops.as.patch(`/operations/items/${it1.id}`, { version: row.version, uom: 'box', tracksStock: true, name: 'Renamed' })
    expect(ok.status).toBe(200)
    await expect(h.db.query('UPDATE items SET tracks_stock = false WHERE id = $1', [it1.id])).rejects.toThrow(/cannot change once/)
    await expect(h.db.query("UPDATE items SET uom = 'kg' WHERE id = $1", [it1.id])).rejects.toThrow(/cannot change once/)
    await h.db.query("UPDATE items SET name = 'Direct rename' WHERE id = $1", [it1.id])
  })
})

describe('recordReceiptMovements', () => {
  it('adds goods once per receipt line, audited, and is not a route', async () => {
    const it1 = await item()
    const line = (await realLines(1))[0]!
    const out = await h.db.tx((t) => recordReceiptMovement(t, opsActor, { itemId: it1.id, qtyMilli: '4000', receiptLineId: line, occurredOn: today, today }))
    expect(out.onHandMilli).toBe('4000')
    expect(out.movement).toMatchObject({ kind: 'receipt', qtyDeltaMilli: '4000', reason: null })
    const log = await auditFor(h, out.movement.id)
    expect(log[0]).toMatchObject({ action: 'stock.received' })
    expect(log[0]!.changes).toMatchObject({ onHandMilli: ['0', '4000'], receiptLineId: [null, line] })
    await expect(h.db.tx((t) => recordReceiptMovement(t, opsActor, { itemId: it1.id, qtyMilli: '1000', receiptLineId: line, occurredOn: today }))).rejects.toMatchObject({ status: 409 })
    expect(await onHand(it1.id)).toBe('4000')
    // A receipt can be issued out again, and the issue cannot go below the receipt.
    expect((await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '4001' })).status).toBe(409)
    expect((await move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '4000' })).status).toBe(201)
    const viaApi = await ops.as.post(`${STOCK}/movements`, { requestId: uid(), itemId: it1.id, kind: 'receipt', qtyMilli: '1', occurredOn: today, reason: 'x' })
    expect(viaApi.status).toBe(400)
  })

  it('refuses without purchasingWrite, a bad quantity, a future date and an untracked item', async () => {
    const it1 = await item()
    const base = { itemId: it1.id, qtyMilli: '1000', receiptLineId: uid(), occurredOn: today, today }
    const finance: Actor = { ...opsActor, roles: ['finance_staff'], caps: capabilities(['finance_staff'], false) }
    await expect(h.db.tx((t) => recordReceiptMovement(t, finance, base))).rejects.toMatchObject({ status: 403 })
    for (const bad of [{ qtyMilli: '0' }, { qtyMilli: '-5' }, { qtyMilli: '1000000000001' }, { qtyMilli: '1.5' }, { occurredOn: plusDays(3) }, { receiptLineId: 'nope' }]) {
      await expect(h.db.tx((t) => recordReceiptMovement(t, opsActor, { ...base, ...bad }))).rejects.toMatchObject({ status: 400 })
    }
    const untracked = await item({ tracksStock: false })
    await expect(h.db.tx((t) => recordReceiptMovement(t, opsActor, { ...base, itemId: untracked.id }))).rejects.toMatchObject({ status: 400 })
    expect(await onHand(it1.id)).toBe('0')
  })

  it('locks and writes several lines of several items, and refuses a repeated line', async () => {
    const a = await item()
    const b = await item()
    const [l1, l2, l3] = await realLines(3)
    const out = await h.db.tx((t) =>
      recordReceiptMovements(t, opsActor, [
        { itemId: b.id, qtyMilli: '2000', receiptLineId: l1, occurredOn: today },
        { itemId: a.id, qtyMilli: '3000', receiptLineId: l2, occurredOn: today },
        { itemId: a.id, qtyMilli: '500', receiptLineId: l3!, occurredOn: today },
      ], today),
    )
    expect(out.map((o) => o.onHandMilli)).toEqual(['2000', '3000', '3500'])
    expect(await onHand(a.id)).toBe('3500')
    await expect(h.db.tx((t) => recordReceiptMovements(t, opsActor, [{ itemId: a.id, qtyMilli: '1', receiptLineId: l2, occurredOn: today }], today))).rejects.toMatchObject({ status: 409 })
    const twice = uid()
    await expect(
      h.db.tx((t) => recordReceiptMovements(t, opsActor, [
        { itemId: a.id, qtyMilli: '1', receiptLineId: twice, occurredOn: today },
        { itemId: b.id, qtyMilli: '1', receiptLineId: twice, occurredOn: today },
      ], today)),
    ).rejects.toMatchObject({ status: 400 })
    await expect(h.db.tx((t) => recordReceiptMovements(t, opsActor, [], today))).rejects.toMatchObject({ status: 400 })
    expect(await onHand(a.id)).toBe('3500')
  })

  it('answers 409 from the internal write for a receipt line that already has a movement', async () => {
    const it1 = await item()
    const line = (await realLines(1))[0]!
    await insertSql(it1.id, 'receipt', 5, { line, reason: null })
    const locked = new Set([it1.id])
    await expect(h.db.tx((t) => appendReceiptForTest(t, opsActor, { itemId: it1.id, qtyMilli: '1', receiptLineId: line, occurredOn: today }, locked))).rejects.toMatchObject({ status: 409 })
  })

  it('throws a programming error when the item was not locked first', async () => {
    const it1 = await item()
    const other = await item()
    await expect(
      h.db.tx((t) => appendReceiptForTest(t, opsActor, { itemId: it1.id, qtyMilli: '1000', receiptLineId: uid(), occurredOn: today }, new Set([other.id]))),
    ).rejects.toThrow(/Programming error: lockStockItems/)
    await expect(h.db.tx((t) => appendReceiptForTest(t, opsActor, { itemId: it1.id, qtyMilli: '1000', receiptLineId: uid(), occurredOn: today }, new Set()))).rejects.toThrow(/Programming error/)
    expect(await onHand(it1.id)).toBe('0')
    const okLine = (await realLines(1))[0]!
    const ok = await h.db.tx(async (t) => {
      await lockStockItems(t, [it1.id])
      return appendReceiptForTest(t, opsActor, { itemId: it1.id, qtyMilli: '1000', receiptLineId: okLine, occurredOn: today }, new Set([it1.id]))
    })
    expect(ok.onHandMilli).toBe('1000')
  })

  it('rolls back with its transaction', async () => {
    const rbLine = (await realLines(1))[0]!
    const it1 = await item()
    await expect(
      h.db.tx(async (t) => {
        await recordReceiptMovement(t, opsActor, { itemId: it1.id, qtyMilli: '1000', receiptLineId: rbLine, occurredOn: today })
        throw new Error('later step failed')
      }),
    ).rejects.toThrow('later step failed')
    expect(await onHand(it1.id)).toBe('0')
  })
})

describe('on hand list', () => {
  it('filters by search, reorder level and zero, and hides untracked and empty archived items', async () => {
    const tag = `LST${++skuN}`
    const low = await item({ sku: `${tag}-LOW`, reorderLevelMilli: '5000' })
    const fine = await item({ sku: `${tag}-FINE`, reorderLevelMilli: '5000' })
    const noLevel = await item({ sku: `${tag}-NONE` })
    const zero = await item({ sku: `${tag}-ZERO`, reorderLevelMilli: '1000' })
    const atLevel = await item({ sku: `${tag}-EDGE`, reorderLevelMilli: '5000' })
    const untracked = await item({ sku: `${tag}-UNT`, tracksStock: false })
    const archivedEmpty = await item({ sku: `${tag}-AEMPTY` })
    const archivedFull = await item({ sku: `${tag}-AFULL` })
    await put(low.id, '4999')
    await put(fine.id, '9000')
    await put(noLevel.id, '1')
    await put(atLevel.id, '5000')
    await put(archivedFull.id, '2000')
    expect((await ops.as.post(`/operations/items/${archivedFull.id}/archive`, { version: 1 })).status).toBe(200)
    expect((await ops.as.post(`/operations/items/${archivedEmpty.id}/archive`, { version: 1 })).status).toBe(200)
    const skus = async (qs: string) => (await byRole.sales_rep.as.get(`${STOCK}?q=${tag}&${qs}`)).json.stock.map((r: { sku: string }) => r.sku.replace(`${tag}-`, ''))
    expect(await skus('')).toEqual(['AFULL', 'EDGE', 'FINE', 'LOW', 'NONE'])
    expect(await skus('includeZero=yes')).toEqual(['AFULL', 'EDGE', 'FINE', 'LOW', 'NONE', 'ZERO'])
    expect(await skus('includeZero=yes&belowReorder=yes')).toEqual(['LOW', 'ZERO'])
    expect(await skus('includeZero=yes&belowReorder=no')).toEqual(['AFULL', 'EDGE', 'FINE', 'NONE'])
    expect(await skus('belowReorder=yes')).toEqual(['LOW', 'ZERO'])
    expect(await skus('belowReorder=yes&includeZero=no')).toEqual(['LOW', 'ZERO'])
    const res = await ops.as.get(`${STOCK}?q=${tag}-LOW`)
    expect(res.json).toMatchObject({ total: 1, stock: [{ itemId: low.id, uom: 'pc', onHandMilli: '4999', reorderLevelMilli: '5000', belowReorder: true, archived: false }] })
    expect((await ops.as.get(`${STOCK}?q=${tag}-AFULL`)).json.stock[0].archived).toBe(true)
    expect(zero.id).toBeTruthy()
    expect(untracked.id).toBeTruthy()
    expect((await ops.as.get(`${STOCK}?q=%25&includeZero=maybe`)).status).toBe(400)
  })

  it('pages the list and the movements', async () => {
    const it1 = await item()
    for (let i = 0; i < 5; i++) await put(it1.id, '1000')
    const p1 = await ops.as.get(`${STOCK}/items/${it1.id}/movements?limit=2&offset=0`)
    const p3 = await ops.as.get(`${STOCK}/items/${it1.id}/movements?limit=2&offset=4`)
    expect([p1.json.total, p1.json.movements.length, p3.json.movements.length]).toEqual([5, 2, 1])
    const l = await ops.as.get(`${STOCK}?limit=1`)
    expect(l.json.stock).toHaveLength(1)
    expect(l.json.total).toBeGreaterThan(1)
  })
})

describe('no value or cost', () => {
  it('carries no money fields in any stock response', async () => {
    const it1 = await item({ salePriceMinor: 5000, reorderLevelMilli: '100' })
    const a = await put(it1.id, '1000')
    const keys = (v: unknown): string[] => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : [])
    const all = [a, (await ops.as.get(STOCK)).json, (await ops.as.get(`${STOCK}/items/${it1.id}/movements`)).json]
    for (const body of all) expect(keys(body).filter((k) => /cost|price|value|amount|minor/i.test(k))).toEqual([])
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('never lets parallel issues drive stock below zero', async () => {
    const it1 = await item()
    await put(it1.id, '5000')
    const results = await Promise.all(Array.from({ length: 10 }, () => move(it1.id, { kind: 'issue', direction: undefined, qtyMilli: '1000', reason: 'Race' })))
    expect(results.filter((r) => r.status === 201)).toHaveLength(5)
    expect(results.filter((r) => r.status === 409)).toHaveLength(5)
    expect(await onHand(it1.id)).toBe('0')
  })

  it('runs a receive and an adjustment over two items in opposite order without deadlock', async () => {
    const a = await item()
    const b = await item()
    await put(a.id, '1000')
    await put(b.id, '1000')
    const adj = (itemId: string): MovementInput => ({ requestId: uid(), itemId, kind: 'adjustment', direction: 'out', qtyMilli: '100', occurredOn: today, reason: 'Race' })
    for (let i = 0; i < 6; i++) {
      const [ra, rb] = await realLines(2)
      // The receive locks every item in hash order inside recordReceiptMovements. The adjust path does the same by hand.
      const receive = h.db.tx(async (t) => {
        await recordReceiptMovements(t, opsActor, [
          { itemId: a.id, qtyMilli: '100', receiptLineId: ra!, occurredOn: today },
          { itemId: b.id, qtyMilli: '100', receiptLineId: rb!, occurredOn: today },
        ], today)
      })
      const adjust = h.db.tx(async (t) => {
        await lockStockItems(t, [b.id, a.id])
        await postMovement(t, opsActor, adj(b.id), today)
        await postMovement(t, opsActor, adj(a.id), today)
      })
      await Promise.all([receive, adjust])
    }
    expect(await onHand(a.id)).toBe('1000')
    expect(await onHand(b.id)).toBe('1000')
  })

  it('serializes two parallel direct inserts on the trigger lock alone', async () => {
    for (let i = 0; i < 4; i++) {
      const it1 = await item()
      await insertSql(it1.id, 'adjustment', 1000)
      const results = await Promise.allSettled([insertSql(it1.id, 'issue', -600), insertSql(it1.id, 'issue', -600)])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
      expect(String(failed.reason)).toMatch(/Not enough stock/)
      expect(await onHand(it1.id)).toBe('400')
    }
  })

  it('lets a direct insert and an item edit of the unit race without deadlock', async () => {
    for (let i = 0; i < 6; i++) {
      const it1 = await item({ uom: 'pc' })
      const [ins, patch] = await Promise.allSettled([insertSql(it1.id, 'adjustment', 1000), ops.as.patch('/operations/items/' + it1.id, { version: it1.version, uom: 'box' })])
      expect(ins.status === 'rejected' ? String(ins.reason) : '').not.toMatch(/deadlock/)
      expect(patch.status).toBe('fulfilled')
      const status = (patch as PromiseFulfilledResult<{ status: number }>).value.status
      expect([200, 400]).toContain(status)
      const row = (await h.db.query<{ uom: string }>('SELECT uom FROM items WHERE id = $1', [it1.id])).rows[0]!
      expect(Number(await onHand(it1.id)) > 0 && row.uom !== 'pc').toBe(false)
    }
  })

  it('lets a first movement and a tracks_stock change race to one consistent outcome', async () => {
    for (let i = 0; i < 6; i++) {
      const it1 = await item()
      const [mv, patch] = await Promise.all([move(it1.id), ops.as.patch(`/operations/items/${it1.id}`, { version: it1.version, tracksStock: false })])
      const row = (await h.db.query<{ tracks_stock: boolean }>('SELECT tracks_stock FROM items WHERE id = $1', [it1.id])).rows[0]!
      const count = Number(await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM stock_movements WHERE item_id = $1', [it1.id]).then((r) => r.rows[0]!.n))
      expect([mv.status, patch.status].filter((s) => s === 201 || s === 200)).toHaveLength(1)
      if (count > 0) expect(row.tracks_stock).toBe(true)
      else expect(row.tracks_stock).toBe(false)
    }
  })
})

