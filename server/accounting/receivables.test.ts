import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities, type Role } from '../../shared/access.ts'
import { todayIn } from '../../shared/dates.ts'
import { accountIdsInScope } from '../core/accounts/service.ts'
import { overview } from '../core/overview/service.ts'
import type { Actor } from '../sessions.ts'
import { person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { dueDocuments } from './receivables.ts'

let h: Harness
let staff: Person
let approver: Person
let director: Person
let manager: Person
let rep: Person
let manager2: Person
let rep2: Person
let leadership: Person
let ops: Person
let admin: Person
let hr: Person
let employee: Person
let a1: string
let a2: string
let a3: string
let supplier: string

interface Ent { id: string; cfg: string; docs: string }
type Kind = 'invoice' | 'receipt' | 'bill' | 'payment'

const actorFor = (p: Person, roles: Role[]): Actor => ({
  userId: p.userId, email: p.email, name: 'Synthetic', roles, employeeId: p.employeeId, hasReports: false, caps: capabilities(roles, false),
})

async function setupEntity(name: string): Promise<Ent> {
  const { rows: [e] } = await h.db.query<{ id: string }>('INSERT INTO legal_entities (name) VALUES ($1) RETURNING id', [name])
  const id = e!.id
  const cfg = `/accounting/entities/${id}`
  // Past and far-future months, so the tests never depend on the day they run.
  await h.db.query(
    `INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2020-01-01', '2020-01-31'), ($1, '2099-01-01', '2099-01-31')`, [id])
  const acct: Record<string, string> = {}
  for (const key of ['receivable', 'income', 'cash', 'expense', 'payable']) {
    const { rows: [a] } = await h.db.query<{ id: string }>('INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, $2, $3) RETURNING id', [id, key.toUpperCase(), `Fixture ${key}`])
    acct[key] = a!.id
  }
  const mappings = [
    { kind: 'invoice', debitAccountId: acct.receivable, creditAccountId: acct.income },
    { kind: 'receipt', debitAccountId: acct.cash, creditAccountId: acct.receivable },
    { kind: 'bill', debitAccountId: acct.expense, creditAccountId: acct.payable },
    { kind: 'payment', debitAccountId: acct.payable, creditAccountId: acct.cash },
  ]
  for (const m of mappings) {
    const res = await approver.as.post(`${cfg}/posting-mappings`, { ...m, startsOn: '2020-01-01', taxAccountId: null, taxSide: null })
    expect(res.status).toBe(201)
  }
  return { id, cfg, docs: `${cfg}/documents` }
}

const needsApproval = (kind: Kind) => kind !== 'invoice'

async function draft(e: Ent, kind: Kind, account: string, extra: Record<string, unknown> = {}, net = '1000') {
  const res = await staff.as.post(e.docs, {
    requestId: randomUUID(), kind, accountId: account, entryOn: '2020-01-05', memo: `Fixture ${kind} memo`, items: [{ description: 'Item', netMinor: net }], ...extra,
  })
  expect(res.status).toBe(201)
  return res.json.document
}

/** A posted document. Receipts and bill payments need approval first. */
async function posted(e: Ent, kind: Kind, account: string, extra: Record<string, unknown> = {}, net = '1000') {
  let doc = await draft(e, kind, account, extra, net)
  if (needsApproval(kind)) doc = (await approver.as.post(`${e.docs}/${doc.id}/approve`, { version: doc.version })).json.document
  const done = await staff.as.post(`${e.docs}/${doc.id}/post`, { version: doc.version })
  expect(done.status).toBe(200)
  return done.json.document
}

const voidDoc = async (e: Ent, d: { id: string; version: number }) => {
  const res = await approver.as.post(`${e.docs}/${d.id}/void`, { requestId: randomUUID(), version: d.version, voidOn: '2020-01-20', reason: 'Fixture void' })
  expect(res.status).toBe(200)
}

const money = (p: Person, id: string, q = '') => p.as.get(`/receivables/accounts/${id}${q}`)

let e1: Ent
let e2: Ent
const ids: Record<string, string> = {}

beforeAll(async () => {
  h = await startHarness()
  staff = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  manager2 = await person(h, ['sales_manager'], { manager: director })
  rep2 = await person(h, ['sales_rep'], { manager: manager2 })
  leadership = await person(h, ['leadership'])
  ops = await person(h, ['operations'])
  admin = await person(h, ['admin'])
  hr = await person(h, ['hr'])
  employee = await person(h, ['employee'])
  const account = async (name: string, owner: Person, isCustomer = true) => (await h.db.query<{ id: string }>(
    'INSERT INTO accounts (name, owner_id, is_customer, is_supplier) VALUES ($1, $2, $3, $4) RETURNING id', [name, owner.userId, isCustomer, !isCustomer])).rows[0]!.id
  a1 = await account('Receivables customer one', rep)
  a2 = await account('Receivables customer two', rep2)
  a3 = await account('Receivables customer archived', rep)
  supplier = await account('Receivables supplier', staff, false)

  e1 = await setupEntity('Receivables entity one')
  e2 = await setupEntity('Receivables entity two')
  // Account one: partial, open, paid, voided, future-dated, a draft, an unapproved receipt and a voided receipt.
  const inv1 = await posted(e1, 'invoice', a1, { dueOn: '2020-01-10' }, '1000')
  ids.inv1 = inv1.id
  await posted(e1, 'receipt', a1, { appliesTo: inv1.id, entryOn: '2020-01-06' }, '400')
  const inv2 = await posted(e1, 'invoice', a1, { dueOn: '2099-02-01' }, '500')
  ids.inv2 = inv2.id
  const inv3 = await posted(e1, 'invoice', a1, { dueOn: '2020-01-12' }, '300')
  await posted(e1, 'receipt', a1, { appliesTo: inv3.id, entryOn: '2020-01-07' }, '300')
  const voidedReceipt = await posted(e1, 'receipt', a1, { appliesTo: inv2.id, entryOn: '2020-01-08' }, '100')
  await voidDoc(e1, voidedReceipt)
  ids.voidedReceipt = voidedReceipt.id
  const inv4 = await posted(e1, 'invoice', a1, { dueOn: '2020-01-15' }, '200')
  await voidDoc(e1, inv4)
  ids.inv4 = inv4.id
  await posted(e1, 'invoice', a1, { entryOn: '2099-01-05' }, '700')
  await draft(e1, 'invoice', a1, {}, '111')
  const awaiting = await draft(e1, 'receipt', a1, { appliesTo: inv2.id }, '55')
  expect(awaiting.status).toBe('awaiting_approval')
  // Same account, second entity (not a sample).
  await posted(e2, 'invoice', a1, { dueOn: '2020-01-20' }, '250')
  await h.db.query('UPDATE legal_entities SET is_sample = false WHERE id = $1', [e2.id])
  // Another rep's account, and an archived account that still owes money.
  await posted(e1, 'invoice', a2, { dueOn: '2020-01-10' }, '9000')
  await posted(e1, 'invoice', a3, { dueOn: '2020-01-10' }, '40')
  await h.db.query('UPDATE accounts SET archived_at = now(), archived_by = owner_id WHERE id = $1', [a3])
  // Bills, for the Overview.
  await posted(e1, 'bill', supplier, { dueOn: '2020-01-11' }, '800')
})

afterAll(async () => h?.close())

describe('accountIdsInScope', () => {
  it('follows accountsRead, keeps archived accounts and uses null for all', async () => {
    expect(await accountIdsInScope(h.db, actorFor(director, ['director']))).toBeNull()
    expect(await accountIdsInScope(h.db, actorFor(rep, ['sales_rep']))).toEqual([a1, a3].sort())
    expect(await accountIdsInScope(h.db, actorFor(rep2, ['sales_rep']))).toEqual([a2])
    expect(await accountIdsInScope(h.db, actorFor(manager, ['sales_manager']))).toEqual([a1, a3].sort())
    expect(await accountIdsInScope(h.db, actorFor(admin, ['admin']))).toEqual([])
  })
})

describe('Customer 360 money', () => {
  it('lists invoices and receipts and sums only live documents', async () => {
    const res = await money(staff, a1)
    expect(res.status).toBe(200)
    expect(res.json.summary).toEqual({
      invoicedMinor: '2050', receivedMinor: '700', balanceMinor: '1350', openCount: 3, overdueMinor: '850', overdueCount: 2,
    })
    expect(res.json.asOf).toBe(todayIn(h.config.COMPANY_TIMEZONE))
    const byNumber = (kind: string) => res.json.invoices.items.filter((i: { status: string }) => i.status === kind)
    expect(res.json.invoices.total).toBe(5)
    expect(res.json.invoices.items).toHaveLength(5)
    expect(byNumber('partial')).toMatchObject([{ id: ids.inv1, totalMinor: '1000', outstandingMinor: '600', group: 'overdue', isSample: true }])
    expect(byNumber('open').map((i: { totalMinor: string }) => i.totalMinor).sort()).toEqual(['250', '500'])
    expect(byNumber('open').find((i: { totalMinor: string }) => i.totalMinor === '500')).toMatchObject({ group: 'later', dueOn: '2099-02-01' })
    expect(byNumber('paid')).toMatchObject([{ totalMinor: '300', outstandingMinor: '0' }])
    expect(byNumber('paid')[0]).not.toHaveProperty('group')
    expect(byNumber('voided')).toMatchObject([{ id: ids.inv4, outstandingMinor: '0' }])
    // Future-dated, draft and awaiting approval documents are neither listed nor counted.
    expect(res.json.invoices.items.map((i: { totalMinor: string }) => i.totalMinor)).not.toContain('700')
    expect(res.json.invoices.items.map((i: { totalMinor: string }) => i.totalMinor)).not.toContain('111')
    expect(res.json.receipts.total).toBe(3)
    expect(res.json.receipts.items.map((r: { status: string }) => r.status).sort()).toEqual(['received', 'received', 'voided'])
    const voided = res.json.receipts.items.find((r: { id: string }) => r.id === ids.voidedReceipt)
    expect(voided).toMatchObject({ status: 'voided', appliesToId: ids.inv2, totalMinor: '100' })
    expect(typeof voided.appliesToNumber).toBe('string')
  })

  it('spans entities and carries each one with its sample flag', async () => {
    const res = await money(staff, a1)
    const entities = new Set(res.json.invoices.items.map((i: { entityId: string }) => i.entityId))
    expect(entities).toEqual(new Set([e1.id, e2.id]))
    const other = res.json.invoices.items.find((i: { entityId: string }) => i.entityId === e2.id)
    expect(other).toMatchObject({ isSample: false, totalMinor: '250' })
  })

  it('keeps balance equal to invoiced minus received and to the sum of outstanding', async () => {
    const { json } = await money(staff, a1)
    const s = json.summary
    expect(BigInt(s.invoicedMinor) - BigInt(s.receivedMinor)).toBe(BigInt(s.balanceMinor))
    const outstanding = json.invoices.items.filter((i: { status: string }) => i.status !== 'voided').reduce((n: bigint, i: { outstandingMinor: string }) => n + BigInt(i.outstandingMinor), 0n)
    expect(outstanding).toBe(BigInt(s.balanceMinor))
    // The Received tile equals the sum of live listed receipts (void guard: no live receipt on a voided invoice).
    const received = json.receipts.items.filter((r: { status: string }) => r.status === 'received').reduce((n: bigint, r: { totalMinor: string }) => n + BigInt(r.totalMinor), 0n)
    expect(received).toBe(BigInt(s.receivedMinor))
  })

  it('matches the aging report for the same date', async () => {
    const today = todayIn(h.config.COMPANY_TIMEZONE)
    let aging = 0n
    for (const e of [e1, e2]) {
      const res = await staff.as.get(`${e.cfg}/reports/receivables-aging?through=${today}`)
      for (const g of res.json.byAccount as { accountId: string; totalMinor: string }[]) if (g.accountId === a1) aging += BigInt(g.totalMinor)
    }
    expect(String(aging)).toBe((await money(staff, a1)).json.summary.balanceMinor)
  })

  it('pages the lists and leaves the summary and totals alone', async () => {
    const full = (await money(staff, a1)).json
    const p1 = (await money(staff, a1, '?limit=2&offset=0')).json
    const p2 = (await money(staff, a1, '?limit=2&offset=2')).json
    expect(p1.invoices.items).toHaveLength(2)
    expect(p2.invoices.items).toHaveLength(2)
    expect(p1.invoices.total).toBe(5)
    expect(p1.receipts.total).toBe(3)
    expect(p1.summary).toEqual(full.summary)
    expect(p2.summary).toEqual(full.summary)
    expect([...p1.invoices.items, ...p2.invoices.items].map((i: { id: string }) => i.id)).toEqual(full.invoices.items.slice(0, 4).map((i: { id: string }) => i.id))
    expect((await money(staff, a1, '?limit=201')).status).toBe(400)
    expect((await money(staff, a1, '?limit=0')).status).toBe(400)
  })

  it('returns only the whitelisted fields', async () => {
    const { json } = await money(staff, a1)
    for (const i of json.invoices.items) {
      const keys = Object.keys(i).sort()
      expect(keys).toEqual((i.group ? ['dueOn', 'entityId', 'entryOn', 'group', 'id', 'isSample', 'number', 'outstandingMinor', 'status', 'totalMinor'] : ['dueOn', 'entityId', 'entryOn', 'id', 'isSample', 'number', 'outstandingMinor', 'status', 'totalMinor']).sort())
    }
    for (const r of json.receipts.items) {
      expect(Object.keys(r).sort()).toEqual(['appliesToId', 'appliesToNumber', 'entityId', 'entryOn', 'id', 'isSample', 'number', 'status', 'totalMinor'])
    }
    expect(JSON.stringify(json)).not.toMatch(/memo|journal|creator|approver|mapping|dealId|payload|Fixture/)
  })

  it('still lists an archived account', async () => {
    const res = await money(rep, a3)
    expect(res.status).toBe(200)
    expect(res.json.summary).toMatchObject({ invoicedMinor: '40', balanceMinor: '40' })
  })

  it('reads the right rows for each role, with 403 and 404 where they belong', async () => {
    for (const p of [staff, approver, leadership, director, rep, manager]) expect((await money(p, a1)).status).toBe(200)
    // Reps see their own account only. Another rep's account is a plain 404.
    expect((await money(rep, a2)).status).toBe(404)
    expect((await money(rep2, a1)).status).toBe(404)
    expect((await money(rep2, a2)).status).toBe(200)
    // A manager sees the team and no other team.
    expect((await money(manager, a2)).status).toBe(404)
    expect((await money(manager2, a2)).status).toBe(200)
    for (const p of [director, staff, approver, leadership]) expect((await money(p, a2)).status).toBe(200)
    // No right to the resource at all: 403, even for an existing account.
    for (const p of [ops, admin, hr, employee]) expect((await money(p, a1)).status).toBe(403)
    expect((await money(staff, randomUUID())).status).toBe(404)
    expect((await money(staff, 'not-an-id')).status).toBe(400)
    const anonymous = await fetch(`${h.base}/receivables/accounts/${a1}`)
    expect(anonymous.status).toBe(401)
  })
})

describe('due documents', () => {
  const finance = () => actorFor(staff, ['finance_staff'])

  it('groups at company-time-zone midnight, not at UTC midnight', async () => {
    const e = await setupEntity('Receivables boundary')
    const acct = (await h.db.query<{ id: string }>('INSERT INTO accounts (name, owner_id, is_customer) VALUES ($1, $2, true) RETURNING id', ['Boundary customer', director.userId])).rows[0]!.id
    for (const dueOn of ['2020-01-13', '2020-01-14', '2020-01-20', '2020-01-21']) await posted(e, 'invoice', acct, { dueOn }, '100')
    const tz = 'Asia/Manila'
    // 23:59 on 14 January in Manila is 15:59 UTC. The 14th is still today.
    const before = await dueDocuments(h.db, finance(), 'invoice', [acct], new Date('2020-01-14T15:59:00Z'), tz, 12)
    expect(before.counts).toEqual({ overdue: 1, today: 1, 'this-week': 1, later: 1 })
    // One minute later it is 15 January in Manila, so the 14th is overdue and the 21st is this week.
    const after = await dueDocuments(h.db, finance(), 'invoice', [acct], new Date('2020-01-14T16:00:00Z'), tz, 12)
    expect(after.counts).toEqual({ overdue: 2, today: 0, 'this-week': 2, later: 0 })
    expect(after.amountMinor).toEqual({ overdue: '200', today: '0', 'this-week': '200', later: '0' })
    // Counts and items come from one set: every item carries the group that was counted.
    for (const r of [before, after]) {
      expect(r.total).toBe(4)
      expect(r.items).toHaveLength(4)
      for (const g of ['overdue', 'today', 'this-week', 'later'] as const) expect(r.items.filter((i) => i.group === g)).toHaveLength(r.counts[g])
    }
    expect(after.items.map((i) => i.dueOn)).toEqual(['2020-01-13', '2020-01-14', '2020-01-20', '2020-01-21'])
  })

  it('caps the items but not the counts', async () => {
    const r = await dueDocuments(h.db, finance(), 'invoice', null, new Date(), 'Asia/Manila', 1)
    expect(r.items).toHaveLength(1)
    expect(r.total).toBeGreaterThan(1)
  })
})

describe('Overview collections and bills', () => {
  const get = async (p: Person) => (await p.as.get('/overview')).json

  it('gives each role only what it may read, and an absent key means no access', async () => {
    const repView = await get(rep)
    expect(repView.collections).toBeDefined()
    expect(repView).not.toHaveProperty('bills')
    expect(await get(manager)).toHaveProperty('collections')
    expect(await get(manager)).not.toHaveProperty('bills')
    for (const p of [leadership, staff, approver]) {
      const v = await get(p)
      expect(v).toHaveProperty('collections')
      expect(v).toHaveProperty('bills')
    }
    const dir = await get(director)
    expect(dir).toHaveProperty('collections')
    expect(dir).not.toHaveProperty('bills')
    for (const p of [ops, admin, hr, employee]) {
      const v = await get(p)
      expect(v).not.toHaveProperty('collections')
      expect(v).not.toHaveProperty('bills')
    }
  })

  it('shows a rep only their own accounts, and never another rep\'s invoice', async () => {
    const v = await get(rep)
    const accounts = new Set(v.collections.items.map((i: { account: { id: string } }) => i.account.id))
    expect(accounts.has(a2)).toBe(false)
    expect([...accounts].every((id) => id === a1 || id === a3)).toBe(true)
    // inv1 600 + inv2 500 + entity two 250 + archived 40.
    expect(v.collections.totalMinor).toBe('1390')
    expect(v.collections.total).toBe(4)
    const other = await get(rep2)
    expect(other.collections.total).toBe(1)
    expect(other.collections.items[0].account.id).toBe(a2)
  })

  it('counts the same rows it lists, per group, and adds an urgent action for overdue money', async () => {
    const v = await get(staff)
    const sum = Object.values(v.collections.counts as Record<string, number>).reduce((a, b) => a + b, 0)
    expect(sum).toBe(v.collections.total)
    expect(v.collections.items.length).toBeLessThanOrEqual(12)
    const bucket = (g: string) => v.collections.items.filter((i: { group: string }) => i.group === g).length
    expect(bucket('overdue')).toBe(Math.min(v.collections.counts.overdue, 12))
    expect(v.bills.total).toBe(1)
    expect(v.bills.items[0]).toMatchObject({ number: '1', outstandingMinor: '800', group: 'overdue', account: { id: supplier, name: 'Receivables supplier' } })
    const ids = v.actions.map((a: { id: string }) => a.id)
    expect(ids).toContain('overdue-collections')
    expect(ids).toContain('overdue-bills')
    const action = v.actions.find((a: { id: string }) => a.id === 'overdue-bills')
    expect(action).toMatchObject({ urgent: true, count: 1, detail: 'Oldest due 2020-01-11, PHP 8.00.' })
    expect(action.items).toEqual([{ kind: 'account', id: supplier, label: 'Receivables supplier' }])
    // A person with no collections right gets no such action.
    expect((await get(ops)).actions.map((a: { id: string }) => a.id)).not.toContain('overdue-collections')
  })

  it('marks sample entities and links each account once, with the document count in the title', async () => {
    const rep3 = await person(h, ['sales_rep'])
    const a4 = (await h.db.query<{ id: string }>('INSERT INTO accounts (name, owner_id, is_customer) VALUES ($1, $2, true) RETURNING id', ['Three overdue customer', rep3.userId])).rows[0]!.id
    for (const dueOn of ['2020-01-10', '2020-01-11', '2020-01-12']) await posted(e1, 'invoice', a4, { dueOn }, '100')
    const v = await get(rep3)
    expect(v.collections.items).toHaveLength(3)
    for (const i of v.collections.items) expect(i.isSample).toBe(true)
    const action = v.actions.find((a: { id: string }) => a.id === 'overdue-collections')
    expect(action).toMatchObject({ title: '3 invoices are overdue', count: 3, more: 0 })
    expect(action.items).toEqual([{ kind: 'account', id: a4, label: 'Three overdue customer' }])
    // The non-sample entity is marked as such.
    const mixed = await get(staff)
    expect(mixed.collections.items.some((i: { isSample: boolean }) => !i.isSample)).toBe(true)
  })

  it('computes the block without the follow-ups block, for a role with no sales records', async () => {
    const view = await overview(h.db, actorFor(leadership, ['leadership']), new Date(), 'Asia/Manila')
    expect(view.collections).toBeDefined()
    expect(view.bills).toBeDefined()
  })
})
