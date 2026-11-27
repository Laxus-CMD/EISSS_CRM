import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { seedAccountingSample } from './sample.ts'

let h: Harness
let finance: Person
let approver: Person
let entity: string
let cash: string
let offsetAccount: string
let firstPeriod: string
let secondPeriod: string
let path: string

beforeAll(async () => {
  h = await startHarness()
  finance = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  const { rows: [row] } = await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Sample entity') RETURNING id")
  entity = row!.id
  path = `/accounting/entities/${entity}`
  const { rows: accounts } = await h.db.query<{ id: string }>(
    "INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, 'A', 'Fixture A'), ($1, 'B', 'Fixture B') RETURNING id", [entity],
  )
  cash = accounts[0]!.id
  offsetAccount = accounts[1]!.id
  const { rows: periods } = await h.db.query<{ id: string }>(
    "INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-01-01', '2026-01-31'), ($1, '2026-02-01', '2026-02-28') RETURNING id", [entity],
  )
  firstPeriod = periods[0]!.id
  secondPeriod = periods[1]!.id
})

afterAll(async () => h?.close())

function posting(entryOn = '2026-01-15') {
  return {
    requestId: randomUUID(), entryOn, memo: 'Synthetic opening test',
    lines: [{ accountId: cash, debitMinor: '9007199254740993', creditMinor: '0' }, { accountId: offsetAccount, debitMinor: '0', creditMinor: '9007199254740993' }],
  }
}

it('seeds sample setup once using the company calendar', async () => {
  const now = new Date('2026-01-31T18:00:00Z')
  await seedAccountingSample(h.db, now, 'Asia/Manila')
  await seedAccountingSample(h.db, now, 'Asia/Manila')
  const result = await finance.as.get('/accounting/entities')
  const sample = result.json.entities.find((row: { name: string }) => row.name === 'Synthetic ledger fixture')
  const setup = (await finance.as.get(`/accounting/entities/${sample.id}/setup`)).json
  expect(setup.entity.isSample).toBe(true)
  expect(setup.accounts).toHaveLength(3)
  const mappings = (await finance.as.get(`/accounting/entities/${sample.id}/posting-mappings`)).json.rows
  expect(mappings.map((m: { kind: string }) => m.kind).sort()).toEqual(['bill', 'expense', 'invoice', 'payment', 'receipt'])
  const rates = (await finance.as.get(`/accounting/entities/${sample.id}/tax-rates`)).json.rows
  expect(rates).toMatchObject([{ code: 'SYNTHETIC-NOT-REAL', roundingScope: 'line', roundingMode: 'half_up' }])
  expect(setup.periods).toMatchObject([{ startsOn: '2026-02-01', endsOn: '2026-02-28' }])
})

it('rejects period overlaps including a shared boundary date', async () => {
  await expect(h.db.query(
    "INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-02-28', '2026-03-31')", [entity],
  )).rejects.toMatchObject({ code: '23514' })
})

it('posts exact centavos once, even for concurrent retries, and audits the successful write once', async () => {
  const body = posting()
  const upper = { ...body, requestId: body.requestId.toUpperCase(), lines: body.lines.map((item) => ({ ...item, accountId: item.accountId.toUpperCase() })) }
  const results = await Promise.all([
    finance.as.post(`${path}/journals`, body),
    finance.as.post(`/accounting/entities/${entity.toUpperCase()}/journals`, upper),
  ])
  expect(results.map((res) => res.status).sort()).toEqual([200, 201])
  const [{ json: { journal } }] = results
  expect(results[1]!.json.journal).toEqual(journal)
  expect(journal).toMatchObject({ currency: 'PHP', periodId: firstPeriod, lines: body.lines })
  expect((await finance.as.post(`${path}/journals`, { ...body, memo: 'Different posting' })).status).toBe(409)
  const { rows } = await h.db.query("SELECT action FROM audit_log WHERE target_id = $1 AND action = 'journal.posted'", [journal.id])
  expect(rows).toHaveLength(1)
})

it('grants ledger reads only to finance and leadership and gates actions independently', async () => {
  const ids = ['employee', 'sales_rep', 'sales_manager', 'director', 'operations', 'hr', 'admin', 'leadership'] as const
  for (const role of ids) {
    const user = await person(h, [role])
    expect((await user.as.get('/accounting/entities')).status).toBe(role === 'leadership' ? 200 : 403)
    expect((await user.as.post(`${path}/journals`, posting())).status).toBe(403)
  }
  expect((await approver.as.post(`${path}/journals`, posting())).status).toBe(403)
  expect((await finance.as.post(`${path}/periods/${firstPeriod}/close`, { version: 1 })).status).toBe(403)
  const setup = (await finance.as.get(`${path}/setup`)).json
  expect(setup).toMatchObject({
    entity: { id: entity, currency: 'PHP', isSample: true },
    accounts: [{ id: cash }, { id: offsetAccount }],
    periods: [{ id: secondPeriod, startsOn: '2026-02-01' }, { id: firstPeriod, startsOn: '2026-01-01' }],
  })
})

it('rejects invalid lines and cross-entity accounts without saving or auditing', async () => {
  const body = posting()
  const { rows: [foreign] } = await h.db.query<{ id: string }>(`
    WITH entity AS (INSERT INTO legal_entities (name) VALUES ('Other synthetic entity') RETURNING id)
    INSERT INTO accounting_accounts (entity_id, code, name) SELECT id, 'X', 'Foreign fixture' FROM entity RETURNING id`)
  const counts = async () => (await h.db.query("SELECT (SELECT count(*) FROM journal_entries) AS journals, (SELECT count(*) FROM audit_log WHERE action = 'journal.posted') AS audits")).rows
  const before = await counts()
  for (const change of [{ creditMinor: '1' }, { creditMinor: '1.25' }, { creditMinor: 'bogus' }, { creditMinor: '9223372036854775808' }, { accountId: foreign!.id }]) {
    expect((await finance.as.post(`${path}/journals`, { ...body, lines: [body.lines[0], { ...body.lines[1], ...change }] })).status).toBe(400)
  }
  expect(await counts()).toEqual(before)
})

it('enforces balance at commit and refuses subsequent writes to posted journals', async () => {
  const insert = `INSERT INTO journal_entries (entity_id, currency, period_id, entry_on, memo, request_id, request_hash, created_by)
    VALUES ($1, 'PHP', $2, '2026-01-15', 'Direct synthetic test', gen_random_uuid(), repeat('a', 64), $3) RETURNING id`
  const params = [entity, firstPeriod, finance.userId]
  await expect(h.db.query(insert, params)).rejects.toMatchObject({ code: '23514' })
  await expect(h.db.tx(async (t) => {
    const { rows: [entry] } = await t.query<{ id: string }>(insert, params)
    await t.query('INSERT INTO journal_lines VALUES ($1, $2, 1, $3, 500, 0), ($1, $2, 2, $4, 0, 499)', [entity, entry!.id, cash, offsetAccount])
    await t.query('UPDATE journal_entries SET sealed = true WHERE id = $1', [entry!.id])
    await t.query("INSERT INTO audit_log (action, target_id) VALUES ('journal.posted', $1)", [entry!.id])
  })).rejects.toMatchObject({ code: '23514' })
  expect((await h.db.query("SELECT 1 FROM journal_entries WHERE memo = 'Direct synthetic test'")).rows).toHaveLength(0)
  expect((await h.db.query("SELECT 1 FROM audit_log a WHERE action = 'journal.posted' AND NOT EXISTS (SELECT 1 FROM journal_entries WHERE id::text = a.target_id)")).rows).toHaveLength(0)
  const { json: { journal } } = await finance.as.post(`${path}/journals`, posting())
  await expect(h.db.query("UPDATE journal_entries SET memo = 'Changed' WHERE id = $1", [journal.id])).rejects.toMatchObject({ code: '23514' })
  await expect(h.db.query('DELETE FROM journal_lines WHERE entry_id = $1', [journal.id])).rejects.toMatchObject({ code: '23514' })
  await expect(h.db.query('INSERT INTO journal_lines VALUES ($1, $2, 3, $3, 1, 0)', [entity, journal.id, cash])).rejects.toMatchObject({ code: '23514' })
  await expect(h.db.exec('TRUNCATE journal_lines')).rejects.toMatchObject({ code: '23514' })
})

it('reverses the original exactly once in an open period and preserves late retries after close', async () => {
  const body = posting()
  const original = (await finance.as.post(`${path}/journals`, body)).json.journal
  expect((await approver.as.post(`${path}/periods/${firstPeriod}/close`, { version: 1 })).status).toBe(200)
  expect((await approver.as.post(`${path}/periods/${firstPeriod}/close`, { version: 1 })).status).toBe(409)
  expect((await finance.as.post(`${path}/journals`, posting())).status).toBe(409)
  expect((await finance.as.post(`${path}/journals`, body)).json.journal).toEqual(original)
  const url = `${path}/journals/${original.id}/reverse`
  const reverse = { requestId: randomUUID(), entryOn: '2026-02-05', memo: 'Correction of sample' }
  expect((await finance.as.post(url, reverse)).status).toBe(403)
  const first = await approver.as.post(url, reverse)
  expect(first.status).toBe(201)
  expect(first.json.journal).toMatchObject({
    reversesId: original.id, periodId: secondPeriod,
    lines: body.lines.map((item) => ({ ...item, debitMinor: item.creditMinor, creditMinor: item.debitMinor })),
  })
  expect((await approver.as.post(url, reverse)).json.journal).toEqual(first.json.journal)
  expect((await approver.as.post(url, { ...reverse, requestId: randomUUID() })).status).toBe(409)
  expect((await finance.as.get(`${path}/journals/${original.id}`)).json.journal).toEqual(original)
})

describe.runIf(onPostgres)('PostgreSQL transactions', () => {
  it('rejects an overlapping period inserted from a stale repeatable-read snapshot', async () => {
    const snapshots: (() => void)[] = []
    const insert = () => h.db.tx(async (t) => {
      await t.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      await t.query('SELECT period_revision FROM legal_entities WHERE id = $1', [entity])
      await new Promise<void>((resolve) => {
        snapshots.push(resolve)
        if (snapshots.length === 2) for (const ready of snapshots) ready()
      })
      await t.query("INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-03-01', '2026-03-31')", [entity])
    })
    const results = await Promise.allSettled([insert(), insert()])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: '40001' } })
  })

  it('serializes posting and period close on separate connections', async () => {
    const jobs = await Promise.all([
      finance.as.post(`${path}/journals`, posting('2026-02-25')),
      approver.as.post(`${path}/periods/${secondPeriod}/close`, { version: 1 }),
    ])
    expect([201, 409]).toContain(jobs[0]!.status)
    expect(jobs[1]!.status).toBe(200)
    expect((await finance.as.post(`${path}/journals`, posting('2026-02-25'))).status).toBe(409)
  })
})
