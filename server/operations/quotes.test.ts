// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLES, type Role } from '../../shared/access.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'

let h: Harness
let ops: Person, manager: Person, rep: Person, otherRep: Person, finance: Person, repAndFinance: Person
const byRole = {} as Record<Role, Person>
let repAccount: string, otherAccount: string, supplierAccount: string, repDeal: string, otherDeal: string
let itemId: string
const READERS: Role[] = ['sales_rep', 'sales_manager', 'director', 'operations', 'finance_staff', 'finance_approver', 'leadership']
const NIL = '00000000-0000-4000-8000-000000000000'

let n = 0
const rid = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`
const line = (over: Record<string, unknown> = {}) => ({ description: 'Widget', quantityMilli: '2000', unitPriceMinor: 125050, ...over })
const body = (accountId: string, over: Record<string, unknown> = {}) => ({ requestId: rid(), accountId, lines: [line()], ...over })

async function account(by: Person, name: string, over: Record<string, unknown> = {}) {
  const res = await by.as.post('/accounts', { name, isCustomer: true, isSupplier: false, ...over })
  if (res.status !== 201) throw new Error(`${name}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.account.id as string
}
async function make(by: Person, accountId: string, over: Record<string, unknown> = {}) {
  const res = await by.as.post('/operations/quotes', body(accountId, over))
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.quote as { id: string; version: number; number: string | null; status: string; totalMinor: string }
}
const act = (by: Person, q: { id: string; version: number }, move: string) => by.as.post(`/operations/quotes/${q.id}/${move}`, { version: q.version })
async function sent(by: Person, accountId: string, over: Record<string, unknown> = {}) {
  const q = await make(by, accountId, over)
  const res = await act(by, q, 'send')
  if (res.status !== 200) throw new Error(`send ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.quote as typeof q & { expired: boolean }
}
/** Moves valid until into the past on a sent quote, which the guard trigger refuses, so the test lifts it for one statement. */
async function backdated(q: { id: string }) {
  await h.db.exec('ALTER TABLE quotes DISABLE TRIGGER quote_guard')
  try {
    await h.db.query("UPDATE quotes SET valid_until = '2020-01-01' WHERE id = $1", [q.id])
  } finally {
    await h.db.exec('ALTER TABLE quotes ENABLE TRIGGER quote_guard')
  }
  return (await rep.as.get(`/operations/quotes/${q.id}`)).json.quote as { id: string; version: number; expired: boolean }
}
const counter = async () =>
  BigInt((await h.db.query<{ n: string }>("SELECT coalesce(max(last_number), 0)::text AS n FROM operations_counters WHERE kind = 'quote'")).rows[0]!.n)

beforeAll(async () => {
  h = await startHarness()
  for (const r of ROLES) byRole[r] = await person(h, [r])
  ops = byRole.operations
  finance = byRole.finance_staff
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
  itemId = (await ops.as.post('/operations/items', { sku: 'Q-ITEM-1', name: 'Quote item', kind: 'goods' })).json.item.id
})
afterAll(() => h.close())

describe('access matrix', () => {
  it('lets salesRead roles list and read, and answers 403 to the rest', async () => {
    const q = await make(byRole.sales_rep, await account(byRole.sales_rep, 'Matrix Customer'))
    for (const r of ROLES) {
      const list = await byRole[r].as.get('/operations/quotes')
      const one = await byRole[r].as.get(`/operations/quotes/${q.id}`)
      expect([r, list.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
      // A manager with no team and the rep's own row scope: only the owner and all-scope readers see it.
      const sees = r === 'sales_manager' ? 404 : READERS.includes(r) ? 200 : 403
      expect([r, one.status]).toEqual([r, sees])
    }
  })

  it('lets only salesWrite roles write, and answers 403 before looking at the body or id', async () => {
    const q = await make(rep, repAccount)
    for (const r of ROLES.filter((x) => x !== 'sales_rep' && x !== 'sales_manager')) {
      const p = byRole[r].as
      expect([r, (await p.post('/operations/quotes', body(repAccount))).status]).toEqual([r, 403])
      expect([r, (await p.post('/operations/quotes', { nonsense: true })).status]).toEqual([r, 403])
      expect([r, (await p.put(`/operations/quotes/${q.id}`, { version: 1 })).status]).toEqual([r, 403])
      expect([r, (await p.put('/operations/quotes/not-an-id', {})).status]).toEqual([r, 403])
      for (const move of ['send', 'accept', 'reject', 'cancel']) {
        expect([r, move, (await p.post(`/operations/quotes/${q.id}/${move}`, { version: 1 })).status]).toEqual([r, move, 403])
        expect([r, move, (await p.post(`/operations/quotes/bad/${move}`, {})).status]).toEqual([r, move, 403])
      }
    }
  })

  it('answers 404 for a missing or malformed id when allowed', async () => {
    expect((await rep.as.get(`/operations/quotes/${NIL}`)).status).toBe(404)
    expect((await rep.as.get('/operations/quotes/not-an-id')).status).toBe(404)
  })
})

describe('row scope', () => {
  it('shows a rep their own quotes only, a manager the team, and 404 outside', async () => {
    const mine = await make(rep, repAccount)
    const theirs = await make(otherRep, otherAccount)
    expect((await rep.as.get(`/operations/quotes/${mine.id}`)).status).toBe(200)
    expect((await rep.as.get(`/operations/quotes/${theirs.id}`)).status).toBe(404)
    expect((await otherRep.as.get(`/operations/quotes/${mine.id}`)).status).toBe(404)
    const ids = ((await rep.as.get('/operations/quotes?limit=200')).json.quotes as { id: string }[]).map((x) => x.id)
    expect(ids).toContain(mine.id)
    expect(ids).not.toContain(theirs.id)
    const teamIds = ((await manager.as.get('/operations/quotes?limit=200')).json.quotes as { id: string }[]).map((x) => x.id)
    expect(teamIds).toContain(mine.id)
    expect(teamIds).not.toContain(theirs.id)
    const all = (await finance.as.get('/operations/quotes?limit=200')).json
    expect(all.total).toBe((all.quotes as unknown[]).length)
    expect((all.quotes as { id: string }[]).map((x) => x.id)).toEqual(expect.arrayContaining([mine.id, theirs.id]))
    // Writes outside scope look the same as missing.
    expect((await rep.as.put(`/operations/quotes/${theirs.id}`, { version: 1, lines: [line()] })).status).toBe(404)
    expect((await act(rep, theirs, 'cancel')).status).toBe(404)
  })

  it('lets a manager work a team quote, and refuses a writer whose row is not editable', async () => {
    const mine = await make(rep, repAccount)
    expect((await manager.as.get(`/operations/quotes/${mine.id}`)).json.quote.canEdit).toBe(true)
    expect((await act(manager, mine, 'send')).status).toBe(200)
    // A sales rep who is also finance reads every account but edits only their own.
    const other = await make(otherRep, otherAccount)
    const view = await repAndFinance.as.get(`/operations/quotes/${other.id}`)
    expect(view.status).toBe(200)
    expect(view.json.quote.canEdit).toBe(false)
    expect((await act(repAndFinance, other, 'send')).status).toBe(403)
    expect((await repAndFinance.as.put(`/operations/quotes/${other.id}`, { version: 1, lines: [line()] })).status).toBe(403)
    expect((await repAndFinance.as.post('/operations/quotes', body(otherAccount))).status).toBe(403)
    expect((await rep.as.post('/operations/quotes', body(otherAccount))).status).toBe(404)
  })

  it('reports canEdit false to readers and applies the same scope to filters and counts', async () => {
    const q = await make(rep, repAccount)
    expect((await finance.as.get(`/operations/quotes/${q.id}`)).json.quote.canEdit).toBe(false)
    const filtered = await otherRep.as.get(`/operations/quotes?account=${repAccount}`)
    expect(filtered.json).toMatchObject({ quotes: [], total: 0 })
  })
})

describe('create', () => {
  it('creates a draft with exact totals and audits the values', async () => {
    const res = await rep.as.post(
      '/operations/quotes',
      body(repAccount, {
        dealId: repDeal,
        validUntil: '2099-12-31',
        memo: 'Hello',
        lines: [line({ itemId }), line({ description: 'Half', quantityMilli: '500', unitPriceMinor: 1000 })],
      }),
    )
    expect(res.status).toBe(201)
    const q = res.json.quote
    expect(q).toMatchObject({
      status: 'draft', number: null, expired: false, validUntil: '2099-12-31', memo: 'Hello', version: 1, lineCount: 2, canEdit: true,
      account: { id: repAccount, name: 'Rep Customer' }, deal: { id: repDeal, name: 'Rep deal' },
    })
    expect(q.totalMinor).toBe('250600')
    expect(q.lines).toMatchObject([
      { lineNo: 1, itemId, itemSku: 'Q-ITEM-1', quantityMilli: '2000', unitPriceMinor: 125050, lineTotalMinor: '250100' },
      { lineNo: 2, itemId: null, description: 'Half', quantityMilli: '500', unitPriceMinor: 1000, lineTotalMinor: '500' },
    ])
    const log = await auditFor(h, q.id)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'quote.created', actor_id: rep.userId })
    expect(log[0]!.changes).toMatchObject({ status: [null, 'draft'], accountId: [null, repAccount], dealId: [null, repDeal], validUntil: [null, '2099-12-31'], totalMinor: [null, '250600'] })
    expect((log[0]!.changes.lines as unknown[][])[1]).toHaveLength(2)
  })

  it('is idempotent per request ID, and refuses the same ID with another body', async () => {
    const b = body(repAccount)
    const first = await rep.as.post('/operations/quotes', b)
    const again = await rep.as.post('/operations/quotes', b)
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.quote.id).toBe(first.json.quote.id)
    expect((await auditFor(h, first.json.quote.id)).filter((e) => e.action === 'quote.created')).toHaveLength(1)
    expect((await rep.as.post('/operations/quotes', { ...b, memo: 'different' })).status).toBe(409)
    // The same ID from another person is a different key.
    expect((await manager.as.post('/operations/quotes', b)).status).toBe(201)
  })

  it('needs an open customer the actor may edit', async () => {
    expect((await ops.as.post('/operations/quotes', body(supplierAccount))).status).toBe(403)
    const both = await account(rep, 'Both Co', { isSupplier: true })
    expect((await rep.as.post('/operations/quotes', body(both))).status).toBe(201)
    const gone = await account(rep, 'Archived Co')
    expect((await rep.as.post(`/accounts/${gone}/archive`, { version: 1 })).status).toBe(200)
    const res = await rep.as.post('/operations/quotes', body(gone))
    expect(res.status).toBe(400)
    expect(res.json.fields.accountId).toMatch(/archived/)
    const own = await account(rep, 'Rep Supplier Only', { isCustomer: false, isSupplier: true })
    const notCustomer = await rep.as.post('/operations/quotes', body(own))
    expect(notCustomer.status).toBe(400)
    expect(notCustomer.json.fields.accountId).toMatch(/customer/)
  })

  it('needs the deal to belong to the account', async () => {
    expect((await rep.as.post('/operations/quotes', body(repAccount, { dealId: otherDeal }))).status).toBe(404)
    expect((await rep.as.post('/operations/quotes', body(repAccount, { dealId: NIL }))).status).toBe(404)
    const second = await account(rep, 'Second Account')
    expect((await rep.as.post('/operations/quotes', body(second, { dealId: repDeal }))).status).toBe(404)
  })

  it('refuses a missing or archived item, and stores the description and price that were sent', async () => {
    const missing = await rep.as.post('/operations/quotes', body(repAccount, { lines: [line({ itemId: NIL })] }))
    expect(missing.status).toBe(400)
    expect(missing.json.fields['lines.0.itemId']).toMatch(/does not exist/)
    const arch = await ops.as.post('/operations/items', { sku: 'Q-ARCH', name: 'Gone', kind: 'goods' })
    await ops.as.post(`/operations/items/${arch.json.item.id}/archive`, { version: 1 })
    const res = await rep.as.post('/operations/quotes', body(repAccount, { lines: [line(), line({ itemId: arch.json.item.id })] }))
    expect(res.status).toBe(400)
    expect(res.json.fields['lines.1.itemId']).toMatch(/archived/)
    const ok = await make(rep, repAccount, { lines: [line({ itemId, description: 'Custom words', unitPriceMinor: 1 })] })
    const got = (await rep.as.get(`/operations/quotes/${ok.id}`)).json.quote
    expect(got.lines[0]).toMatchObject({ description: 'Custom words', unitPriceMinor: 1, itemSku: 'Q-ITEM-1' })
  })

  it('caps a quote at 50 lines', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => line({ description: `L${i}` }))
    const ok = await rep.as.post('/operations/quotes', body(repAccount, { lines: fifty }))
    expect(ok.status).toBe(201)
    expect(ok.json.quote.lineCount).toBe(50)
    const over = await rep.as.post('/operations/quotes', body(repAccount, { lines: [...fifty, line()] }))
    expect(over.status).toBe(400)
    expect(over.json.fields.lines).toMatch(/at most 50/)
    expect((await rep.as.put(`/operations/quotes/${ok.json.quote.id}`, { version: 1, lines: [...fifty, line()] })).status).toBe(400)
  })
})

describe('line totals', () => {
  const one = (qty: string, price: number) => [line({ quantityMilli: qty, unitPriceMinor: price })]
  const post = (lines: unknown[]) => rep.as.post('/operations/quotes', body(repAccount, { lines }))

  it('stores exact totals and refuses a line that needs rounding', async () => {
    expect((await post(one('1500', 2))).json.quote.totalMinor).toBe('3')
    expect((await post(one('1', 1000))).json.quote.totalMinor).toBe('1')
    const bad = await post([line(), ...one('1500', 3)])
    expect(bad.status).toBe(400)
    expect(bad.json.fields['lines.1.unitPriceMinor']).toBe('Line 2 needs rounding, set by accountant.')
    expect((await post(one('1', 999))).status).toBe(400)
  })

  it('does its sums with BigInt past 2^53 and refuses a line over the cap', async () => {
    // The product passes 2^53 here. A floating point sum would lose the last digits.
    const exact = await post(one('999999999000', 10_001))
    expect(exact.status).toBe(201)
    expect(exact.json.quote.totalMinor).toBe('10000999989999')
    expect((await post(one('999999999999', 10_001))).status).toBe(400)
    const big = await post(one('1000000000000', 100_000_000_000_000))
    expect(big.status).toBe(400)
    expect(big.json.fields['lines.0.quantityMilli']).toMatch(/too large/)
    const edge = await post([...one('1000', 100_000_000_000_000), ...one('1000', 100_000_000_000_000)])
    expect(edge.status).toBe(201)
    expect(edge.json.quote.totalMinor).toBe('200000000000000')
  })

  it('refuses bad quantities and prices in the body', async () => {
    const bad = [
      line({ quantityMilli: '0' }), line({ quantityMilli: '-5' }), line({ quantityMilli: '1.5' }), line({ quantityMilli: 1000 }),
      line({ quantityMilli: '1000000000001' }), line({ unitPriceMinor: -1 }), line({ unitPriceMinor: 1.5 }),
      line({ unitPriceMinor: 100_000_000_000_001 }), line({ description: '' }),
    ]
    for (const l of bad) expect([JSON.stringify(l), (await post([l])).status]).toEqual([JSON.stringify(l), 400])
  })

  it('has the database refuse an inexact or out of range line', async () => {
    const q = await make(rep, repAccount)
    const insert = (qty: string, price: string, total: string, no: number) =>
      h.db.query('INSERT INTO quote_lines (quote_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, $2, $3, $4, $5, $6)', [q.id, no, 'x', qty, price, total])
    await expect(insert('1500', '3', '4', 9)).rejects.toThrow()
    await expect(insert('1500', '3', '5', 9)).rejects.toThrow()
    await expect(insert('0', '3', '0', 9)).rejects.toThrow()
    await expect(insert('1000', '3', '3', 51)).rejects.toThrow()
    await expect(insert('1000', '3', '3', 9)).resolves.toBeDefined()
  })
})

describe('edit a draft', () => {
  it('replaces header and lines with one version bump and audits before and after', async () => {
    const q = await make(rep, repAccount)
    const res = await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, dealId: repDeal, validUntil: '2099-01-01', memo: 'Changed', lines: [line({ description: 'New', quantityMilli: '3000', unitPriceMinor: 100 })] })
    expect(res.status).toBe(200)
    expect(res.json.quote).toMatchObject({ version: 2, memo: 'Changed', totalMinor: '300', lineCount: 1, deal: { id: repDeal } })
    const log = await auditFor(h, q.id)
    expect(log.map((e) => e.action)).toEqual(['quote.created', 'quote.updated'])
    expect(log[1]!.changes).toMatchObject({ dealId: [null, repDeal], memo: [null, 'Changed'], totalMinor: [q.totalMinor, '300'] })
    expect((log[1]!.changes.lines as unknown[][])[0]).toHaveLength(1)
  })

  it('answers 409 with the current record on a stale version, and changes nothing', async () => {
    const q = await make(rep, repAccount)
    await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, lines: [line({ description: 'Second' })] })
    const stale = await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, lines: [line({ description: 'Third' })] })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ id: q.id, version: 2 })
    expect(stale.json.current.lines[0].description).toBe('Second')
    for (const move of ['send', 'cancel']) expect((await act(rep, q, move)).status).toBe(409)
    expect((await rep.as.get(`/operations/quotes/${q.id}`)).json.quote.status).toBe('draft')
  })

  it('refuses a deal of another account, a rounding line and an empty line list, and keeps the version', async () => {
    const q = await make(rep, repAccount)
    expect((await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, dealId: otherDeal, lines: [line()] })).status).toBe(404)
    expect((await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, lines: [] })).status).toBe(400)
    expect((await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, lines: [line({ unitPriceMinor: 1 }), line({ quantityMilli: '1500', unitPriceMinor: 1 })] })).status).toBe(400)
    expect((await rep.as.get(`/operations/quotes/${q.id}`)).json.quote.version).toBe(1)
  })
})

describe('numbering', () => {
  it('gives a number only at send, in order and without gaps, and never to a cancelled draft', async () => {
    const draft = await make(rep, repAccount)
    expect(draft).toMatchObject({ number: null })
    const cancelledDraft = await make(rep, repAccount)
    const cancelled = await act(rep, cancelledDraft, 'cancel')
    expect(cancelled.json.quote).toMatchObject({ status: 'cancelled', number: null })
    expect(await counter()).toBe(BigInt((await h.db.query<{ n: string }>('SELECT coalesce(max(number), 0)::text AS n FROM quotes')).rows[0]!.n))
    const a = await act(rep, draft, 'send')
    expect(a.json.quote.status).toBe('sent')
    const first = BigInt(a.json.quote.number)
    expect(a.json.quote.reference).toBeUndefined()
    const b = await sent(rep, repAccount)
    const c = await sent(manager, repAccount)
    expect([BigInt(b.number!), BigInt(c.number!)]).toEqual([first + 1n, first + 2n])
    // A cancelled sent quote keeps its number, and the next send still follows on.
    expect((await act(rep, b, 'cancel')).json.quote).toMatchObject({ status: 'cancelled', number: b.number })
    const d = await sent(rep, repAccount)
    expect(BigInt(d.number!)).toBe(first + 3n)
    expect(await counter()).toBe(first + 3n)
  })

  it('takes no number when the send fails, so there is no gap', async () => {
    const empty = await make(rep, repAccount, { lines: [] })
    const before = await counter()
    expect((await act(rep, empty, 'send')).status).toBe(400)
    expect(await counter()).toBe(before)
    // The trigger refuses it too, if someone writes SQL directly.
    await expect(h.db.query("UPDATE quotes SET status = 'sent', number = 999999, version = version + 1 WHERE id = $1", [empty.id])).rejects.toThrow(/at least one line/)
  })

  it('audits the send with the number', async () => {
    const q = await sent(rep, repAccount)
    const log = await auditFor(h, q.id)
    expect(log.at(-1)).toMatchObject({ action: 'quote.sent', actor_id: rep.userId })
    expect(log.at(-1)!.changes).toMatchObject({ status: ['draft', 'sent'], number: [null, q.number] })
  })

  it('allows only the counter kinds the design names', async () => {
    await expect(h.db.query("INSERT INTO operations_counters (kind, last_number) VALUES ('invoice', 1)")).rejects.toThrow()
    for (const kind of ['sales_order', 'purchase_order', 'goods_receipt']) {
      await expect(h.db.query('INSERT INTO operations_counters (kind, last_number) VALUES ($1, 1)', [kind])).resolves.toBeDefined()
    }
  })
})

describe('status moves', () => {
  it('follows draft, sent, then accepted, rejected or cancelled, with audit', async () => {
    const q1 = await sent(rep, repAccount)
    expect((await act(rep, q1, 'accept')).json.quote).toMatchObject({ status: 'accepted', number: q1.number })
    const q2 = await sent(rep, repAccount)
    expect((await act(rep, q2, 'reject')).json.quote.status).toBe('rejected')
    const q3 = await sent(rep, repAccount)
    expect((await act(rep, q3, 'cancel')).json.quote.status).toBe('cancelled')
    const log = await auditFor(h, q1.id)
    expect(log.map((e) => e.action)).toEqual(['quote.created', 'quote.sent', 'quote.accepted'])
    expect(log.at(-1)!.changes).toMatchObject({ status: ['sent', 'accepted'], number: q1.number })
  })

  it('refuses moves the status does not allow, with 409', async () => {
    const draft = await make(rep, repAccount)
    expect((await act(rep, draft, 'accept')).status).toBe(409)
    expect((await act(rep, draft, 'reject')).status).toBe(409)
    const s = await sent(rep, repAccount)
    expect((await act(rep, s, 'send')).status).toBe(409)
    const accepted = (await act(rep, s, 'accept')).json.quote
    for (const move of ['send', 'accept', 'reject', 'cancel']) expect([move, (await act(rep, accepted, move)).status]).toEqual([move, 409])
  })

  it('checks the version on every move and returns the current record', async () => {
    const s = await sent(rep, repAccount)
    for (const move of ['accept', 'reject', 'cancel']) {
      const res = await rep.as.post(`/operations/quotes/${s.id}/${move}`, { version: s.version - 1 })
      expect([move, res.status]).toEqual([move, 409])
      expect(res.json.current).toMatchObject({ id: s.id, status: 'sent', version: s.version })
    }
    expect((await rep.as.post(`/operations/quotes/${s.id}/accept`, {})).status).toBe(400)
    expect((await rep.as.post(`/operations/quotes/${s.id}/accept`, { version: s.version, extra: 1 })).status).toBe(400)
  })

  it('computes expiry from valid until and never stores it', async () => {
    const past = await backdated(await sent(rep, repAccount, { validUntil: '2099-06-01' }))
    const future = await sent(rep, repAccount, { validUntil: '2099-01-01' })
    const open = await sent(rep, repAccount)
    expect([past.expired, future.expired, open.expired]).toEqual([true, false, false])
    const draftPast = await make(rep, repAccount, { validUntil: '2020-01-01' })
    expect((await rep.as.get(`/operations/quotes/${draftPast.id}`)).json.quote.expired).toBe(false)
    const ids = async (status: string) => ((await rep.as.get(`/operations/quotes?status=${status}&limit=200`)).json.quotes as { id: string }[]).map((x) => x.id)
    expect(await ids('expired')).toContain(past.id)
    expect(await ids('expired')).not.toContain(future.id)
    expect(await ids('sent')).not.toContain(past.id)
    expect(await ids('sent')).toEqual(expect.arrayContaining([future.id, open.id]))
    const accept = await act(rep, past, 'accept')
    expect(accept.status).toBe(409)
    expect(accept.json.error).toMatch(/expired/)
    expect((await act(rep, past, 'reject')).status).toBe(200)
    expect((await h.db.query<{ status: string }>('SELECT status FROM quotes WHERE id = $1', [past.id])).rows[0]!.status).toBe('rejected')
  })
})

describe('frozen after send', () => {
  it('refuses edits through the API once sent', async () => {
    const s = await sent(rep, repAccount)
    const res = await rep.as.put(`/operations/quotes/${s.id}`, { version: s.version, lines: [line()] })
    expect(res.status).toBe(409)
    expect(res.json.error).toMatch(/draft/)
  })

  it('refuses direct SQL changes to a sent quote and its lines', async () => {
    const s = await sent(rep, repAccount)
    const other = await make(rep, repAccount)
    const lineId = (await h.db.query<{ id: string }>('SELECT id FROM quote_lines WHERE quote_id = $1 AND line_no = 1', [s.id])).rows[0]!.id
    await expect(h.db.query("UPDATE quote_lines SET description = 'hacked' WHERE quote_id = $1", [s.id])).rejects.toThrow(/only while the quote is a draft/)
    await expect(h.db.query('UPDATE quote_lines SET quantity_milli = 1000, line_total_minor = unit_price_minor WHERE quote_id = $1', [s.id])).rejects.toThrow(/draft/)
    await expect(h.db.query('DELETE FROM quote_lines WHERE quote_id = $1', [s.id])).rejects.toThrow(/draft/)
    await expect(h.db.query("INSERT INTO quote_lines (quote_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, 7, 'x', 1000, 1, 1)", [s.id])).rejects.toThrow(/draft/)
    await expect(h.db.query('UPDATE quote_lines SET quote_id = $2 WHERE id = $1', [lineId, other.id])).rejects.toThrow(/draft/)
    await expect(h.db.query('UPDATE quote_lines SET quote_id = $2 WHERE id = $1', [lineId, s.id])).rejects.toThrow(/draft/)
    await expect(h.db.query("UPDATE quotes SET memo = 'hacked', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow(/only changes status/)
    await expect(h.db.query("UPDATE quotes SET valid_until = '2099-01-01', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow(/only changes status/)
    await expect(h.db.query('UPDATE quotes SET number = 1, version = version + 1 WHERE id = $1', [s.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE quotes SET status = 'draft', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow()
    await expect(h.db.query('UPDATE quotes SET account_id = $2, version = version + 1 WHERE id = $1', [s.id, otherAccount])).rejects.toThrow()
    await expect(h.db.query("UPDATE quotes SET status = 'accepted' WHERE id = $1", [s.id])).rejects.toThrow(/version/)
    expect((await act(rep, s, 'reject')).status).toBe(200)
    await expect(h.db.query("UPDATE quotes SET status = 'sent', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE quotes SET status = 'accepted', version = version + 1 WHERE id = $1", [s.id])).rejects.toThrow(/cannot become/)
  })

  it('refuses a draft that skips to accepted, and draft changes to identity columns', async () => {
    const d = await make(rep, repAccount)
    await expect(h.db.query("UPDATE quotes SET status = 'accepted', version = version + 1 WHERE id = $1", [d.id])).rejects.toThrow()
    await expect(h.db.query('UPDATE quotes SET created_by = $2, version = version + 1 WHERE id = $1', [d.id, otherRep.userId])).rejects.toThrow()
    await expect(h.db.query('UPDATE quotes SET is_sample = true, version = version + 1 WHERE id = $1', [d.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE quotes SET memo = 'ok' WHERE id = $1", [d.id])).rejects.toThrow(/version/)
    await expect(h.db.query("UPDATE quotes SET memo = 'ok', version = version + 1 WHERE id = $1", [d.id])).resolves.toBeDefined()
  })

  it('refuses DELETE and TRUNCATE on quotes, even for a draft', async () => {
    const d = await make(rep, repAccount)
    await expect(h.db.query('DELETE FROM quotes WHERE id = $1', [d.id])).rejects.toThrow(/cannot be deleted/)
    await expect(h.db.query('TRUNCATE quotes CASCADE')).rejects.toThrow()
    await expect(h.db.query('TRUNCATE quote_lines')).rejects.toThrow(/truncated/)
    expect((await h.db.query('SELECT 1 FROM quotes WHERE id = $1', [d.id])).rows).toHaveLength(1)
  })

  it('lets a draft cancel and then freezes its lines', async () => {
    const d = await make(rep, repAccount)
    expect((await act(rep, d, 'cancel')).status).toBe(200)
    await expect(h.db.query("UPDATE quote_lines SET description = 'x' WHERE quote_id = $1", [d.id])).rejects.toThrow(/draft/)
    expect((await rep.as.put(`/operations/quotes/${d.id}`, { version: 2, lines: [line()] })).status).toBe(409)
  })
})

describe('list', () => {
  it('pages, counts and filters by status, account, name and number', async () => {
    const acct = await account(rep, 'Zebra Findable Ltd')
    const a = await sent(rep, acct)
    await make(rep, acct)
    const all = await rep.as.get(`/operations/quotes?account=${acct}`)
    expect(all.json.total).toBe(2)
    expect(all.json.quotes[0]).toMatchObject({ account: { name: 'Zebra Findable Ltd' } })
    const page = await rep.as.get(`/operations/quotes?account=${acct}&limit=1&offset=1`)
    expect([page.json.quotes.length, page.json.total]).toEqual([1, 2])
    expect((await rep.as.get(`/operations/quotes?account=${acct}&status=draft`)).json.total).toBe(1)
    expect((await rep.as.get(`/operations/quotes?account=${acct}&status=cancelled`)).json.total).toBe(0)
    expect((await rep.as.get('/operations/quotes?q=findable')).json.total).toBe(2)
    expect((await rep.as.get(`/operations/quotes?q=${a.number!}`)).json.quotes.map((x: { id: string }) => x.id)).toEqual([a.id])
    expect((await rep.as.get('/operations/quotes?q=%25')).json.total).toBe(0)
    expect((await rep.as.get('/operations/quotes?status=bogus')).status).toBe(400)
    expect((await rep.as.get('/operations/quotes?account=bad')).status).toBe(400)
  })

  it('shows the deal name to someone who may see the deal', async () => {
    const q = await make(rep, repAccount, { dealId: repDeal })
    expect((await manager.as.get(`/operations/quotes/${q.id}`)).json.quote.deal).toEqual({ id: repDeal, name: 'Rep deal' })
  })
})

describe('database guards', () => {
  const insertQuote = (over: { status?: string; number?: number | null; version?: number } = {}) =>
    h.db.query('INSERT INTO quotes (account_id, request_id, request_hash, created_by, status, number, version) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
      repAccount, rid(), 'a'.repeat(64), rep.userId, over.status ?? 'draft', over.number ?? null, over.version ?? 1,
    ])

  it('only lets a quote be inserted as a draft with no number at version 1', async () => {
    await expect(insertQuote({ status: 'sent', number: 5 })).rejects.toThrow(/must be a draft/)
    await expect(insertQuote({ status: 'cancelled' })).rejects.toThrow(/must be a draft/)
    await expect(insertQuote({ number: 7 })).rejects.toThrow()
    await expect(insertQuote({ version: 2 })).rejects.toThrow(/must be a draft/)
    await expect(insertQuote()).resolves.toBeDefined()
  })

  it('keeps operations counters rising, and refuses delete and truncate', async () => {
    await h.db.query("INSERT INTO operations_counters (kind, last_number) VALUES ('sales_order', 5) ON CONFLICT DO NOTHING")
    await h.db.query("UPDATE operations_counters SET last_number = 10 WHERE kind = 'sales_order'")
    await expect(h.db.query("UPDATE operations_counters SET last_number = 1 WHERE kind = 'sales_order'")).rejects.toThrow(/only goes up/)
    await expect(h.db.query("UPDATE operations_counters SET kind = 'goods_receipt' WHERE kind = 'sales_order'")).rejects.toThrow()
    await expect(h.db.query("DELETE FROM operations_counters WHERE kind = 'sales_order'")).rejects.toThrow(/cannot be deleted/)
    await expect(h.db.query('TRUNCATE operations_counters')).rejects.toThrow()
    await expect(h.db.query("UPDATE operations_counters SET last_number = 11 WHERE kind = 'sales_order'")).resolves.toBeDefined()
  })

  it('lets a draft become sent only with the number the counter just gave', async () => {
    const d = await make(rep, repAccount)
    await sent(rep, repAccount)
    const c = await counter()
    const send = (n: bigint) => h.db.query("UPDATE quotes SET status = 'sent', number = $2, version = version + 1 WHERE id = $1", [d.id, n.toString()])
    // A guess, a stale number and a number nobody allocated are all refused.
    await expect(send(c + 5n)).rejects.toThrow(/counter just gave/)
    await expect(send(c)).rejects.toThrow()
    await expect(send(c + 1n)).rejects.toThrow(/counter just gave/)
    await expect(h.db.query("UPDATE quotes SET status = 'sent', version = version + 1 WHERE id = $1", [d.id])).rejects.toThrow()
    // The transaction that allocates the number may use it.
    await h.db.tx(async (t) => {
      const { rows } = await t.query<{ n: string }>("UPDATE operations_counters SET last_number = last_number + 1 WHERE kind = 'quote' RETURNING last_number::text AS n")
      await t.query("UPDATE quotes SET status = 'sent', number = $2, version = version + 1 WHERE id = $1", [d.id, rows[0]!.n])
    })
    expect(await counter()).toBe(c + 1n)
  })
})

describe('numbers are plain', () => {
  it('shows 99999, 100000 and 123456 as they are, and finds them by number', async () => {
    await h.db.query("UPDATE operations_counters SET last_number = 99998 WHERE kind = 'quote'")
    const a = await sent(rep, repAccount)
    const b = await sent(rep, repAccount)
    await h.db.query("UPDATE operations_counters SET last_number = 123455 WHERE kind = 'quote'")
    const c = await sent(rep, repAccount)
    expect([a.number, b.number, c.number]).toEqual(['99999', '100000', '123456'])
    for (const q of [a, b, c]) {
      const found = await rep.as.get(`/operations/quotes?q=${q.number}`)
      const row = found.json.quotes.find((x: { id: string }) => x.id === q.id)
      expect(row).toMatchObject({ number: q.number })
      expect(row.reference).toBeUndefined()
    }
    expect((await rep.as.get('/operations/quotes?q=Q-')).json.total).toBe(0)
  })
})

describe('archived items on a draft', () => {
  it('lets an unchanged archived item stay, and refuses a new or changed one', async () => {
    const mk = async (sku: string) => (await ops.as.post('/operations/items', { sku, name: sku, kind: 'goods' })).json.item as { id: string; version: number }
    const kept = await mk('Q-KEPT')
    const other = await mk('Q-OTHER')
    const q = await make(rep, repAccount, { lines: [line({ itemId: kept.id })] })
    await ops.as.post(`/operations/items/${kept.id}/archive`, { version: kept.version })
    await ops.as.post(`/operations/items/${other.id}/archive`, { version: other.version })
    const same = await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, memo: 'x', lines: [line({ description: 'Changed words', itemId: kept.id }), line({ description: 'Plain' })] })
    expect(same.status).toBe(200)
    const swapped = await rep.as.put(`/operations/quotes/${q.id}`, { version: 2, lines: [line({ itemId: other.id })] })
    expect(swapped.status).toBe(400)
    expect(swapped.json.fields['lines.0.itemId']).toMatch(/archived/)
    expect((await rep.as.put(`/operations/quotes/${q.id}`, { version: 2, lines: [line({ itemId: kept.id }), line({ itemId: other.id })] })).status).toBe(400)
    expect((await rep.as.put(`/operations/quotes/${q.id}`, { version: 2, lines: [line({ itemId: null })] })).status).toBe(200)
    expect((await rep.as.put(`/operations/quotes/${q.id}`, { version: 3, lines: [line({ itemId: NIL })] })).status).toBe(400)
  })
})

describe('send rechecks', () => {
  it('refuses to send to an archived account or one that stopped being a customer', async () => {
    const a = await account(rep, 'Soon Archived')
    const q = await make(rep, a)
    const arch = await rep.as.post(`/accounts/${a}/archive`, { version: 1 })
    expect(arch.status).toBe(200)
    const before = await counter()
    const res = await act(rep, q, 'send')
    expect(res.status).toBe(400)
    expect(res.json.fields.accountId).toMatch(/archived/)
    expect((await rep.as.get(`/operations/quotes/${q.id}`)).json.quote).toMatchObject({ status: 'draft', number: null })
    const b = await account(rep, 'Both Then Supplier', { isSupplier: true })
    const q2 = await make(rep, b)
    expect((await rep.as.patch(`/accounts/${b}`, { version: 1, isCustomer: false })).status).toBe(200)
    const res2 = await act(rep, q2, 'send')
    expect(res2.status).toBe(400)
    expect(res2.json.fields.accountId).toMatch(/no longer a customer/)
    expect(await counter()).toBe(before)
    expect((await act(rep, q2, 'cancel')).status).toBe(200)
  })

  it('refuses to send a quote whose valid until date has passed, and takes no number', async () => {
    const q = await make(rep, repAccount, { validUntil: '2020-01-01' })
    const before = await counter()
    const res = await act(rep, q, 'send')
    expect(res.status).toBe(400)
    expect(res.json.fields.validUntil).toMatch(/in the past/)
    expect(await counter()).toBe(before)
    const fixed = await rep.as.put(`/operations/quotes/${q.id}`, { version: 1, validUntil: '2099-01-01', lines: [line()] })
    expect((await act(rep, fixed.json.quote, 'send')).status).toBe(200)
  })
})

describe('order of checks', () => {
  it('answers 404 and 403 on row scope before it reads a bad body', async () => {
    const theirs = await make(otherRep, otherAccount)
    expect((await rep.as.put(`/operations/quotes/${theirs.id}`, { nonsense: true })).status).toBe(404)
    expect((await rep.as.post(`/operations/quotes/${theirs.id}/send`, { nonsense: true })).status).toBe(404)
    expect((await repAndFinance.as.put(`/operations/quotes/${theirs.id}`, { nonsense: true })).status).toBe(403)
    expect((await repAndFinance.as.post(`/operations/quotes/${theirs.id}/cancel`, {})).status).toBe(403)
    const mine = await make(rep, repAccount)
    expect((await rep.as.put(`/operations/quotes/${mine.id}`, { nonsense: true })).status).toBe(400)
  })

  it('treats upper and lower case ids as the same request', async () => {
    const b = body(repAccount, { dealId: repDeal, lines: [line({ itemId })] })
    const first = await rep.as.post('/operations/quotes', b)
    const again = await rep.as.post('/operations/quotes', {
      ...b, requestId: b.requestId.toUpperCase(), accountId: repAccount.toUpperCase(), dealId: repDeal.toUpperCase(), lines: [line({ itemId: itemId.toUpperCase() })],
    })
    expect([first.status, again.status]).toEqual([201, 200])
    expect(again.json.quote.id).toBe(first.json.quote.id)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('gives unique gapless numbers to parallel sends', async () => {
    const drafts = await Promise.all(Array.from({ length: 8 }, () => make(rep, repAccount)))
    const before = await counter()
    const results = await Promise.all(drafts.map((d) => act(rep, d, 'send')))
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200))
    const numbers = results.map((r) => BigInt(r.json.quote.number)).sort((x, y) => (x < y ? -1 : 1))
    expect(numbers).toEqual(Array.from({ length: 8 }, (_, i) => before + 1n + BigInt(i)))
  })

  it('lets exactly one of a draft edit and a send of the same version win', async () => {
    const q = await make(rep, repAccount)
    const [edit, send] = await Promise.all([rep.as.put(`/operations/quotes/${q.id}`, { version: 1, lines: [line({ description: 'Raced' })] }), act(rep, q, 'send')])
    expect([edit.status, send.status].filter((s) => s === 200)).toHaveLength(1)
    expect((await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM quote_lines WHERE quote_id = $1', [q.id])).rows[0]!.n).toBe(1)
  })
})
