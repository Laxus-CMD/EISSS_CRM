// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { person, startHarness, type Harness, type Person } from '../../test/harness.ts'

let h: Harness
let director: Person, manager: Person, rep: Person, rep2: Person, hr: Person, admin: Person, employee: Person, leadership: Person
let mine: string, theirs: string, archivedId: string

beforeAll(async () => {
  h = await startHarness()
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager, name: 'Zed Searchable Rep' })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  hr = await person(h, ['hr'])
  admin = await person(h, ['admin'])
  employee = await person(h, ['employee'])
  leadership = await person(h, ['leadership'])
  mine = (await rep.as.post('/accounts', { name: 'Quokka Team Co', isCustomer: true, isSupplier: false })).json.account.id
  theirs = (await rep2.as.post('/accounts', { name: 'Quokka Other Co', isCustomer: true, isSupplier: false })).json.account.id
  await rep.as.post('/contacts', { accountId: mine, fullName: 'Quinn Quokka' })
  await rep2.as.post('/contacts', { accountId: theirs, fullName: 'Quentin Quokka' })
  const a = (await rep.as.post('/accounts', { name: 'Quokka Gone Co', isCustomer: true, isSupplier: false })).json.account
  archivedId = a.id
  await rep.as.post(`/accounts/${a.id}/archive`, { version: a.version })
})
afterAll(() => h.close())

const search = async (p: Person, q: string) => {
  const res = await p.as.get(`/search?q=${encodeURIComponent(q)}`)
  expect(res.status).toBe(200)
  return res.json.hits as { kind: string; id: string; title: string }[]
}
const titles = async (p: Person, q: string, kind: string) => (await search(p, q)).filter((x) => x.kind === kind).map((x) => x.title).sort()

describe('search', () => {
  it('finds only what the lists would show, across teams', async () => {
    expect(await titles(rep, 'quokka', 'account')).toEqual(['Quokka Team Co'])
    expect(await titles(manager, 'quokka', 'account')).toEqual(['Quokka Team Co'])
    expect(await titles(rep2, 'quokka', 'account')).toEqual(['Quokka Other Co'])
    expect(await titles(director, 'quokka', 'account')).toEqual(['Quokka Other Co', 'Quokka Team Co'])
  })

  it('lets contacts follow their account', async () => {
    expect(await titles(rep, 'quokka', 'contact')).toEqual(['Quinn Quokka'])
    expect(await titles(rep2, 'quokka', 'contact')).toEqual(['Quentin Quokka'])
    expect(await titles(leadership, 'quokka', 'contact')).toEqual(['Quentin Quokka', 'Quinn Quokka'])
  })

  it('leaves archived accounts out', async () => {
    expect((await search(director, 'gone')).map((x) => x.id)).not.toContain(archivedId)
  })

  it('never searches a kind the person has no right to', async () => {
    for (const p of [hr, admin, employee]) expect(await titles(p, 'quokka', 'account')).toEqual([])
    expect(await titles(rep, 'searchable', 'user')).toEqual([])
    expect(await titles(admin, 'searchable', 'user')).toEqual(['Zed Searchable Rep'])
  })

  it('finds employees inside each person\'s employee scope', async () => {
    expect(await titles(manager, 'zed searchable', 'employee')).toEqual(['Zed Searchable Rep'])
    expect(await titles(rep2, 'zed searchable', 'employee')).toEqual([])
    expect(await titles(employee, 'zed searchable', 'employee')).toEqual([])
    expect(await titles(hr, 'zed searchable', 'employee')).toEqual(['Zed Searchable Rep'])
  })

  it('treats LIKE wildcards as plain text and needs two characters', async () => {
    expect(await search(director, '%%')).toEqual([])
    expect((await director.as.get('/search?q=q')).status).toBe(400)
  })
})

describe('Overview counts', () => {
  it('match the list totals for every role', async () => {
    for (const p of [rep, rep2, manager, director, leadership]) {
      const o = (await p.as.get('/overview')).json
      const list = (await p.as.get('/accounts')).json
      const contacts = (await p.as.get('/contacts')).json
      const people = (await p.as.get('/employees?status=active')).json
      expect(o.counts.accounts.open).toBe(list.total)
      expect(o.counts.contacts.open).toBe(contacts.total)
      expect(o.counts.employees.active).toBe(people.total)
      expect(o.accountsByOwner.reduce((s: number, x: { count: number }) => s + x.count, 0)).toBe(list.total)
    }
  })

  it('leave out sections a role cannot see, instead of showing zero', async () => {
    for (const p of [hr, admin, employee]) {
      const o = (await p.as.get('/overview')).json
      expect(o.counts.accounts).toBeUndefined()
      expect(o.accountsByOwner).toBeUndefined()
    }
    expect((await rep.as.get('/overview')).json.counts.users).toBeUndefined()
    expect((await admin.as.get('/overview')).json.counts.users.active).toBeGreaterThan(0)
  })

  it('raise real action items: a leaver who can still sign in, and accounts with no active owner', async () => {
    const leaver = await person(h, ['sales_rep'], { manager })
    const acct = (await leaver.as.post('/accounts', { name: 'Left Behind Co', isCustomer: true, isSupplier: false })).json.account
    const e = (await hr.as.get(`/employees/${leaver.employeeId}`)).json.employee
    await hr.as.patch(`/employees/${e.id}`, { version: e.version, status: 'inactive' })

    const forAdmin = (await admin.as.get('/overview')).json.actions
    expect(forAdmin.find((a: { id: string }) => a.id === 'inactive-login')?.items.map((i: { id: string }) => i.id)).toContain(leaver.employeeId)

    const u = (await admin.as.get(`/admin/users/${leaver.userId}`)).json.user
    await admin.as.post(`/admin/users/${leaver.userId}/disable`, { version: u.version })
    expect((await admin.as.get('/overview')).json.actions.find((a: { id: string }) => a.id === 'inactive-login')?.items ?? []).not.toContainEqual(expect.objectContaining({ id: leaver.employeeId }))

    const forManager = (await manager.as.get('/overview')).json.actions.find((a: { id: string }) => a.id === 'ownerless-accounts')
    expect(forManager.items.map((i: { id: string }) => i.id)).toEqual([acct.id])
    // Someone in another team does not get the job.
    const other = await person(h, ['sales_manager'], { manager: director })
    expect((await other.as.get('/overview')).json.actions.find((a: { id: string }) => a.id === 'ownerless-accounts')).toBeUndefined()
    // Reps cannot reassign, so it is not their action.
    expect((await rep.as.get('/overview')).json.actions).toEqual([])
  })
})
