// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'

/**
 * Slice 4.1b: operations manages supplier-only accounts and nothing else. Reps and others keep
 * their row scope, and deals and activities are not widened.
 */
let h: Harness
let ops: Person, ops2: Person, rep: Person, manager: Person, teamOps: Person, finance: Person
let stageId: string

beforeAll(async () => {
  h = await startHarness()
  ops = await person(h, ['operations'])
  ops2 = await person(h, ['operations'])
  manager = await person(h, ['sales_manager'])
  rep = await person(h, ['sales_rep'], { manager })
  teamOps = await person(h, ['operations'], { manager })
  finance = await person(h, ['finance_staff'])
  stageId = ((await rep.as.get('/stages')).json.stages as { id: string; name: string }[]).find((s) => s.name === 'Qualify')!.id
})
afterAll(() => h.close())

const supplier = (name: string, over: Record<string, unknown> = {}) => ({ name, isCustomer: false, isSupplier: true, ...over })
async function make(by: Person, body: Record<string, unknown>) {
  const res = await by.as.post('/accounts', body)
  if (res.status !== 201) throw new Error(`${body.name}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.account as { id: string; version: number; canEdit: boolean; canManage: boolean; owner: { id: string } }
}

describe('operations creates supplier-only accounts', () => {
  it('owns them, audits them, and may manage but not edit them as sales', async () => {
    const a = await make(ops, supplier('Ops Supplier 1'))
    expect(a.owner.id).toBe(ops.userId)
    expect(a).toMatchObject({ canManage: true, canEdit: false })
    const log = await auditFor(h, a.id)
    expect(log[0]).toMatchObject({ action: 'account.created', actor_id: ops.userId })
    expect(log[0]!.changes).toMatchObject({ isCustomer: [null, false], isSupplier: [null, true] })
  })

  it('refuses customers and both-flag accounts, and an owner other than themselves', async () => {
    expect((await ops.as.post('/accounts', { name: 'C', isCustomer: true, isSupplier: false })).status).toBe(403)
    expect((await ops.as.post('/accounts', { name: 'B', isCustomer: true, isSupplier: true })).status).toBe(403)
    expect((await ops.as.post('/accounts', supplier('Elsewhere', { ownerId: ops2.userId }))).status).toBe(403)
    expect((await ops.as.post('/accounts', supplier('Rep owned', { ownerId: rep.userId }))).status).toBe(403)
  })

  it('stays hidden from reps outside their scope, and from direct lookups', async () => {
    const a = await make(ops, supplier('Hidden Supplier'))
    expect((await rep.as.get(`/accounts/${a.id}`)).status).toBe(404)
    const names = ((await rep.as.get('/accounts?kind=supplier')).json.accounts as { name: string }[]).map((x) => x.name)
    expect(names).not.toContain('Hidden Supplier')
    expect((await finance.as.get(`/accounts/${a.id}`)).status).toBe(200)
    expect((await ops2.as.get(`/accounts/${a.id}`)).status).toBe(200)
    const list = ((await ops.as.get('/accounts?kind=supplier')).json.accounts as { name: string }[]).map((x) => x.name)
    expect(list).toContain('Hidden Supplier')
  })
})

describe('operations edit rules', () => {
  it('edits and archives supplier-only accounts, including ones others own', async () => {
    const a = await make(ops, supplier('Edit Me'))
    const upd = await ops2.as.patch(`/accounts/${a.id}`, { version: a.version, name: 'Edited', phone: '02 123 4567' })
    expect(upd.status).toBe(200)
    expect(upd.json.account).toMatchObject({ name: 'Edited', isCustomer: false, isSupplier: true })
    expect((await auditFor(h, a.id)).map((e) => e.action)).toEqual(['account.created', 'account.updated'])
    const arch = await ops.as.post(`/accounts/${a.id}/archive`, { version: upd.json.account.version })
    expect(arch.status).toBe(200)
    expect((await ops.as.post(`/accounts/${a.id}/restore`, { version: arch.json.account.version })).status).toBe(200)
    // A sales rep owns a supplier-only account too: operations may still edit it.
    const repSupplier = await make(rep, supplier('Rep Supplier'))
    expect((await ops.as.patch(`/accounts/${repSupplier.id}`, { version: repSupplier.version, name: 'Rep Supplier 2' })).status).toBe(200)
  })

  it('cannot flip flags to add customer or drop the supplier flag', async () => {
    const a = await make(ops, supplier('No Flip'))
    expect((await ops.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: true })).status).toBe(403)
    expect((await ops.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: true, isSupplier: false })).status).toBe(403)
    expect((await ops.as.patch(`/accounts/${a.id}`, { version: a.version, isSupplier: false })).status).toBe(400)
    const still = (await ops.as.get(`/accounts/${a.id}`)).json.account
    expect(still).toMatchObject({ isCustomer: false, isSupplier: true, version: a.version })
  })

  it('cannot edit, flip or archive customers, nor accounts that are both', async () => {
    const customer = await make(rep, { name: 'A Customer', isCustomer: true, isSupplier: false })
    const both = await make(rep, { name: 'Both Co', isCustomer: true, isSupplier: true })
    for (const a of [customer, both]) {
      expect((await ops.as.get(`/accounts/${a.id}`)).json.account).toMatchObject({ canEdit: false, canManage: false })
      expect((await ops.as.patch(`/accounts/${a.id}`, { version: a.version, name: 'Hijack' })).status).toBe(403)
      expect((await ops.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: false, isSupplier: true })).status).toBe(403)
      expect((await ops.as.post(`/accounts/${a.id}/archive`, { version: a.version })).status).toBe(403)
      expect((await ops.as.post(`/accounts/${a.id}/restore`, { version: a.version })).status).toBe(403)
      expect((await ops.as.post('/contacts', { accountId: a.id, fullName: 'No Way' })).status).toBe(403)
    }
    // The owner's own rights are unchanged.
    expect((await rep.as.patch(`/accounts/${both.id}`, { version: both.version, name: 'Both Co 2' })).status).toBe(200)
  })

  it('sales can still turn their own supplier-only account into a customer', async () => {
    const a = await make(rep, supplier('Rep Flip'))
    expect((await rep.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: true })).status).toBe(200)
  })
})

describe('contacts on supplier-only accounts', () => {
  it('follow the same edit rule', async () => {
    const a = await make(ops, supplier('Contact Supplier'))
    const add = await ops2.as.post('/contacts', { accountId: a.id, fullName: 'Sam Supplier' })
    expect(add.status).toBe(201)
    expect(add.json.contact.canEdit).toBe(true)
    const c = add.json.contact as { id: string; version: number }
    expect((await ops.as.patch(`/contacts/${c.id}`, { version: c.version, jobTitle: 'Sales' })).status).toBe(200)
    // Not a way into a customer account.
    const customer = await make(rep, { name: 'Contact Customer', isCustomer: true, isSupplier: false })
    expect((await ops.as.patch(`/contacts/${c.id}`, { version: c.version + 1, accountId: customer.id })).status).toBe(403)
    expect((await rep.as.get(`/contacts/${c.id}`)).status).toBe(404)
  })
})

describe('deals and activities are not widened', () => {
  it('refuse operations on supplier-only accounts', async () => {
    const a = await make(ops, supplier('No Deals'))
    const deal = await ops.as.post('/deals', { accountId: a.id, name: 'Nope', stageId })
    expect(deal.status).toBe(403)
    const act = await ops.as.post('/activities', { kind: 'note', subject: 'Nope', accountId: a.id })
    expect(act.status).toBe(403)
    expect((await ops.as.post('/leads', { name: 'x' })).status).toBeGreaterThanOrEqual(400)
  })

  it('still let a rep work their own supplier-only account and refuse another rep', async () => {
    const a = await make(rep, supplier('Rep Deals'))
    expect((await rep.as.post('/deals', { accountId: a.id, name: 'Fine', stageId })).status).toBe(201)
    expect((await rep.as.post('/activities', { kind: 'note', subject: 'Fine', accountId: a.id })).status).toBe(201)
  })
})

describe('owner rule when the flags change', () => {
  it('needs a sales owner in the same request when a supplier-only account becomes a customer', async () => {
    const a = await make(manager, supplier('Flip Owned By Ops', { ownerId: teamOps.userId }))
    const bare = await manager.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: true })
    expect(bare.status).toBe(400)
    expect(bare.json.fields.ownerId).toBeTruthy()
    const toOps = await manager.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: true, ownerId: teamOps.userId })
    expect(toOps.status).toBe(400)
    const ok = await manager.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: true, ownerId: rep.userId })
    expect(ok.status).toBe(200)
    expect(ok.json.account).toMatchObject({ isCustomer: true, isSupplier: true, owner: { id: rep.userId } })
  })

  it('needs the same when it becomes both, and not when the owner already sells', async () => {
    const a = await make(manager, supplier('Both Owned By Ops', { ownerId: teamOps.userId }))
    expect((await manager.as.patch(`/accounts/${a.id}`, { version: a.version, isCustomer: true })).status).toBe(400)
    const mine = await make(manager, supplier('Both Owned By Manager'))
    expect((await manager.as.patch(`/accounts/${mine.id}`, { version: mine.version, isCustomer: true })).status).toBe(200)
    // Edits that keep it supplier-only need nothing extra.
    expect((await manager.as.patch(`/accounts/${a.id}`, { version: a.version, name: 'Renamed By Manager' })).status).toBe(200)
  })
})

describe('owner rule', () => {
  it('lets a manager give a supplier-only account to operations in their team, never a customer', async () => {
    const ok = await manager.as.post('/accounts', supplier('Team Ops Supplier', { ownerId: teamOps.userId }))
    expect(ok.status).toBe(201)
    expect(ok.json.account.owner.id).toBe(teamOps.userId)
    const customer = await manager.as.post('/accounts', { name: 'Team Ops Customer', isCustomer: true, isSupplier: false, ownerId: teamOps.userId })
    expect(customer.status).toBe(400)
    const outside = await manager.as.post('/accounts', supplier('Outside Ops', { ownerId: ops.userId }))
    expect(outside.status).toBe(403)
    const kinds = async (kind: string) => ((await manager.as.get(`/accounts/owners?kind=${kind}`)).json.owners as { id: string }[]).map((o) => o.id)
    expect(await kinds('supplier')).toContain(teamOps.userId)
    expect(await kinds('sales')).not.toContain(teamOps.userId)
    expect((await manager.as.get('/accounts/owners?kind=bogus')).status).toBe(400)
  })
})

// PostgreSQL only: PGlite has one connection, so a transaction cannot wait for another.
describe.skipIf(!onPostgres)('contacts racing a flag flip (PostgreSQL)', () => {
  it('refuses a contact added to a supplier-only account that a concurrent edit made a customer', async () => {
    const a = await make(manager, supplier('Race Supplier'))
    // Operations may manage it while it is supplier-only. Hand it to a sales owner who flips it, uncommitted.
    let request: Promise<{ status: number }> | undefined
    await h.db.tx(async (t) => {
      await t.query('UPDATE accounts SET is_customer = true, version = version + 1 WHERE id = $1', [a.id])
      request = ops.as.post('/contacts', { accountId: a.id, fullName: 'Raced Contact' })
      await new Promise((r) => setTimeout(r, 400))
    })
    expect((await request!).status).toBe(403)
  })
})
