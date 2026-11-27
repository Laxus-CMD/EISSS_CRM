// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../../test/harness.ts'

/**
 * The approved Phase 1 matrix for accounts and contacts, against the real API.
 *
 *   director
 *   ├── manager (sales_manager)
 *   │   └── rep (sales_rep)
 *   └── manager2 (sales_manager)
 *       └── rep2 (sales_rep)
 *   loneRep (sales_rep, no employee record)
 */
let h: Harness
let director: Person, manager: Person, rep: Person, manager2: Person, rep2: Person, loneRep: Person
let finance: Person, approver: Person, ops: Person, hr: Person, leadership: Person, admin: Person, employee: Person
const acc: Record<string, { id: string; version: number }> = {}
const con: Record<string, { id: string; version: number }> = {}

async function makeAccount(by: Person, name: string, ownerId?: string) {
  const res = await by.as.post('/accounts', { name, isCustomer: true, isSupplier: false, ...(ownerId ? { ownerId } : {}) })
  if (res.status !== 201) throw new Error(`${name}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.account as { id: string; version: number }
}
async function makeContact(by: Person, accountId: string, fullName: string) {
  const res = await by.as.post('/contacts', { accountId, fullName, email: `${fullName.split(' ')[0]!.toLowerCase()}@customer.test` })
  if (res.status !== 201) throw new Error(`${fullName}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.contact as { id: string; version: number }
}

beforeAll(async () => {
  h = await startHarness()
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  manager2 = await person(h, ['sales_manager'], { manager: director })
  rep2 = await person(h, ['sales_rep'], { manager: manager2 })
  loneRep = await person(h, ['sales_rep'], { employee: false })
  finance = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  ops = await person(h, ['operations'])
  hr = await person(h, ['hr'])
  leadership = await person(h, ['leadership'])
  admin = await person(h, ['admin'])
  employee = await person(h, ['employee'])

  acc.rep = await makeAccount(rep, 'Rep Co')
  acc.manager = await makeAccount(manager, 'Manager Co')
  acc.rep2 = await makeAccount(rep2, 'Rep Two Co')
  acc.lone = await makeAccount(loneRep, 'Lone Co')
  con.rep = await makeContact(rep, acc.rep.id, 'Ana Buyer')
  con.rep2 = await makeContact(rep2, acc.rep2.id, 'Ben Buyer')
})
afterAll(() => h.close())

const ids = async (p: Person, path = '/accounts') => {
  const res = await p.as.get(path)
  expect(res.status).toBe(200)
  return ((res.json.accounts ?? res.json.contacts) as { id: string }[]).map((a) => a.id).sort()
}
const all = () => [acc.rep!.id, acc.manager!.id, acc.rep2!.id, acc.lone!.id].sort()

describe('who sees which accounts', () => {
  it('reps see only their own', async () => {
    expect(await ids(rep)).toEqual([acc.rep!.id])
    expect(await ids(rep2)).toEqual([acc.rep2!.id])
    expect(await ids(loneRep)).toEqual([acc.lone!.id])
  })

  it('sales managers see their whole team and nobody else', async () => {
    expect(await ids(manager)).toEqual([acc.rep!.id, acc.manager!.id].sort())
    expect(await ids(manager2)).toEqual([acc.rep2!.id])
  })

  it('director, finance, operations and leadership see everything', async () => {
    for (const p of [director, finance, approver, ops, leadership]) expect(await ids(p)).toEqual(all())
  })

  it('HR, admins and plain employees get 403 for the whole resource', async () => {
    for (const p of [hr, admin, employee]) {
      expect((await p.as.get('/accounts')).status).toBe(403)
      expect((await p.as.get(`/accounts/${acc.rep!.id}`)).status).toBe(403)
      expect((await p.as.get('/contacts')).status).toBe(403)
    }
  })

  it('answer a direct lookup outside your scope with 404, the same as a missing record', async () => {
    const outside = await rep.as.get(`/accounts/${acc.rep2!.id}`)
    const missing = await rep.as.get('/accounts/00000000-0000-4000-8000-000000000000')
    expect(outside.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(outside.json.error).toBe(missing.json.error)
    expect((await manager.as.get(`/accounts/${acc.rep2!.id}`)).status).toBe(404)
    expect((await manager.as.get(`/accounts/${acc.rep!.id}`)).status).toBe(200)
  })

  it('count what the list shows', async () => {
    const res = await manager.as.get('/accounts?limit=1')
    expect(res.json.accounts).toHaveLength(1)
    expect(res.json.total).toBe(2)
  })
})

describe('contacts inherit their account', () => {
  it('in lists and direct lookups', async () => {
    expect(await ids(rep, '/contacts')).toEqual([con.rep!.id])
    expect(await ids(manager, '/contacts')).toEqual([con.rep!.id])
    expect(await ids(leadership, '/contacts')).toEqual([con.rep!.id, con.rep2!.id].sort())
    expect((await rep.as.get(`/contacts/${con.rep2!.id}`)).status).toBe(404)
    expect((await manager2.as.get(`/contacts/${con.rep2!.id}`)).status).toBe(200)
  })

  it('cannot be added to an account you cannot edit', async () => {
    expect((await rep.as.post('/contacts', { accountId: acc.rep2!.id, fullName: 'Sneaky Add' })).status).toBe(404)
    expect((await leadership.as.post('/contacts', { accountId: acc.rep!.id, fullName: 'Read Only' })).status).toBe(403)
  })

  it('move only between accounts you can edit', async () => {
    const c = await makeContact(manager, acc.rep!.id, 'Cara Mover')
    // Into another team: not visible, so 404, and nothing changes.
    expect((await manager.as.patch(`/contacts/${c.id}`, { version: c.version, accountId: acc.rep2!.id })).status).toBe(404)
    const moved = await manager.as.patch(`/contacts/${c.id}`, { version: c.version, accountId: acc.manager!.id })
    expect(moved.status).toBe(200)
    expect(moved.json.contact.account.id).toBe(acc.manager!.id)
    // The rep can no longer see it now it sits on the manager's account.
    expect((await rep.as.get(`/contacts/${c.id}`)).status).toBe(404)
    expect((await auditFor(h, c.id)).map((e) => e.action)).toEqual(['contact.created', 'contact.moved'])
  })

  it('log which fields changed, never the contact details themselves', async () => {
    const c = await makeContact(rep, acc.rep!.id, 'Dana Private')
    await rep.as.patch(`/contacts/${c.id}`, { version: c.version, phone: '+1 555 0100', email: 'dana.new@customer.test' })
    const log = JSON.stringify(await auditFor(h, c.id))
    expect(log).not.toContain('555 0100')
    expect(log).not.toContain('dana.new@customer.test')
    expect(log).not.toContain('Dana Private')
  })
})

describe('creating accounts', () => {
  it('makes a rep the owner, and refuses another owner', async () => {
    const a = await makeAccount(rep, 'Rep Second Co')
    expect((await rep.as.get(`/accounts/${a.id}`)).json.account.owner.id).toBe(rep.userId)
    expect((await rep.as.post('/accounts', { name: 'Gift Co', isCustomer: true, isSupplier: false, ownerId: rep2.userId })).status).toBe(403)
  })

  it('lets a manager pick an owner in the team only', async () => {
    const a = await makeAccount(manager, 'For Rep Co', rep.userId)
    expect((await rep.as.get(`/accounts/${a.id}`)).status).toBe(200)
    const outside = await manager.as.post('/accounts', { name: 'Not Mine Co', isCustomer: true, isSupplier: false, ownerId: rep2.userId })
    expect(outside.status).toBe(403)
  })

  it('is refused for read-only roles, which arrive later', async () => {
    for (const p of [director, finance, approver, ops, leadership]) {
      expect((await p.as.post('/accounts', { name: 'Nope Co', isCustomer: true, isSupplier: false })).status).toBe(403)
    }
  })

  it('rejects unknown fields and needs a customer or supplier flag', async () => {
    expect((await rep.as.post('/accounts', { name: 'X', isCustomer: true, isSupplier: false, ownerId: rep.userId, creditLimit: 5 })).status).toBe(400)
    expect((await rep.as.post('/accounts', { name: 'X', isCustomer: false, isSupplier: false })).status).toBe(400)
  })
})

describe('editing and reassigning', () => {
  it('lets owners and their managers edit, and nobody else', async () => {
    const a = await makeAccount(rep, 'Editable Co')
    const r1 = await rep.as.patch(`/accounts/${a.id}`, { version: a.version, phone: '+63 2 555 0101' })
    expect(r1.status).toBe(200)
    const r2 = await manager.as.patch(`/accounts/${a.id}`, { version: r1.json.account.version, website: 'https://editable.example' })
    expect(r2.status).toBe(200)
    expect((await leadership.as.patch(`/accounts/${a.id}`, { version: r2.json.account.version, name: 'Hijack' })).status).toBe(403)
    expect((await director.as.patch(`/accounts/${a.id}`, { version: r2.json.account.version, name: 'Hijack' })).status).toBe(403)
    expect((await manager2.as.patch(`/accounts/${a.id}`, { version: r2.json.account.version, name: 'Hijack' })).status).toBe(404)
  })

  it('reports what each person may do', async () => {
    const r = (await rep.as.get(`/accounts/${acc.rep!.id}`)).json.account
    const m = (await manager.as.get(`/accounts/${acc.rep!.id}`)).json.account
    const d = (await director.as.get(`/accounts/${acc.rep!.id}`)).json.account
    const l = (await leadership.as.get(`/accounts/${acc.rep!.id}`)).json.account
    expect([r.canEdit, r.canReassign]).toEqual([true, false])
    expect([m.canEdit, m.canReassign]).toEqual([true, true])
    expect([d.canEdit, d.canReassign]).toEqual([false, true])
    expect([l.canEdit, l.canReassign]).toEqual([false, false])
  })

  it('keeps reassignment inside the team for managers and opens it to the director', async () => {
    const a = await makeAccount(rep, 'Moving Co')
    expect((await rep.as.patch(`/accounts/${a.id}`, { version: a.version, ownerId: manager.userId })).status).toBe(403)
    const before = (await auditFor(h, a.id)).length
    expect((await manager.as.patch(`/accounts/${a.id}`, { version: a.version, ownerId: rep2.userId })).status).toBe(403)
    // A refused change leaves no success entry behind.
    expect((await auditFor(h, a.id)).length).toBe(before)
    const toMgr = await manager.as.patch(`/accounts/${a.id}`, { version: a.version, ownerId: manager.userId })
    expect(toMgr.status).toBe(200)
    const byDirector = await director.as.patch(`/accounts/${a.id}`, { version: toMgr.json.account.version, ownerId: rep2.userId })
    expect(byDirector.status).toBe(200)
    expect((await rep2.as.get(`/accounts/${a.id}`)).status).toBe(200)
    expect((await manager.as.get(`/accounts/${a.id}`)).status).toBe(404)
    expect((await auditFor(h, a.id)).map((e) => e.action)).toEqual(['account.created', 'account.reassigned', 'account.reassigned'])
  })

  it('refuses owners who are disabled or do not work accounts', async () => {
    const a = await makeAccount(manager, 'Owner Check Co')
    const res = await director.as.patch(`/accounts/${a.id}`, { version: a.version, ownerId: hr.userId })
    expect(res.status).toBe(400)
    expect(res.json.fields.ownerId).toBeTruthy()
  })

  it('lists the owners each person may pick', async () => {
    const names = async (p: Person) => ((await p.as.get('/accounts/owners')).json.owners as { id: string }[]).map((o) => o.id).sort()
    expect(await names(rep)).toEqual([rep.userId])
    expect(await names(manager)).toEqual([manager.userId, rep.userId].sort())
    expect((await names(director)).length).toBeGreaterThanOrEqual(6)
    expect(await names(leadership)).toEqual([])
  })
})

describe('archive and restore', () => {
  it('hide and bring back an account, each with a version check', async () => {
    const a = await makeAccount(rep, 'Archive Me Co')
    const archived = await rep.as.post(`/accounts/${a.id}/archive`, { version: a.version })
    expect(archived.status).toBe(200)
    expect(archived.json.account.archivedAt).toBeTruthy()
    expect(await ids(rep)).not.toContain(a.id)
    expect(((await rep.as.get('/accounts?archived=true')).json.accounts as { id: string }[]).map((x) => x.id)).toContain(a.id)
    // A stale restore (Undo from an old tab) is refused.
    expect((await rep.as.post(`/accounts/${a.id}/restore`, { version: a.version })).status).toBe(409)
    const restored = await rep.as.post(`/accounts/${a.id}/restore`, { version: archived.json.account.version })
    expect(restored.status).toBe(200)
    expect(restored.json.account.archivedAt).toBeNull()
  })

  it('are refused to people who can only read', async () => {
    const a = (await leadership.as.get(`/accounts/${acc.rep!.id}`)).json.account
    expect((await leadership.as.post(`/accounts/${a.id}/archive`, { version: a.version })).status).toBe(403)
    expect((await director.as.post(`/accounts/${a.id}/archive`, { version: a.version })).status).toBe(403)
  })
})

describe('versions on accounts', () => {
  it('let one of two saves from the same version through and return the current record to the other', async () => {
    const a = await makeAccount(rep, 'Race Co')
    const [x, y] = await Promise.all([
      rep.as.patch(`/accounts/${a.id}`, { version: a.version, name: 'Race Co A' }),
      manager.as.patch(`/accounts/${a.id}`, { version: a.version, name: 'Race Co B' }),
    ])
    const statuses = [x.status, y.status].sort()
    expect(statuses).toEqual([200, 409])
    const lost = x.status === 409 ? x : y
    expect(lost.json.current.version).toBe(a.version + 1)
    expect((await auditFor(h, a.id)).filter((e) => e.action === 'account.updated')).toHaveLength(1)
  })

  it('also guards archive against a stale version', async () => {
    const a = await makeAccount(rep, 'Stale Archive Co')
    await rep.as.patch(`/accounts/${a.id}`, { version: a.version, name: 'Stale Archive Co 2' })
    expect((await rep.as.post(`/accounts/${a.id}/archive`, { version: a.version })).status).toBe(409)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('lets only one of many parallel archive and edit requests win', async () => {
    const a = await makeAccount(rep, 'Parallel Co')
    const calls = [
      rep.as.post(`/accounts/${a.id}/archive`, { version: a.version }),
      manager.as.post(`/accounts/${a.id}/archive`, { version: a.version }),
      rep.as.patch(`/accounts/${a.id}`, { version: a.version, notes: 'one' }),
      manager.as.patch(`/accounts/${a.id}`, { version: a.version, notes: 'two' }),
    ]
    const results = await Promise.all(calls)
    expect(results.filter((r) => r.status === 200)).toHaveLength(1)
    const log = (await auditFor(h, a.id)).filter((e) => e.action !== 'account.created')
    expect(log).toHaveLength(1)
  })
})
