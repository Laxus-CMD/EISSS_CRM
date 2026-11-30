// @vitest-environment node
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { connectDb } from './db.ts'
import { assertMigrated, migrate, pendingMigrations } from './migrate.ts'

const FILES = readdirSync(path.join(import.meta.dirname, 'migrations')).filter((f) => /^\d{3}_.+\.sql$/.test(f))
const db = await connectDb('memory://')
afterAll(() => db.close())

describe('checking migrations without applying them', () => {
  it('reports every file on a database that was never migrated, and refuses to start', async () => {
    expect((await pendingMigrations(db)).length).toBe(FILES.length)
    await expect(assertMigrated(db)).rejects.toThrow(/behind the code: \d+ migration/)
    // Checking must not create the ledger or anything else.
    const { rows } = await db.query(`SELECT to_regclass('public.schema_migrations')::text AS t`)
    expect(rows[0]).toEqual({ t: null })
  })
  it('passes once migrated, and reports exactly the migration that is missing', async () => {
    await migrate(db)
    expect(await pendingMigrations(db)).toEqual([])
    await expect(assertMigrated(db)).resolves.toBeUndefined()
    const last = [...FILES].sort().at(-1)!
    await db.query('DELETE FROM schema_migrations WHERE name = $1', [last])
    expect(await pendingMigrations(db)).toEqual([last])
    await expect(assertMigrated(db)).rejects.toThrow(last)
  })
})
