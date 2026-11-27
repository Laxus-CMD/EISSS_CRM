import { ROLE_INFO, ROLES, type Role } from '../../shared/access.ts'
import { audit } from '../core/audit/audit.ts'
import type { Db } from '../db.ts'
import { hashPassword, type ScryptParams } from '../password.ts'
import { SAMPLE_EXTRA_USERS } from './sample.ts'

/**
 * One fake user per role, for local development only. They use the reserved `.test` domain, so
 * they can never be a real person's email. Their password comes from DEV_SEED_PASSWORD in
 * .env.server.local, never from code. Production refuses to seed (see config.ts and scripts/db.ts).
 */
export const SEED_USERS: { email: string; name: string; roles: Role[] }[] = [
  ...ROLES.map((role): { email: string; name: string; roles: Role[] } => ({
    email: `${role.replace('_', '.')}@eisss.test`,
    name: `Sample ${ROLE_INFO[role].label}`,
    // Everyone with a login is an employee too.
    roles: role === 'employee' ? ['employee'] : ['employee', role],
  })),
  // A rep in another team, and someone who left but still has a login, so the rules can be seen.
  ...(SAMPLE_EXTRA_USERS as { email: string; name: string; roles: Role[] }[]),
]

/** Creates the seed users that are missing. Existing users, and any password you changed, stay as they are. */
export async function seedUsers(db: Db, password: string, scrypt: ScryptParams, log: (msg: string) => void = () => {}) {
  const hash = await hashPassword(password, scrypt)
  for (const u of SEED_USERS) {
    await db.tx(async (t) => {
      const { rows } = await t.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT ((lower(email))) DO NOTHING RETURNING id`,
        [u.email, u.name, hash],
      )
      if (!rows[0]) return
      await t.query(
        'INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = ANY($2::text[])',
        [rows[0].id, u.roles],
      )
      await audit(t, { action: 'seed.user_created', actorId: null, targetType: 'user', targetId: rows[0].id, changes: { roles: [[], u.roles] } })
      log(`Seeded ${u.email} (${u.roles.join(', ')})`)
    })
  }
}
