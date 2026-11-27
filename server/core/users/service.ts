import { isRole, type Role } from '../../../shared/access.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import { deleteUserSessions, type Actor } from '../../sessions.ts'
import { audit, diff } from '../audit/audit.ts'
import { conflict, setClause } from '../versioned.ts'

/** Users, their roles and their access. Only admins reach these, through server/core/users/routes.ts. */

export interface UserRecord {
  id: string
  email: string
  name: string
  isActive: boolean
  roles: Role[]
  lastLoginAt: string | null
  createdAt: string
  version: number
  employee: { id: string; fullName: string } | null
}

interface Row {
  id: string
  email: string
  name: string
  is_active: boolean
  roles: string[]
  last_login_at: Date | null
  created_at: Date
  version: number
  employee_id: string | null
  employee_name: string | null
  total?: number
}

const SELECT = `
  SELECT u.id, u.email, u.name, u.is_active, u.last_login_at, u.created_at, u.version,
         coalesce(array_agg(r.key ORDER BY r.id) FILTER (WHERE r.key IS NOT NULL), '{}') AS roles,
         e.id AS employee_id, e.full_name AS employee_name
    FROM users u
    LEFT JOIN user_roles ur ON ur.user_id = u.id
    LEFT JOIN roles r ON r.id = ur.role_id
    LEFT JOIN employees e ON e.user_id = u.id`

const toRecord = (r: Row): UserRecord => ({
  id: r.id,
  email: r.email,
  name: r.name,
  isActive: r.is_active,
  roles: r.roles.filter(isRole),
  lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
  createdAt: new Date(r.created_at).toISOString(),
  version: r.version,
  employee: r.employee_id ? { id: r.employee_id, fullName: r.employee_name! } : null,
})

function requireAdmin(actor: Actor) {
  if (!actor.caps.usersAdmin) throw forbidden()
}

export async function listUsers(t: Queryable, actor: Actor, q: { pattern: string | null; limit: number; offset: number }) {
  requireAdmin(actor)
  const { rows } = await t.query<Row>(
    `${SELECT}
      WHERE $1::text IS NULL OR u.email ILIKE $1 OR u.name ILIKE $1
      GROUP BY u.id, e.id
      ORDER BY u.is_active DESC, lower(u.name), u.id
      LIMIT $2 OFFSET $3`,
    [q.pattern, q.limit, q.offset],
  )
  const { rows: count } = await t.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM users u WHERE $1::text IS NULL OR u.email ILIKE $1 OR u.name ILIKE $1',
    [q.pattern],
  )
  return { users: rows.map(toRecord), total: count[0]!.n }
}

export async function getUser(t: Queryable, actor: Actor, id: string, lock = false): Promise<UserRecord> {
  requireAdmin(actor)
  // FOR UPDATE cannot sit next to GROUP BY, so the row is locked on its own first.
  if (lock) await t.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [id])
  const { rows } = await t.query<Row>(`${SELECT} WHERE u.id = $1 GROUP BY u.id, e.id`, [id])
  if (!rows[0]) throw notFound('user')
  return toRecord(rows[0])
}

async function writeRoles(t: Queryable, userId: string, roles: Role[], grantedBy: string) {
  await t.query('DELETE FROM user_roles WHERE user_id = $1', [userId])
  if (roles.length) {
    await t.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1, r.id, $3 FROM roles r WHERE r.key = ANY($2::text[])`,
      [userId, roles, grantedBy],
    )
  }
}

export interface NewUser {
  email: string
  name: string
  /** Hashed before the transaction starts, so scrypt never holds it open. */
  passwordHash: string
  roles: Role[]
}

export async function createUser(t: Queryable, actor: Actor, input: NewUser, ip?: string): Promise<UserRecord> {
  requireAdmin(actor)
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT ((lower(email))) DO NOTHING RETURNING id`,
    [input.email, input.name, input.passwordHash],
  )
  if (!rows[0]) throw new HttpError(409, 'A user with this email already exists.', { fields: { email: 'Already in use.' } })
  const id = rows[0].id
  await writeRoles(t, id, input.roles, actor.userId)
  await audit(t, {
    action: 'user.created',
    actorId: actor.userId,
    targetType: 'user',
    targetId: id,
    changes: { email: [null, input.email], name: [null, input.name], roles: [[], input.roles] },
    ip,
  })
  return getUser(t, actor, id)
}

export async function updateUser(
  t: Queryable,
  actor: Actor,
  id: string,
  version: number,
  patch: { name?: string; email?: string },
  ip?: string,
): Promise<UserRecord> {
  requireAdmin(actor)
  const before = await getUser(t, actor, id)
  const { sql, params } = setClause(patch, { name: 'name', email: 'email' })
  let updated
  try {
    updated = await t.query(`UPDATE users SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      throw new HttpError(409, 'A user with this email already exists.', { fields: { email: 'Already in use.' } })
    }
    throw err
  }
  if (!updated.rows[0]) throw conflict(before, 'user')
  await audit(t, { action: 'user.updated', actorId: actor.userId, targetType: 'user', targetId: id, changes: diff(before, patch, ['name', 'email']), ip })
  return getUser(t, actor, id)
}

/** Nobody changes their own roles or access. Another admin must. */
function notSelf(actor: Actor, id: string) {
  if (actor.userId === id) throw new HttpError(403, 'You cannot change your own roles or access. Ask another admin.')
}

/** At least one active admin must remain. Locks the admins so two removals cannot race past this. */
async function keepOneAdmin(t: Queryable, losingId: string) {
  const { rows } = await t.query<{ id: string }>(
    `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id
      WHERE ur.role_id = (SELECT id FROM roles WHERE key = 'admin') AND u.is_active
      ORDER BY u.id FOR UPDATE OF u`,
  )
  if (!rows.some((r) => r.id !== losingId)) throw new HttpError(400, 'There must be at least one active admin.')
}

/** Bumps the version, or reports a conflict with the record as it is now. */
async function bump(t: Queryable, actor: Actor, id: string, version: number, extra = '') {
  const { rows } = await t.query(
    `UPDATE users SET version = version + 1, updated_at = now()${extra} WHERE id = $1 AND version = $2 RETURNING id`,
    [id, version],
  )
  if (!rows[0]) throw conflict(await getUser(t, actor, id), 'user')
}

export async function setRoles(t: Queryable, actor: Actor, id: string, version: number, roles: Role[], ip?: string) {
  requireAdmin(actor)
  notSelf(actor, id)
  const before = await getUser(t, actor, id, true)
  if (before.roles.includes('admin') && !roles.includes('admin')) await keepOneAdmin(t, id)
  await bump(t, actor, id, version)
  await writeRoles(t, id, roles, actor.userId)
  await audit(t, { action: 'user.roles_changed', actorId: actor.userId, targetType: 'user', targetId: id, changes: { roles: [before.roles, roles] }, ip })
  return getUser(t, actor, id)
}

/** Turning off access also ends every session at once. */
export async function setActive(t: Queryable, actor: Actor, id: string, version: number, active: boolean, ip?: string) {
  requireAdmin(actor)
  notSelf(actor, id)
  const before = await getUser(t, actor, id, true)
  if (before.isActive === active) return before
  if (!active && before.roles.includes('admin')) await keepOneAdmin(t, id)
  await bump(
    t,
    actor,
    id,
    version,
    active ? ', is_active = true, disabled_at = NULL, failed_logins = 0, locked_until = NULL' : ', is_active = false, disabled_at = now()',
  )
  if (!active) await deleteUserSessions(t, id)
  await audit(t, { action: active ? 'user.enabled' : 'user.disabled', actorId: actor.userId, targetType: 'user', targetId: id, ip })
  return getUser(t, actor, id)
}

/** For a forgotten password: there is no email reset yet. Ends the user's sessions. */
export async function resetPassword(t: Queryable, actor: Actor, id: string, version: number, passwordHash: string, ip?: string) {
  requireAdmin(actor)
  notSelf(actor, id)
  await getUser(t, actor, id, true)
  await bump(t, actor, id, version)
  await t.query('UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1', [id, passwordHash])
  await deleteUserSessions(t, id)
  // The new password itself is never logged.
  await audit(t, { action: 'user.password_reset', actorId: actor.userId, targetType: 'user', targetId: id, ip })
  return getUser(t, actor, id)
}
