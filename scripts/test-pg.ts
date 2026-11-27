/**
 * Runs the server tests against a real PostgreSQL instead of PGlite.
 * Needs TEST_DATABASE_URL: an empty, throwaway database. The tests drop and recreate its schema.
 */
import { spawnSync } from 'node:child_process'

const url = process.env.TEST_DATABASE_URL
if (!url || !/^postgres(ql)?:\/\//.test(url)) {
  console.error('Set TEST_DATABASE_URL to a throwaway postgres:// database first.')
  process.exit(1)
}
const result = spawnSync('npx', ['vitest', 'run', '--no-file-parallelism', '--passWithNoTests', 'server'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, TEST_DATABASE_URL: url },
})
process.exit(result.status ?? 1)
