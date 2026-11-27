// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import type { Db } from '../db.ts'
import { dummyHash, hashPassword, needsRehash, verifyPassword, type ScryptParams } from '../password.ts'
import type { AuthProvider, SignInResult } from './provider.ts'

export const MAX_FAILED_LOGINS = 10
export const LOCK_MINUTES = 15

interface Row {
  id: string
  password_hash: string | null
  is_active: boolean
  locked_until: Date | null
}

/** Email and password. Always runs scrypt, so response time does not reveal which emails exist. */
export function passwordProvider(db: Db, scrypt: ScryptParams): AuthProvider & {
  signIn(input: { email: string; password: string }): Promise<SignInResult>
} {
  return {
    id: 'password',
    async signIn({ email, password }) {
      const { rows } = await db.query<Row>(
        'SELECT id, password_hash, is_active, locked_until FROM users WHERE lower(email) = lower($1)',
        [email],
      )
      const user = rows[0]
      const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash(scrypt)))
      if (!user) return { ok: false, reason: 'unknown' }
      if (user.locked_until && new Date(user.locked_until) > new Date()) return { ok: false, reason: 'locked', userId: user.id }
      if (!ok || !user.password_hash) {
        // Lock after MAX_FAILED_LOGINS in a row, then start counting again.
        await db.query(
          `UPDATE users SET failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
                  locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) END
            WHERE id = $1`,
          [user.id, MAX_FAILED_LOGINS, LOCK_MINUTES],
        )
        return { ok: false, reason: 'wrong_password', userId: user.id }
      }
      if (!user.is_active) return { ok: false, reason: 'disabled', userId: user.id }
      const rehash = needsRehash(user.password_hash, scrypt) ? await hashPassword(password, scrypt) : null
      await db.query(
        `UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now(),
                password_hash = COALESCE($2, password_hash) WHERE id = $1`,
        [user.id, rehash],
      )
      return { ok: true, userId: user.id }
    },
  }
}
