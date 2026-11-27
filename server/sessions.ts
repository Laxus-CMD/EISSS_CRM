// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { createHash, randomBytes } from 'node:crypto'
import { capabilities, isRole, type Capabilities, type Role } from '../shared/access.ts'
import type { Queryable } from './db.ts'

/**
 * Server-side sessions. The browser holds a random 256-bit token in an HttpOnly cookie; the
 * database holds only its SHA-256. A session ends on sign-out, after SESSION_IDLE_HOURS without a
 * request, SESSION_TTL_HOURS after sign-in, or when the user is disabled.
 */

/** Who is making a request, read fresh from the database every time. */
export interface Actor {
  userId: string
  email: string
  name: string
  roles: Role[]
  employeeId: string | null
  hasReports: boolean
  caps: Capabilities
}

export const MAX_SESSIONS = 10

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export async function createSession(
  db: Queryable,
  userId: string,
  { ttlHours, ip, userAgent }: { ttlHours: number; ip?: string; userAgent?: string },
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000)
  await db.query('INSERT INTO sessions (id, user_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)', [
    hashToken(token),
    userId,
    expiresAt,
    ip ?? null,
    userAgent?.slice(0, 300) ?? null,
  ])
  // Signing in on one device too many ends the one unused the longest.
  await db.query(
    `DELETE FROM sessions WHERE id IN (
       SELECT id FROM sessions WHERE user_id = $1 AND id <> $2 ORDER BY last_seen_at DESC, created_at DESC OFFSET $3)`,
    [userId, hashToken(token), MAX_SESSIONS - 1],
  )
  return { token, expiresAt }
}

interface Row {
  id: string
  email: string
  name: string
  roles: string[]
  employee_id: string | null
  has_reports: boolean
  last_seen_at: Date
}

/** Loads a user's current roles and team. Used for every authenticated request, never cached. */
export async function loadActor(db: Queryable, userId: string): Promise<Actor | null> {
  const { rows } = await db.query<Omit<Row, 'last_seen_at'>>(
    `SELECT ${ACTOR_COLUMNS} FROM users u ${ACTOR_JOINS} WHERE u.id = $1 AND u.is_active GROUP BY u.id, e.id`,
    [userId],
  )
  return rows[0] ? toActor(rows[0]) : null
}

const ACTOR_COLUMNS = `u.id, u.email, u.name,
  coalesce(array_agg(r.key ORDER BY r.id) FILTER (WHERE r.key IS NOT NULL), '{}') AS roles,
  e.id AS employee_id,
  EXISTS (SELECT 1 FROM employees x WHERE x.manager_id = e.id AND x.status = 'active') AS has_reports`

const ACTOR_JOINS = `LEFT JOIN user_roles ur ON ur.user_id = u.id
  LEFT JOIN roles r ON r.id = ur.role_id
  LEFT JOIN employees e ON e.user_id = u.id`

function toActor(row: Omit<Row, 'last_seen_at'>): Actor {
  const roles = row.roles.filter(isRole)
  return {
    userId: row.id,
    email: row.email,
    name: row.name,
    roles,
    employeeId: row.employee_id,
    hasReports: row.has_reports,
    caps: capabilities(roles, row.has_reports),
  }
}

/** The actor behind a session token, if the session is still good and the user still active. */
export async function findSession(db: Queryable, token: string, idleHours: number): Promise<Actor | null> {
  const id = hashToken(token)
  const { rows } = await db.query<Row>(
    `SELECT s.last_seen_at, ${ACTOR_COLUMNS}
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       ${ACTOR_JOINS}
      WHERE s.id = $1
        AND s.expires_at > now()
        AND s.last_seen_at > now() - make_interval(secs => $2)
        AND u.is_active
      GROUP BY s.last_seen_at, u.id, e.id`,
    [id, idleHours * 3600],
  )
  const row = rows[0]
  if (!row) return null
  // Slide the idle window, at most once a minute to save writes.
  if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
    await db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [id])
  }
  return toActor(row)
}

export async function deleteSession(db: Queryable, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE id = $1', [hashToken(token)])
}

/** Signs a user out everywhere, optionally keeping the current session. */
export async function deleteUserSessions(db: Queryable, userId: string, keepToken?: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [userId, keepToken ? hashToken(keepToken) : ''])
}

export async function purgeExpiredSessions(db: Queryable, idleHours: number): Promise<void> {
  await db.query('DELETE FROM sessions WHERE expires_at <= now() OR last_seen_at <= now() - make_interval(secs => $1)', [
    idleHours * 3600,
  ])
}
