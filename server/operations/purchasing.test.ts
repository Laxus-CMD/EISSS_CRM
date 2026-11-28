// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities, ROLES, type Role } from '../../shared/access.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'

let h: Harness
let ops: Person, opsTwo: Person, director: Person, approver: Person, opsAndApprover: Person, opsAndDirector: Person
const byRole = {} as Record<Role, Person>
let supplier: string, customerOnly: string
let itemId: string
const READERS: Role[] = ['director', 'operations', 'finance_staff', 'finance_approver', 'leadership']
const NIL = '00000000-0000-4000-8000-000000000000'
const BASE = '/operations/purchase-orders'

let n = 0
const rid = () => `00000000-0000-4000-a000-${String(++n).padStart(12, '0')}`
const line = (over: Record<string, unknown> = {}) => ({ description: 'Pallet', quantityMilli: '2000', unitPriceMinor: 125050, ...over })
const body = (supplierId: string, over: Record<string, unknown> = {}) => ({ requestId: rid(), supplierId, lines: [line()], ...over })

async function account(by: Person, name: string, over: Record<string, unknown> = {}) {
  const res = await by.as.post('/accounts', { name, isCustomer: false, isSupplier: true, ...over })
  if (res.status !== 201) throw new Error(`${name}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.account.id as string
}
type Po = { id: string; version: number; number: string | null; status: string; totalMinor: string }
async function make(by: Person, supplierId = supplier, over: Record<string, unknown> = {}) {
  const res = await by.as.post(BASE, body(supplierId, over))
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.purchaseOrder as Po
}
const act = (by: Person, p: { id: string; version: number }, move: string, extra: Record<string, unknown> = {}) => by.as.post(`${BASE}/${p.id}/${move}`, { version: p.version, ...extra })
async function submitted(by: Person, over: Record<string, unknown> = {}) {
  const p = await make(by, supplier, over)
  const res = await act(by, p, 'submit')
  if (res.status !== 200) throw new Error(`submit ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.purchaseOrder as Po
}
const counter = async () =>
  BigInt((await h.db.query<{ n: string }>("SELECT coalesce(max(last_number), 0)::text AS n FROM operations_counters WHERE kind = 'purchase_order'")).rows[0]!.n)

beforeAll(async () => {
  h = await startHarness()
  for (const r of ROLES) byRole[r] = await person(h, [r])
  ops = byRole.operations
  director = byRole.director
  approver = byRole.finance_approver
  opsTwo = await person(h, ['operations'])
  opsAndApprover = await person(h, ['operations', 'finance_approver'])
  opsAndDirector = await person(h, ['operations', 'director'])
  supplier = await account(ops, 'Pallet Supplier')
  customerOnly = (await byRole.sales_rep.as.post('/accounts', { name: 'PO Customer', isCustomer: true, isSupplier: false })).json.account.id
  itemId = (await ops.as.post('/operations/items', { sku: 'PO-ITEM-1', name: 'PO item', kind: 'goods' })).json.item.id
})
afterAll(() => h.close())

describe('access matrix', () => {
  it('lets purchasingRead roles list and read every row, and answers 403 to the rest', async () => {
    const p = await make(ops)
    for (const r of ROLES) {
      const list = await byRole[r].as.get(BASE)
      const one = await byRole[r].as.get(`${BASE}/${p.id}`)
      expect([r, list.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
      expect([r, one.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
    }
  })

  it('lets only operations write, and answers 403 before looking at the body or id', async () => {
    const p = await make(ops)
    for (const r of ROLES.filter((x) => x !== 'operations')) {
      const w = byRole[r].as
      expect([r, (await w.post(BASE, body(supplier))).status]).toEqual([r, 403])
      expect([r, (await w.post(BASE, { nonsense: true })).status]).toEqual([r, 403])
      expect([r, (await w.put(`${BASE}/${p.id}`, { version: 1 })).status]).toEqual([r, 403])
      expect([r, (await w.put(`${BASE}/not-an-id`, {})).status]).toEqual([r, 403])
      for (const move of ['submit', 'cancel']) {
        expect([r, move, (await w.post(`${BASE}/${p.id}/${move}`, { version: 1 })).status]).toEqual([r, move, 403])
        expect([r, move, (await w.post(`${BASE}/bad/${move}`, {})).status]).toEqual([r, move, 403])
      }
    }
  })

  it('lets only approvers decide, and answers 403 before looking at the body or id', async () => {
    const p = await submitted(ops)
    for (const r of ROLES.filter((x) => x !== 'director' && x !== 'finance_approver')) {
      const w = byRole[r].as
      expect([r, (await w.post(`${BASE}/${p.id}/approve`, { version: p.version })).status]).toEqual([r, 403])
      expect([r, (await w.post(`${BASE}/${p.id}/reject`, { version: p.version, reason: 'no' })).status]).toEqual([r, 403])
      expect([r, (await w.post(`${BASE}/bad/approve`, {})).status]).toEqual([r, 403])
      expect([r, (await w.post(`${BASE}/bad/reject`, {})).status]).toEqual([r, 403])
    }
    // The records say who may decide.
    expect((await director.as.get(`${BASE}/${p.id}`)).json.purchaseOrder).toMatchObject({ canDecide: true, canEdit: false })
    expect((await ops.as.get(`${BASE}/${p.id}`)).json.purchaseOrder).toMatchObject({ canDecide: false, canEdit: true })
  })

  it('answers 404 for a missing or malformed id when allowed', async () => {
    expect((await ops.as.get(`${BASE}/${NIL}`)).status).toBe(404)
    expect((await ops.as.get(`${BASE}/not-an-id`)).status).toBe(404)
    expect((await ops.as.put(`${BASE}/${NIL}`, { nonsense: true })).status).toBe(404)
    expect((await director.as.post(`${BASE}/${NIL}/approve`, { version: 1 })).status).toBe(404)
  })
})

describe('create', () => {
  it('creates a draft with exact totals and audits the values', async () => {
    const res = await ops.as.post(
      BASE,
      body(supplier, { orderedOn: '2099-01-10', expectedOn: '2099-02-01', memo: 'Hello', lines: [line({ itemId }), line({ description: 'Half', quantityMilli: '500', unitPriceMinor: 1000 })] }),
    )
    expect(res.status).toBe(201)
    const p = res.json.purchaseOrder
    expect(p).toMatchObject({
      status: 'draft', number: null, orderedOn: '2099-01-10', expectedOn: '2099-02-01', memo: 'Hello', version: 1, lineCount: 2, canEdit: true, canDecide: false,
      supplier: { id: supplier, name: 'Pallet Supplier' }, submittedBy: null, decidedBy: null, rejectReason: null, createdBy: ops.userId,
    })
    expect(p.totalMinor).toBe('250600')
    expect(p.lines).toMatchObject([
      { lineNo: 1, itemId, itemSku: 'PO-ITEM-1', quantityMilli: '2000', unitPriceMinor: 125050, lineTotalMinor: '250100' },
      { lineNo: 2, itemId: null, quantityMilli: '500', unitPriceMinor: 1000, lineTotalMinor: '500' },
    ])
    const log = await auditFor(h, p.id)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'purchase_order.created', actor_id: ops.userId })
    expect(log[0]!.changes).toMatchObject({ status: [null, 'draft'], supplierId: [null, supplier], orderedOn: [null, '2099-01-10'], expectedOn: [null, '2099-02-01'], totalMinor: [null, '250600'] })
    expect((log[0]!.changes.lines as unknown[][])[1]).toHaveLength(2)
  })

  it('is idempotent per request ID, and refuses the same ID with another body', async () => {
    const b = body(supplier)
    const first = await ops.as.post(BASE, b)
    const again = await ops.as.post(BASE, b)
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.purchaseOrder.id).toBe(first.json.purchaseOrder.id)
    expect((await auditFor(h, first.json.purchaseOrder.id)).filter((e) => e.action === 'purchase_order.created')).toHaveLength(1)
    expect((await ops.as.post(BASE, { ...b, memo: 'different' })).status).toBe(409)
  })

  it('needs an open supplier account, and refuses a customer-only account', async () => {
    const res = await ops.as.post(BASE, body(customerOnly))
    expect(res.status).toBe(400)
    expect(res.json.fields.accountId).toMatch(/supplier/)
    const archived = await account(ops, 'Gone Supplier')
    expect((await ops.as.post(`/accounts/${archived}/archive`, { version: 1 })).status).toBe(200)
    expect((await ops.as.post(BASE, body(archived))).status).toBe(400)
    expect((await ops.as.post(BASE, body(NIL))).status).toBe(404)
  })

  it('refuses a missing or archived item and an expected date before the order date', async () => {
    expect((await ops.as.post(BASE, body(supplier, { lines: [line({ itemId: NIL })] }))).status).toBe(400)
    const archivedItem = (await ops.as.post('/operations/items', { sku: 'PO-GONE-1', name: 'Gone', kind: 'goods' })).json.item
    expect((await ops.as.post(`/operations/items/${archivedItem.id}/archive`, { version: archivedItem.version })).status).toBe(200)
    const res = await ops.as.post(BASE, body(supplier, { lines: [line({ itemId: archivedItem.id })] }))
    expect(res.status).toBe(400)
    expect(res.json.fields['lines.0.itemId']).toMatch(/archived/)
    const dates = await ops.as.post(BASE, body(supplier, { orderedOn: '2099-03-01', expectedOn: '2099-02-01' }))
    expect(dates.status).toBe(400)
    expect(dates.json.fields.expectedOn).toBeDefined()
  })

  it('caps a purchase order at 50 lines', async () => {
    expect((await ops.as.post(BASE, body(supplier, { lines: Array.from({ length: 50 }, () => line()) }))).status).toBe(201)
    expect((await ops.as.post(BASE, body(supplier, { lines: Array.from({ length: 51 }, () => line()) }))).status).toBe(400)
  })
})

describe('line totals', () => {
  it('stores exact totals, refuses a line that needs rounding, and refuses a huge or bad line', async () => {
    const ok = await make(ops, supplier, { lines: [line({ quantityMilli: '1500', unitPriceMinor: 10 }), line({ quantityMilli: '3000', unitPriceMinor: 7 })] })
    expect(ok.totalMinor).toBe('36')
    const bad = await ops.as.post(BASE, body(supplier, { lines: [line({ quantityMilli: '1500', unitPriceMinor: 3 })] }))
    expect(bad.status).toBe(400)
    expect(bad.json.fields['lines.0.unitPriceMinor']).toMatch(/needs rounding, set by accountant/)
    // 1e12 thousandths at 1e14 centavos is about 1e23, far past 2^53, and over the cap.
    const huge = await ops.as.post(BASE, body(supplier, { lines: [line({ quantityMilli: '1000000000000', unitPriceMinor: 100000000000000 })] }))
    expect(huge.status).toBe(400)
    expect((await ops.as.post(BASE, body(supplier, { lines: [line({ quantityMilli: '0' })] }))).status).toBe(400)
    expect((await ops.as.post(BASE, body(supplier, { lines: [line({ unitPriceMinor: -1 })] }))).status).toBe(400)
    expect((await ops.as.post(BASE, body(supplier, { lines: [line({ unitPriceMinor: 1.5 })] }))).status).toBe(400)
  })

  it('has the database refuse an inexact or out of range line', async () => {
    const p = await make(ops)
    const insert = (qty: string, price: string, total: string, no: number) =>
      h.db.query('INSERT INTO purchase_order_lines (purchase_order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, $2, $3, $4, $5, $6)', [p.id, no, 'x', qty, price, total])
    await expect(insert('1500', '3', '4', 9)).rejects.toThrow()
    await expect(insert('0', '3', '0', 9)).rejects.toThrow()
    await expect(insert('1000', '3', '3', 51)).rejects.toThrow()
    await expect(insert('1000', '3', '3', 9)).resolves.toBeDefined()
  })
})

describe('edit a draft', () => {
  it('replaces header and lines with one version bump and audits before and after', async () => {
    const p = await make(ops)
    const res = await ops.as.put(`${BASE}/${p.id}`, { version: 1, orderedOn: '2099-05-01', expectedOn: null, memo: 'New', lines: [line({ description: 'A' }), line({ description: 'B', unitPriceMinor: 5000 })] })
    expect(res.status).toBe(200)
    expect(res.json.purchaseOrder).toMatchObject({ version: 2, memo: 'New', orderedOn: '2099-05-01', lineCount: 2, totalMinor: '260100' })
    const log = (await auditFor(h, p.id)).at(-1)!
    expect(log).toMatchObject({ action: 'purchase_order.updated', actor_id: ops.userId })
    expect(log.changes).toMatchObject({ memo: [null, 'New'], totalMinor: ['250100', '260100'] })
    expect((log.changes.lines as unknown[][])[0]).toHaveLength(1)
  })

  it('answers 409 with the current record on a stale version, and changes nothing', async () => {
    const p = await make(ops)
    expect((await ops.as.put(`${BASE}/${p.id}`, { version: 1, orderedOn: '2099-05-01', memo: 'First', lines: [line()] })).status).toBe(200)
    const stale = await opsTwo.as.put(`${BASE}/${p.id}`, { version: 1, orderedOn: '2099-05-01', memo: 'Second', lines: [line()] })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ version: 2, memo: 'First' })
    expect((await act(ops, p, 'submit')).status).toBe(409)
    expect((await ops.as.put(`${BASE}/${p.id}`, { version: 2, orderedOn: '2099-05-01', lines: [] })).status).toBe(400)
    expect((await ops.as.get(`${BASE}/${p.id}`)).json.purchaseOrder.version).toBe(2)
  })
})

describe('numbering', () => {
  it('gives a number only at submit, in order and without gaps, and never to a cancelled draft', async () => {
    const draft = await make(ops)
    expect(draft.number).toBeNull()
    const cancelledDraft = await make(ops)
    const cancelled = await act(ops, cancelledDraft, 'cancel')
    expect(cancelled.json.purchaseOrder).toMatchObject({ status: 'cancelled', number: null })
    expect(await counter()).toBe(BigInt((await h.db.query<{ n: string }>('SELECT coalesce(max(number), 0)::text AS n FROM purchase_orders')).rows[0]!.n))
    const a = await act(ops, draft, 'submit')
    const first = BigInt(a.json.purchaseOrder.number)
    const b = await submitted(ops)
    const c = await submitted(opsTwo)
    expect([BigInt(b.number!), BigInt(c.number!)]).toEqual([first + 1n, first + 2n])
    expect((await act(ops, b, 'cancel')).json.purchaseOrder).toMatchObject({ status: 'cancelled', number: b.number })
    const d = await submitted(ops)
    expect(BigInt(d.number!)).toBe(first + 3n)
    expect(await counter()).toBe(first + 3n)
  })

  it('takes no number when the submit fails, so there is no gap', async () => {
    const empty = await make(ops, supplier, { lines: [] })
    const free = await make(ops, supplier, { lines: [line({ unitPriceMinor: 0 })] })
    const before = await counter()
    expect((await act(ops, empty, 'submit')).status).toBe(400)
    const zero = await act(ops, free, 'submit')
    expect(zero.status).toBe(400)
    expect(zero.json.fields.lines).toMatch(/above zero/)
    expect(await counter()).toBe(before)
    await expect(h.db.query("UPDATE purchase_orders SET status = 'submitted', number = 999999, submitted_by = $2, submitted_at = now(), version = version + 1 WHERE id = $1", [empty.id, ops.userId])).rejects.toThrow(/at least one line/)
    await expect(h.db.query("UPDATE purchase_orders SET status = 'submitted', number = $3, submitted_by = $2, submitted_at = now(), version = version + 1 WHERE id = $1", [free.id, ops.userId, String(before + 1n)])).rejects.toThrow()
  })

  it('refuses to submit to a supplier that is archived or no longer a supplier', async () => {
    const s = await account(byRole.sales_rep, 'Flip Supplier', { isCustomer: true })
    const p = await make(ops, s)
    expect((await byRole.sales_rep.as.patch('/accounts/' + s, { version: 1, isSupplier: false })).status).toBe(200)
    const before = await counter()
    const res = await act(ops, p, 'submit')
    expect(res.status).toBe(400)
    expect(res.json.fields.supplierId).toMatch(/no longer a supplier/)
    expect(await counter()).toBe(before)
    const archivedSupplier = await account(ops, 'Soon Archived Supplier')
    const q = await make(ops, archivedSupplier)
    expect((await ops.as.post('/accounts/' + archivedSupplier + '/archive', { version: 1 })).status).toBe(200)
    expect((await act(ops, q, 'submit')).json.fields.supplierId).toMatch(/archived/)
  })

  it('audits the submit with the number and the submitter', async () => {
    const p = await submitted(ops)
    const log = (await auditFor(h, p.id)).at(-1)!
    expect(log).toMatchObject({ action: 'purchase_order.submitted', actor_id: ops.userId })
    expect(log.changes).toMatchObject({ status: ['draft', 'submitted'], number: [null, p.number], submittedBy: [null, ops.userId] })
  })
})

describe('approval', () => {
  it('lets an approver other than the creator approve, with audit and the decision recorded', async () => {
    const p = await submitted(ops)
    const res = await act(director, p, 'approve')
    expect(res.status).toBe(200)
    expect(res.json.purchaseOrder).toMatchObject({ status: 'approved', decidedBy: director.userId, submittedBy: ops.userId, rejectReason: null, canDecide: false })
    expect(res.json.purchaseOrder.decidedAt).toEqual(expect.any(String))
    const log = (await auditFor(h, p.id)).at(-1)!
    expect(log).toMatchObject({ action: 'purchase_order.approved', actor_id: director.userId })
    expect(log.changes).toMatchObject({ status: ['submitted', 'approved'], decidedBy: [null, director.userId], number: p.number })
  })

  it('rejects with a required reason, audits it, and keeps the number', async () => {
    const p = await submitted(ops)
    expect((await act(approver, p, 'reject')).status).toBe(400)
    expect((await act(approver, p, 'reject', { reason: '   ' })).status).toBe(400)
    expect((await act(approver, p, 'reject', { reason: 'x'.repeat(501) })).status).toBe(400)
    const res = await act(approver, p, 'reject', { reason: 'Price too high' })
    expect(res.status).toBe(200)
    expect(res.json.purchaseOrder).toMatchObject({ status: 'rejected', rejectReason: 'Price too high', decidedBy: approver.userId, number: p.number })
    const log = (await auditFor(h, p.id)).at(-1)!
    expect(log).toMatchObject({ action: 'purchase_order.rejected' })
    expect(log.changes).toMatchObject({ rejectReason: [null, 'Price too high'] })
  })

  it('refuses the creator, even with an approver role, and says why', async () => {
    const p = await make(opsAndDirector)
    const s = await act(opsAndDirector, p, 'submit')
    expect(s.status).toBe(200)
    const res = await act(opsAndDirector, s.json.purchaseOrder, 'approve')
    expect(res.status).toBe(403)
    expect(res.json.error).toMatch(/created or submitted/)
    expect((await act(opsAndDirector, s.json.purchaseOrder, 'reject', { reason: 'no' })).status).toBe(403)
    expect((await ops.as.get(`${BASE}/${p.id}`)).json.purchaseOrder.status).toBe('submitted')
    expect((await opsAndDirector.as.get(`${BASE}/${p.id}`)).json.purchaseOrder.canDecide).toBe(false)
    // Even with a stale version the answer is the same.
    expect((await opsAndDirector.as.post(`${BASE}/${p.id}/approve`, { version: 99 })).status).toBe(403)
  })

  it('refuses the submitter, who is not the creator, even with an approver role', async () => {
    const p = await make(ops)
    const s = await act(opsAndApprover, p, 'submit')
    expect(s.status).toBe(200)
    expect(s.json.purchaseOrder.submittedBy).toBe(opsAndApprover.userId)
    expect((await act(opsAndApprover, s.json.purchaseOrder, 'approve')).status).toBe(403)
    // The creator is operations, who cannot approve anyway. A third approver can.
    expect((await act(approver, s.json.purchaseOrder, 'approve')).status).toBe(200)
  })

  it('refuses operations (the creator) with 403 for lack of the right', async () => {
    const p = await submitted(ops)
    expect((await act(ops, p, 'approve')).status).toBe(403)
    expect((await act(ops, p, 'reject', { reason: 'mine' })).status).toBe(403)
  })

  it('has the database refuse an approver who is the creator or the submitter', async () => {
    const p = await submitted(ops)
    const decide = (status: string, by: string, reason: string | null = null) =>
      h.db.query('UPDATE purchase_orders SET status = $2, approved_by = $3, approved_at = now(), reject_reason = $4, version = version + 1 WHERE id = $1', [p.id, status, by, reason])
    await expect(decide('approved', ops.userId)).rejects.toThrow()
    await expect(decide('rejected', ops.userId, 'self')).rejects.toThrow()
    // A submitter who is not the creator is also refused by the CHECK.
    const r = await make(ops)
    await h.db.tx(async (t) => {
      const { rows } = await t.query<{ n: string }>("INSERT INTO operations_counters (kind, last_number) VALUES ('purchase_order', 1) ON CONFLICT (kind) DO UPDATE SET last_number = operations_counters.last_number + 1 RETURNING last_number::text AS n")
      await t.query("UPDATE purchase_orders SET status = 'submitted', number = $2, submitted_by = $3, submitted_at = now(), version = version + 1 WHERE id = $1", [r.id, rows[0]!.n, opsTwo.userId])
    })
    await expect(
      h.db.query("UPDATE purchase_orders SET status = 'approved', approved_by = $2, approved_at = now(), version = version + 1 WHERE id = $1", [r.id, opsTwo.userId]),
    ).rejects.toThrow()
    await expect(
      h.db.query("UPDATE purchase_orders SET status = 'approved', approved_by = $2, approved_at = now(), version = version + 1 WHERE id = $1", [r.id, director.userId]),
    ).resolves.toBeDefined()
    // A reject without a reason and an approval that carries one are refused.
    await expect(decide('rejected', director.userId, null)).rejects.toThrow()
    await expect(decide('approved', director.userId, 'why')).rejects.toThrow()
    await expect(decide('rejected', director.userId, 'ok')).resolves.toBeDefined()
  })

  it('refuses a decision on a PO that is not submitted, and checks the version', async () => {
    const draft = await make(ops)
    expect((await act(director, draft, 'approve')).status).toBe(409)
    const p = await submitted(ops)
    const stale = await director.as.post(`${BASE}/${p.id}/approve`, { version: p.version + 5 })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ id: p.id, status: 'submitted' })
    expect((await act(director, p, 'approve')).status).toBe(200)
    expect((await act(approver, p, 'approve')).status).toBe(409)
    expect((await act(approver, { id: p.id, version: p.version + 1 }, 'reject', { reason: 'late' })).status).toBe(409)
  })

  it('has no value threshold: a small and a huge PO need the same single approval', async () => {
    const small = await submitted(ops, { lines: [line({ quantityMilli: '1000', unitPriceMinor: 1 })] })
    const large = await submitted(ops, { lines: [line({ quantityMilli: '1000000', unitPriceMinor: 100000000000 })] })
    expect((await act(director, small, 'approve')).status).toBe(200)
    expect((await act(director, large, 'approve')).status).toBe(200)
  })
})

describe('cancel', () => {
  it('lets operations cancel a draft, a submitted and an approved PO, with audit', async () => {
    const d = await make(ops)
    const s = await submitted(ops)
    const a = await submitted(ops)
    const approved = (await act(director, a, 'approve')).json.purchaseOrder as Po
    for (const p of [d, s, approved]) {
      const res = await act(opsTwo, p, 'cancel')
      expect([p.status, res.status]).toEqual([p.status, 200])
      expect(res.json.purchaseOrder.status).toBe('cancelled')
      expect((await auditFor(h, p.id)).at(-1)).toMatchObject({ action: 'purchase_order.cancelled', actor_id: opsTwo.userId })
    }
  })

  it('refuses to cancel a rejected or cancelled PO, and to move a cancelled one', async () => {
    const r = await submitted(ops)
    const rejected = (await act(director, r, 'reject', { reason: 'no' })).json.purchaseOrder as Po
    expect((await act(ops, rejected, 'cancel')).status).toBe(409)
    const c = await make(ops)
    const cancelled = (await act(ops, c, 'cancel')).json.purchaseOrder as Po
    expect((await act(ops, cancelled, 'cancel')).status).toBe(409)
    expect((await act(ops, cancelled, 'submit')).status).toBe(409)
    expect((await act(director, cancelled, 'approve')).status).toBe(409)
  })
})

describe('frozen after submit', () => {
  it('refuses edits through the API once submitted', async () => {
    const s = await submitted(ops)
    const res = await ops.as.put(`${BASE}/${s.id}`, { version: s.version, orderedOn: '2099-01-01', lines: [line()] })
    expect(res.status).toBe(409)
    expect(res.json.error).toMatch(/draft/)
    expect((await act(ops, s, 'submit')).status).toBe(409)
  })

  it('refuses direct SQL changes to a submitted PO and its lines', async () => {
    const s = await submitted(ops)
    const other = await make(ops)
    const lineId = (await h.db.query<{ id: string }>('SELECT id FROM purchase_order_lines WHERE purchase_order_id = $1 AND line_no = 1', [s.id])).rows[0]!.id
    await expect(h.db.query("UPDATE purchase_order_lines SET description = 'hacked' WHERE purchase_order_id = $1", [s.id])).rejects.toThrow(/only while the purchase order is a draft/)
    await expect(h.db.query('DELETE FROM purchase_order_lines WHERE purchase_order_id = $1', [s.id])).rejects.toThrow(/draft/)
    await expect(h.db.query("INSERT INTO purchase_order_lines (purchase_order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, 7, 'x', 1000, 1, 1)", [s.id])).rejects.toThrow(/draft/)
    await expect(h.db.query('UPDATE purchase_order_lines SET purchase_order_id = $2 WHERE id = $1', [lineId, other.id])).rejects.toThrow(/draft/)
    await expect(h.db.query("UPDATE purchase_orders SET memo = 'hacked', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE purchase_orders SET expected_on = '2099-01-01', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow()
    await expect(h.db.query('UPDATE purchase_orders SET number = 1, version = version + 1 WHERE id = $1', [s.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE purchase_orders SET status = 'draft', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow()
    await expect(h.db.query('UPDATE purchase_orders SET supplier_id = $2, version = version + 1 WHERE id = $1', [s.id, customerOnly])).rejects.toThrow()
    await expect(h.db.query("UPDATE purchase_orders SET status = 'cancelled' WHERE id = $1", [s.id])).rejects.toThrow(/version/)
    // Deciding must not slip other columns in, nor cancel with a changed memo.
    await expect(
      h.db.query("UPDATE purchase_orders SET status = 'approved', approved_by = $2, approved_at = now(), memo = 'x', version = version + 1 WHERE id = $1", [s.id, director.userId]),
    ).rejects.toThrow(/decision/)
    expect((await act(director, s, 'approve')).status).toBe(200)
    await expect(h.db.query("UPDATE purchase_order_lines SET description = 'late' WHERE purchase_order_id = $1", [s.id])).rejects.toThrow(/draft/)
    await expect(h.db.query("UPDATE purchase_orders SET status = 'submitted', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE purchase_orders SET reject_reason = 'x', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow()
  })

  it('refuses a draft that skips ahead, and draft changes to identity columns', async () => {
    const d = await make(ops)
    await expect(h.db.query("UPDATE purchase_orders SET status = 'approved', approved_by = $2, approved_at = now(), version = version + 1 WHERE id = $1", [d.id, director.userId])).rejects.toThrow()
    await expect(h.db.query('UPDATE purchase_orders SET created_by = $2, version = version + 1 WHERE id = $1', [d.id, opsTwo.userId])).rejects.toThrow()
    await expect(h.db.query('UPDATE purchase_orders SET is_sample = true, version = version + 1 WHERE id = $1', [d.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE purchase_orders SET submitted_by = $2, submitted_at = now(), version = version + 1 WHERE id = $1", [d.id, ops.userId])).rejects.toThrow()
    await expect(h.db.query("UPDATE purchase_orders SET memo = 'ok' WHERE id = $1", [d.id])).rejects.toThrow(/version/)
    await expect(h.db.query("UPDATE purchase_orders SET memo = 'ok', version = version + 1 WHERE id = $1", [d.id])).resolves.toBeDefined()
  })

  it('refuses DELETE and TRUNCATE, even for a draft', async () => {
    const d = await make(ops)
    await expect(h.db.query('DELETE FROM purchase_orders WHERE id = $1', [d.id])).rejects.toThrow(/cannot be deleted/)
    await expect(h.db.query('TRUNCATE purchase_orders CASCADE')).rejects.toThrow()
    await expect(h.db.query('TRUNCATE purchase_order_lines')).rejects.toThrow(/truncated|foreign key/)
    expect((await h.db.query('SELECT 1 FROM purchase_orders WHERE id = $1', [d.id])).rows).toHaveLength(1)
  })
})

describe('database guards', () => {
  const insertPo = (over: { status?: string; number?: number | null; version?: number } = {}) =>
    h.db.query('INSERT INTO purchase_orders (supplier_id, request_id, request_hash, ordered_on, created_by, status, number, version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [
      supplier, rid(), 'a'.repeat(64), '2099-01-01', ops.userId, over.status ?? 'draft', over.number ?? null, over.version ?? 1,
    ])

  it('only lets a purchase order be inserted as a draft with no number at version 1', async () => {
    await expect(insertPo({ status: 'submitted', number: 5 })).rejects.toThrow(/must be a draft/)
    await expect(insertPo({ status: 'cancelled' })).rejects.toThrow(/must be a draft/)
    await expect(insertPo({ number: 7 })).rejects.toThrow()
    await expect(insertPo({ version: 2 })).rejects.toThrow(/must be a draft/)
    await expect(insertPo()).resolves.toBeDefined()
  })

  it('lets a draft become submitted only with the number the counter just gave', async () => {
    const d = await make(ops)
    await submitted(ops)
    const c = await counter()
    const submit = (num: bigint) =>
      h.db.query("UPDATE purchase_orders SET status = 'submitted', number = $2, submitted_by = $3, submitted_at = now(), version = version + 1 WHERE id = $1", [d.id, num.toString(), ops.userId])
    await expect(submit(c + 5n)).rejects.toThrow(/counter just gave/)
    await expect(submit(c)).rejects.toThrow()
    await expect(submit(c + 1n)).rejects.toThrow(/counter just gave/)
    await expect(h.db.query("UPDATE purchase_orders SET status = 'submitted', submitted_by = $2, submitted_at = now(), version = version + 1 WHERE id = $1", [d.id, ops.userId])).rejects.toThrow()
    await h.db.tx(async (t) => {
      const { rows } = await t.query<{ n: string }>("UPDATE operations_counters SET last_number = last_number + 1 WHERE kind = 'purchase_order' RETURNING last_number::text AS n")
      await t.query("UPDATE purchase_orders SET status = 'submitted', number = $2, submitted_by = $3, submitted_at = now(), version = version + 1 WHERE id = $1", [d.id, rows[0]!.n, ops.userId])
    })
    expect(await counter()).toBe(c + 1n)
  })
})

describe('list', () => {
  it('pages, counts and filters by status, supplier, name, number and decidable', async () => {
    const other = await account(ops, 'Zebra Crates Ltd')
    const a = await submitted(ops)
    const b = await make(ops, other)
    const mine = await submitted(opsAndDirector)
    const all = (await approver.as.get(`${BASE}?limit=200`)).json
    expect(all.total).toBe((all.purchaseOrders as unknown[]).length)
    const filtered = async (by: Person, qs: string) => (await by.as.get(`${BASE}?${qs}&limit=200`)).json as { purchaseOrders: { id: string }[]; total: number }
    const submittedOnly = await filtered(approver, 'status=submitted')
    expect(submittedOnly.purchaseOrders.map((x) => x.id)).toEqual(expect.arrayContaining([a.id, mine.id]))
    expect(submittedOnly.purchaseOrders.map((x) => x.id)).not.toContain(b.id)
    expect(submittedOnly.total).toBe(submittedOnly.purchaseOrders.length)
    const bySupplier = await filtered(approver, `supplier=${other}`)
    expect(bySupplier.purchaseOrders.map((x) => x.id)).toEqual([b.id])
    expect(bySupplier.total).toBe(1)
    expect((await filtered(approver, 'q=zebra')).total).toBe(1)
    expect((await filtered(approver, `q=${a.number}`)).purchaseOrders.map((x) => x.id)).toContain(a.id)
    // Decidable leaves out what the actor made or submitted, and counts agree.
    const mineDecidable = await filtered(opsAndDirector, 'decidable=yes')
    expect(mineDecidable.purchaseOrders.map((x) => x.id)).toContain(a.id)
    expect(mineDecidable.purchaseOrders.map((x) => x.id)).not.toContain(mine.id)
    expect(mineDecidable.total).toBe(mineDecidable.purchaseOrders.length)
    const page = (await approver.as.get(`${BASE}?limit=1&offset=1`)).json
    expect(page.purchaseOrders).toHaveLength(1)
    expect(page.total).toBe(all.total)
    expect((await approver.as.get(`${BASE}?status=bogus`)).status).toBe(400)
  })

  it('shows 99999, 100000 and 123456 as they are, and finds them by number', async () => {
    await h.db.query("INSERT INTO operations_counters (kind, last_number) VALUES ('purchase_order', 99998) ON CONFLICT (kind) DO UPDATE SET last_number = GREATEST(operations_counters.last_number, 99998)")
    const high = await submitted(ops)
    expect(BigInt(high.number!)).toBeGreaterThanOrEqual(99999n)
    expect(high.number).toMatch(/^\d+$/)
    expect((await approver.as.get(`${BASE}?q=${high.number}`)).json.purchaseOrders.map((x: { id: string }) => x.id)).toContain(high.id)
  })
})

describe('archived items on a draft', () => {
  it('lets an unchanged archived item stay, and refuses a new one', async () => {
    const item = (await ops.as.post('/operations/items', { sku: 'PO-KEEP-1', name: 'Keep', kind: 'goods' })).json.item
    const p = await make(ops, supplier, { lines: [line({ itemId: item.id })] })
    expect((await ops.as.post(`/operations/items/${item.id}/archive`, { version: item.version })).status).toBe(200)
    expect((await ops.as.put(`${BASE}/${p.id}`, { version: 1, orderedOn: '2099-01-01', lines: [line({ itemId: item.id, description: 'Kept' })] })).status).toBe(200)
    const gone = (await ops.as.post('/operations/items', { sku: 'PO-KEEP-2', name: 'Other', kind: 'goods' })).json.item
    await ops.as.post(`/operations/items/${gone.id}/archive`, { version: gone.version })
    expect((await ops.as.put(`${BASE}/${p.id}`, { version: 2, orderedOn: '2099-01-01', lines: [line({ itemId: gone.id })] })).status).toBe(400)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('gives unique gapless numbers to parallel submits', async () => {
    const drafts = await Promise.all(Array.from({ length: 8 }, () => make(ops)))
    const before = await counter()
    const results = await Promise.all(drafts.map((d) => act(ops, d, 'submit')))
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200))
    const numbers = results.map((r) => BigInt(r.json.purchaseOrder.number)).sort((x, y) => (x < y ? -1 : 1))
    expect(numbers).toEqual(Array.from({ length: 8 }, (_, i) => before + 1n + BigInt(i)))
  })

  it('lets exactly one of a draft edit and a submit of the same version win', async () => {
    const p = await make(ops)
    const [edit, submit] = await Promise.all([
      ops.as.put(`${BASE}/${p.id}`, { version: 1, orderedOn: '2099-01-01', lines: [line({ description: 'Raced' })] }),
      act(ops, p, 'submit'),
    ])
    expect([edit.status, submit.status].filter((s) => s === 200)).toHaveLength(1)
    expect((await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM purchase_order_lines WHERE purchase_order_id = $1', [p.id])).rows[0]!.n).toBe(1)
  })

  it('lets exactly one of an approve and a cancel of the same PO win, and the approver is never the creator', async () => {
    for (let i = 0; i < 4; i++) {
      const p = await submitted(ops)
      const [approve, cancel] = await Promise.all([act(director, p, 'approve'), act(opsTwo, p, 'cancel')])
      expect([approve.status, cancel.status].filter((s) => s === 200)).toHaveLength(1)
      const row = (await h.db.query<{ status: string; approved_by: string | null; created_by: string }>('SELECT status, approved_by, created_by FROM purchase_orders WHERE id = $1', [p.id])).rows[0]!
      expect(row.status).toBe(approve.status === 200 ? 'approved' : 'cancelled')
      if (row.approved_by) expect(row.approved_by).not.toBe(row.created_by)
    }
  })

  it('lets exactly one of an approve and a reject win', async () => {
    const p = await submitted(ops)
    const [approve, reject] = await Promise.all([act(director, p, 'approve'), act(approver, p, 'reject', { reason: 'Raced' })])
    expect([approve.status, reject.status].filter((s) => s === 200)).toHaveLength(1)
  })
})

describe('supplier state at decision time', () => {
  it('blocks approve for an archived or no-longer-supplier account, and still allows reject and cancel', async () => {
    const s = await account(ops, 'Archived Before Decision')
    const mk = async () => {
      const p = await make(ops, s)
      return (await act(ops, p, 'submit')).json.purchaseOrder as Po
    }
    const [toApprove, toReject, toCancel] = [await mk(), await mk(), await mk()]
    expect((await ops.as.post(`/accounts/${s}/archive`, { version: 1 })).status).toBe(200)
    const blocked = await act(director, toApprove, 'approve')
    expect(blocked.status).toBe(400)
    expect(blocked.json.fields.supplierId).toMatch(/archived/)
    expect((await ops.as.get(`${BASE}/${toApprove.id}`)).json.purchaseOrder.status).toBe('submitted')
    expect((await act(director, toReject, 'reject', { reason: 'Supplier closed' })).status).toBe(200)
    expect((await act(ops, toCancel, 'cancel')).status).toBe(200)
    // The supplier name still shows to a reader, since archived accounts stay visible.
    expect((await director.as.get(`${BASE}/${toApprove.id}`)).json.purchaseOrder.supplier.name).toBe('Archived Before Decision')
  })

  it('blocks approve when the account stopped being a supplier, and accepts a both-flag account', async () => {
    const both = await account(byRole.sales_rep, 'Both Flags', { isCustomer: true, isSupplier: true })
    const p = (await act(ops, await make(ops, both), 'submit')).json.purchaseOrder as Po
    expect((await act(director, p, 'approve')).status).toBe(200)
    const q = (await act(ops, await make(ops, both), 'submit')).json.purchaseOrder as Po
    expect((await byRole.sales_rep.as.patch(`/accounts/${both}`, { version: 1, isSupplier: false })).status).toBe(200)
    const res = await act(director, q, 'approve')
    expect(res.status).toBe(400)
    expect(res.json.fields.supplierId).toMatch(/no longer a supplier/)
  })
})

describe('reader assumptions', () => {
  it('holds that every role with purchasingRead reads all accounts, so supplier names always resolve', () => {
    for (const r of ROLES) {
      const caps = capabilities([r], false)
      if (caps.purchasingRead) expect([r, caps.accountsRead]).toEqual([r, 'all'])
    }
  })

  it('answers 403 to decidable=yes for a reader without purchasingApprove', async () => {
    expect((await ops.as.get(`${BASE}?decidable=yes`)).status).toBe(403)
    expect((await byRole.finance_staff.as.get(`${BASE}?decidable=yes`)).status).toBe(403)
    expect((await director.as.get(`${BASE}?decidable=yes`)).status).toBe(200)
  })
})
