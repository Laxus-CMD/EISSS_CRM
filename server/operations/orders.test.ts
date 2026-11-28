// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLES, type Role } from '../../shared/access.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'

let h: Harness
let ops: Person, manager: Person, rep: Person, otherRep: Person, finance: Person, approver: Person, repAndFinance: Person
const byRole = {} as Record<Role, Person>
let repAccount: string, otherAccount: string, supplierAccount: string, repDeal: string, otherDeal: string
let itemId: string
let entity: string, plainEntity: string, cfg: string
const READERS: Role[] = ['sales_rep', 'sales_manager', 'director', 'operations', 'finance_staff', 'finance_approver', 'leadership']
const NIL = '00000000-0000-4000-8000-000000000000'
const BASE = '/operations/sales-orders'

let n = 0
const rid = () => `00000000-0000-4000-a000-${String(++n).padStart(12, '0')}`
const line = (over: Record<string, unknown> = {}) => ({ description: 'Widget', quantityMilli: '2000', unitPriceMinor: 125050, ...over })
const body = (accountId: string, over: Record<string, unknown> = {}) => ({ requestId: rid(), accountId, lines: [line()], ...over })

type Order = {
  id: string; version: number; number: string | null; status: string; totalMinor: string; lineCount: number; canInvoice: boolean; canEdit: boolean
  invoice: null | { documentId: string; entityId: string; status: string | null; number: string | null; totalMinor: string | null }
}

async function account(by: Person, name: string, over: Record<string, unknown> = {}) {
  const res = await by.as.post('/accounts', { name, isCustomer: true, isSupplier: false, ...over })
  if (res.status !== 201) throw new Error(`${name}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.account.id as string
}
async function make(by: Person, accountId: string, over: Record<string, unknown> = {}) {
  const res = await by.as.post(BASE, body(accountId, over))
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.order as Order
}
const act = (by: Person, o: { id: string; version: number }, move: string) => by.as.post(`${BASE}/${o.id}/${move}`, { version: o.version })
async function confirmed(by: Person, accountId: string, over: Record<string, unknown> = {}) {
  const o = await make(by, accountId, over)
  const res = await act(by, o, 'confirm')
  if (res.status !== 200) throw new Error(`confirm ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.order as Order
}
const invoice = (by: Person, o: { id: string }, over: Record<string, unknown> = {}) =>
  by.as.post(`${BASE}/${o.id}/invoice`, { requestId: rid(), entityId: entity, entryOn: '2026-01-10', ...over })
const getOrder = async (by: Person, id: string) => (await by.as.get(`${BASE}/${id}`)).json.order as Order & { orderedOn: string }
const archive = (id: string) => h.db.query('UPDATE accounts SET archived_at = now(), archived_by = owner_id WHERE id = $1', [id])
const counter = async () =>
  BigInt((await h.db.query<{ n: string }>("SELECT coalesce(max(last_number), 0)::text AS n FROM operations_counters WHERE kind = 'sales_order'")).rows[0]!.n)
const docCount = async () => (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM accounting_documents')).rows[0]!.n
const docAudits = async () => (await h.db.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'document.%'")).rows[0]!.n

async function acceptedQuote(by: Person, accountId: string, over: Record<string, unknown> = {}) {
  const c = await by.as.post('/operations/quotes', { requestId: rid(), accountId, lines: [line(), line({ description: 'Half', quantityMilli: '500', unitPriceMinor: 1000 })], ...over })
  expect(c.status).toBe(201)
  const sent = await by.as.post(`/operations/quotes/${c.json.quote.id}/send`, { version: 1 })
  expect(sent.status).toBe(200)
  const acc = await by.as.post(`/operations/quotes/${c.json.quote.id}/accept`, { version: sent.json.quote.version })
  expect(acc.status).toBe(200)
  return acc.json.quote as { id: string; version: number; number: string; totalMinor: string }
}

beforeAll(async () => {
  h = await startHarness()
  for (const r of ROLES) byRole[r] = await person(h, [r])
  ops = byRole.operations
  finance = byRole.finance_staff
  approver = byRole.finance_approver
  manager = await person(h, ['sales_manager'])
  rep = await person(h, ['sales_rep'], { manager })
  otherRep = await person(h, ['sales_rep'])
  repAndFinance = await person(h, ['sales_rep', 'finance_staff'])
  repAccount = await account(rep, 'Rep Customer')
  otherAccount = await account(otherRep, 'Other Customer')
  supplierAccount = await account(ops, 'Pure Supplier', { isCustomer: false, isSupplier: true })
  const stageId = ((await rep.as.get('/stages')).json.stages as { id: string }[])[0]!.id
  repDeal = (await rep.as.post('/deals', { accountId: repAccount, name: 'Rep deal', stageId })).json.deal.id
  otherDeal = (await otherRep.as.post('/deals', { accountId: otherAccount, name: 'Other deal', stageId })).json.deal.id
  itemId = (await ops.as.post('/operations/items', { sku: 'O-ITEM-1', name: 'Order item', kind: 'goods' })).json.item.id

  // A sample entity with an invoice mapping and a tax rate, and one that is not a sample.
  entity = (await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic order entity') RETURNING id")).rows[0]!.id
  plainEntity = (await h.db.query<{ id: string }>("INSERT INTO legal_entities (name, is_sample) VALUES ('Not a sample entity', false) RETURNING id")).rows[0]!.id
  cfg = `/accounting/entities/${entity}`
  const acct: Record<string, string> = {}
  for (const key of ['receivable', 'income', 'tax']) {
    acct[key] = (await h.db.query<{ id: string }>('INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, $2, $3) RETURNING id', [entity, key.toUpperCase(), `Fixture ${key}`])).rows[0]!.id
  }
  const mapping = { kind: 'invoice', startsOn: '2026-01-05', debitAccountId: acct.receivable, creditAccountId: acct.income, taxAccountId: acct.tax, taxSide: 'credit' }
  expect((await approver.as.post(`${cfg}/posting-mappings`, mapping)).status).toBe(201)
  expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn: '2026-01-01', basisPoints: 1200, roundingScope: 'line', roundingMode: 'half_up' })).status).toBe(201)
})
afterAll(() => h.close())

describe('access matrix', () => {
  it('lets salesRead roles list and read, and answers 403 to the rest', async () => {
    const o = await make(byRole.sales_rep, await account(byRole.sales_rep, 'Matrix Customer'))
    for (const r of ROLES) {
      const list = await byRole[r].as.get(BASE)
      const one = await byRole[r].as.get(`${BASE}/${o.id}`)
      expect([r, list.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
      const sees = r === 'sales_manager' ? 404 : READERS.includes(r) ? 200 : 403
      expect([r, one.status]).toEqual([r, sees])
    }
  })

  it('lets only salesWrite roles write, and answers 403 before looking at the body or id', async () => {
    const o = await make(rep, repAccount)
    for (const r of ROLES.filter((x) => x !== 'sales_rep' && x !== 'sales_manager')) {
      const p = byRole[r].as
      expect([r, (await p.post(BASE, body(repAccount))).status]).toEqual([r, 403])
      expect([r, (await p.post(BASE, { nonsense: true })).status]).toEqual([r, 403])
      expect([r, (await p.put(`${BASE}/${o.id}`, { version: 1 })).status]).toEqual([r, 403])
      expect([r, (await p.put(`${BASE}/not-an-id`, {})).status]).toEqual([r, 403])
      for (const move of ['confirm', 'cancel']) {
        expect([r, move, (await p.post(`${BASE}/${o.id}/${move}`, { version: 1 })).status]).toEqual([r, move, 403])
        expect([r, move, (await p.post(`${BASE}/bad/${move}`, {})).status]).toEqual([r, move, 403])
      }
    }
  })

  it('answers 404 for a missing or malformed id when allowed', async () => {
    expect((await rep.as.get(`${BASE}/${NIL}`)).status).toBe(404)
    expect((await rep.as.get(`${BASE}/not-an-id`)).status).toBe(404)
  })

  it('lets only finance staff invoice: sales and operations roles get 403 before the body is read', async () => {
    const o = await confirmed(rep, repAccount)
    for (const r of ROLES.filter((x) => x !== 'finance_staff')) {
      expect([r, (await invoice(byRole[r], o)).status]).toEqual([r, 403])
      expect([r, (await byRole[r].as.post(`${BASE}/bad/invoice`, { nonsense: true })).status]).toEqual([r, 403])
    }
    for (const p of [rep, manager, ops]) expect((await invoice(p, o)).status).toBe(403)
    expect(await getOrder(finance, o.id)).toMatchObject({ invoice: null, canInvoice: true })
    expect((await getOrder(rep, o.id)).canInvoice).toBe(false)
    expect((await finance.as.post(`${BASE}/bad/invoice`, {})).status).toBe(404)
    expect((await finance.as.post(`${BASE}/${o.id}/invoice`, { nonsense: true })).status).toBe(400)
  })
})

describe('row scope', () => {
  it('shows a rep their own orders only, a manager the team, and 404 outside', async () => {
    const mine = await make(rep, repAccount)
    const theirs = await make(otherRep, otherAccount)
    expect((await rep.as.get(`${BASE}/${mine.id}`)).status).toBe(200)
    expect((await rep.as.get(`${BASE}/${theirs.id}`)).status).toBe(404)
    expect((await otherRep.as.get(`${BASE}/${mine.id}`)).status).toBe(404)
    const ids = ((await rep.as.get(`${BASE}?limit=200`)).json.orders as { id: string }[]).map((x) => x.id)
    expect(ids).toContain(mine.id)
    expect(ids).not.toContain(theirs.id)
    const teamIds = ((await manager.as.get(`${BASE}?limit=200`)).json.orders as { id: string }[]).map((x) => x.id)
    expect(teamIds).toContain(mine.id)
    expect(teamIds).not.toContain(theirs.id)
    const all = (await finance.as.get(`${BASE}?limit=200`)).json
    expect(all.total).toBe((all.orders as unknown[]).length)
    expect((all.orders as { id: string }[]).map((x) => x.id)).toEqual(expect.arrayContaining([mine.id, theirs.id]))
    expect((await rep.as.put(`${BASE}/${theirs.id}`, { version: 1, orderedOn: '2026-01-01', lines: [line()] })).status).toBe(404)
    expect((await act(rep, theirs, 'cancel')).status).toBe(404)
  })

  it('refuses a writer whose row is not editable, and reports canEdit', async () => {
    const other = await make(otherRep, otherAccount)
    const view = await repAndFinance.as.get(`${BASE}/${other.id}`)
    expect(view.status).toBe(200)
    expect(view.json.order.canEdit).toBe(false)
    expect((await act(repAndFinance, other, 'confirm')).status).toBe(403)
    expect((await repAndFinance.as.post(BASE, body(otherAccount))).status).toBe(403)
    expect((await rep.as.post(BASE, body(otherAccount))).status).toBe(404)
    expect((await finance.as.get(`${BASE}/${other.id}`)).json.order.canEdit).toBe(false)
  })

  it('applies the same scope to filters and counts', async () => {
    await make(rep, repAccount)
    expect((await otherRep.as.get(`${BASE}?account=${repAccount}`)).json).toMatchObject({ orders: [], total: 0 })
  })
})

describe('create and edit a draft', () => {
  it('creates a draft with exact totals and audits the values', async () => {
    const res = await rep.as.post(BASE, body(repAccount, { dealId: repDeal, orderedOn: '2026-02-01', memo: 'Hello', lines: [line({ itemId }), line({ description: 'Half', quantityMilli: '500', unitPriceMinor: 1000 })] }))
    expect(res.status).toBe(201)
    const o = res.json.order
    expect(o).toMatchObject({
      status: 'draft', number: null, orderedOn: '2026-02-01', memo: 'Hello', version: 1, lineCount: 2, canEdit: true, invoice: null, quote: null,
      account: { id: repAccount, name: 'Rep Customer' }, deal: { id: repDeal, name: 'Rep deal' },
    })
    expect(o.totalMinor).toBe('250600')
    expect(o.lines).toMatchObject([{ lineNo: 1, itemSku: 'O-ITEM-1', lineTotalMinor: '250100' }, { lineNo: 2, lineTotalMinor: '500' }])
    const log = await auditFor(h, o.id)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'sales_order.created', actor_id: rep.userId })
    expect(log[0]!.changes).toMatchObject({ status: [null, 'draft'], accountId: [null, repAccount], totalMinor: [null, '250600'] })
  })

  it('defaults the order date to a date', async () => {
    const o = await make(rep, repAccount)
    expect((await getOrder(rep, o.id)).orderedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('is idempotent per request ID, and refuses the same ID with another body', async () => {
    const b = body(repAccount)
    const first = await rep.as.post(BASE, b)
    const again = await rep.as.post(BASE, b)
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.order.id).toBe(first.json.order.id)
    expect((await rep.as.post(BASE, { ...b, memo: 'Different' })).status).toBe(409)
  })

  it('refuses a supplier-only account, an archived account, a foreign deal, rounding and too many lines', async () => {
    expect((await ops.as.post(BASE, body(supplierAccount))).status).toBe(403)
    const closed = await account(rep, 'Soon archived')
    await archive(closed)
    expect((await rep.as.post(BASE, body(closed))).status).toBe(400)
    expect((await rep.as.post(BASE, body(repAccount, { dealId: otherDeal }))).status).toBe(404)
    expect((await rep.as.post(BASE, body(repAccount, { lines: [line({ quantityMilli: '1', unitPriceMinor: 1 })] }))).status).toBe(400)
    expect((await rep.as.post(BASE, body(repAccount, { lines: Array(51).fill(line()) }))).status).toBe(400)
  })

  it('replaces header and lines with one version bump, audits, and answers 409 on a stale version', async () => {
    const o = await make(rep, repAccount)
    const res = await rep.as.put(`${BASE}/${o.id}`, { version: 1, dealId: repDeal, orderedOn: '2026-03-01', memo: 'Changed', lines: [line({ description: 'New', quantityMilli: '1000', unitPriceMinor: 5000 })] })
    expect(res.status).toBe(200)
    expect(res.json.order).toMatchObject({ version: 2, memo: 'Changed', totalMinor: '5000', lineCount: 1 })
    expect((await auditFor(h, o.id)).at(-1)).toMatchObject({ action: 'sales_order.updated' })
    const stale = await rep.as.put(`${BASE}/${o.id}`, { version: 1, orderedOn: '2026-03-01', lines: [line()] })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ version: 2 })
    expect((await rep.as.put(`${BASE}/${o.id}`, { version: 2, orderedOn: '2026-03-01', lines: [] })).status).toBe(400)
  })
})

describe('numbering and status', () => {
  it('gives a number only at confirm, in order and without gaps, and never to a cancelled draft', async () => {
    const before = await counter()
    const a = await confirmed(rep, repAccount)
    const draft = await make(rep, repAccount)
    const cancelled = (await act(rep, draft, 'cancel')).json.order
    const b = await confirmed(rep, repAccount)
    expect(cancelled).toMatchObject({ status: 'cancelled', number: null })
    expect([a.number, b.number]).toEqual([String(before + 1n), String(before + 2n)])
    expect(await counter()).toBe(before + 2n)
    expect((await act(rep, b, 'confirm')).status).toBe(409)
  })

  it('refuses to confirm an order with no value, in the service and in the database', async () => {
    const free = await make(rep, repAccount, { lines: [line({ unitPriceMinor: 0 })] })
    const before = await counter()
    const res = await act(rep, free, 'confirm')
    expect(res.status).toBe(400)
    expect(res.json.error).toMatch(/above zero/)
    expect(await counter()).toBe(before)
    await expect(h.db.query("UPDATE sales_orders SET status = 'confirmed', number = $2, version = version + 1 WHERE id = $1", [free.id, String(before + 1n)])).rejects.toThrow(/above zero/)
    expect((await getOrder(rep, free.id)).status).toBe('draft')
  })

  it('takes no number when confirm fails, so there is no gap', async () => {
    const empty = await rep.as.post(BASE, body(repAccount, { lines: [] }))
    const before = await counter()
    expect((await act(rep, empty.json.order, 'confirm')).status).toBe(400)
    expect(await counter()).toBe(before)
    await expect(h.db.query("UPDATE sales_orders SET status = 'confirmed', number = 999999, version = version + 1 WHERE id = $1", [empty.json.order.id])).rejects.toThrow(/at least one line/)
  })

  it('refuses to confirm for an archived account or one that stopped being a customer', async () => {
    const a = await account(rep, 'Flip customer')
    const o = await make(rep, a)
    await h.db.query('UPDATE accounts SET is_customer = false, is_supplier = true WHERE id = $1', [a])
    const before = await counter()
    expect((await act(rep, o, 'confirm')).status).toBe(400)
    await h.db.query('UPDATE accounts SET is_customer = true WHERE id = $1', [a])
    await archive(a)
    expect((await act(rep, o, 'confirm')).status).toBe(400)
    expect(await counter()).toBe(before)
  })

  it('moves confirmed to cancelled and audits, keeps the number, and checks versions', async () => {
    const o = await confirmed(rep, repAccount)
    expect((await act(rep, { id: o.id, version: 1 }, 'cancel')).status).toBe(409)
    const res = await act(rep, o, 'cancel')
    expect(res.json.order).toMatchObject({ status: 'cancelled', number: o.number })
    const log = await auditFor(h, o.id)
    expect(log.map((e) => e.action)).toEqual(['sales_order.created', 'sales_order.confirmed', 'sales_order.cancelled'])
    expect(log[1]!.changes).toMatchObject({ number: [null, o.number] })
    expect((await act(rep, res.json.order, 'confirm')).status).toBe(409)
    expect((await rep.as.put(`${BASE}/${o.id}`, { version: res.json.order.version, orderedOn: '2026-01-01', lines: [line()] })).status).toBe(409)
  })
})

describe('order from an accepted quote', () => {
  it('copies the lines as a snapshot with the account and deal, and links the quote', async () => {
    const q = await acceptedQuote(rep, repAccount, { dealId: repDeal, memo: 'Quote memo' })
    const res = await rep.as.post(BASE, { requestId: rid(), quoteId: q.id })
    expect(res.status).toBe(201)
    const o = res.json.order
    expect(o).toMatchObject({ status: 'draft', account: { id: repAccount }, deal: { id: repDeal }, quote: { id: q.id, number: q.number }, memo: 'Quote memo', totalMinor: q.totalMinor, lineCount: 2 })
    const cols = 'line_no, item_id, description, quantity_milli::text, unit_price_minor::text, line_total_minor::text'
    const quoteLines = (await h.db.query(`SELECT ${cols} FROM quote_lines WHERE quote_id = $1 ORDER BY line_no`, [q.id])).rows
    const orderLines = (await h.db.query(`SELECT ${cols} FROM sales_order_lines WHERE order_id = $1 ORDER BY line_no`, [o.id])).rows
    expect(orderLines).toEqual(quoteLines)
    expect((await auditFor(h, o.id))[0]!.changes).toMatchObject({ quoteId: [null, q.id] })
    // The draft order can change without touching the quote's lines.
    await rep.as.put(`${BASE}/${o.id}`, { version: 1, orderedOn: '2026-01-01', lines: [line({ description: 'Edited' })] })
    expect((await h.db.query('SELECT description FROM quote_lines WHERE quote_id = $1 ORDER BY line_no', [q.id])).rows.map((r) => r.description)).toEqual(['Widget', 'Half'])
  })

  it('answers a retry with the same request ID, and 409 for a second order from the same quote', async () => {
    const q = await acceptedQuote(rep, repAccount)
    const b = { requestId: rid(), quoteId: q.id }
    const first = await rep.as.post(BASE, b)
    const again = await rep.as.post(BASE, b)
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.order.id).toBe(first.json.order.id)
    expect((await rep.as.post(BASE, { requestId: rid(), quoteId: q.id })).status).toBe(409)
    expect((await rep.as.post(BASE, { ...b, memo: 'other' })).status).toBe(409)
    // Even after the order is cancelled, the quote makes no second order.
    await act(rep, first.json.order, 'cancel')
    expect((await rep.as.post(BASE, { requestId: rid(), quoteId: q.id })).status).toBe(409)
    await expect(
      h.db.query('INSERT INTO sales_orders (account_id, quote_id, request_id, request_hash, ordered_on, created_by) VALUES ($1, $2, $3, $4, now(), $5)', [repAccount, q.id, rid(), 'a'.repeat(64), rep.userId]),
    ).rejects.toThrow()
  })

  it('refuses a quote that is not accepted, one out of scope, and a role without salesWrite', async () => {
    const draft = (await rep.as.post('/operations/quotes', { requestId: rid(), accountId: repAccount, lines: [line()] })).json.quote
    const refused = await rep.as.post(BASE, { requestId: rid(), quoteId: draft.id })
    expect(refused.status).toBe(409)
    // No current record, so the screen shows a plain refusal and not a version conflict.
    expect(refused.json.current).toBeUndefined()
    const sent = (await rep.as.post(`/operations/quotes/${draft.id}/send`, { version: 1 })).json.quote
    expect((await rep.as.post(BASE, { requestId: rid(), quoteId: sent.id })).status).toBe(409)
    const rejected = (await rep.as.post(`/operations/quotes/${sent.id}/reject`, { version: sent.version })).json.quote
    expect((await rep.as.post(BASE, { requestId: rid(), quoteId: rejected.id })).status).toBe(409)
    const q = await acceptedQuote(rep, repAccount)
    expect((await otherRep.as.post(BASE, { requestId: rid(), quoteId: q.id })).status).toBe(404)
    expect((await ops.as.post(BASE, { requestId: rid(), quoteId: q.id })).status).toBe(403)
    expect((await rep.as.post(BASE, { requestId: rid(), quoteId: NIL })).status).toBe(404)
    expect((await h.db.query('SELECT count(*)::int AS n FROM sales_orders WHERE quote_id = $1', [q.id])).rows[0]!.n).toBe(0)
  })

  it('shows the order on the quote and filters quotes by whether they have one', async () => {
    const q = await acceptedQuote(rep, repAccount)
    expect((await rep.as.get(`/operations/quotes/${q.id}`)).json.quote.orderId).toBeNull()
    const ids = async (f: string) => ((await rep.as.get(`/operations/quotes?limit=200&status=accepted&ordered=${f}`)).json.quotes as { id: string }[]).map((x) => x.id)
    expect(await ids('no')).toContain(q.id)
    expect(await ids('yes')).not.toContain(q.id)
    const o = (await rep.as.post(BASE, { requestId: rid(), quoteId: q.id })).json.order
    expect((await rep.as.get(`/operations/quotes/${q.id}`)).json.quote.orderId).toBe(o.id)
    expect(await ids('no')).not.toContain(q.id)
    expect(await ids('yes')).toContain(q.id)
    const row = ((await rep.as.get('/operations/quotes?limit=200')).json.quotes as { id: string; orderId: string | null }[]).find((x) => x.id === q.id)
    expect(row!.orderId).toBe(o.id)
    // A rep outside the scope still sees nothing of it.
    expect((await otherRep.as.get(`/operations/quotes/${q.id}`)).status).toBe(404)
  })

  it('refuses an accepted quote whose customer is archived', async () => {
    const a = await account(rep, 'Quote then archived')
    const q = await acceptedQuote(rep, a)
    await archive(a)
    expect((await rep.as.post(BASE, { requestId: rid(), quoteId: q.id })).status).toBe(400)
  })
})

describe('convert to an invoice', () => {
  it('creates exactly one draft invoice with items equal to the order lines, then links it', async () => {
    const o = await confirmed(rep, repAccount, { dealId: repDeal, lines: [line({ itemId }), line({ description: 'Half', quantityMilli: '500', unitPriceMinor: 1000 })] })
    const before = await docCount()
    const res = await invoice(finance, o, { memo: 'For order' })
    expect(res.status).toBe(201)
    expect(await docCount()).toBe(before + 1)
    const inv = res.json.order.invoice
    expect(inv).toMatchObject({ entityId: entity, status: 'draft', number: null, totalMinor: '250600' })
    expect(res.json.order).toMatchObject({ version: o.version + 1, canInvoice: false, status: 'confirmed' })
    const { rows } = await h.db.query<{ kind: string; account_id: string; deal_id: string; payload: { items: { description: string; netMinor: string }[]; memo: string }; total_minor: string; tax_minor: string }>(
      'SELECT kind, account_id, deal_id, payload, total_minor::text, tax_minor::text FROM accounting_documents WHERE id = $1', [inv.documentId])
    expect(rows[0]).toMatchObject({ kind: 'invoice', account_id: repAccount, deal_id: repDeal, total_minor: '250600', tax_minor: '0' })
    expect(rows[0]!.payload.items).toEqual([{ description: 'Widget', netMinor: '250100' }, { description: 'Half', netMinor: '500' }])
    expect(rows[0]!.payload.memo).toBe('For order')
    const log = await auditFor(h, o.id)
    expect(log.at(-1)).toMatchObject({ action: 'sales_order.invoiced', actor_id: finance.userId })
    expect(log.at(-1)!.changes).toMatchObject({ invoiceDocumentId: [null, inv.documentId], invoiceEntityId: [null, entity] })
    expect((await getOrder(rep, o.id)).invoice).toMatchObject({ status: 'draft' })
    const listed = (await finance.as.get(`${BASE}?invoiced=yes&limit=200`)).json.orders as Order[]
    expect(listed.find((x) => x.id === o.id)!.invoice!.status).toBe('draft')
  })

  it('applies the chosen tax code, due date and a default memo', async () => {
    const o = await confirmed(rep, repAccount, { lines: [line({ quantityMilli: '1000', unitPriceMinor: 100000 })] })
    const res = await invoice(finance, o, { taxCode: 'SYN-VAT', dueOn: '2026-02-10' })
    expect(res.status).toBe(201)
    const { rows } = await h.db.query<{ tax_minor: string; total_minor: string; due: string; memo: string }>(
      "SELECT tax_minor::text, total_minor::text, to_char(due_on, 'YYYY-MM-DD') AS due, payload->>'memo' AS memo FROM accounting_documents WHERE id = $1", [res.json.order.invoice.documentId])
    expect(rows[0]).toEqual({ tax_minor: '12000', total_minor: '112000', due: '2026-02-10', memo: `Sales order ${o.number}` })
    expect(res.json.order.invoice.totalMinor).toBe('112000')
  })

  it('answers a retry with the same request ID by returning the same invoice, and 409 for another ID', async () => {
    const o = await confirmed(rep, repAccount)
    const requestId = rid()
    const first = await invoice(finance, o, { requestId })
    const before = await docCount()
    const again = await invoice(finance, o, { requestId })
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.order.invoice.documentId).toBe(first.json.order.invoice.documentId)
    expect(again.json.order.version).toBe(first.json.order.version)
    expect(await docCount()).toBe(before)
    expect((await invoice(finance, o)).status).toBe(409)
    expect(await docCount()).toBe(before)
    expect((await invoice(finance, o, { requestId, memo: 'Different' })).status).toBe(409)
    expect((await auditFor(h, o.id)).filter((e) => e.action === 'sales_order.invoiced')).toHaveLength(1)
  })

  it('does not let a different finance user reuse the same request ID, and leaves the first invoice alone', async () => {
    const second = await person(h, ['finance_staff'])
    const o = await confirmed(rep, repAccount)
    const requestId = rid()
    const first = await invoice(finance, o, { requestId })
    expect(first.status).toBe(201)
    const docs = await docCount()
    const again = await invoice(second, o, { requestId })
    expect(again.status).toBe(409)
    expect(await docCount()).toBe(docs)
    const after = await getOrder(rep, o.id)
    expect(after.invoice!.documentId).toBe(first.json.order.invoice.documentId)
    expect(after.version).toBe(first.json.order.version)
  })

  it('refuses a draft or cancelled order', async () => {
    const draft = await make(rep, repAccount)
    const before = await docCount()
    expect((await invoice(finance, draft)).status).toBe(409)
    const cancelled = (await act(rep, await confirmed(rep, repAccount), 'cancel')).json.order
    expect((await invoice(finance, cancelled)).status).toBe(409)
    expect(await docCount()).toBe(before)
  })

  it('writes nothing when there is no mapping or no tax rate in effect', async () => {
    const o = await confirmed(rep, repAccount)
    const docs = await docCount()
    const audits = await docAudits()
    const log = (await auditFor(h, o.id)).length
    const noMapping = await invoice(finance, o, { entryOn: '2026-01-04' })
    expect(noMapping.status).toBe(409)
    expect(noMapping.json.error).toMatch(/No posting mapping/)
    expect((await invoice(finance, o, { taxCode: 'SYN-MISSING' })).status).toBe(409)
    expect(await docCount()).toBe(docs)
    expect(await docAudits()).toBe(audits)
    expect((await auditFor(h, o.id)).length).toBe(log)
    expect(await getOrder(finance, o.id)).toMatchObject({ version: o.version, invoice: null, canInvoice: true })
  })

  it('refuses an archived account and writes nothing', async () => {
    const a = await account(rep, 'Archived before invoice')
    const o = await confirmed(rep, a)
    await archive(a)
    const docs = await docCount()
    expect((await invoice(finance, o)).status).toBe(400)
    expect(await docCount()).toBe(docs)
    expect((await getOrder(finance, o.id)).invoice).toBeNull()
  })

  it('refuses an entity that is not a sample and one that does not exist', async () => {
    const o = await confirmed(rep, repAccount)
    const docs = await docCount()
    expect((await invoice(finance, o, { entityId: plainEntity })).status).toBe(404)
    expect((await invoice(finance, o, { entityId: NIL })).status).toBe(404)
    expect(await docCount()).toBe(docs)
    expect((await getOrder(finance, o.id)).invoice).toBeNull()
  })

  it('shows a voided invoice and still blocks invoicing again and cancelling', async () => {
    const o = await confirmed(rep, repAccount)
    const inv = (await invoice(finance, o)).json.order
    const doc = (await finance.as.get(`${cfg}/documents/${inv.invoice.documentId}`)).json.document
    const voided = await finance.as.post(`${cfg}/documents/${doc.id}/void`, { requestId: rid(), version: doc.version, voidOn: '2026-01-20', reason: 'Synthetic mistake' })
    expect(voided.status).toBe(200)
    const seen = await getOrder(rep, o.id)
    expect(seen.invoice).toMatchObject({ status: 'voided', documentId: doc.id })
    const docs = await docCount()
    expect((await invoice(finance, seen)).status).toBe(409)
    expect(await docCount()).toBe(docs)
    expect((await act(rep, seen, 'cancel')).status).toBe(409)
  })

  it('blocks cancelling an invoiced order in the service and in the database', async () => {
    const o = await confirmed(rep, repAccount)
    const inv = (await invoice(finance, o)).json.order as Order
    const cancel = await act(rep, inv, 'cancel')
    expect(cancel.status).toBe(409)
    expect(cancel.json.error).toMatch(/invoice/)
    await expect(h.db.query("UPDATE sales_orders SET status = 'cancelled', version = version + 1 WHERE id = $1", [o.id])).rejects.toThrow(/invoiced/)
  })

  it('lets a sales rep who is also finance invoice an order they cannot edit', async () => {
    const o = await confirmed(otherRep, otherAccount)
    const res = await invoice(repAndFinance, o)
    expect(res.status).toBe(201)
    expect(res.json.order.canEdit).toBe(false)
  })
})

describe('list', () => {
  it('pages, counts and filters by status, account, invoiced, name and number', async () => {
    const a = await account(rep, 'Zed Listing Customer')
    const d = await make(rep, a)
    const c = await confirmed(rep, a)
    const i = await confirmed(rep, a)
    await invoice(finance, i)
    const all = (await finance.as.get(`${BASE}?account=${a}`)).json
    expect(all.total).toBe(3)
    const page = (await finance.as.get(`${BASE}?account=${a}&limit=2&offset=2`)).json
    expect(page.orders).toHaveLength(1)
    expect(page.total).toBe(3)
    const ids = async (q: string) => ((await finance.as.get(`${BASE}?account=${a}&${q}`)).json.orders as { id: string }[]).map((x) => x.id).sort()
    expect(await ids('status=draft')).toEqual([d.id])
    expect(await ids('status=confirmed')).toEqual([c.id, i.id].sort())
    expect(await ids('invoiced=yes')).toEqual([i.id])
    expect(await ids('invoiced=no')).toEqual([d.id, c.id].sort())
    expect(await ids('q=zed%20listing')).toHaveLength(3)
    expect(await ids(`q=${c.number}`)).toContain(c.id)
    expect((await finance.as.get(`${BASE}?status=bogus`)).status).toBe(400)
  })
})

describe('database guards', () => {
  it('only lets an order be inserted as a draft with no number at version 1', async () => {
    const ins = (col: string, val: string) =>
      h.db.query(`INSERT INTO sales_orders (account_id, request_id, request_hash, ordered_on, created_by${col ? `, ${col}` : ''}) VALUES ($1, $2, $3, now(), $4${val ? `, ${val}` : ''})`, [repAccount, rid(), 'b'.repeat(64), rep.userId])
    await expect(ins('status', "'confirmed'")).rejects.toThrow()
    await expect(ins('number', '5')).rejects.toThrow()
    await expect(ins('version', '2')).rejects.toThrow()
    await expect(ins('', '')).resolves.toBeDefined()
  })

  it('freezes a confirmed order and its lines except the invoice link', async () => {
    const o = await confirmed(rep, repAccount)
    const upd = (set: string) => h.db.query(`UPDATE sales_orders SET ${set}, version = version + 1 WHERE id = $1`, [o.id])
    await expect(upd("memo = 'x'")).rejects.toThrow(/frozen/)
    await expect(upd("ordered_on = '2020-01-01'")).rejects.toThrow(/frozen/)
    await expect(upd('number = 424242')).rejects.toThrow(/frozen/)
    await expect(upd("status = 'draft'")).rejects.toThrow()
    await expect(h.db.query("UPDATE sales_orders SET memo = 'no bump' WHERE id = $1", [o.id])).rejects.toThrow(/version/)
    await expect(h.db.query("UPDATE sales_order_lines SET description = 'x' WHERE order_id = $1", [o.id])).rejects.toThrow(/draft/)
    await expect(h.db.query('DELETE FROM sales_order_lines WHERE order_id = $1', [o.id])).rejects.toThrow(/draft/)
    await expect(h.db.query("INSERT INTO sales_order_lines (order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, 9, 'x', 1000, 1, 1)", [o.id])).rejects.toThrow(/draft/)
  })

  it('sets the invoice link once, together, and only on a confirmed order', async () => {
    const o = await confirmed(rep, repAccount)
    const mk = async () => (await finance.as.post(`${cfg}/documents`, { requestId: rid(), kind: 'invoice', accountId: repAccount, entryOn: '2026-01-10', memo: 'Direct', items: [{ description: 'X', netMinor: '100' }] })).json.document.id as string
    const [d1, d2] = [await mk(), await mk()]
    const link = (id: string, doc: string | null, ent: string | null = entity) =>
      h.db.query('UPDATE sales_orders SET invoice_document_id = $2, invoice_entity_id = $3, version = version + 1 WHERE id = $1', [id, doc, ent])
    await expect(link(o.id, d1, null)).rejects.toThrow()
    await expect(link(o.id, null, entity)).rejects.toThrow()
    await link(o.id, d1)
    await expect(link(o.id, d2)).rejects.toThrow(/set only once/)
    await expect(link(o.id, null, null)).rejects.toThrow(/set only once/)
    // One document, one order.
    const o2 = await confirmed(rep, repAccount)
    await expect(link(o2.id, d1)).rejects.toThrow()
    const draft = await make(rep, repAccount)
    await expect(link(draft.id, d2)).rejects.toThrow()
    const cancelled = (await act(rep, await make(rep, repAccount), 'cancel')).json.order
    await expect(link(cancelled.id, d2)).rejects.toThrow()
  })

  it('refuses DELETE and TRUNCATE on orders and lines, and edits to a cancelled order', async () => {
    const d = await make(rep, repAccount)
    await expect(h.db.query('DELETE FROM sales_orders WHERE id = $1', [d.id])).rejects.toThrow(/cannot be deleted/)
    await expect(h.db.exec('TRUNCATE sales_orders CASCADE')).rejects.toThrow()
    await expect(h.db.exec('TRUNCATE sales_order_lines')).rejects.toThrow()
    const c = (await act(rep, d, 'cancel')).json.order
    await expect(h.db.query("UPDATE sales_order_lines SET description = 'x' WHERE order_id = $1", [c.id])).rejects.toThrow(/draft/)
    await expect(h.db.query("UPDATE sales_orders SET status = 'confirmed', number = 1, version = version + 1 WHERE id = $1", [c.id])).rejects.toThrow()
  })

  it('lets a draft become confirmed only with the number the counter just gave', async () => {
    const o = await make(rep, repAccount)
    const upd = (num: bigint) => h.db.query("UPDATE sales_orders SET status = 'confirmed', number = $2, version = version + 1 WHERE id = $1", [o.id, String(num)])
    await expect(upd((await counter()) + 5n)).rejects.toThrow(/counter/)
  })

  it('refuses a line total that is not exact', async () => {
    const o = await make(rep, repAccount)
    await expect(h.db.query("INSERT INTO sales_order_lines (order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, 5, 'x', 1500, 1, 2)", [o.id])).rejects.toThrow()
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('gives one invoice and one link to 5 parallel conversions with the same request ID', async () => {
    const o = await confirmed(rep, repAccount)
    const requestId = rid()
    const before = await docCount()
    const results = await Promise.all(Array.from({ length: 5 }, () => invoice(finance, o, { requestId })))
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201])
    expect(await docCount()).toBe(before + 1)
    expect(new Set(results.map((r) => r.json.order.invoice.documentId)).size).toBe(1)
    expect((await auditFor(h, o.id)).filter((e) => e.action === 'sales_order.invoiced')).toHaveLength(1)
  })

  it('gives one invoice and one link to 5 parallel conversions with different request IDs', async () => {
    const o = await confirmed(rep, repAccount)
    const before = await docCount()
    const results = await Promise.all(Array.from({ length: 5 }, () => invoice(finance, o)))
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409])
    expect(await docCount()).toBe(before + 1)
    expect((await h.db.query('SELECT count(*)::int AS n FROM sales_orders WHERE id = $1 AND invoice_document_id IS NOT NULL', [o.id])).rows[0]!.n).toBe(1)
  })

  it('makes one order from two parallel conversions of one quote', async () => {
    const q = await acceptedQuote(rep, repAccount)
    const results = await Promise.all([rep.as.post(BASE, { requestId: rid(), quoteId: q.id }), rep.as.post(BASE, { requestId: rid(), quoteId: q.id })])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect((await h.db.query('SELECT count(*)::int AS n FROM sales_orders WHERE quote_id = $1', [q.id])).rows[0]!.n).toBe(1)
  })

  it('gives unique gapless numbers to parallel confirms', async () => {
    const drafts = await Promise.all(Array.from({ length: 6 }, () => make(rep, repAccount)))
    const before = await counter()
    const results = await Promise.all(drafts.map((d) => act(rep, d, 'confirm')))
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200))
    const numbers = results.map((r) => BigInt(r.json.order.number)).sort((x, y) => (x < y ? -1 : 1))
    expect(numbers).toEqual(Array.from({ length: 6 }, (_, i) => before + 1n + BigInt(i)))
  })

  it('keeps the invoice consistent with its pinned tax rate when a rate change races a conversion', async () => {
    const o = await confirmed(rep, repAccount, { lines: [line({ quantityMilli: '1000', unitPriceMinor: 100000 })] })
    const [res] = await Promise.all([
      invoice(finance, o, { taxCode: 'SYN-VAT', entryOn: '2026-01-20' }),
      approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn: '2026-01-20', basisPoints: 2000, roundingScope: 'line', roundingMode: 'half_up' }),
    ])
    expect(res.status).toBe(201)
    const { rows } = await h.db.query<{ tax_minor: string; basis_points: number }>(
      'SELECT d.tax_minor::text, r.basis_points FROM accounting_documents d JOIN accounting_tax_rates r ON r.id = d.tax_rate_id WHERE d.id = $1', [res.json.order.invoice.documentId])
    expect(BigInt(rows[0]!.tax_minor)).toBe((100000n * BigInt(rows[0]!.basis_points)) / 10000n)
  })

  it('keeps the invoice consistent with its pinned mapping when a mapping change races a conversion', async () => {
    const o = await confirmed(rep, repAccount)
    const accounts = (await h.db.query<{ id: string }>('SELECT id FROM accounting_accounts WHERE entity_id = $1 ORDER BY code', [entity])).rows.map((r) => r.id)
    const [res] = await Promise.all([
      invoice(finance, o, { entryOn: '2026-01-25' }),
      approver.as.post(`${cfg}/posting-mappings`, { kind: 'invoice', startsOn: '2026-01-25', debitAccountId: accounts[1], creditAccountId: accounts[0], taxAccountId: accounts[2], taxSide: 'credit' }),
    ])
    expect(res.status).toBe(201)
    const { rows } = await h.db.query<{ starts_on: string }>(
      "SELECT to_char(m.starts_on, 'YYYY-MM-DD') AS starts_on FROM accounting_documents d JOIN accounting_posting_mappings m ON m.id = d.mapping_id WHERE d.id = $1", [res.json.order.invoice.documentId])
    expect(['2026-01-05', '2026-01-25']).toContain(rows[0]!.starts_on)
    expect((await getOrder(finance, o.id)).invoice).not.toBeNull()
  })
})
