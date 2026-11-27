import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities, type Role } from '../../shared/access.ts'
import type { Queryable } from '../db.ts'
import { errorHandler, loadSession } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { auditFor, client, onPostgres, person, startHarness, type Client, type Harness, type Person } from '../test/harness.ts'
import { createMapping, createTaxRate } from './config.ts'
import { documentsRouter } from './documents-routes.ts'
import { createDocument, type DocumentInput } from './documents.ts'
import { buildJournal } from './posting.ts'

// The documents API is not mounted in app.ts until build plan 3.3, so these tests mount it on their own server.
let h: Harness
let server: Server
let staff: Person
let approver: Person
let staffDocs: Client
let approverDocs: Client
let entity: string
let cfg: string
let docs: string
const acct: Record<'receivable' | 'income' | 'tax' | 'cash' | 'expense' | 'payable', string> = {} as never
let customer: string
let supplier: string
let otherCustomer: string
let deal: string
let otherDeal: string

const actorFor = (p: Person, roles: Role[], extra: Partial<Actor['caps']> = {}): Actor => ({
  userId: p.userId, email: p.email, name: 'Synthetic', roles, employeeId: p.employeeId, hasReports: false,
  caps: { ...capabilities(roles, false), ...extra },
})

beforeAll(async () => {
  h = await startHarness()
  staff = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  const app = express()
  app.use(express.json(), loadSession(h.db, h.config), documentsRouter(h.db), errorHandler(() => {}))
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  const endpoint = { ...h, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
  staffDocs = client(endpoint)
  staffDocs.cookie = staff.as.cookie
  approverDocs = client(endpoint)
  approverDocs.cookie = approver.as.cookie

  const { rows: [e] } = await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic documents entity') RETURNING id")
  entity = e!.id
  cfg = `/accounting/entities/${entity}`
  docs = `/entities/${entity}/documents`
  await h.db.query("INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-01-01', '2026-01-31'), ($1, '2026-02-01', '2026-02-28')", [entity])
  for (const key of Object.keys({ receivable: 1, income: 1, tax: 1, cash: 1, expense: 1, payable: 1 }) as (keyof typeof acct)[]) {
    const { rows: [a] } = await h.db.query<{ id: string }>('INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, $2, $3) RETURNING id', [entity, key.toUpperCase(), `Fixture ${key}`])
    acct[key] = a!.id
  }
  const account = async (name: string, isCustomer: boolean, isSupplier: boolean) => (await h.db.query<{ id: string }>(
    'INSERT INTO accounts (name, owner_id, is_customer, is_supplier) VALUES ($1, $2, $3, $4) RETURNING id', [name, staff.userId, isCustomer, isSupplier])).rows[0]!.id
  customer = await account('Synthetic customer', true, false)
  supplier = await account('Synthetic supplier', false, true)
  otherCustomer = await account('Synthetic other customer', true, false)
  const makeDeal = async (accountId: string) => (await h.db.query<{ id: string }>(
    "INSERT INTO deals (account_id, name, owner_id, stage_id) SELECT $1, 'Synthetic deal', $2, id FROM deal_stages WHERE kind = 'open' ORDER BY position LIMIT 1 RETURNING id",
    [accountId, staff.userId])).rows[0]!.id
  deal = await makeDeal(customer)
  otherDeal = await makeDeal(otherCustomer)

  const mappings = [
    { kind: 'invoice', startsOn: '2026-01-05', debitAccountId: acct.receivable, creditAccountId: acct.income, taxAccountId: acct.tax, taxSide: 'credit' },
    { kind: 'receipt', startsOn: '2026-01-01', debitAccountId: acct.cash, creditAccountId: acct.receivable, taxAccountId: null, taxSide: null },
    { kind: 'bill', startsOn: '2026-01-01', debitAccountId: acct.expense, creditAccountId: acct.payable, taxAccountId: acct.tax, taxSide: 'debit' },
    { kind: 'payment', startsOn: '2026-01-01', debitAccountId: acct.payable, creditAccountId: acct.cash, taxAccountId: null, taxSide: null },
  ]
  for (const m of mappings) expect((await approver.as.post(`${cfg}/posting-mappings`, m)).status).toBe(201)
})

afterAll(async () => {
  await new Promise((r) => server?.close(r))
  await h?.close()
})

function invoice(extra: Partial<DocumentInput> = {}): DocumentInput {
  return {
    requestId: randomUUID(), kind: 'invoice', accountId: customer, entryOn: '2026-01-10', memo: 'Synthetic invoice',
    items: [{ description: 'Fixture item', netMinor: '1000' }], ...extra,
  }
}

async function counts() {
  const { rows: [row] } = await h.db.query(
    `SELECT (SELECT count(*)::int FROM accounting_documents) AS documents,
            (SELECT count(*)::int FROM accounting_document_counters) AS counters,
            (SELECT coalesce(sum(last_number), 0)::int FROM accounting_document_counters) AS numbers,
            (SELECT count(*)::int FROM audit_log WHERE action LIKE 'document.%') AS audits`)
  return row
}

describe('document input', () => {
  it('refuses journal lines and tax amounts from the client with 400 and writes nothing', async () => {
    const before = await counts()
    const lines = [{ accountId: acct.receivable, debitMinor: '1000', creditMinor: '0' }, { accountId: acct.income, debitMinor: '0', creditMinor: '1000' }]
    for (const body of [
      { ...invoice(), lines },
      { ...invoice(), taxMinor: '120' },
      { ...invoice(), items: [{ description: 'Fixture', netMinor: '1000', taxMinor: '120' }] },
      { ...invoice(), items: [{ description: 'Fixture', netMinor: '1000', tax: { label: 'X', effectiveOn: '2026-01-01', ratePercent: '12', amountMinor: '120' } }] },
      { ...invoice(), items: [{ description: 'Fixture', netMinor: '0' }] },
    ]) {
      expect((await staffDocs.post(docs, body)).status).toBe(400)
    }
    expect(await counts()).toEqual(before)
  })

  it('refuses a document with no mapping in effect before writing a row, number or audit', async () => {
    const before = await counts()
    const expense = await staffDocs.post(docs, { ...invoice(), kind: 'expense', accountId: supplier })
    expect(expense.status).toBe(409)
    expect(expense.json.error).toMatch(/No posting mapping/)
    // The invoice mapping starts on 2026-01-05, so a document dated the day before has none.
    expect((await staffDocs.post(docs, invoice({ entryOn: '2026-01-04' }))).status).toBe(409)
    expect(await counts()).toEqual(before)
  })

  it('refuses an unknown tax code and a rate with no rounding set, writing nothing', async () => {
    expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-NOROUND', startsOn: '2026-01-01', basisPoints: 1000 })).status).toBe(201)
    const before = await counts()
    const unrounded = await staffDocs.post(docs, invoice({ taxCode: 'SYN-NOROUND' }))
    expect(unrounded.status).toBe(409)
    expect(unrounded.json.error).toMatch(/no rounding/)
    expect((await staffDocs.post(docs, invoice({ taxCode: 'SYN-MISSING' }))).status).toBe(409)
    expect(await counts()).toEqual(before)
  })
})

describe('tax and posting', () => {
  let rateJan1: string
  let doc: { id: string; version: number }

  it('uses the rate in effect on the document date and ignores one starting the next day', async () => {
    rateJan1 = (await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn: '2026-01-01', basisPoints: 1000, roundingScope: 'line', roundingMode: 'half_up' })).json.row.id
    expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn: '2026-01-11', basisPoints: 2000, roundingScope: 'line', roundingMode: 'half_up' })).status).toBe(201)
    // Per line at 10%: 100.5 rounds to 101 and 0.5 rounds to 1, so 102. Per document it would be 101.
    const res = await staffDocs.post(docs, invoice({ taxCode: 'SYN-VAT', dealId: deal, items: [{ description: 'A', netMinor: '1005' }, { description: 'B', netMinor: '5' }] }))
    expect(res.status).toBe(201)
    expect(res.json.document).toMatchObject({ netMinor: '1010', taxMinor: '102', totalMinor: '1112', taxRateId: rateJan1, number: null, journalId: null })
    doc = res.json.document
  })

  it('posts the journal that buildJournal gives, once, and a retry returns the same number', async () => {
    const before = (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM journal_entries')).rows[0]
    const posted = await staffDocs.post(`${docs}/${doc.id}/post`, { version: doc.version })
    expect(posted.status).toBe(200)
    const number = posted.json.document.number
    expect(number).toMatch(/^\d+$/)
    const journal = (await staff.as.get(`${cfg}/journals/${posted.json.document.journalId}`)).json.journal
    const mapping = { debitAccountId: acct.receivable, creditAccountId: acct.income, taxAccountId: acct.tax, taxSide: 'credit' as const }
    expect(journal.lines).toEqual(buildJournal(mapping, 1010n, 102n))
    expect(journal.entryOn).toBe('2026-01-10')
    const retry = await staffDocs.post(`${docs}/${doc.id}/post`, { version: doc.version })
    expect(retry.json.document).toEqual(posted.json.document)
    expect((await h.db.query('SELECT count(*)::int AS n FROM journal_entries')).rows[0]).toEqual({ n: before!.n + 1 })
    expect((await auditFor(h, doc.id)).map((a) => a.action)).toEqual(['document.created', 'document.posted'])
    const next = (await staffDocs.post(docs, invoice())).json.document
    expect((await staffDocs.post(`${docs}/${next.id}/post`, { version: 1 })).json.document.number).toBe(String(Number(number) + 1))
  })

  it('never edits a pinned rate or mapping, and a new dated row must start after every pinned document', async () => {
    const rate = await approver.as.put(`${cfg}/tax-rates/${rateJan1}`, { code: 'SYN-VAT', startsOn: '2026-01-01', basisPoints: 1200, roundingScope: 'line', roundingMode: 'half_up', version: 1 })
    expect(rate.status).toBe(409)
    expect(rate.json.error).toMatch(/new row/)
    for (const startsOn of ['2026-01-09', '2026-01-10']) {
      const res = await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn, basisPoints: 1, roundingScope: 'line', roundingMode: 'half_up' })
      expect(res.status).toBe(409)
      expect(res.json.error).toMatch(/after 2026-01-10/)
    }
    expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn: '2026-01-12', basisPoints: 1, roundingScope: 'document', roundingMode: 'half_even' })).status).toBe(201)

    const mappingId = (await h.db.query<{ mapping_id: string }>('SELECT mapping_id FROM accounting_documents WHERE id = $1', [doc.id])).rows[0]!.mapping_id
    const used = { kind: 'invoice', startsOn: '2026-01-05', debitAccountId: acct.receivable, creditAccountId: acct.income, taxAccountId: acct.tax, taxSide: 'credit' }
    const edit = await approver.as.put(`${cfg}/posting-mappings/${mappingId}`, { ...used, creditAccountId: acct.cash, version: 1 })
    expect(edit.status).toBe(409)
    expect(edit.json.error).toMatch(/add a new dated row/i)
    expect((await approver.as.post(`${cfg}/posting-mappings`, { ...used, startsOn: '2026-01-10' })).status).toBe(409)
    expect((await approver.as.post(`${cfg}/posting-mappings`, { ...used, startsOn: '2026-01-11' })).status).toBe(201)
  })

  it('refuses a direct database change of the mapping a document pinned', async () => {
    const draft = (await staffDocs.post(docs, invoice())).json.document
    const { rows: [other] } = await h.db.query<{ id: string }>(
      "SELECT id FROM accounting_posting_mappings WHERE entity_id = $1 AND kind = 'invoice' AND id <> $2 LIMIT 1", [entity, draft.mappingId])
    expect(other).toBeDefined()
    await expect(h.db.query('UPDATE accounting_documents SET mapping_id = $2, version = version + 1 WHERE id = $1', [draft.id, other!.id]))
      .rejects.toThrow(/prohibited/)
    expect((await h.db.query('SELECT mapping_id FROM accounting_documents WHERE id = $1', [draft.id])).rows).toEqual([{ mapping_id: draft.mappingId }])
  })
})

describe('mapping config', () => {
  it('lets only the finance approver edit, audits before and after values and refuses a stale save', async () => {
    const body = { kind: 'bill', startsOn: '2027-01-01', debitAccountId: acct.expense, creditAccountId: acct.payable, taxAccountId: null, taxSide: null }
    expect((await staff.as.get(`${cfg}/posting-mappings`)).status).toBe(200)
    expect((await staff.as.post(`${cfg}/posting-mappings`, body)).status).toBe(403)
    expect((await staff.as.put(`${cfg}/posting-mappings/${randomUUID()}`, { ...body, version: 1 })).status).toBe(403)
    expect((await approver.as.post(`${cfg}/posting-mappings`, { ...body, taxSide: 'debit' })).status).toBe(400)
    expect((await approver.as.post(`${cfg}/posting-mappings`, { ...body, creditAccountId: acct.expense })).status).toBe(400)
    expect((await approver.as.post(`${cfg}/posting-mappings`, { ...body, extra: 1 })).status).toBe(400)

    const created = await approver.as.post(`${cfg}/posting-mappings`, body)
    expect(created.status).toBe(201)
    const id = created.json.row.id
    expect(created.json.row).toMatchObject({ ...body, version: 1, inUse: false })
    const updated = await approver.as.put(`${cfg}/posting-mappings/${id}`, { ...body, startsOn: '2027-02-01', taxAccountId: acct.tax, taxSide: 'debit', version: 1 })
    expect(updated.status).toBe(200)
    const stale = await approver.as.put(`${cfg}/posting-mappings/${id}`, { ...body, version: 1 })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ startsOn: '2027-02-01', version: 2 })
    expect(await auditFor(h, id)).toMatchObject([
      { action: 'accounting.mapping_created', actor_id: approver.userId, changes: { kind: [null, 'bill'], startsOn: [null, '2027-01-01'], taxAccountId: [null, null] } },
      { action: 'accounting.mapping_updated', changes: { startsOn: ['2027-01-01', '2027-02-01'], taxAccountId: [null, acct.tax], taxSide: [null, 'debit'] } },
    ])
  })

  it('audits rounding before and after values and needs both rounding fields or neither', async () => {
    expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-HALF', startsOn: '2026-01-01', basisPoints: 1000, roundingScope: 'line' })).status).toBe(400)
    const rate = (await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-HALF', startsOn: '2026-01-01', basisPoints: 1000 })).json.row
    expect(rate).toMatchObject({ roundingScope: null, roundingMode: null })
    const set = await approver.as.put(`${cfg}/tax-rates/${rate.id}`, { code: 'SYN-HALF', startsOn: '2026-01-01', basisPoints: 1000, roundingScope: 'document', roundingMode: 'half_even', version: 1 })
    expect(set.status).toBe(200)
    expect((await auditFor(h, rate.id)).at(-1)).toMatchObject({ changes: { roundingScope: [null, 'document'], roundingMode: [null, 'half_even'] } })
  })
})

describe('customers, suppliers and deals through CRM functions', () => {
  it('answers 404 for a deal of another account or an unknown account, and 400 for the wrong side', async () => {
    const before = await counts()
    expect((await staffDocs.post(docs, invoice({ dealId: otherDeal }))).status).toBe(404)
    expect((await staffDocs.post(docs, invoice({ accountId: randomUUID() }))).status).toBe(404)
    const wrongSide = await staffDocs.post(docs, invoice({ accountId: supplier }))
    expect(wrongSide.status).toBe(400)
    expect(wrongSide.json.fields.accountId).toMatch(/customer/)
    expect((await staffDocs.post(docs, { ...invoice(), kind: 'bill', accountId: customer })).status).toBe(400)
    await h.db.query('UPDATE accounts SET archived_at = now(), archived_by = $2 WHERE id = $1', [otherCustomer, staff.userId])
    expect((await staffDocs.post(docs, invoice({ accountId: otherCustomer }))).status).toBe(400)
    expect(await counts()).toEqual(before)
  })

  it('answers 404 for an account outside the actor scope', async () => {
    const rep = await person(h, ['sales_rep'])
    const actor = actorFor(rep, ['sales_rep'], { journalPost: true })
    await expect(h.db.tx((t) => createDocument(t, actor, entity, invoice()))).rejects.toMatchObject({ status: 404 })
  })
})

describe('approval and settlements', () => {
  it('approves bills independently, posts once and refuses an excessive settlement', async () => {
    const body = { requestId: randomUUID(), kind: 'bill', accountId: supplier, entryOn: '2026-01-10', memo: 'Synthetic bill', items: [{ description: 'Fixture', netMinor: '100' }] }
    const created = await staffDocs.post(docs, body)
    expect(created.status).toBe(201)
    const id = created.json.document.id
    expect((await staffDocs.post(docs, body)).json.document.id).toBe(id)
    expect((await staffDocs.post(docs, { ...body, memo: 'Changed' })).status).toBe(409)
    expect((await staffDocs.post(`${docs}/${id}/post`, { version: 1 })).status).toBe(409)
    expect((await approverDocs.post(`${docs}/${id}/approve`, { version: 1 })).status).toBe(200)
    const posted = await staffDocs.post(`${docs}/${id}/post`, { version: 2 })
    expect(posted.json.document.number).toBe('1')
    for (const expected of [200, 409]) {
      const payment = await staffDocs.post(docs, { ...body, requestId: randomUUID(), kind: 'payment', appliesTo: id })
      expect(payment.status).toBe(201)
      const url = `${docs}/${payment.json.document.id}`
      expect((await approverDocs.post(`${url}/approve`, { version: 1 })).status).toBe(200)
      expect((await staffDocs.post(`${url}/post`, { version: 2 })).status).toBe(expected)
    }
    expect((await staffDocs.post(docs, { ...body, requestId: randomUUID(), kind: 'payment', appliesTo: id, taxCode: 'SYN-VAT' })).status).toBe(400)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  /** Runs fn in a transaction and keeps it open until release() is called. */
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

  it('a rate added while a document holds the tax lock sees that document and is refused', async () => {
    const staffActor = actorFor(staff, ['finance_staff'])
    expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'RACE-T', startsOn: '2026-01-01', basisPoints: 1000, ...rounding })).status).toBe(201)
    const doc = held(async (t) => createDocument(t, staffActor, entity, invoice({ taxCode: 'RACE-T', entryOn: '2026-01-20' })))
    await doc.done
    const rate = approver.as.post(`${cfg}/tax-rates`, { code: 'RACE-T', startsOn: '2026-01-15', basisPoints: 2000, ...rounding })
    await pause()
    doc.release()
    await doc.tx
    const res = await rate
    expect(res.status).toBe(409)
    expect(res.json.error).toMatch(/after 2026-01-20/)
  })

  it('a document created while a new rate holds the tax lock uses that rate', async () => {
    const approverActor = actorFor(approver, ['finance_approver'])
    expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'RACE-U', startsOn: '2026-01-01', basisPoints: 1000, ...rounding })).status).toBe(201)
    const rate = held(async (t) => createTaxRate(t, approverActor, entity, { code: 'RACE-U', startsOn: '2026-01-15', basisPoints: 2000, ...rounding }))
    const added = await rate.done
    const doc = staffDocs.post(docs, invoice({ taxCode: 'RACE-U', entryOn: '2026-01-20' }))
    await pause()
    rate.release()
    await rate.tx
    const res = await doc
    expect(res.status).toBe(201)
    expect(res.json.document).toMatchObject({ taxRateId: added.id, taxMinor: '200' })
  })

  it('a mapping added while a document holds the mapping lock sees that document and is refused', async () => {
    const staffActor = actorFor(staff, ['finance_staff'])
    const expense = { kind: 'expense', startsOn: '2026-01-01', debitAccountId: acct.expense, creditAccountId: acct.cash, taxAccountId: null, taxSide: null }
    expect((await approver.as.post(`${cfg}/posting-mappings`, expense)).status).toBe(201)
    const doc = held(async (t) => createDocument(t, staffActor, entity, { ...invoice({ entryOn: '2026-01-20' }), kind: 'expense', accountId: supplier }))
    await doc.done
    const mapping = approver.as.post(`${cfg}/posting-mappings`, { ...expense, startsOn: '2026-01-15' })
    await pause()
    doc.release()
    await doc.tx
    const res = await mapping
    expect(res.status).toBe(409)
    expect(res.json.error).toMatch(/after 2026-01-20/)
  })

  it('a document created while a new mapping holds the mapping lock uses that mapping', async () => {
    const approverActor = actorFor(approver, ['finance_approver'])
    const mapping = held(async (t) => createMapping(t, approverActor, entity, {
      kind: 'expense', startsOn: '2026-01-25', debitAccountId: acct.expense, creditAccountId: acct.payable, taxAccountId: null, taxSide: null,
    }))
    const added = await mapping.done
    const doc = staffDocs.post(docs, { ...invoice({ entryOn: '2026-01-26' }), kind: 'expense', accountId: supplier })
    await pause()
    mapping.release()
    await mapping.tx
    const res = await doc
    expect(res.status).toBe(201)
    expect(res.json.document.mappingId).toBe(added.id)
  })

  it('numbers two concurrent invoice posts N and N+1', async () => {
    const a = (await staffDocs.post(docs, invoice({ entryOn: '2026-02-02' }))).json.document
    const b = (await staffDocs.post(docs, invoice({ entryOn: '2026-02-02' }))).json.document
    const results = await Promise.all([a, b].map((d) => staffDocs.post(`${docs}/${d.id}/post`, { version: 1 })))
    expect(results.map((r) => r.status)).toEqual([200, 200])
    const numbers = results.map((r) => Number(r.json.document.number)).sort((x, y) => x - y)
    expect(numbers[1]).toBe(numbers[0]! + 1)
  })
})
