import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import type { Role } from '../../shared/access.ts'
import { createApp } from '../app.ts'
import { loadConfig, type Config } from '../config.ts'
import { connectDb, type Db } from '../db.ts'
import { migrate } from '../migrate.ts'
import { sameDatabase } from '../neonEnv.ts'
import { hashPassword } from '../password.ts'

export const ORIGIN = 'http://localhost:5173'
export const PASSWORD = 'Correct-Horse-Battery-9'

/**
 * A real API on a real database for each test file. In-memory PGlite by default. With
 * TEST_DATABASE_URL (see `npm run test:pg`) it is PostgreSQL, wiped clean first, so the same
 * tests prove the same behavior there. Files then run one at a time.
 */
export interface Harness {
  db: Db
  config: Config
  base: string
  close(): Promise<void>
}

export const onPostgres = Boolean(process.env.TEST_DATABASE_URL)

export async function startHarness(env: Record<string, string> = {}): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', SCRYPT_N: String(2 ** 10), APP_ORIGIN: ORIGIN, ...env })
  const url = process.env.TEST_DATABASE_URL
  const db = await connectDb(url ?? 'memory://', { poolMax: 6 })
  if (url) {
    // The next line wipes the database. Never let it be one the app or Neon scripts are aimed at.
    for (const k of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
      if (sameDatabase(url, process.env[k])) throw new Error(`TEST_DATABASE_URL is the same database as ${k}. Refusing to drop its schema.`)
    }
    await db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
  }
  await migrate(db)
  const server: Server = createApp(db, config, { log: { info() {}, error() {} }, limits: { loginPerIp: 10_000, loginPerEmail: 10_000 } }).listen(0)
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
  return {
    db,
    config,
    base,
    close: async () => {
      await new Promise((r) => server.close(r))
      await db.close()
    },
  }
}

export interface Response<T = any> {
  status: number
  headers: Headers
  json: T
  setCookie: string | null
}

/** A cookie-keeping client, like one browser tab. */
export function client(h: Harness) {
  let cookie = ''
  const call = async <T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response<T>> => {
    const res = await fetch(h.base + path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
    const set = res.headers.get('set-cookie')
    if (set) {
      const pair = set.split(';')[0]!
      cookie = pair.endsWith('=') ? '' : pair
    }
    const text = await res.text()
    return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null, setCookie: set }
  }
  return {
    call,
    get: <T = any>(path: string) => call<T>('GET', path),
    post: <T = any>(path: string, body: unknown = {}) => call<T>('POST', path, body),
    patch: <T = any>(path: string, body: unknown) => call<T>('PATCH', path, body),
    put: <T = any>(path: string, body: unknown) => call<T>('PUT', path, body),
    get cookie() {
      return cookie
    },
    set cookie(v: string) {
      cookie = v
    },
  }
}
export type Client = ReturnType<typeof client>

let counter = 0
const hashes = new Map<string, Promise<string>>()

export interface Person {
  userId: string
  employeeId: string | null
  email: string
  as: Client
}

/**
 * A user with roles, signed in. Pass `manager` to put them under someone in the reporting tree,
 * or `employee: false` for a login with no employee record.
 */
export async function person(
  h: Harness,
  roles: Role[],
  opts: { manager?: Person; employee?: boolean; name?: string; signIn?: boolean } = {},
): Promise<Person> {
  counter += 1
  const email = `${roles[0] ?? 'nobody'}.${counter}@harness.test`.replace('_', '-')
  if (!hashes.has(PASSWORD)) hashes.set(PASSWORD, hashPassword(PASSWORD, { N: 2 ** 10, r: 8, p: 1 }))
  const hash = await hashes.get(PASSWORD)!
  const name = opts.name ?? `Test ${roles.join(' ')} ${counter}`
  const { rows } = await h.db.query<{ id: string }>('INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id', [email, name, hash])
  const userId = rows[0]!.id
  if (roles.length) {
    await h.db.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = ANY($2::text[])', [userId, roles])
  }
  let employeeId: string | null = null
  if (opts.employee !== false) {
    const e = await h.db.query<{ id: string }>(
      'INSERT INTO employees (user_id, full_name, work_email, manager_id) VALUES ($1, $2, $3, $4) RETURNING id',
      [userId, name, email, opts.manager?.employeeId ?? null],
    )
    employeeId = e.rows[0]!.id
  }
  const as = client(h)
  if (opts.signIn !== false) {
    const res = await as.post('/auth/login', { email, password: PASSWORD })
    if (res.status !== 200) throw new Error(`Sign-in failed for ${email}: ${res.status} ${JSON.stringify(res.json)}`)
  }
  return { userId, employeeId, email, as }
}

/** Audit entries for a target, oldest first. */
export async function auditFor(h: Harness, targetId: string) {
  const { rows } = await h.db.query<{ action: string; actor_id: string | null; changes: Record<string, unknown> }>(
    'SELECT action, actor_id, changes FROM audit_log WHERE target_id = $1 ORDER BY id',
    [targetId],
  )
  return rows
}
