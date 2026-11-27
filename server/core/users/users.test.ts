// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLES } from '../../../shared/access.ts'
import { auditFor, client, onPostgres, PASSWORD, person, startHarness, type Harness, type Person } from '../../test/harness.ts'
import { audit, assertSafe } from '../audit/audit.ts'

let h: Harness
let admin: Person
beforeAll(async () => {
  h = await startHarness()
  admin = await person(h, ['admin'])
})
afterAll(() => h.close())

const NEW_PASSWORD = 'Fresh-Start-Password-7'

describe('admin user management', () => {
  it('is admin only, for every other role', async () => {
    for (const role of ROLES.filter((r) => r !== 'admin')) {
      const p = await person(h, [role])
      expect((await p.as.get('/admin/users')).status, role).toBe(403)
      expect((await p.as.post('/admin/users', { email: 'x@y.test', name: 'X', password: NEW_PASSWORD, roles: [] })).status, role).toBe(403)
      expect((await p.as.get('/admin/audit')).status, role).toBe(403)
    }
  })

  it('creates a user who can sign in, and logs it without the password', async () => {
    const res = await admin.as.post('/admin/users', { email: ' New.Rep@Harness.test ', name: 'New Rep', password: NEW_PASSWORD, roles: ['sales_rep', 'sales_rep'] })
    expect(res.status).toBe(201)
    expect(res.json.user).toMatchObject({ email: 'new.rep@harness.test', roles: ['sales_rep'], isActive: true, version: 1 })
    const signIn = await client(h).post('/auth/login', { email: 'new.rep@harness.test', password: NEW_PASSWORD })
    expect(signIn.status).toBe(200)
    const log = await auditFor(h, res.json.user.id)
    expect(log[0]).toMatchObject({ action: 'user.created', actor_id: admin.userId })
    expect(JSON.stringify(log)).not.toContain(NEW_PASSWORD)
  })

  it('refuses a duplicate email, weak passwords and unknown roles', async () => {
    const dup = await admin.as.post('/admin/users', { email: 'NEW.REP@harness.test', name: 'Again', password: NEW_PASSWORD, roles: [] })
    expect(dup.status).toBe(409)
    expect((await admin.as.post('/admin/users', { email: 'a@b.test', name: 'A', password: 'short', roles: [] })).json.fields.password).toBeTruthy()
    expect((await admin.as.post('/admin/users', { email: 'a@b.test', name: 'A', password: NEW_PASSWORD, roles: ['root'] })).status).toBe(400)
  })

  it('changes roles, which apply on the next request', async () => {
    const p = await person(h, ['sales_rep'])
    const u = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    const res = await admin.as.put(`/admin/users/${p.userId}/roles`, { version: u.version, roles: ['leadership'] })
    expect(res.status).toBe(200)
    expect(res.json.user.roles).toEqual(['leadership'])
    expect((await p.as.get('/auth/me')).json.caps.accountsRead).toBe('all')
    expect((await auditFor(h, p.userId)).at(-1)).toMatchObject({ action: 'user.roles_changed', changes: { roles: [['sales_rep'], ['leadership']] } })
  })

  it('never lets admins change their own roles or access', async () => {
    const me = (await admin.as.get(`/admin/users/${admin.userId}`)).json.user
    expect((await admin.as.put(`/admin/users/${admin.userId}/roles`, { version: me.version, roles: ['admin', 'leadership'] })).status).toBe(403)
    expect((await admin.as.post(`/admin/users/${admin.userId}/disable`, { version: me.version })).status).toBe(403)
  })

  it('turns off access and ends every session at once', async () => {
    const p = await person(h, ['sales_rep'])
    const second = client(h)
    await second.post('/auth/login', { email: p.email, password: PASSWORD })
    const u = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    const res = await admin.as.post(`/admin/users/${p.userId}/disable`, { version: u.version })
    expect(res.json.user.isActive).toBe(false)
    expect((await p.as.get('/auth/me')).status).toBe(401)
    expect((await second.get('/auth/me')).status).toBe(401)
    const { rows } = await h.db.query('SELECT 1 FROM sessions WHERE user_id = $1', [p.userId])
    expect(rows).toEqual([])
    expect((await client(h).post('/auth/login', { email: p.email, password: PASSWORD })).status).toBe(401)
    // Back on: they can sign in again.
    await admin.as.post(`/admin/users/${p.userId}/enable`, { version: res.json.user.version })
    expect((await client(h).post('/auth/login', { email: p.email, password: PASSWORD })).status).toBe(200)
  })

  it('resets a password and signs the user out', async () => {
    const p = await person(h, ['employee'])
    const u = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    expect((await admin.as.post(`/admin/users/${p.userId}/password`, { version: u.version, password: NEW_PASSWORD })).status).toBe(200)
    expect((await p.as.get('/auth/me')).status).toBe(401)
    expect((await client(h).post('/auth/login', { email: p.email, password: NEW_PASSWORD })).status).toBe(200)
  })
})

describe('versions', () => {
  it('refuse a save made from an old version and return the current record', async () => {
    const p = await person(h, ['employee'])
    const u = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    expect((await admin.as.patch(`/admin/users/${p.userId}`, { version: u.version, name: 'First Edit' })).status).toBe(200)
    const stale = await admin.as.patch(`/admin/users/${p.userId}`, { version: u.version, name: 'Second Edit' })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ name: 'First Edit', version: u.version + 1 })
    expect(stale.json.error).toMatch(/changed this user/)
  })

  it('let only one of two saves from the same version through', async () => {
    const p = await person(h, ['employee'])
    const other = await person(h, ['admin'])
    const u = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    const results = await Promise.all([
      admin.as.patch(`/admin/users/${p.userId}`, { version: u.version, name: 'From Tab A' }),
      other.as.put(`/admin/users/${p.userId}/roles`, { version: u.version, roles: ['hr'] }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const after = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    expect(after.version).toBe(u.version + 1)
  })

  it('leave no success audit entry when a save fails', async () => {
    const p = await person(h, ['employee'])
    const u = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    const before = (await auditFor(h, p.userId)).length
    expect((await admin.as.patch(`/admin/users/${p.userId}`, { version: u.version + 5, name: 'Ghost' })).status).toBe(409)
    expect((await admin.as.patch(`/admin/users/${p.userId}`, { version: u.version, email: admin.email })).status).toBe(409)
    expect((await auditFor(h, p.userId)).length).toBe(before)
  })
})

describe('the audit log', () => {
  it('is append-only, even for direct SQL', async () => {
    await expect(h.db.query("UPDATE audit_log SET action = 'x.y'")).rejects.toThrow(/append-only/)
    await expect(h.db.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/)
    await expect(h.db.query('TRUNCATE audit_log')).rejects.toThrow(/append-only/)
  })

  it('rolls the change back when its audit entry cannot be written', async () => {
    const p = await person(h, ['employee'])
    await expect(
      h.db.tx(async (t) => {
        await t.query("UPDATE users SET name = 'Should Not Stick' WHERE id = $1", [p.userId])
        await audit(t, { action: 'BAD ACTION' as never, actorId: admin.userId })
      }),
    ).rejects.toThrow()
    const { rows } = await h.db.query<{ name: string }>('SELECT name FROM users WHERE id = $1', [p.userId])
    expect(rows[0]!.name).not.toBe('Should Not Stick')
  })

  it('refuses anything that looks like a credential', () => {
    expect(() => assertSafe({ password: ['a', 'b'] })).toThrow()
    expect(() => assertSafe({ nested: { sessionToken: 'x' } })).toThrow()
    expect(() => assertSafe({ name: ['a', 'b'] })).not.toThrow()
  })

  it('is readable by admins, newest first, with paging', async () => {
    const res = await admin.as.get('/admin/audit?limit=2')
    expect(res.status).toBe(200)
    expect(res.json.events).toHaveLength(2)
    expect(Number(res.json.events[0].id)).toBeGreaterThan(Number(res.json.events[1].id))
    const next = await admin.as.get(`/admin/audit?limit=2&before=${res.json.next}`)
    expect(Number(next.json.events[0].id)).toBeLessThan(Number(res.json.events[1].id))
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('lets only one of many truly parallel saves from the same version through', async () => {
    const p = await person(h, ['employee'])
    const admins = await Promise.all([1, 2, 3, 4, 5].map(() => person(h, ['admin'])))
    const u = (await admin.as.get(`/admin/users/${p.userId}`)).json.user
    const results = await Promise.all(admins.map((a, i) => a.as.patch(`/admin/users/${p.userId}`, { version: u.version, name: `Racer ${i}` })))
    expect(results.filter((r) => r.status === 200)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409)).toHaveLength(4)
    const updates = (await auditFor(h, p.userId)).filter((e) => e.action === 'user.updated')
    expect(updates).toHaveLength(1)
  })
})
