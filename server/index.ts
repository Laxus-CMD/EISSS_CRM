// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { existsSync, readFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { consoleLogger, createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { connectDb } from './db.ts'
import { assertMigrated, migrate } from './migrate.ts'
import { purgeRateLimits } from './rateLimit.ts'
import { purgeExpiredSessions } from './sessions.ts'

// `npm run dev:api` loads the local env file here rather than with --env-file: on Windows, Node's
// watch mode kept restarting when the flag was used together with the embedded database.
if (process.argv.includes('--load-env') && existsSync('.env.server.local')) process.loadEnvFile('.env.server.local')

const log = consoleLogger
const config = loadConfig()
const db = await connectDb(config.DATABASE_URL, {
  poolMax: config.DB_POOL_MAX,
  onIdleError: (err) => log.error('Idle database connection dropped', err),
})
if (process.argv.includes('--no-migrate') || config.MIGRATE_ON_START === false) {
  try {
    await assertMigrated(db)
  } catch (err) {
    console.error(`[api] ${(err as Error).message}`)
    await db.close().catch(() => {})
    process.exit(1)
  }
  log.info('Migrations are applied separately. Schema is up to date.')
} else {
  await migrate(db, log.info)
}
if (!config.isProduction) log.info('Seeding is manual: run `npm run db:seed` (needs DEV_SEED_PASSWORD) with the API stopped.')

const app = createApp(db, config, { log })
const server =
  config.TLS_CERT_FILE && config.TLS_KEY_FILE
    ? createHttps({ cert: readFileSync(config.TLS_CERT_FILE), key: readFileSync(config.TLS_KEY_FILE), minVersion: 'TLSv1.2' }, app)
    : createHttp(app)

// Drop slow or stuck clients instead of holding sockets open.
server.requestTimeout = 30_000
server.headersTimeout = 20_000
server.keepAliveTimeout = 65_000

server.listen(config.PORT, config.HOST, () => {
  const scheme = config.TLS_CERT_FILE ? 'https' : 'http'
  log.info(`Listening on ${scheme}://${config.HOST}:${config.PORT} (${config.NODE_ENV}, db: ${config.DATABASE_URL.startsWith('postgres') ? 'postgres' : 'pglite'})`)
})

// Expired sessions and finished rate limit windows. The audit log is never purged.
const purge = setInterval(() => {
  Promise.all([purgeExpiredSessions(db, config.SESSION_IDLE_HOURS), purgeRateLimits(db)]).catch((err) => log.error('Cleanup failed', err))
}, 60 * 60_000)
purge.unref()

let stopping = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (stopping) return
    stopping = true
    log.info(`${signal} received, shutting down`)
    setTimeout(() => process.exit(1), 10_000).unref()
    server.close(() => {
      db.close().finally(() => process.exit(0))
    })
  })
}
