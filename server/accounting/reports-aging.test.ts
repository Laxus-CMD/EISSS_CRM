import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities } from '../../shared/access.ts'
import { person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { openItems } from './reports.ts'

let h: Harness
let staff: Person
let approver: Person
let customer: string
let customerTwo: string
let supplier: string

interface Ent { id: string; cfg: string; docs: string }
type Kind = 'invoice' | 'receipt' | 'bill' | 'payment'

async function setupEntity(name: string): Promise<Ent> {
  const { rows: [e] } = await h.db.query<{ id: string }>('INSERT INTO legal_entities (name) VALUES ($1) RETURNING id', [name])
  const id = e!.id
  const cfg = `/accounting/entities/${id}`
  await h.db.query(
    `INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES
      ($1, '2026-01-01', '2026-01-31'), ($1, '2026-02-01', '2026-02-28'), ($1, '2026-03-01', '2026-03-31'),
      ($1, '2026-04-01', '2026-04-30'), ($1, '2026-05-01', '2026-05-31'), ($1, '2026-06-01', '2026-06-30')`, [id])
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
    const res = await approver.as.post(`${cfg}/posting-mappings`, { ...m, startsOn: '2026-01-01', taxAccountId: null, taxSide: null })
    expect(res.status).toBe(201)
  }
  return { id, cfg, docs: `${cfg}/documents` }
}

beforeAll(async () => {
  h = await startHarness()
  staff = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  const account = async (name: string, isCustomer: boolean, isSupplier: boolean) => (await h.db.query<{ id: string }>(
    'INSERT INTO accounts (name, owner_id, is_customer, is_supplier) VALUES ($1, $2, $3, $4) RETURNING id', [name, staff.userId, isCustomer, isSupplier])).rows[0]!.id
  customer = await account('Aging customer A', true, false)
  customerTwo = await account('Aging customer B', true, false)
  supplier = await account('Aging supplier', false, true)
})

afterAll(async () => h?.close())

const needsApproval = (kind: Kind) => kind !== 'invoice'

/** A posted document. Receipts and bill payments need approval first. */
async function posted(e: Ent, kind: Kind, extra: Record<string, unknown> = {}, net = '1000') {
  const party = kind === 'invoice' || kind === 'receipt' ? customer : supplier
  const res = await staff.as.post(e.docs, {
    requestId: randomUUID(), kind, accountId: party, entryOn: '2026-01-05', memo: `Aging ${kind}`, items: [{ description: 'Item', netMinor: net }], ...extra,
  })
  expect(res.status).toBe(201)
  let doc = res.json.document
  if (needsApproval(kind)) doc = (await approver.as.post(`${e.docs}/${doc.id}/approve`, { version: doc.version })).json.document
  const done = await staff.as.post(`${e.docs}/${doc.id}/post`, { version: doc.version })
  expect(done.status).toBe(200)
  return done.json.document
}

const voidDoc = (e: Ent, d: { id: string; version: number }, voidOn: string) =>
  approver.as.post(`${e.docs}/${d.id}/void`, { requestId: randomUUID(), version: d.version, voidOn, reason: 'Aging test' })

const aging = async (e: Ent, through: string, kind = 'receivables-aging') => (await staff.as.get(`${e.cfg}/reports/${kind}?through=${through}`)).json

const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)

describe('aging report', () => {
  it('shows an invoice with a partial receipt at the open amount, with exact totals', async () => {
    const e = await setupEntity('Aging partial')
    const inv = await posted(e, 'invoice', { dueOn: '2026-02-04' })
    await posted(e, 'receipt', { appliesTo: inv.id, entryOn: '2026-02-10' }, '400')
    const res = await aging(e, '2026-03-01')
    expect(res).toMatchObject({ state: 'ready', asOf: '2026-03-01', documentCount: 1, grandTotalMinor: '600' })
    expect(res.rows[0]).toMatchObject({
      id: inv.id, kind: 'invoice', number: inv.number, accountId: customer, accountName: 'Aging customer A', entryOn: '2026-01-05',
      dueOn: '2026-02-04', totalMinor: '1000', outstandingMinor: '600', bucket: 'days1to30',
    })
    expect(res.totals).toEqual({ current: '0', days1to30: '600', days31to60: '0', days61to90: '0', over90: '0' })
  })

  it('goes back in time: before the receipt the full amount is open', async () => {
    const e = await setupEntity('Aging as of')
    const inv = await posted(e, 'invoice')
    await posted(e, 'receipt', { appliesTo: inv.id, entryOn: '2026-02-10' }, '400')
    expect((await aging(e, '2026-02-09')).rows[0].outstandingMinor).toBe('1000')
    expect((await aging(e, '2026-02-10')).rows[0].outstandingMinor).toBe('600')
    // Before the invoice was posted nothing counts.
    expect(await aging(e, '2026-01-04')).toMatchObject({ state: 'empty', totals: null, rows: [], byAccount: [] })
  })

  it('drops a fully received invoice, and voiding the receipt brings the balance back from the void date', async () => {
    const e = await setupEntity('Aging full receipt')
    const inv = await posted(e, 'invoice')
    const receipt = await posted(e, 'receipt', { appliesTo: inv.id, entryOn: '2026-02-10' })
    expect((await aging(e, '2026-02-20')).state).toBe('empty')
    expect((await voidDoc(e, receipt, '2026-03-01')).status).toBe(200)
    // The past does not change: as of before the void date the receipt still counts.
    expect((await aging(e, '2026-02-28')).state).toBe('empty')
    expect((await aging(e, '2026-03-01')).rows[0]).toMatchObject({ id: inv.id, outstandingMinor: '1000' })
  })

  it('drops a voided invoice from its void date and keeps it before', async () => {
    const e = await setupEntity('Aging voided invoice')
    const inv = await posted(e, 'invoice')
    expect((await voidDoc(e, inv, '2026-02-15')).status).toBe(200)
    expect((await aging(e, '2026-02-14')).documentCount).toBe(1)
    expect((await aging(e, '2026-02-15')).state).toBe('empty')
    expect((await aging(e, '2026-06-30')).state).toBe('empty')
  })

  it('brings the balance back on the very day a settlement is voided', async () => {
    const e = await setupEntity('Aging void on the date')
    const inv = await posted(e, 'invoice')
    const receipt = await posted(e, 'receipt', { appliesTo: inv.id, entryOn: '2026-02-10' }, '400')
    expect((await voidDoc(e, receipt, '2026-03-01')).status).toBe(200)
    expect((await aging(e, '2026-02-28')).rows[0].outstandingMinor).toBe('600')
    expect((await aging(e, '2026-03-01')).rows[0].outstandingMinor).toBe('1000')
  })

  it('follows a target voided with a date before its settlement was voided', async () => {
    const e = await setupEntity('Aging backdated void')
    const inv = await posted(e, 'invoice')
    const receipt = await posted(e, 'receipt', { appliesTo: inv.id, entryOn: '2026-02-10' }, '400')
    expect((await voidDoc(e, receipt, '2026-03-20')).status).toBe(200)
    expect((await voidDoc(e, inv, '2026-03-05')).status).toBe(200)
    // Before either void both count: 600 still owing.
    expect((await aging(e, '2026-03-04')).rows[0].outstandingMinor).toBe('600')
    // Between the two voids the invoice is already gone, even though the receipt is still live.
    expect((await aging(e, '2026-03-10')).state).toBe('empty')
    expect((await aging(e, '2026-03-25')).state).toBe('empty')
  })

  it('puts documents in buckets at 0, 1, 30, 31, 60, 61, 90 and 91 days past due', async () => {
    const e = await setupEntity('Aging buckets')
    const through = '2026-06-30'
    const expected: Record<number, string> = { 0: 'current', 1: 'days1to30', 30: 'days1to30', 31: 'days31to60', 60: 'days31to60', 61: 'days61to90', 90: 'days61to90', 91: 'over90' }
    const ids = new Map<string, number>()
    for (const days of Object.keys(expected).map(Number)) ids.set((await posted(e, 'invoice', { dueOn: addDays(through, -days) })).id, days)
    const res = await aging(e, through)
    expect(res.rows).toHaveLength(8)
    for (const row of res.rows) expect(row.bucket).toBe(expected[ids.get(row.id)!])
    expect(res.totals).toEqual({ current: '1000', days1to30: '2000', days31to60: '2000', days61to90: '2000', over90: '1000' })
    expect(res.grandTotalMinor).toBe('8000')
    // A document not yet due is current.
    expect((await aging(e, '2026-01-05')).rows.every((r: { bucket: string }) => r.bucket === 'current')).toBe(true)
  })

  it('uses the document date when there is no due date', async () => {
    const e = await setupEntity('Aging no due date')
    await posted(e, 'invoice', { entryOn: '2026-01-10' })
    const res = await aging(e, '2026-02-09')
    expect(res.rows[0]).toMatchObject({ dueOn: '2026-01-10', bucket: 'days1to30' })
    expect((await aging(e, '2026-02-10')).rows[0].bucket).toBe('days31to60')
  })

  it('reports bills and bill payments under payables only', async () => {
    const e = await setupEntity('Aging payables')
    const bill = await posted(e, 'bill', { dueOn: '2026-02-01' })
    await posted(e, 'payment', { appliesTo: bill.id, entryOn: '2026-02-02' }, '250')
    await posted(e, 'invoice')
    const payables = await aging(e, '2026-02-10', 'payables-aging')
    expect(payables.rows).toHaveLength(1)
    expect(payables.rows[0]).toMatchObject({ id: bill.id, kind: 'bill', accountName: 'Aging supplier', outstandingMinor: '750', bucket: 'days1to30' })
    const receivables = await aging(e, '2026-02-10')
    expect(receivables.rows.map((r: { kind: string }) => r.kind)).toEqual(['invoice'])
  })

  it('groups by account with subtotals and keeps entities apart', async () => {
    const e = await setupEntity('Aging groups')
    const other = await setupEntity('Aging other entity')
    await posted(e, 'invoice')
    await posted(e, 'invoice', { dueOn: '2026-03-01' }, '500')
    await posted(e, 'invoice', { accountId: customerTwo }, '700')
    await posted(other, 'invoice', {}, '9999')
    const res = await aging(e, '2026-03-15')
    expect(res.grandTotalMinor).toBe('2200')
    expect(res.byAccount).toMatchObject([
      { accountName: 'Aging customer A', documentCount: 2, totalMinor: '1500' },
      { accountName: 'Aging customer B', documentCount: 1, totalMinor: '700' },
    ])
    expect(res.byAccount[0].totals.days1to30).toBe('500')
    expect((await aging(other, '2026-03-15')).grandTotalMinor).toBe('9999')
  })

  it('keeps exact amounts above the safe integer range', async () => {
    const e = await setupEntity('Aging big')
    await posted(e, 'invoice', {}, '9007199254740993')
    expect((await aging(e, '2026-03-01')).grandTotalMinor).toBe('9007199254740993')
  })

  it('gives a null account name outside the actor scope but keeps the amount', async () => {
    const e = await setupEntity('Aging scope')
    await posted(e, 'invoice')
    const rep = await person(h, ['sales_rep'])
    const actor = { userId: rep.userId, email: rep.email, name: 'Rep', roles: ['sales_rep' as const], employeeId: rep.employeeId, hasReports: false, caps: { ...capabilities(['sales_rep'], false), accountingRead: true } }
    const items = await openItems(h.db, actor, e.id, 'receivables-aging', '2026-03-01')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ accountName: null, outstandingMinor: '1000' })
  })

  it('validates the date, the entity and the role', async () => {
    const e = await setupEntity('Aging validation')
    for (const q of ['', '?through=2026-13-01', '?through=soon', '?through=2026-03-01&from=2026-01-01']) {
      expect((await staff.as.get(`${e.cfg}/reports/receivables-aging${q}`)).status).toBe(400)
    }
    expect((await staff.as.get(`/accounting/entities/${randomUUID()}/reports/payables-aging?through=2026-03-01`)).status).toBe(404)
    const nobody = await person(h, ['sales_rep'])
    expect((await nobody.as.get(`${e.cfg}/reports/receivables-aging?through=2026-03-01`)).status).toBe(403)
  })
})
