import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities } from '../../shared/access.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { nextPeriod, postJournal } from './ledger.ts'

let h: Harness
let staff: Person
let approver: Person
let entity: string
let path: string

beforeAll(async () => {
  h = await startHarness()
  staff = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  const { rows: [row] } = await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic config entity') RETURNING id")
  entity = row!.id
  path = `/accounting/entities/${entity}`
})

afterAll(async () => h?.close())

async function postJournalOn(debitAccount: string, creditAccount: string, entryOn: string) {
  const res = await staff.as.post(`${path}/journals`, {
    requestId: randomUUID(), entryOn, memo: 'Synthetic config test',
    lines: [{ accountId: debitAccount, debitMinor: '100', creditMinor: '0' }, { accountId: creditAccount, debitMinor: '0', creditMinor: '100' }],
  })
  expect(res.status).toBe(201)
}

describe('rights', () => {
  it('lets accounting readers read, only the finance approver edit, and keeps everyone else out', async () => {
    const account = { code: 'R-1', name: 'Synthetic rights account', classification: 'asset' }
    const rate = { code: 'SYN-R', startsOn: '2026-01-01', basisPoints: 1234 }
    for (const role of ['finance_staff', 'leadership'] as const) {
      const user = role === 'finance_staff' ? staff : await person(h, [role])
      expect((await user.as.get(`${path}/chart`)).status).toBe(200)
      expect((await user.as.get(`${path}/tax-rates`)).status).toBe(200)
      expect((await user.as.get(`${path}/reports/trial-balance?through=2026-12-31`)).status).toBe(200)
      expect((await user.as.post(`${path}/chart`, account)).status).toBe(403)
      expect((await user.as.post(`${path}/tax-rates`, rate)).status).toBe(403)
      expect((await user.as.put(`${path}/chart/${randomUUID()}`, { ...account, version: 1 })).status).toBe(403)
      expect((await user.as.post(`${path}/periods`, { startsOn: '2026-01-01' })).status).toBe(403)
    }
    for (const role of ['sales_rep', 'admin'] as const) {
      const user = await person(h, [role])
      expect((await user.as.get(`${path}/chart`)).status).toBe(403)
      expect((await user.as.get(`${path}/tax-rates`)).status).toBe(403)
      expect((await user.as.get(`${path}/reports/trial-balance?through=2026-12-31`)).status).toBe(403)
      expect((await user.as.post(`${path}/chart`, account)).status).toBe(403)
      expect((await user.as.post(`${path}/periods`, { startsOn: '2026-01-01' })).status).toBe(403)
    }
    // A denied body is never parsed, so a bad body still answers 403.
    expect((await staff.as.post(`${path}/chart`, { role: 'admin' })).status).toBe(403)
    const { rows } = await h.db.query("SELECT 1 FROM accounting_accounts WHERE code = 'R-1'")
    expect(rows).toHaveLength(0)
  })

  it('answers 404 for an unknown entity or row and 400 for unknown keys', async () => {
    expect((await approver.as.get(`/accounting/entities/${randomUUID()}/chart`)).status).toBe(404)
    expect((await approver.as.put(`${path}/chart/${randomUUID()}`, { code: 'X', name: 'X', classification: 'asset', version: 1 })).status).toBe(404)
    expect((await approver.as.post(`${path}/chart`, { code: 'X', name: 'X', classification: 'asset', extra: 1 })).status).toBe(400)
  })
})

describe('chart of accounts', () => {
  it('audits before and after values and refuses a stale save', async () => {
    const created = await approver.as.post(`${path}/chart`, { code: 'C-1', name: 'Synthetic cash', classification: 'asset' })
    expect(created.status).toBe(201)
    const id = created.json.row.id
    expect(created.json.row).toMatchObject({ version: 1, hasPostings: false })
    const updated = await approver.as.put(`${path}/chart/${id}`, { code: 'C-1', name: 'Synthetic cash renamed', classification: 'asset', version: 1 })
    expect(updated.status).toBe(200)
    expect(updated.json.row.version).toBe(2)
    const stale = await approver.as.put(`${path}/chart/${id}`, { code: 'C-1', name: 'Lost update', classification: 'asset', version: 1 })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ name: 'Synthetic cash renamed', version: 2 })
    expect(await auditFor(h, id)).toMatchObject([
      { action: 'accounting.account_created', actor_id: approver.userId, changes: { code: [null, 'C-1'], name: [null, 'Synthetic cash'], classification: [null, 'asset'] } },
      { action: 'accounting.account_updated', changes: { name: ['Synthetic cash', 'Synthetic cash renamed'] } },
    ])
    expect((await approver.as.post(`${path}/chart`, { code: 'C-1', name: 'Duplicate', classification: 'asset' })).status).toBe(409)
  })

  it('keeps the code and classification of an account with posted lines but lets its name change', async () => {
    await h.db.query("INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-01-01', '2026-01-31')", [entity])
    const a = (await approver.as.post(`${path}/chart`, { code: 'P-1', name: 'Synthetic posted A', classification: 'asset' })).json.row
    const { rows: [b] } = await h.db.query<{ id: string }>("INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, 'P-2', 'Synthetic unclassified') RETURNING id", [entity])
    await postJournalOn(a.id, b!.id, '2026-01-10')
    const list = (await staff.as.get(`${path}/chart`)).json.rows
    expect(list.find((r: { id: string }) => r.id === a.id)).toMatchObject({ hasPostings: true })

    for (const change of [{ code: 'P-9' }, { classification: 'expense' }]) {
      const res = await approver.as.put(`${path}/chart/${a.id}`, { code: 'P-1', name: a.name, classification: 'asset', ...change, version: 1 })
      expect(res.status).toBe(409)
      expect(res.json.error).toMatch(/posted journal lines/)
    }
    const renamed = await approver.as.put(`${path}/chart/${a.id}`, { code: 'P-1', name: 'Synthetic posted renamed', classification: 'asset', version: 1 })
    expect(renamed.status).toBe(200)
    // An unclassified account with postings may be classified once, then keeps it.
    const classified = await approver.as.put(`${path}/chart/${b!.id}`, { code: 'P-2', name: 'Synthetic unclassified', classification: 'liability', version: 1 })
    expect(classified.status).toBe(200)
    expect((await approver.as.put(`${path}/chart/${b!.id}`, { code: 'P-2', name: 'Synthetic unclassified', classification: 'equity', version: 2 })).status).toBe(409)
    expect((await auditFor(h, b!.id)).at(-1)).toMatchObject({ changes: { classification: [null, 'liability'] } })
  })
})

describe('tax rates', () => {
  it('edits an unused rate in place, with before and after values and a stale check', async () => {
    const created = await approver.as.post(`${path}/tax-rates`, { code: 'SYN-A', startsOn: '2026-01-01', basisPoints: 1234 })
    expect(created.status).toBe(201)
    const id = created.json.row.id
    expect(created.json.row).toMatchObject({ inUse: false, startsOn: '2026-01-01', basisPoints: 1234 })
    const edited = await approver.as.put(`${path}/tax-rates/${id}`, { code: 'SYN-A', startsOn: '2026-02-01', basisPoints: 1111, version: 1 })
    expect(edited.status).toBe(200)
    expect((await approver.as.put(`${path}/tax-rates/${id}`, { code: 'SYN-A', startsOn: '2026-02-01', basisPoints: 1, version: 1 })).status).toBe(409)
    expect((await auditFor(h, id)).at(-1)).toMatchObject({
      action: 'accounting.tax_rate_updated', changes: { startsOn: ['2026-01-01', '2026-02-01'], basisPoints: [1234, 1111] },
    })
    expect((await approver.as.post(`${path}/tax-rates`, { code: 'SYN-A', startsOn: '2026-02-01', basisPoints: 5 })).status).toBe(409)
  })

  it('never edits a used rate in place: a change is a new dated row', async () => {
    const rate = (await approver.as.post(`${path}/tax-rates`, { code: 'SYN-U', startsOn: '2026-01-01', basisPoints: 1234 })).json.row
    const { rows: [party] } = await h.db.query<{ id: string }>("INSERT INTO accounts (name, owner_id) VALUES ('Synthetic customer', $1) RETURNING id", [staff.userId])
    const payload = { items: [{ description: 'Fixture', netMinor: '100' }], taxCode: 'SYN-U' }
    const { rows: accts } = await h.db.query<{ id: string }>(
      "INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, 'U-DR', 'Synthetic dr'), ($1, 'U-CR', 'Synthetic cr'), ($1, 'U-TX', 'Synthetic tax') RETURNING id", [entity])
    const { rows: [mapping] } = await h.db.query<{ id: string }>(
      `INSERT INTO accounting_posting_mappings (entity_id, kind, starts_on, debit_account_id, credit_account_id, tax_account_id, tax_side)
       VALUES ($1, 'invoice', '2026-01-01', $2, $3, $4, 'credit') RETURNING id`, [entity, accts[0]!.id, accts[1]!.id, accts[2]!.id])
    await h.db.query(
      `INSERT INTO accounting_documents (entity_id, request_id, creator, kind, account_id, entry_on, net_minor, tax_minor, total_minor, mapping_id, tax_rate_id, payload)
       VALUES ($1, gen_random_uuid(), $2, 'invoice', $3, '2026-01-15', 100, 12, 112, $4, $5, $6)`,
      [entity, staff.userId, party!.id, mapping!.id, rate.id, JSON.stringify(payload)],
    )
    const listed = (await staff.as.get(`${path}/tax-rates`)).json.rows.find((r: { id: string }) => r.id === rate.id)
    expect(listed.inUse).toBe(true)
    for (const change of [{ basisPoints: 1300 }, { startsOn: '2026-03-01' }, { code: 'SYN-V' }]) {
      const res = await approver.as.put(`${path}/tax-rates/${rate.id}`, { code: 'SYN-U', startsOn: '2026-01-01', basisPoints: 1234, ...change, version: 1 })
      expect(res.status).toBe(409)
      expect(res.json.error).toMatch(/new row/)
    }
    const { rows } = await h.db.query('SELECT basis_points, version FROM accounting_tax_rates WHERE id = $1', [rate.id])
    expect(rows).toEqual([{ basis_points: 1234, version: 1 }])
    expect((await approver.as.post(`${path}/tax-rates`, { code: 'SYN-U', startsOn: '2026-06-01', basisPoints: 1300 })).status).toBe(201)
  })
})

describe('periods', () => {
  it('works out the next calendar month, or the current company month when there is none', async () => {
    const { rows: [fresh] } = await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic empty') RETURNING id")
    // 16:30 UTC on Jan 31 is already Feb 1 in Manila.
    expect(await nextPeriod(h.db, fresh!.id, new Date('2026-01-31T16:30:00Z'), 'Asia/Manila')).toEqual({ startsOn: '2026-02-01', endsOn: '2026-02-28' })
    await h.db.query("INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2027-12-01', '2027-12-31')", [fresh!.id])
    expect(await nextPeriod(h.db, fresh!.id, new Date(), 'Asia/Manila')).toEqual({ startsOn: '2028-01-01', endsOn: '2028-01-31' })
  })

  it('lets the finance approver add the next period once, audited, and refuses a stale start', async () => {
    const setup = (await approver.as.get(`${path}/setup`)).json
    const next = setup.nextPeriod
    expect(next).toEqual({ startsOn: '2026-02-01', endsOn: '2026-02-28' })
    const added = await approver.as.post(`${path}/periods`, { startsOn: next.startsOn })
    expect(added.status).toBe(201)
    expect(added.json.period).toMatchObject({ startsOn: '2026-02-01', endsOn: '2026-02-28', closedAt: null, version: 1 })
    const again = await approver.as.post(`${path}/periods`, { startsOn: next.startsOn })
    expect(again.status).toBe(409)
    expect(again.json.current).toEqual({ startsOn: '2026-03-01', endsOn: '2026-03-31' })
    expect(await auditFor(h, added.json.period.id)).toMatchObject([
      { action: 'period.created', actor_id: approver.userId, changes: { startsOn: [null, '2026-02-01'], endsOn: [null, '2026-02-28'] } },
    ])
    expect((await approver.as.post(`/accounting/entities/${randomUUID()}/periods`, { startsOn: '2026-01-01' })).status).toBe(404)
  })
})

describe('reports', () => {
  it('serves ledger reports and an empty aging report', async () => {
    const tb = await staff.as.get(`${path}/reports/trial-balance?through=2026-12-31`)
    expect(tb.status).toBe(200)
    expect(tb.json.totals).toEqual({ debitMinor: '100', creditMinor: '100' })
    expect((await staff.as.get(`${path}/reports/receivables-aging?through=2026-12-31`)).json).toMatchObject({ state: 'empty', totals: null })
    expect((await staff.as.get(`${path}/reports/unknown?through=2026-12-31`)).status).toBe(400)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('refuses a code change that raced a posting on another connection', async () => {
    const { rows: [e] } = await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic race entity') RETURNING id")
    const ent = e!.id
    await h.db.query("INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-05-01', '2026-05-31')", [ent])
    const make = async (code: string) => (await h.db.query<{ id: string }>(
      "INSERT INTO accounting_accounts (entity_id, code, name, classification) VALUES ($1, $2, 'Synthetic race', 'asset') RETURNING id", [ent, code])).rows[0]!.id
    const a = await make('RACE-1')
    const b = await make('RACE-2')
    const actor = { userId: staff.userId, email: staff.email, name: 'Staff', roles: ['finance_staff' as const], employeeId: null, hasReports: false, caps: capabilities(['finance_staff'], false) }
    let release!: () => void
    let posted!: () => void
    const held = new Promise<void>((r) => { release = r })
    const wrote = new Promise<void>((r) => { posted = r })
    const posting = h.db.tx(async (t) => {
      await postJournal(t, actor, ent, {
        requestId: randomUUID(), entryOn: '2026-05-10', memo: 'Synthetic race',
        lines: [{ accountId: a, debitMinor: '100', creditMinor: '0' }, { accountId: b, debitMinor: '0', creditMinor: '100' }],
      })
      posted()
      await held
    })
    await wrote
    const edit = approver.as.put(`/accounting/entities/${ent}/chart/${a}`, { code: 'RACE-9', name: 'Synthetic race', classification: 'asset', version: 1 })
    await new Promise((r) => setTimeout(r, 200))
    release()
    await posting
    const res = await edit
    expect(res.status).toBe(409)
    expect(res.json.error).toMatch(/posted journal lines/)
  })
})
