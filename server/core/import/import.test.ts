// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { person, startHarness, type Harness, type Person } from '../../test/harness.ts'

let h: Harness
let director: Person, manager: Person, rep: Person, rep2: Person, admin: Person, leadership: Person

beforeAll(async () => {
  h = await startHarness()
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  admin = await person(h, ['admin'])
  leadership = await person(h, ['leadership'])
})
afterAll(() => h.close())

const HEADER = 'account_name,type,owner_email,phone,contact_name,contact_title,contact_email'
const run = (p: Person, csv: string, dryRun = false) => p.as.post('/import/accounts', { csv, dryRun })
const count = async (sql: string) => (await h.db.query<{ n: number }>(sql)).rows[0]!.n

describe('who can import', () => {
  it('admins and sales managers only', async () => {
    for (const p of [rep, leadership, director]) expect((await run(p, `${HEADER}\nX Co,,,,,,`, true)).status).toBe(403)
    expect((await run(manager, `${HEADER}\nOk Co,,,,,,`, true)).status).toBe(200)
    expect((await run(admin, `${HEADER}\nOk Co,,${rep.email},,,,`, true)).status).toBe(200)
  })
})

describe('a preview', () => {
  it('reports every row and saves nothing', async () => {
    const before = await count('SELECT count(*)::int AS n FROM accounts')
    const audits = await count('SELECT count(*)::int AS n FROM audit_log')
    const res = await run(manager, `${HEADER}\nPreview Co,customer,${rep.email},,Ana One,Buyer,ana@x.test\nPreview Co,,,,Ben Two,,\n`, true)
    expect(res.json).toMatchObject({ dryRun: true, ok: true, accounts: 1, contacts: 2 })
    expect(res.json.rows.map((r: { outcome: string }) => r.outcome)).toEqual(['new-account', 'same-account'])
    expect(await count('SELECT count(*)::int AS n FROM accounts')).toBe(before)
    expect(await count('SELECT count(*)::int AS n FROM audit_log')).toBe(audits)
  })
})

describe('importing', () => {
  it('creates accounts and contacts with the named owners, and logs each one', async () => {
    const res = await run(admin, `${HEADER}\nImport One,both,${rep.email},+63 2 555,Cy Three,,\nImport Two,supplier,${rep2.email},,,,\n`)
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ ok: true, accounts: 2, contacts: 1 })
    const names = ((await rep.as.get('/accounts?q=import')).json.accounts as { name: string; isSupplier: boolean }[]).map((a) => a.name)
    expect(names).toEqual(['Import One'])
    expect((await rep2.as.get('/accounts?q=import two')).json.total).toBe(1)
    expect(await count("SELECT count(*)::int AS n FROM audit_log WHERE action = 'import.accounts'")).toBe(1)
    expect(await count("SELECT count(*)::int AS n FROM audit_log WHERE action = 'account.created' AND changes->>'source' = 'import'")).toBe(2)
  })

  it('is all or nothing: one bad row and nothing is saved', async () => {
    const before = await count('SELECT count(*)::int AS n FROM accounts')
    const res = await run(admin, `${HEADER}\nGood Co,customer,${rep.email},,,,\nBad Co,customer,nobody@nowhere.test,,,,\nAlso Bad,client,${rep.email},,,,\n`)
    expect(res.status).toBe(422)
    expect(res.json.ok).toBe(false)
    expect(res.json.accounts).toBe(0)
    expect(res.json.rows[1].errors[0]).toMatch(/No active user/)
    expect(res.json.rows[2].errors[0]).toMatch(/customer, supplier or both/)
    expect(await count('SELECT count(*)::int AS n FROM accounts')).toBe(before)
  })

  it('never goes past a sales manager\'s team', async () => {
    const res = await run(manager, `${HEADER}\nOutside Co,customer,${rep2.email},,,,\n`)
    expect(res.status).toBe(422)
    expect(res.json.rows[0].errors[0]).toMatch(/team/)
  })

  it('makes the manager the owner when no owner is named, but admins must name one', async () => {
    expect((await run(manager, `${HEADER}\nMine Co,,,,,,\n`)).status).toBe(200)
    expect((await manager.as.get('/accounts?q=mine co')).json.accounts[0].owner.id).toBe(manager.userId)
    const res = await run(admin, `${HEADER}\nNo Owner Co,,,,,,\n`)
    expect(res.json.rows[0].errors[0]).toMatch(/owner_email is needed/)
  })

  it('flags duplicates in the file and in the team, without checking other teams', async () => {
    await rep2.as.post('/accounts', { name: 'Hidden Twin Co', isCustomer: true, isSupplier: false })
    await rep.as.post('/accounts', { name: 'Visible Twin Co', isCustomer: true, isSupplier: false })
    const res = await run(manager, `${HEADER}\nVisible Twin Co,,,,,,\nClash Co,customer,,111,,,\nClash Co,supplier,,222,,,\n`, true)
    expect(res.json.rows[0].errors[0]).toMatch(/already exists/)
    expect(res.json.rows[2].errors[0]).toMatch(/differ from line 3/)
    // The other team's account is not revealed.
    expect((await run(manager, `${HEADER}\nHidden Twin Co,,,,,,\n`, true)).json.ok).toBe(true)
    // Admins check everywhere.
    expect((await run(admin, `${HEADER}\nHidden Twin Co,,${rep.email},,,,\n`, true)).json.rows[0].errors[0]).toMatch(/already exists/)
  })

  it('refuses unknown columns and broken files before any row', async () => {
    expect((await run(admin, 'account_name,credit_limit\nX,5\n', true)).json.fileErrors[0]).toMatch(/Unknown columns: credit_limit/)
    expect((await run(admin, 'account_name\n"open', true)).json.fileErrors[0]).toMatch(/never closed/)
    expect((await run(admin, 'account_name\n', true)).json.fileErrors[0]).toMatch(/no rows/)
  })
})
