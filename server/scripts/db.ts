// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
/**
 * Database chores:
 *   npm run db:migrate        apply pending migrations
 *   npm run db:seed           fake users and sample data (development only, needs DEV_SEED_PASSWORD)
 *   npm run db:create-admin   create or promote an admin from ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD
 *
 * Stop the dev API first when using the local PGlite database: it allows one process at a time.
 */
import { loadConfig } from '../config.ts'
import { seedAccountingSample } from '../accounting/sample.ts'
import { audit } from '../core/audit/audit.ts'
import { connectDb } from '../db.ts'
import { migrate } from '../migrate.ts'
import { hashPassword } from '../password.ts'
import { seedCrmSample, seedSample } from '../seed/sample.ts'
import { SEED_USERS, seedUsers } from '../seed/users.ts'
import { email as emailRule, password as passwordRule, personName } from '../validation.ts'

const command = process.argv[2]
const config = loadConfig()
// Chores talk to Postgres directly. On Neon that is DATABASE_URL_UNPOOLED, because the pooled
// address goes through PgBouncer, which is meant for the running API and not for schema changes.
const db = await connectDb(process.env.DATABASE_URL_UNPOOLED || config.DATABASE_URL, { poolMax: 2 })
const scrypt = { N: config.SCRYPT_N, r: 8, p: 1 }

try {
  await migrate(db, console.log)

  if (command === 'migrate') {
    console.log('Migrations are up to date.')
  } else if (command === 'seed') {
    if (config.isProduction) throw new Error('Refusing to seed in production.')
    if (!config.DEV_SEED_PASSWORD) {
      throw new Error('Set DEV_SEED_PASSWORD (12+ characters) in .env.server.local first. It is the password for every seeded fake user.')
    }
    await seedUsers(db, config.DEV_SEED_PASSWORD, scrypt, console.log)
    await seedSample(db, console.log)
    await seedCrmSample(db, console.log)
    await seedAccountingSample(db, new Date(), config.COMPANY_TIMEZONE)
    console.table(SEED_USERS.map(({ email, roles }) => ({ email, roles: roles.join(', ') })))
    console.log('Password for all of them: the DEV_SEED_PASSWORD in your .env.server.local')
  } else if (command === 'create-admin') {
    const email = emailRule.parse(process.env.ADMIN_EMAIL)
    const name = personName.parse(process.env.ADMIN_NAME ?? 'Admin')
    await db.tx(async (t) => {
      const { rows } = await t.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1)', [email])
      let id = rows[0]?.id
      if (id) {
        await t.query('UPDATE users SET is_active = true, disabled_at = NULL, version = version + 1, updated_at = now() WHERE id = $1', [id])
      } else {
        const password = passwordRule.parse(process.env.ADMIN_PASSWORD)
        const created = await t.query<{ id: string }>('INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id', [
          email,
          name,
          await hashPassword(password, scrypt),
        ])
        id = created.rows[0]!.id
      }
      await t.query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'admin' ON CONFLICT DO NOTHING", [id])
      await audit(t, { action: 'cli.admin_granted', actorId: null, targetType: 'user', targetId: id })
    })
    console.log(`${email} is an admin.`)
  } else if (command === 'grant-runtime') {
    // Gives an existing login role the rights the running API needs and nothing more: read and write
    // rows, no schema changes, no way to edit or delete the audit log, and read-only on the migration
    // ledger. Safe to repeat. Run it again after new migrations add tables.
    const role = process.argv[3] ?? ''
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw new Error('Usage: grant-runtime <role>  (lowercase letters, digits and underscores)')
    const { rows } = await db.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])
    if (!rows.length) throw new Error(`Role "${role}" does not exist. Create it first with CREATE ROLE ${role} LOGIN PASSWORD '...'.`)
    await db.exec(`
      GRANT CONNECT ON DATABASE ${'"' + (await db.query<{ d: string }>('SELECT current_database() AS d')).rows[0]!.d.replace(/"/g, '""') + '"'} TO "${role}";
      GRANT USAGE ON SCHEMA public TO "${role}";
      REVOKE CREATE ON SCHEMA public FROM "${role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${role}";
      REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM "${role}";
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migrations FROM "${role}";
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${role}";
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "${role}";
    `)
    console.log(`Runtime rights granted to ${role}.`)
  } else {
    throw new Error('Usage: node server/scripts/db.ts <migrate|seed|create-admin|grant-runtime>')
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await db.close()
}
