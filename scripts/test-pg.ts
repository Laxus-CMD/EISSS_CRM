/**
 * Runs the server tests against a real PostgreSQL instead of PGlite.
 * Needs TEST_DATABASE_URL: an empty, throwaway database. The tests drop and recreate its schema.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { sameDatabase } from '../server/neonEnv.ts'

const url = process.env.TEST_DATABASE_URL
if (!url || !/^postgres(ql)?:\/\//.test(url)) {
  console.error('Set TEST_DATABASE_URL to a throwaway postgres:// database first.')
  process.exit(1)
}
// The tests drop the public schema of this database. Refuse one that is the Neon database in .env.local.
if (existsSync('.env.local')) {
  const neon = parseEnv(readFileSync('.env.local', 'utf8'))
  for (const k of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
    if (sameDatabase(url, neon[k])) {
      console.error(`TEST_DATABASE_URL is the same database as ${k} in .env.local. Point it at a disposable branch.`)
      process.exit(1)
    }
  }
}
const result = spawnSync('npx', ['vitest', 'run', '--no-file-parallelism', '--passWithNoTests', 'server'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, TEST_DATABASE_URL: url },
})
process.exit(result.status ?? 1)
