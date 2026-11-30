/**
 * Checks for the Neon setup. Pure functions over strings, so tests need no database and no files.
 * Nothing here prints or returns a password.
 */

const URL_RE = /^postgres(ql)?:\/\//

interface Parsed {
  host: string
  database: string
  user: string
}

function parse(url: string | undefined): Parsed | undefined {
  if (!url || !URL_RE.test(url)) return undefined
  try {
    const u = new URL(url)
    return { host: u.hostname.toLowerCase(), database: decodeURIComponent(u.pathname.replace(/^\//, '')), user: decodeURIComponent(u.username) }
  } catch {
    return undefined
  }
}

/** Neon puts `-pooler` after the endpoint name. The pooled and direct addresses are the same database. */
const endpoint = (host: string) => host.replace(/-pooler(?=\.)/, '')

/** True when both URLs point at the same database, whatever the user, password or pooling. */
export function sameDatabase(a: string | undefined, b: string | undefined): boolean {
  const x = parse(a)
  const y = parse(b)
  return Boolean(x && y && endpoint(x.host) === endpoint(y.host) && x.database === y.database)
}

export interface NeonCheck {
  problems: string[]
  warnings: string[]
  /** Safe to print: no credentials. */
  target?: string
}

/**
 * `fileEnv` is what `.env.local` holds. `env` is what the process actually sees. If they differ for
 * a Neon URL, something else (the shell, or another env file) is choosing the database.
 */
export function checkNeonEnv(env: Record<string, string | undefined>, fileEnv: Record<string, string | undefined>): NeonCheck {
  const problems: string[] = []
  const warnings: string[] = []
  const pooled = parse(env.DATABASE_URL)
  const direct = parse(env.DATABASE_URL_UNPOOLED)

  if (!env.DATABASE_URL) problems.push('DATABASE_URL (the pooled address, used by the API) is not set.')
  else if (!pooled) problems.push('DATABASE_URL is not a postgres:// URL.')
  if (!env.DATABASE_URL_UNPOOLED) problems.push('DATABASE_URL_UNPOOLED (the direct address, used for migrations) is not set.')
  else if (!direct) problems.push('DATABASE_URL_UNPOOLED is not a postgres:// URL.')

  for (const k of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
    if (fileEnv[k] !== undefined && env[k] !== fileEnv[k]) {
      problems.push(`${k} differs from .env.local. The shell or another env file is overriding it, so the target is unclear. Unset it there.`)
    }
  }

  if (pooled && direct) {
    if (!/-pooler(\.|$)/.test(pooled.host)) problems.push('DATABASE_URL should be the pooled address (the host name contains "-pooler").')
    if (/-pooler(\.|$)/.test(direct.host)) problems.push('DATABASE_URL_UNPOOLED should be the direct address, without "-pooler".')
    if (!sameDatabase(env.DATABASE_URL, env.DATABASE_URL_UNPOOLED)) problems.push('DATABASE_URL and DATABASE_URL_UNPOOLED point at different databases.')
    else if (pooled.user === direct.user) {
      warnings.push(`The API connects as "${pooled.user}", the same role that runs migrations. Use a restricted runtime role (see docs/neon.md).`)
    }
  }

  const test = env.TEST_DATABASE_URL
  if (test && (sameDatabase(test, env.DATABASE_URL) || sameDatabase(test, env.DATABASE_URL_UNPOOLED))) {
    problems.push('TEST_DATABASE_URL is the Neon database itself. The PostgreSQL tests drop its public schema. Point it at a disposable branch.')
  }

  return {
    problems,
    warnings,
    target: direct ? `${endpoint(direct.host)}/${direct.database}${env.NEON_BRANCH ? ` (branch ${env.NEON_BRANCH})` : ''}` : undefined,
  }
}
