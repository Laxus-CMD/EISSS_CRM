// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { z } from 'zod'

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : v === 'true' || v === '1'))

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().optional(),
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  /** postgres://… for a real server. Anything else is a PGlite folder (local only), or `memory://` for tests. */
  DATABASE_URL: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  /**
   * Default true: the API applies pending migrations when it starts, as it always has. Set false (or
   * start with --no-migrate) to run migrations as a separate step. The API then only checks that
   * none are pending and refuses to start if any are, so its database role needs no schema rights.
   */
  MIGRATE_ON_START: bool,
  /** Comma-separated origins allowed to call the API with cookies. */
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  SESSION_IDLE_HOURS: z.coerce.number().positive().max(24 * 30).default(8),
  SESSION_TTL_HOURS: z.coerce.number().positive().max(24 * 90).default(72),
  /** scrypt cost (a power of two). 2^17 follows OWASP; tests lower it for speed. */
  SCRYPT_N: z.coerce.number().int().min(2 ** 10).default(2 ** 17),
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  FORCE_HTTPS: bool,
  /** IANA time zone that decides what "today" means for due dates. */
  COMPANY_TIMEZONE: z
    .string()
    .default('UTC')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz })
        return true
      } catch {
        return false
      }
    }, 'Unknown time zone.'),
  /** Development only: password for the seeded fake users. */
  DEV_SEED_PASSWORD: z.string().min(12, 'DEV_SEED_PASSWORD must be 12 characters or more.').max(128).optional(),
})

export type Config = Omit<z.infer<typeof schema>, 'APP_ORIGIN' | 'FORCE_HTTPS'> & {
  APP_ORIGINS: string[]
  FORCE_HTTPS: boolean
  isProduction: boolean
  HOST: string
  DATABASE_URL: string
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty line in an env file means "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''))
  const parsed = schema.safeParse(cleaned)
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`)
    throw new Error(`Invalid server configuration:\n${lines.join('\n')}`)
  }
  const c = parsed.data
  const isProduction = c.NODE_ENV === 'production'

  if (isProduction && !/^postgres(ql)?:\/\//.test(c.DATABASE_URL ?? '')) {
    throw new Error('DATABASE_URL must be a postgres:// URL in production. PGlite is for local development only.')
  }
  if (isProduction && c.DEV_SEED_PASSWORD) {
    throw new Error('DEV_SEED_PASSWORD must not be set in production. Seeded users are for local development only.')
  }
  if (Boolean(c.TLS_CERT_FILE) !== Boolean(c.TLS_KEY_FILE)) {
    throw new Error('Set both TLS_CERT_FILE and TLS_KEY_FILE, or neither.')
  }
  if (c.SESSION_IDLE_HOURS > c.SESSION_TTL_HOURS) {
    throw new Error('SESSION_IDLE_HOURS cannot be longer than SESSION_TTL_HOURS.')
  }

  return {
    ...c,
    HOST: c.HOST ?? (isProduction ? '0.0.0.0' : '127.0.0.1'),
    DATABASE_URL: c.DATABASE_URL ?? (c.NODE_ENV === 'test' ? 'memory://' : '.data/pglite'),
    APP_ORIGINS: c.APP_ORIGIN.split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    FORCE_HTTPS: c.FORCE_HTTPS ?? isProduction,
    isProduction,
  }
}
