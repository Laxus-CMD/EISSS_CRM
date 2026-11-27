// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../../test/harness.ts'

/**
 *   boss (employee)
 *   └── lead (employee)
 *       └── worker (employee)
 *   other (employee)
 */
let h: Harness
let boss: Person, lead: Person, worker: Person, other: Person, hr: Person, admin: Person, leadership: Person, rep: Person

beforeAll(async () => {
  h = await startHarness()
  boss = await person(h, ['employee'])
  lead = await person(h, ['employee'], { manager: boss })
  worker = await person(h, ['employee'], { manager: lead })
  other = await person(h, ['employee'])
  hr = await person(h, ['hr'])
  admin = await person(h, ['admin'])
  leadership = await person(h, ['leadership'])
  rep = await person(h, ['sales_rep'], { manager: lead })
})
afterAll(() => h.close())

const visible = async (p: Person) => ((await p.as.get('/employees')).json.employees as { id: string }[]).map((e) => e.id).sort()

describe('who sees which employee records', () => {
  it('everyone sees their own record', async () => {
    expect(await visible(other)).toEqual([other.employeeId])
    expect(await visible(worker)).toEqual([worker.employeeId])
  })

  it('anyone with reports sees their whole reporting tree', async () => {
    expect(await visible(lead)).toEqual([lead.employeeId, worker.employeeId, rep.employeeId].sort())
    expect(await visible(boss)).toEqual([boss.employeeId, lead.employeeId, worker.employeeId, rep.employeeId].sort())
  })

  it('HR, admins and leadership see everyone', async () => {
    for (const p of [hr, admin, leadership]) expect((await visible(p)).length).toBeGreaterThanOrEqual(8)
  })

  it('answers 404 for a record outside your scope', async () => {
    expect((await worker.as.get(`/employees/${lead.employeeId}`)).status).toBe(404)
    expect((await other.as.get(`/employees/${boss.employeeId}`)).status).toBe(404)
    expect((await boss.as.get(`/employees/${worker.employeeId}`)).status).toBe(200)
  })

  it('hides which login belongs to someone from managers', async () => {
    const asBoss = (await boss.as.get(`/employees/${worker.employeeId}`)).json.employee
    const asHr = (await hr.as.get(`/employees/${worker.employeeId}`)).json.employee
    expect(asBoss.user).toBeNull()
    expect(asHr.user.id).toBe(worker.userId)
  })

  it('never returns pay, IDs, address, birth date or health fields', async () => {
    const e = (await hr.as.get(`/employees/${worker.employeeId}`)).json.employee
    expect(Object.keys(e).sort()).toEqual(
      ['createdAt', 'department', 'directReports', 'fullName', 'id', 'isSample', 'jobTitle', 'manager', 'status', 'updatedAt', 'user', 'version', 'workEmail'].sort(),
    )
  })
})

describe('changing employee records', () => {
  it('is for HR', async () => {
    const res = await hr.as.post('/employees', { fullName: 'New Hire', workEmail: 'new.hire@harness.test', managerId: lead.employeeId })
    expect(res.status).toBe(201)
    const e = res.json.employee
    expect((await hr.as.patch(`/employees/${e.id}`, { version: e.version, jobTitle: 'Analyst' })).status).toBe(200)
    for (const p of [boss, leadership, rep, worker]) {
      expect((await p.as.post('/employees', { fullName: 'X', workEmail: 'x@harness.test' })).status).toBe(403)
    }
    expect((await worker.as.patch(`/employees/${worker.employeeId}`, { version: 1, jobTitle: 'Boss' })).status).toBe(403)
  })

  it('lets admins set the manager and the linked login, and nothing else', async () => {
    const e = (await hr.as.post('/employees', { fullName: 'Link Me', workEmail: 'link.me@harness.test' })).json.employee
    const linked = await admin.as.patch(`/employees/${e.id}`, { version: e.version, managerId: boss.employeeId })
    expect(linked.status).toBe(200)
    expect((await admin.as.patch(`/employees/${e.id}`, { version: linked.json.employee.version, fullName: 'Renamed' })).status).toBe(403)
    expect((await hr.as.patch(`/employees/${e.id}`, { version: linked.json.employee.version, userId: other.userId })).status).toBe(403)
  })

  it('refuses a manager loop, with a reason, and the database refuses one too', async () => {
    const b = (await hr.as.get(`/employees/${boss.employeeId}`)).json.employee
    const res = await hr.as.patch(`/employees/${boss.employeeId}`, { version: b.version, managerId: worker.employeeId })
    expect(res.status).toBe(400)
    expect(res.json.fields.managerId).toMatch(/reports to this employee/)
    await expect(h.db.query('UPDATE employees SET manager_id = $2 WHERE id = $1', [boss.employeeId, worker.employeeId])).rejects.toThrow(/manager loop/)
  })

  it('logs changes without personal values', async () => {
    const e = (await hr.as.post('/employees', { fullName: 'Quiet Person', workEmail: 'quiet@harness.test' })).json.employee
    await hr.as.patch(`/employees/${e.id}`, { version: e.version, fullName: 'Quieter Person', status: 'inactive' })
    const log = await auditFor(h, e.id)
    expect(log.map((x) => x.action)).toEqual(['employee.created', 'employee.updated'])
    const text = JSON.stringify(log)
    expect(text).not.toContain('Quiet Person')
    expect(text).not.toContain('Quieter Person')
    expect(text).not.toContain('quiet@harness.test')
    expect(log[1]!.changes).toMatchObject({ fullName: 'changed', status: ['active', 'inactive'] })
  })

  it('refuses a duplicate work email and a stale version', async () => {
    expect((await hr.as.post('/employees', { fullName: 'Dup', workEmail: worker.email.toUpperCase() })).status).toBe(409)
    const e = (await hr.as.get(`/employees/${other.employeeId}`)).json.employee
    expect((await hr.as.patch(`/employees/${e.id}`, { version: e.version, jobTitle: 'One' })).status).toBe(200)
    const stale = await hr.as.patch(`/employees/${e.id}`, { version: e.version, jobTitle: 'Two' })
    expect(stale.status).toBe(409)
    expect(stale.json.current.jobTitle).toBe('One')
  })
})

describe('teams follow the reporting tree at once', () => {
  it('moving a rep to another manager moves their accounts out of the old team', async () => {
    const mgrA = await person(h, ['sales_manager'])
    const mgrB = await person(h, ['sales_manager'])
    const seller = await person(h, ['sales_rep'], { manager: mgrA })
    const account = (await seller.as.post('/accounts', { name: 'Follows Co', isCustomer: true, isSupplier: false })).json.account
    expect((await mgrA.as.get(`/accounts/${account.id}`)).status).toBe(200)
    expect((await mgrB.as.get(`/accounts/${account.id}`)).status).toBe(404)
    const e = (await hr.as.get(`/employees/${seller.employeeId}`)).json.employee
    expect((await hr.as.patch(`/employees/${e.id}`, { version: e.version, managerId: mgrB.employeeId })).status).toBe(200)
    expect((await mgrA.as.get(`/accounts/${account.id}`)).status).toBe(404)
    expect((await mgrB.as.get(`/accounts/${account.id}`)).status).toBe(200)
  })
})

describe('departments', () => {
  it('are readable by everyone and changed only by HR', async () => {
    const d = await hr.as.post('/departments', { name: 'Logistics' })
    expect(d.status).toBe(201)
    expect(((await worker.as.get('/departments')).json.departments as { name: string }[]).map((x) => x.name)).toContain('Logistics')
    expect((await admin.as.post('/departments', { name: 'Shadow' })).status).toBe(403)
    expect((await hr.as.post('/departments', { name: 'logistics' })).status).toBe(409)
  })

  it('cannot be archived while people are still in them', async () => {
    const d = (await hr.as.post('/departments', { name: 'Field' })).json.department
    const e = (await hr.as.post('/employees', { fullName: 'Field Worker', workEmail: 'field@harness.test', departmentId: d.id })).json.employee
    expect((await hr.as.post(`/departments/${d.id}/archive`, { version: d.version })).status).toBe(400)
    await hr.as.patch(`/employees/${e.id}`, { version: e.version, departmentId: null })
    expect((await hr.as.post(`/departments/${d.id}/archive`, { version: d.version })).status).toBe(200)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('never lets two opposite manager changes at once build a loop', async () => {
    for (let round = 0; round < 5; round++) {
      const a = (await hr.as.post('/employees', { fullName: `Loop A ${round}`, workEmail: `loop.a${round}@harness.test` })).json.employee
      const b = (await hr.as.post('/employees', { fullName: `Loop B ${round}`, workEmail: `loop.b${round}@harness.test` })).json.employee
      const hr2 = await person(h, ['hr'])
      const results = await Promise.all([
        hr.as.patch(`/employees/${a.id}`, { version: a.version, managerId: b.id }),
        hr2.as.patch(`/employees/${b.id}`, { version: b.version, managerId: a.id }),
      ])
      expect(results.map((r) => r.status).sort()).toEqual([200, 400])
      const { rows } = await h.db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM employees WHERE (id = $1 AND manager_id = $2) OR (id = $2 AND manager_id = $1)',
        [a.id, b.id],
      )
      expect(rows[0]!.n).toBe(1)
    }
  })
})
