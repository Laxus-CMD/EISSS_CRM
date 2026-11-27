import { employeesVisible, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { audit } from '../audit/audit.ts'
import { conflict, setClause } from '../versioned.ts'

/**
 * Basic employee records: name, work email, department, job title, manager and status. They
 * decide teams now and approvals later. No pay, IDs, address, birth date or health data.
 */

export type EmployeeStatus = 'active' | 'inactive'

export interface EmployeeRecord {
  id: string
  fullName: string
  workEmail: string
  jobTitle: string | null
  department: { id: string; name: string } | null
  manager: { id: string; fullName: string } | null
  status: EmployeeStatus
  /** The login linked to this person. Only shown to those who manage people or access. */
  user: { id: string; email: string; isActive: boolean } | null
  directReports: number
  isSample: boolean
  version: number
  createdAt: string
  updatedAt: string
}

interface Row {
  id: string
  full_name: string
  work_email: string
  job_title: string | null
  department_id: string | null
  department_name: string | null
  manager_id: string | null
  manager_name: string | null
  status: EmployeeStatus
  user_id: string | null
  user_email: string | null
  user_active: boolean | null
  direct_reports: number
  is_sample: boolean
  version: number
  created_at: Date
  updated_at: Date
}

const SELECT = `
  SELECT e.id, e.full_name, e.work_email, e.job_title, e.department_id, d.name AS department_name,
         e.manager_id, m.full_name AS manager_name, e.status, e.user_id, u.email AS user_email, u.is_active AS user_active,
         (SELECT count(*)::int FROM employees r WHERE r.manager_id = e.id AND r.status = 'active') AS direct_reports,
         e.is_sample, e.version, e.created_at, e.updated_at
    FROM employees e
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN employees m ON m.id = e.manager_id
    LEFT JOIN users u ON u.id = e.user_id`

function toRecord(r: Row, actor: Actor): EmployeeRecord {
  const showUser = actor.caps.employeesLink || actor.caps.employeesWrite || r.user_id === actor.userId
  return {
    id: r.id,
    fullName: r.full_name,
    workEmail: r.work_email,
    jobTitle: r.job_title,
    department: r.department_id ? { id: r.department_id, name: r.department_name! } : null,
    manager: r.manager_id ? { id: r.manager_id, fullName: r.manager_name! } : null,
    status: r.status,
    user: showUser && r.user_id ? { id: r.user_id, email: r.user_email!, isActive: r.user_active! } : null,
    directReports: r.direct_reports,
    isSample: r.is_sample,
    version: r.version,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  }
}

export interface EmployeeFilter {
  pattern: string | null
  status?: EmployeeStatus
  departmentId?: string
  limit: number
  offset: number
}

export function employeeWhere(actor: Actor, p: Params, f: Omit<EmployeeFilter, 'limit' | 'offset'>): string {
  return [
    employeesVisible(actor, p),
    ...(f.status ? [`e.status = ${p.add(f.status)}`] : []),
    ...(f.departmentId ? [`e.department_id = ${p.add(f.departmentId)}`] : []),
    ...(f.pattern ? [`(e.full_name ILIKE ${p.add(f.pattern)} OR e.work_email ILIKE ${p.add(f.pattern)} OR e.job_title ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

export async function countEmployees(t: Queryable, actor: Actor, f: Omit<EmployeeFilter, 'limit' | 'offset'>): Promise<number> {
  const p = new Params()
  const { rows } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM employees e WHERE ${employeeWhere(actor, p, f)}`, p.values)
  return rows[0]!.n
}

export async function listEmployees(t: Queryable, actor: Actor, f: EmployeeFilter) {
  const p = new Params()
  const where = employeeWhere(actor, p, f)
  const { rows } = await t.query<Row>(
    `${SELECT} WHERE ${where} ORDER BY e.status, lower(e.full_name), e.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`,
    p.values,
  )
  return { employees: rows.map((r) => toRecord(r, actor)), total: await countEmployees(t, actor, f) }
}

export async function getEmployee(t: Queryable, actor: Actor, id: string): Promise<EmployeeRecord> {
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${SELECT} WHERE e.id = $1 AND ${employeesVisible(actor, p)}`, p.values)
  if (!rows[0]) throw notFound('employee')
  return toRecord(rows[0], actor)
}

export interface EmployeeInput {
  fullName: string
  workEmail: string
  jobTitle: string | null
  departmentId: string | null
  managerId: string | null
  status: EmployeeStatus
  userId: string | null
}

const COLUMNS = {
  fullName: 'full_name',
  workEmail: 'work_email',
  jobTitle: 'job_title',
  departmentId: 'department_id',
  managerId: 'manager_id',
  status: 'status',
  userId: 'user_id',
}

/** HR edits the record. Admins may only link a login and set the manager. */
function checkRights(actor: Actor, patch: Partial<EmployeeInput>) {
  const hrFields = (['fullName', 'workEmail', 'jobTitle', 'departmentId', 'status'] as const).filter((k) => patch[k] !== undefined)
  if (hrFields.length && !actor.caps.employeesWrite) throw forbidden()
  if (patch.managerId !== undefined && !actor.caps.employeesWrite && !actor.caps.employeesLink) throw forbidden()
  if (patch.userId !== undefined && !actor.caps.employeesLink) throw forbidden()
}

/**
 * Manager changes take turns (one lock for the whole tree), so two changes at once cannot build a
 * loop between them. The trigger in 002_people.sql refuses any loop that gets past this.
 */
async function checkManager(t: Queryable, employeeId: string | null, managerId: string | null) {
  if (!managerId) return
  await t.query('SELECT pg_advisory_xact_lock(727201)')
  const { rows } = await t.query<{ ok: boolean; loop: boolean }>(
    // A loop: the new manager is the employee, or sits somewhere below them.
    `SELECT true AS ok, ($2::uuid IS NOT NULL AND ($1::uuid = $2::uuid OR $1::uuid IN (SELECT id FROM employee_subtree($2::uuid)))) AS loop
       FROM employees WHERE id = $1`,
    [managerId, employeeId],
  )
  if (!rows[0]) throw new HttpError(400, 'Check the highlighted fields.', { fields: { managerId: 'Unknown manager.' } })
  if (rows[0].loop) throw new HttpError(400, 'Check the highlighted fields.', { fields: { managerId: 'That person reports to this employee, so they cannot be their manager.' } })
}

async function checkDepartment(t: Queryable, departmentId: string | null | undefined) {
  if (!departmentId) return
  const { rows } = await t.query('SELECT 1 FROM departments WHERE id = $1 AND archived_at IS NULL', [departmentId])
  if (!rows[0]) throw new HttpError(400, 'Check the highlighted fields.', { fields: { departmentId: 'Pick an open department.' } })
}

async function checkUser(t: Queryable, userId: string | null | undefined, employeeId: string | null) {
  if (!userId) return
  const { rows } = await t.query<{ taken: string | null }>(
    'SELECT (SELECT id FROM employees WHERE user_id = u.id AND id IS DISTINCT FROM $2) AS taken FROM users u WHERE u.id = $1',
    [userId, employeeId],
  )
  if (!rows[0]) throw new HttpError(400, 'Check the highlighted fields.', { fields: { userId: 'Unknown user.' } })
  if (rows[0].taken) throw new HttpError(409, 'That login already belongs to another employee record.', { fields: { userId: 'Already linked.' } })
}

const uniqueEmail = (err: unknown) => {
  const { code, constraint, message } = err as { code?: string; constraint?: string; message?: string }
  if (code === '23505') {
    return new HttpError(409, 'Another employee already has this work email.', { fields: { workEmail: 'Already in use.' } })
  }
  if (code === '23514' && (constraint === 'employees_manager_loop' || message === 'manager loop')) {
    return new HttpError(400, 'Check the highlighted fields.', { fields: { managerId: 'That would make a reporting loop.' } })
  }
  return err
}

/** Which fields changed. Values are kept only for fields that say nothing personal. */
function auditChanges(before: EmployeeRecord | null, patch: Partial<EmployeeInput>) {
  const out: Record<string, unknown> = {}
  const old: Partial<Record<keyof EmployeeInput, unknown>> = before
    ? { departmentId: before.department?.id ?? null, managerId: before.manager?.id ?? null, status: before.status, jobTitle: before.jobTitle, userId: before.user?.id ?? null }
    : {}
  for (const k of ['departmentId', 'managerId', 'status', 'jobTitle', 'userId'] as const) {
    if (patch[k] !== undefined && (patch[k] ?? null) !== (old[k] ?? null)) out[k] = [old[k] ?? null, patch[k] ?? null]
  }
  if (patch.fullName !== undefined && patch.fullName !== before?.fullName) out.fullName = 'changed'
  if (patch.workEmail !== undefined && patch.workEmail !== before?.workEmail) out.workEmail = 'changed'
  return out
}

export async function createEmployee(t: Queryable, actor: Actor, input: EmployeeInput, ip?: string): Promise<EmployeeRecord> {
  if (!actor.caps.employeesWrite) throw forbidden()
  if (input.userId) checkRights(actor, { userId: input.userId })
  await checkDepartment(t, input.departmentId)
  await checkManager(t, null, input.managerId)
  await checkUser(t, input.userId, null)
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO employees (full_name, work_email, job_title, department_id, manager_id, status, user_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [input.fullName, input.workEmail, input.jobTitle, input.departmentId, input.managerId, input.status, input.userId, actor.userId],
    )
    id = rows[0]!.id
  } catch (err) {
    throw uniqueEmail(err)
  }
  await audit(t, { action: 'employee.created', actorId: actor.userId, targetType: 'employee', targetId: id, changes: auditChanges(null, input), ip })
  return getEmployee(t, actor, id)
}

export async function updateEmployee(t: Queryable, actor: Actor, id: string, version: number, patch: Partial<EmployeeInput>, ip?: string) {
  checkRights(actor, patch)
  const before = await getEmployee(t, actor, id)
  await checkDepartment(t, patch.departmentId)
  if (patch.managerId !== undefined) await checkManager(t, id, patch.managerId)
  if (patch.userId !== undefined) await checkUser(t, patch.userId, id)
  const { sql, params } = setClause(patch, COLUMNS)
  let rows
  try {
    rows = (await t.query(`UPDATE employees SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])).rows
  } catch (err) {
    throw uniqueEmail(err)
  }
  if (!rows[0]) throw conflict(await getEmployee(t, actor, id), 'employee record')
  await audit(t, { action: 'employee.updated', actorId: actor.userId, targetType: 'employee', targetId: id, changes: auditChanges(before, patch), ip })
  return getEmployee(t, actor, id)
}

// Departments

export interface DepartmentRecord {
  id: string
  name: string
  activeEmployees: number
  isSample: boolean
  version: number
  archivedAt: string | null
}

export async function listDepartments(t: Queryable, includeArchived: boolean): Promise<DepartmentRecord[]> {
  const { rows } = await t.query<{ id: string; name: string; active_employees: number; is_sample: boolean; version: number; archived_at: Date | null }>(
    `SELECT d.id, d.name, d.is_sample, d.version, d.archived_at,
            (SELECT count(*)::int FROM employees e WHERE e.department_id = d.id AND e.status = 'active') AS active_employees
       FROM departments d
      WHERE $1 OR d.archived_at IS NULL
      ORDER BY d.archived_at IS NOT NULL, lower(d.name)`,
    [includeArchived],
  )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    activeEmployees: r.active_employees,
    isSample: r.is_sample,
    version: r.version,
    archivedAt: r.archived_at ? new Date(r.archived_at).toISOString() : null,
  }))
}

async function getDepartment(t: Queryable, id: string) {
  const all = await listDepartments(t, true)
  const d = all.find((x) => x.id === id)
  if (!d) throw notFound('department')
  return d
}

const uniqueName = (err: unknown) =>
  (err as { code?: string }).code === '23505' ? new HttpError(409, 'An open department already has this name.', { fields: { name: 'Already in use.' } }) : err

export async function createDepartment(t: Queryable, actor: Actor, name: string, ip?: string) {
  if (!actor.caps.employeesWrite) throw forbidden()
  let id: string
  try {
    id = (await t.query<{ id: string }>('INSERT INTO departments (name, created_by) VALUES ($1, $2) RETURNING id', [name, actor.userId])).rows[0]!.id
  } catch (err) {
    throw uniqueName(err)
  }
  await audit(t, { action: 'department.created', actorId: actor.userId, targetType: 'department', targetId: id, changes: { name: [null, name] }, ip })
  return getDepartment(t, id)
}

export async function renameDepartment(t: Queryable, actor: Actor, id: string, version: number, name: string, ip?: string) {
  if (!actor.caps.employeesWrite) throw forbidden()
  const before = await getDepartment(t, id)
  let rows
  try {
    rows = (await t.query('UPDATE departments SET name = $3, version = version + 1, updated_at = now() WHERE id = $1 AND version = $2 RETURNING id', [id, version, name])).rows
  } catch (err) {
    throw uniqueName(err)
  }
  if (!rows[0]) throw conflict(await getDepartment(t, id), 'department')
  await audit(t, { action: 'department.updated', actorId: actor.userId, targetType: 'department', targetId: id, changes: { name: [before.name, name] }, ip })
  return getDepartment(t, id)
}

export async function setDepartmentArchived(t: Queryable, actor: Actor, id: string, version: number, archived: boolean, ip?: string) {
  if (!actor.caps.employeesWrite) throw forbidden()
  const before = await getDepartment(t, id)
  if (archived && before.activeEmployees > 0) {
    throw new HttpError(400, `Move the ${before.activeEmployees} active employees to another department first.`)
  }
  let rows
  try {
    rows = (
      await t.query(
        `UPDATE departments SET archived_at = ${archived ? 'now()' : 'NULL'}, archived_by = ${archived ? '$3' : 'NULL'}, version = version + 1, updated_at = now()
          WHERE id = $1 AND version = $2 RETURNING id`,
        archived ? [id, version, actor.userId] : [id, version],
      )
    ).rows
  } catch (err) {
    throw uniqueName(err)
  }
  if (!rows[0]) throw conflict(await getDepartment(t, id), 'department')
  await audit(t, { action: archived ? 'department.archived' : 'department.restored', actorId: actor.userId, targetType: 'department', targetId: id, ip })
  return getDepartment(t, id)
}
