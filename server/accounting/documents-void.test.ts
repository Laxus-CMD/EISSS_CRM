import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities, type Role } from '../../shared/access.ts'
import type { Queryable } from '../db.ts'
import type { Actor } from '../sessions.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { listDocuments, postDocument, voidDocument, type DocumentInput } from './documents.ts'

let h: Harness
let staff: Person
let approver: Person
let leader: Person
let customer: string
let supplier: string

interface Ent { id: string; cfg: string; docs: string; acct: Record<string, string> }
let main: Ent

const actorFor = (p: Person, roles: Role[], extra: Partial<Actor['caps']> = {}): Actor => ({
  userId: p.userId, email: p.email, name: 'Synthetic', roles, employeeId: p.employeeId, hasReports: false,
  caps: { ...capabilities(roles, false), ...extra },
})

/** A sample entity with accounts, four months of periods and one mapping per kind. */
async function setupEntity(name: string): Promise<Ent> {
  const { rows: [e] } = await h.db.query<{ id: string }>('INSERT INTO legal_entities (name) VALUES ($1) RETURNING id', [name])
  const id = e!.id
  const cfg = `/accounting/entities/${id}`
  await h.db.query(
    `INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES
      ($1, '2026-01-01', '2026-01-31'), ($1, '2026-02-01', '2026-02-28'), ($1, '2026-03-01', '2026-03-31'), ($1, '2026-04-01', '2026-04-30')`, [id])
  const acct: Record<string, string> = {}
  for (const key of ['receivable', 'income', 'tax', 'cash', 'expense', 'payable']) {
    const { rows: [a] } = await h.db.query<{ id: string }>('INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, $2, $3) RETURNING id', [id, key.toUpperCase(), `Fixture ${key}`])
    acct[key] = a!.id
  }
  const mappings = [
    { kind: 'invoice', debitAccountId: acct.receivable, creditAccountId: acct.income },
    { kind: 'receipt', debitAccountId: acct.cash, creditAccountId: acct.receivable },
    { kind: 'bill', debitAccountId: acct.expense, creditAccountId: acct.payable },
    { kind: 'payment', debitAccountId: acct.payable, creditAccountId: acct.cash },
    { kind: 'expense', debitAccountId: acct.expense, creditAccountId: acct.cash },
  ]
  for (const m of mappings) {
    const res = await approver.as.post(`${cfg}/posting-mappings`, { ...m, startsOn: '2026-01-01', taxAccountId: acct.tax, taxSide: m.kind === 'bill' || m.kind === 'expense' ? 'debit' : 'credit' })
    expect(res.status).toBe(201)
  }
  return { id, cfg, docs: `${cfg}/documents`, acct }
}

beforeAll(async () => {
  h = await startHarness()
  staff = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  leader = await person(h, ['leadership'])
  const account = async (name: string, isCustomer: boolean, isSupplier: boolean) => (await h.db.query<{ id: string }>(
    'INSERT INTO accounts (name, owner_id, is_customer, is_supplier) VALUES ($1, $2, $3, $4) RETURNING id', [name, staff.userId, isCustomer, isSupplier])).rows[0]!.id
  customer = await account('Synthetic void customer', true, false)
  supplier = await account('Synthetic void supplier', false, true)
  main = await setupEntity('Synthetic void entity')
})

afterAll(async () => h?.close())

const needsApproval = (kind: string) => ['bill', 'receipt', 'payment'].includes(kind)
const partyOf = (kind: string) => (kind === 'invoice' || kind === 'receipt' ? customer : supplier)

function body(kind: DocumentInput['kind'], extra: Partial<DocumentInput> = {}): DocumentInput {
  return { requestId: randomUUID(), kind, accountId: partyOf(kind), entryOn: '2026-01-10', memo: `Synthetic ${kind}`, items: [{ description: 'Fixture item', netMinor: '1000' }], ...extra }
}

async function draft(kind: DocumentInput['kind'], extra: Partial<DocumentInput> = {}, e = main) {
  const res = await staff.as.post(e.docs, body(kind, extra))
  expect(res.status).toBe(201)
  return res.json.document
}

/** A posted document. Kinds that need approval go through the approver first. */
async function posted(kind: DocumentInput['kind'], extra: Partial<DocumentInput> = {}, e = main) {
  let doc = await draft(kind, extra, e)
  if (needsApproval(kind)) {
    const approved = await approver.as.post(`${e.docs}/${doc.id}/approve`, { version: doc.version })
    expect(approved.status).toBe(200)
    doc = approved.json.document
  }
  const res = await staff.as.post(`${e.docs}/${doc.id}/post`, { version: doc.version })
  expect(res.status).toBe(200)
  return res.json.document
}

const voidReq = (d: { id: string; version: number }, extra: Record<string, unknown> = {}, by = approver, e = main) =>
  by.as.post(`${e.docs}/${d.id}/void`, { requestId: randomUUID(), version: d.version, voidOn: '2026-01-20', reason: 'Synthetic mistake', ...extra })

const journalCount = async (e = main) => (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM journal_entries WHERE entity_id = $1', [e.id])).rows[0]!.n

describe('document guard trigger', () => {
  const voidCols = 'voided_at = now(), voided_by = $2, void_reason = $3, version = version + 1'

  it('allows a void of a draft, then refuses to undo it or change anything else', async () => {
    const d = await draft('invoice')
    await h.db.query(`UPDATE accounting_documents SET ${voidCols} WHERE id = $1`, [d.id, approver.userId, 'Synthetic'])
    const { rows: [row] } = await h.db.query<{ voided_at: Date | null; version: number }>('SELECT voided_at, version FROM accounting_documents WHERE id = $1', [d.id])
    expect(row!.voided_at).not.toBeNull()
    await expect(h.db.query('UPDATE accounting_documents SET voided_at = NULL, voided_by = NULL, void_reason = NULL, version = version + 1 WHERE id = $1', [d.id])).rejects.toThrow()
    await expect(h.db.query("UPDATE accounting_documents SET void_reason = 'Changed', version = version + 1 WHERE id = $1", [d.id])).rejects.toThrow(/prohibited/)
    await expect(h.db.query('DELETE FROM accounting_documents WHERE id = $1', [d.id])).rejects.toThrow(/prohibited/)
  })

  it('refuses a void that also edits another field', async () => {
    const d = await draft('invoice')
    await expect(h.db.query(`UPDATE accounting_documents SET entry_on = '2026-01-11', ${voidCols} WHERE id = $1`, [d.id, approver.userId, 'Synthetic'])).rejects.toThrow(/prohibited/)
    await expect(h.db.query(`UPDATE accounting_documents SET approver = $2, ${voidCols} WHERE id = $1`, [d.id, approver.userId, 'Synthetic'])).rejects.toThrow(/prohibited/)
    expect((await h.db.query('SELECT 1 FROM accounting_documents WHERE id = $1 AND voided_at IS NULL', [d.id])).rows).toHaveLength(1)
  })

  it('refuses to approve or post a voided draft', async () => {
    const d = await draft('bill')
    await h.db.query(`UPDATE accounting_documents SET ${voidCols} WHERE id = $1`, [d.id, approver.userId, 'Synthetic'])
    await expect(h.db.query('UPDATE accounting_documents SET approver = $2, version = version + 1 WHERE id = $1', [d.id, approver.userId])).rejects.toThrow(/prohibited/)
    const journal = (await posted('invoice')).journalId
    await expect(h.db.query('UPDATE accounting_documents SET journal_id = $2, number = 99, version = version + 1 WHERE id = $1', [d.id, journal])).rejects.toThrow()
  })

  it('refuses to void a posted document without the journal that reverses its own', async () => {
    const d = await posted('invoice')
    await expect(h.db.query(`UPDATE accounting_documents SET ${voidCols} WHERE id = $1`, [d.id, approver.userId, 'Synthetic'])).rejects.toThrow()
    await expect(h.db.query(`UPDATE accounting_documents SET void_journal_id = $4, ${voidCols} WHERE id = $1`, [d.id, approver.userId, 'Synthetic', d.journalId])).rejects.toThrow(/prohibited/)
    const other = await posted('invoice')
    const reversal = await approver.as.post(`${main.cfg}/journals/${other.journalId}/reverse`, { requestId: randomUUID(), entryOn: '2026-01-20', memo: 'Synthetic' })
    expect(reversal.status).toBe(409)
  })
})

describe('voiding', () => {
  it('lets finance staff void a draft but not a posted document, and an approver void both', async () => {
    const d = await draft('invoice')
    const voided = await voidReq(d, {}, staff)
    expect(voided.status).toBe(200)
    expect(voided.json.document).toMatchObject({ status: 'voided', journalId: null, number: null, voidJournalId: null, voidReason: 'Synthetic mistake', version: d.version + 1 })
    const p = await posted('invoice')
    expect((await voidReq(p, {}, staff)).status).toBe(403)
    expect((await voidReq(p, {}, leader)).status).toBe(403)
    const before = await journalCount()
    const done = await voidReq(p)
    expect(done.status).toBe(200)
    expect(done.json.document).toMatchObject({ status: 'voided', number: p.number, journalId: p.journalId })
    expect(done.json.document.voidJournalId).toBeTruthy()
    expect(await journalCount()).toBe(before + 1)
    const draft2 = await draft('bill')
    expect((await voidReq(draft2)).status).toBe(200)
  })

  it('reverses the posting in full with a memo that names the kind, number and reason', async () => {
    const p = await posted('invoice')
    const done = (await voidReq(p, { reason: 'Wrong customer' })).json.document
    const original = (await approver.as.get(`${main.cfg}/journals/${p.journalId}`)).json.journal
    const reversal = (await approver.as.get(`${main.cfg}/journals/${done.voidJournalId}`)).json.journal
    expect(reversal).toMatchObject({ reversesId: p.journalId, entryOn: '2026-01-20', memo: `Void invoice ${p.number}: Wrong customer` })
    expect(reversal.lines).toEqual(original.lines.map((l: { accountId: string; debitMinor: string; creditMinor: string }) => ({ accountId: l.accountId, debitMinor: l.creditMinor, creditMinor: l.debitMinor })))
  })

  it('validates the body and the void date', async () => {
    const p = await posted('invoice', { entryOn: '2026-02-10' })
    expect((await voidReq(p, { reason: '' })).status).toBe(400)
    expect((await voidReq(p, { voidOn: undefined })).status).toBe(400)
    expect((await voidReq(p, { extra: 1 })).status).toBe(400)
    const early = await voidReq(p, { voidOn: '2026-02-09' })
    expect(early.status).toBe(400)
    expect(early.json.fields.voidOn).toMatch(/2026-02-10/)
    const future = await voidReq(p, { voidOn: '2999-01-01' })
    expect(future.status).toBe(400)
    expect(future.json.fields.voidOn).toMatch(/after today/)
    expect((await voidReq(p, { voidOn: '2026-06-01' })).status).toBe(409)
    expect((await voidReq({ id: randomUUID(), version: 1 })).status).toBe(404)
  })

  it('may void into an open period after the original one closed, but not into a closed one', async () => {
    const p = await posted('invoice', { entryOn: '2026-03-10' })
    const periods = (await approver.as.get(`${main.cfg}/setup`)).json.periods as { id: string; startsOn: string; version: number }[]
    const march = periods.find((x) => x.startsOn === '2026-03-01')!
    expect((await approver.as.post(`${main.cfg}/periods/${march.id}/close`, { version: march.version })).status).toBe(200)
    const closed = await voidReq(p, { voidOn: '2026-03-20' })
    expect(closed.status).toBe(409)
    expect(closed.json.error).toMatch(/open accounting period/)
    expect((await voidReq(p, { voidOn: '2026-04-02' })).status).toBe(200)
  })

  it('keeps the number: the next post gets N plus 1, and the voided document still shows its number', async () => {
    const a = await posted('invoice')
    expect((await voidReq(a)).status).toBe(200)
    const b = await posted('invoice')
    expect(b.number).toBe(String(Number(a.number) + 1))
    const read = (await staff.as.get(`${main.docs}/${a.id}`)).json.document
    expect(read).toMatchObject({ status: 'voided', number: a.number })
  })

  it('refuses a direct reversal of a document journal or its void journal', async () => {
    const p = await posted('invoice')
    const direct = await approver.as.post(`${main.cfg}/journals/${p.journalId}/reverse`, { requestId: randomUUID(), entryOn: '2026-01-20', memo: 'Synthetic' })
    expect(direct.status).toBe(409)
    expect(direct.json.error).toMatch(/Void the document/)
    const done = (await voidReq(p)).json.document
    const again = await approver.as.post(`${main.cfg}/journals/${done.voidJournalId}/reverse`, { requestId: randomUUID(), entryOn: '2026-01-21', memo: 'Synthetic' })
    expect(again.status).toBe(409)
  })

  it('refuses to void an invoice with a live receipt, then succeeds once the receipt is voided', async () => {
    const inv = await posted('invoice')
    const receipt = await posted('receipt', { appliesTo: inv.id })
    const refused = await voidReq(inv)
    expect(refused.status).toBe(409)
    expect(refused.json.error).toBe('Void the receipt or bill payment first.')
    expect((await voidReq(receipt)).status).toBe(200)
    expect((await voidReq(inv)).status).toBe(200)
  })

  it('does the same for a bill with a bill payment', async () => {
    const bill = await posted('bill')
    const payment = await posted('payment', { appliesTo: bill.id })
    expect((await voidReq(bill)).status).toBe(409)
    expect((await voidReq(payment)).status).toBe(200)
    expect((await voidReq(bill)).status).toBe(200)
  })

  it('frees the allocation when a receipt is voided, and refuses a receipt for a voided invoice', async () => {
    const inv = await posted('invoice')
    const first = await posted('receipt', { appliesTo: inv.id })
    const second = await draft('receipt', { appliesTo: inv.id })
    const approved = (await approver.as.post(`${main.docs}/${second.id}/approve`, { version: 1 })).json.document
    expect((await staff.as.post(`${main.docs}/${second.id}/post`, { version: approved.version })).status).toBe(409)
    expect((await voidReq(first)).status).toBe(200)
    expect((await staff.as.post(`${main.docs}/${second.id}/post`, { version: approved.version })).status).toBe(200)
    const list = (await staff.as.get(`${main.docs}?kind=invoice&limit=500`)).json.documents
    expect(list.find((x: { id: string }) => x.id === inv.id)).toMatchObject({ settledMinor: '1000' })

    const gone = await posted('invoice')
    const late = await draft('receipt', { appliesTo: gone.id })
    const lateOk = (await approver.as.post(`${main.docs}/${late.id}/approve`, { version: 1 })).json.document
    // Void the settlement-free invoice, then try to settle it.
    expect((await voidReq(gone)).status).toBe(200)
    const res = await staff.as.post(`${main.docs}/${late.id}/post`, { version: lateOk.version })
    expect(res.status).toBe(409)
    expect(res.json.error).toMatch(/voided/)
  })

  it('refuses to approve or post a voided document', async () => {
    const d = await draft('bill')
    const voided = (await voidReq(d)).json.document
    expect((await approver.as.post(`${main.docs}/${d.id}/approve`, { version: voided.version })).status).toBe(409)
    expect((await staff.as.post(`${main.docs}/${d.id}/post`, { version: voided.version })).status).toBe(409)
  })

  it('replays the same void request, and refuses another request or a stale version with 409', async () => {
    const p = await posted('invoice')
    const requestId = randomUUID()
    const first = await voidReq(p, { requestId })
    const before = await journalCount()
    const replay = await voidReq(p, { requestId })
    expect(replay.status).toBe(200)
    expect(replay.json.document).toEqual(first.json.document)
    expect(await journalCount()).toBe(before)
    expect((await voidReq(p, { requestId: randomUUID() })).status).toBe(409)
    expect((await voidReq(p, { requestId, reason: 'Other reason' })).status).toBe(409)
    const d = await draft('invoice')
    expect((await voidReq({ id: d.id, version: 7 })).status).toBe(409)
  })

  it('records the number, journals and IP in audits', async () => {
    const p = await posted('invoice', { entryOn: '2026-01-12' })
    const done = (await voidReq(p, { reason: 'Audit check' })).json.document
    const rows = await auditFor(h, p.id)
    expect(rows.map((r) => r.action)).toEqual(['document.created', 'document.posted', 'document.voided'])
    expect(rows[0]!.changes).toMatchObject({ accountId: [null, customer], entryOn: [null, '2026-01-12'], dealId: [null, null], appliesTo: [null, null] })
    expect(rows[1]!.changes).toMatchObject({ number: [null, p.number], journalId: [null, p.journalId], kind: 'invoice', totalMinor: '1000', status: ['draft', 'posted'] })
    expect(rows[2]!.changes).toMatchObject({
      status: ['posted', 'voided'], number: p.number, journalId: p.journalId, voidJournalId: done.voidJournalId, kind: 'invoice', totalMinor: '1000', voidOn: '2026-01-20', reason: 'Audit check',
    })
    const { rows: ips } = await h.db.query<{ ip: string | null }>("SELECT ip FROM audit_log WHERE target_id = $1 AND action LIKE 'document.%'", [p.id])
    expect(ips).toHaveLength(3)
    expect(ips.every((r) => r.ip)).toBe(true)
    const bill = await draft('bill')
    const approved = (await approver.as.post(`${main.docs}/${bill.id}/approve`, { version: 1 })).json.document
    expect((await auditFor(h, bill.id)).at(-1)!.changes).toMatchObject({ kind: 'bill', totalMinor: '1000', accountId: supplier, status: ['awaiting_approval', 'approved'] })
    expect(approved.status).toBe('approved')
  })
})

describe('archived accounts', () => {
  it('refuses a new draft but lets approve, post and void go on for an existing document', async () => {
    const vendor = (await h.db.query<{ id: string }>("INSERT INTO accounts (name, owner_id, is_supplier) VALUES ('Synthetic archived supplier', $1, true) RETURNING id", [staff.userId])).rows[0]!.id
    const buyer = (await h.db.query<{ id: string }>("INSERT INTO accounts (name, owner_id, is_customer) VALUES ('Synthetic archived customer', $1, true) RETURNING id", [staff.userId])).rows[0]!.id
    const bill = await draft('bill', { accountId: vendor })
    const invoiceDraft = await draft('invoice', { accountId: buyer })
    await h.db.query('UPDATE accounts SET archived_at = now(), archived_by = $2 WHERE id = ANY($1::uuid[])', [[vendor, buyer], staff.userId])
    expect((await staff.as.post(main.docs, body('bill', { accountId: vendor }))).status).toBe(400)
    const approved = await approver.as.post(`${main.docs}/${bill.id}/approve`, { version: 1 })
    expect(approved.status).toBe(200)
    const postedBill = await staff.as.post(`${main.docs}/${bill.id}/post`, { version: approved.json.document.version })
    expect(postedBill.status).toBe(200)
    expect((await voidReq(postedBill.json.document)).status).toBe(200)
    expect((await voidReq(invoiceDraft, {}, staff)).status).toBe(200)
  })
})

describe('listing', () => {
  it('pages, filters, orders and bounds the list, and leaves the items out', async () => {
    const e = await setupEntity('Synthetic paging entity')
    const ids: string[] = []
    for (const [i, kind] of (['invoice', 'invoice', 'bill', 'expense', 'invoice'] as const).entries()) {
      ids.push((await draft(kind, { entryOn: `2026-01-1${i}` }, e)).id)
    }
    const all = (await staff.as.get(`${e.docs}?limit=500`)).json
    expect(all.total).toBe(5)
    expect(all.documents.map((d: { entryOn: string }) => d.entryOn)).toEqual(['2026-01-14', '2026-01-13', '2026-01-12', '2026-01-11', '2026-01-10'])
    expect(all.documents[0]).not.toHaveProperty('payload')
    expect(all.documents[0]).toMatchObject({ memo: 'Synthetic invoice', status: 'draft', isSample: true, accountName: 'Synthetic void customer', dealName: null, voidedAt: null, settledMinor: null })
    const p1 = (await staff.as.get(`${e.docs}?limit=2&offset=0`)).json
    const p2 = (await staff.as.get(`${e.docs}?limit=2&offset=2`)).json
    const p3 = (await staff.as.get(`${e.docs}?limit=2&offset=4`)).json
    expect([p1, p2, p3].map((p) => p.documents.length)).toEqual([2, 2, 1])
    expect([p1, p2, p3].every((p) => p.total === 5)).toBe(true)
    expect(new Set([...p1.documents, ...p2.documents, ...p3.documents].map((d: { id: string }) => d.id)).size).toBe(5)
    expect((await staff.as.get(`${e.docs}?kind=invoice`)).json.total).toBe(3)
    expect((await staff.as.get(`${e.docs}?kind=bill&status=awaiting_approval`)).json.total).toBe(1)
    expect((await staff.as.get(`${e.docs}?status=posted`)).json.total).toBe(0)
    expect((await staff.as.get(`${e.docs}?account=${supplier}`)).json.total).toBe(2)
    for (const bad of ['limit=0', 'limit=501', 'offset=-1', 'offset=100001', 'kind=other', 'status=open', 'account=nope']) {
      expect((await staff.as.get(`${e.docs}?${bad}`)).status).toBe(400)
    }
    expect((await staff.as.get(`${e.docs}?limit=500&offset=100000`)).json.documents).toEqual([])
    const voided = (await voidReq({ id: ids[0]!, version: 1 }, {}, staff, e)).json.document
    expect(voided.status).toBe('voided')
    expect((await staff.as.get(`${e.docs}?status=voided`)).json.total).toBe(1)
    expect((await leader.as.get(e.docs)).status).toBe(200)
  })

  it('returns the full document with its items and names, and 404 for an unknown entity or document', async () => {
    const deal = (await h.db.query<{ id: string }>(
      "INSERT INTO deals (account_id, name, owner_id, stage_id) SELECT $1, 'Synthetic void deal', $2, id FROM deal_stages WHERE kind = 'open' ORDER BY position LIMIT 1 RETURNING id", [customer, staff.userId])).rows[0]!.id
    const d = await draft('invoice', { dealId: deal })
    const read = (await staff.as.get(`${main.docs}/${d.id}`)).json.document
    expect(read.payload.items).toEqual([{ description: 'Fixture item', netMinor: '1000' }])
    expect(read).toMatchObject({ accountName: 'Synthetic void customer', dealName: 'Synthetic void deal', status: 'draft', isSample: true })
    const ghost = `/accounting/entities/${randomUUID()}/documents`
    expect((await staff.as.get(ghost)).status).toBe(404)
    expect((await staff.as.get(`${ghost}/${d.id}`)).status).toBe(404)
    expect((await staff.as.get(`${main.docs}/${randomUUID()}`)).status).toBe(404)
  })

  it('gives a null name for an account outside the actor scope', async () => {
    const rep = await person(h, ['sales_rep'])
    const actor = actorFor(rep, ['sales_rep'], { accountingRead: true })
    const page = await listDocuments(h.db, actor, main.id, { limit: 5, offset: 0 })
    expect(page.documents.length).toBeGreaterThan(0)
    expect(page.documents.every((d) => d.accountName === null && d.dealName === null)).toBe(true)
  })

  it('filters to open invoices and bills across more than one page', async () => {
    const e = await setupEntity('Synthetic open filter entity')
    const open = await posted('invoice', {}, e)
    const part = await posted('invoice', {}, e)
    const full = await posted('invoice', {}, e)
    const gone = await posted('invoice', {}, e)
    await draft('invoice', {}, e)
    const bill = await posted('bill', {}, e)
    await posted('receipt', { appliesTo: part.id, items: [{ description: 'Part', netMinor: '400' }] }, e)
    await posted('receipt', { appliesTo: full.id }, e)
    expect((await voidReq(gone, {}, approver, e)).status).toBe(200)
    const res = await staff.as.get(`${e.docs}?open=true&limit=500`)
    expect(res.status).toBe(200)
    expect(res.json.documents.map((d: { id: string }) => d.id).sort()).toEqual([open.id, part.id, bill.id].sort())
    expect(res.json.total).toBe(3)
    const paged = await staff.as.get(`${e.docs}?open=true&limit=1&offset=2`)
    expect(paged.json.documents).toHaveLength(1)
    expect(paged.json.total).toBe(3)
    expect((await staff.as.get(`${e.docs}?open=true&kind=bill`)).json.total).toBe(1)
    expect((await staff.as.get(`${e.docs}?open=maybe`)).status).toBe(400)
  })

  it('reports isSample from the entity', async () => {
    const e = await setupEntity('Synthetic real-looking entity')
    const d = await draft('invoice', {}, e)
    await h.db.query('UPDATE legal_entities SET is_sample = false WHERE id = $1', [e.id])
    expect((await staff.as.get(e.docs)).json.documents[0].isSample).toBe(false)
    expect((await staff.as.get(`${e.docs}/${d.id}`)).json.document.isSample).toBe(false)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  function held<T>(fn: (t: Queryable) => Promise<T>) {
    let release!: () => void
    let ready!: (v: T) => void
    const gate = new Promise<void>((r) => { release = r })
    const done = new Promise<T>((r) => { ready = r })
    const tx = h.db.tx(async (t) => {
      const result = await fn(t)
      ready(result)
      await gate
      return result
    })
    return { done, release, tx }
  }
  const pause = () => new Promise((r) => setTimeout(r, 200))
  const rounding = { roundingScope: 'line' as const, roundingMode: 'half_up' as const }
  const ITERATIONS = 15

  it('a document created together with a new mapping on the same kind and date uses it or is refused, never misses it', async () => {
    for (let i = 0; i < ITERATIONS; i++) {
      const e = await setupEntity(`Synthetic mapping race ${i}`)
      const old = (await staff.as.get(`${e.cfg}/posting-mappings`)).json.rows.find((m: { kind: string }) => m.kind === 'expense')
      const [doc, mapping] = await Promise.all([
        staff.as.post(e.docs, body('expense', { entryOn: '2026-01-20' })),
        approver.as.post(`${e.cfg}/posting-mappings`, { kind: 'expense', startsOn: '2026-01-15', debitAccountId: e.acct.expense, creditAccountId: e.acct.payable, taxAccountId: null, taxSide: null }),
      ])
      expect(doc.status).toBe(201)
      expect([201, 409]).toContain(mapping.status)
      expect(doc.json.document.mappingId).toBe(mapping.status === 201 ? mapping.json.row.id : old.id)
    }
  })

  it('a document created together with a new tax rate on the same code and date uses it or is refused, never misses it', async () => {
    const e = await setupEntity('Synthetic rate race')
    for (let i = 0; i < ITERATIONS; i++) {
      const code = `RACE-${i}`
      const first = await approver.as.post(`${e.cfg}/tax-rates`, { code, startsOn: '2026-01-01', basisPoints: 1000, ...rounding })
      expect(first.status).toBe(201)
      const [doc, rate] = await Promise.all([
        staff.as.post(e.docs, body('invoice', { entryOn: '2026-01-20', taxCode: code })),
        approver.as.post(`${e.cfg}/tax-rates`, { code, startsOn: '2026-01-15', basisPoints: 2000, ...rounding }),
      ])
      expect(doc.status).toBe(201)
      expect([201, 409]).toContain(rate.status)
      expect(doc.json.document.taxRateId).toBe(rate.status === 201 ? rate.json.row.id : first.json.row.id)
      expect(doc.json.document.taxMinor).toBe(rate.status === 201 ? '200' : '100')
    }
  })

  it('a rate edit racing a document that uses the code never deadlocks', async () => {
    const e = await setupEntity('Synthetic rate edit race')
    for (let i = 0; i < ITERATIONS; i++) {
      const code = `EDIT-${i}`
      const rate = (await approver.as.post(`${e.cfg}/tax-rates`, { code, startsOn: '2026-01-01', basisPoints: 1000, ...rounding })).json.row
      const [doc, edit] = await Promise.all([
        staff.as.post(e.docs, body('invoice', { entryOn: '2026-01-20', taxCode: code })),
        approver.as.put(`${e.cfg}/tax-rates/${rate.id}`, { code, startsOn: '2026-01-01', basisPoints: 2000, ...rounding, version: 1 }),
      ])
      expect(doc.status).toBe(201)
      expect([200, 409]).toContain(edit.status)
      expect(doc.json.document.taxMinor).toBe(edit.status === 200 ? '200' : '100')
    }
  })

  it('a receipt post waits for a void of its invoice and is then refused', async () => {
    const inv = await posted('invoice')
    const receipt = await draft('receipt', { appliesTo: inv.id })
    const ready = (await approver.as.post(`${main.docs}/${receipt.id}/approve`, { version: 1 })).json.document
    const voidActor = actorFor(approver, ['finance_approver'])
    const voiding = held((t) => voidDocument(t, voidActor, main.id, inv.id, { requestId: randomUUID(), version: inv.version, voidOn: '2026-01-20', reason: 'Race' }, '9999-12-31'))
    await voiding.done
    const post = staff.as.post(`${main.docs}/${receipt.id}/post`, { version: ready.version })
    await pause()
    voiding.release()
    await voiding.tx
    expect((await post).status).toBe(409)
    expect((await staff.as.get(`${main.docs}/${inv.id}`)).json.document.status).toBe('voided')
  })

  it('a void of an invoice waits for a receipt post and is then refused', async () => {
    const inv = await posted('invoice')
    const receipt = await draft('receipt', { appliesTo: inv.id })
    const ready = (await approver.as.post(`${main.docs}/${receipt.id}/approve`, { version: 1 })).json.document
    const staffActor = actorFor(staff, ['finance_staff'])
    const posting = held((t) => postDocument(t, staffActor, main.id, receipt.id, ready.version))
    await posting.done
    const voiding = voidReq(inv)
    await pause()
    posting.release()
    await posting.tx
    const res = await voiding
    expect(res.status).toBe(409)
    expect(res.json.error).toBe('Void the receipt or bill payment first.')
  })

  it('two concurrent voids: one wins, an identical retry replays and a different request gets 409', async () => {
    const same = await posted('invoice')
    const requestId = randomUUID()
    const before = await journalCount()
    const twin = await Promise.all([voidReq(same, { requestId }), voidReq(same, { requestId })])
    expect(twin.map((r) => r.status)).toEqual([200, 200])
    expect(twin[0]!.json.document).toEqual(twin[1]!.json.document)
    expect(await journalCount()).toBe(before + 1)

    const other = await posted('invoice')
    const rival = await Promise.all([voidReq(other), voidReq(other)])
    expect(rival.map((r) => r.status).sort()).toEqual([200, 409])
  })

  it('numbers stay unique when posts and voids run together', async () => {
    const docs = await Promise.all([1, 2, 3].map(() => draft('invoice')))
    const results = await Promise.all(docs.map((d) => staff.as.post(`${main.docs}/${d.id}/post`, { version: d.version })))
    const numbers = results.map((r) => Number(r.json.document.number)).sort((a, b) => a - b)
    expect(numbers[2]! - numbers[0]!).toBe(2)
  })
})
