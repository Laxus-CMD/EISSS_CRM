// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Db } from './db.ts'

const DIR = path.join(import.meta.dirname, 'migrations')
/** Any fixed number, so concurrent migrations wait for each other. */
const LOCK = 727_101
const NAME = /^\d{3}_[a-z0-9_]+\.sql$/

async function migrationFiles(): Promise<string[]> {
  return (await readdir(DIR)).filter((f) => NAME.test(f)).sort()
}

/**
 * Migration files the database has not recorded yet. Read-only, so a runtime role with no schema
 * rights can call it. A database that was never migrated reports every file.
 */
export async function pendingMigrations(db: Db): Promise<string[]> {
  const files = await migrationFiles()
  const { rows: found } = await db.query<{ t: string | null }>(`SELECT to_regclass('public.schema_migrations')::text AS t`)
  if (!found[0]?.t) return files
  const { rows } = await db.query<{ name: string }>('SELECT name FROM schema_migrations')
  const done = new Set(rows.map((r) => r.name))
  return files.filter((f) => !done.has(f))
}

/** Stops startup when the database is behind the code, instead of running DDL from the API. */
export async function assertMigrated(db: Db): Promise<void> {
  const pending = await pendingMigrations(db)
  if (pending.length) {
    const shown = pending.length > 3 ? `${pending.slice(0, 3).join(', ')} and ${pending.length - 3} more` : pending.join(', ')
    throw new Error(`The database is behind the code: ${pending.length} migration(s) not applied (${shown}). Run the migrations as a separate step first.`)
  }
}

/**
 * Applies migrations/NNN_name.sql in order, each in its own transaction, and
 * records them in schema_migrations. Safe to run on every start.
 */
export async function migrate(db: Db, log: (msg: string) => void = () => {}): Promise<string[]> {
  await db.tx(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock($1)', [LOCK])
    await t.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`)
  })
  const files = await migrationFiles()
  const applied: string[] = []
  for (const file of files) {
    const sql = await readFile(path.join(DIR, file), 'utf8')
    const ran = await db.tx(async (t) => {
      // Two deploys at once take turns here, and the second one sees the first one's work.
      await t.query('SELECT pg_advisory_xact_lock($1)', [LOCK])
      const { rows } = await t.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file])
      if (rows.length) return false
      await t.exec(sql)
      await t.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
      return true
    })
    if (!ran) continue
    applied.push(file)
    log(`Applied migration ${file}`)
  }
  return applied
}
