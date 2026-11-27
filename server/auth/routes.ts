// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { Router, type Request, type Response } from 'express'
import type { Config } from '../config.ts'
import { audit } from '../core/audit/audit.ts'
import type { Db } from '../db.ts'
import { actorOf, clearSessionCookie, HttpError, parse, requireAuth, setSessionCookie } from '../http.ts'
import { hashPassword, verifyPassword } from '../password.ts'
import { RateLimiter } from '../rateLimit.ts'
import { createSession, deleteSession, deleteUserSessions, loadActor, purgeExpiredSessions, type Actor } from '../sessions.ts'
import { changePasswordBody, loginBody } from '../validation.ts'
import { LOCK_MINUTES, passwordProvider } from './passwordProvider.ts'

export interface AuthLimits {
  /** Sign-ins per IP per 15 minutes. */
  loginPerIp: number
  /** Sign-ins per email per 15 minutes. */
  loginPerEmail: number
}

export const DEFAULT_LIMITS: AuthLimits = { loginPerIp: 30, loginPerEmail: 10 }

/** What the app needs to know about the signed-in person. */
export function me(actor: Actor) {
  return {
    user: { id: actor.userId, email: actor.email, name: actor.name },
    roles: actor.roles,
    employeeId: actor.employeeId,
    hasReports: actor.hasReports,
    caps: actor.caps,
  }
}

async function limit(limiter: RateLimiter, key: string) {
  const wait = await limiter.hit(key)
  if (wait) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.', { retryAfter: wait })
}

export function authRoutes(db: Db, config: Config, limits: AuthLimits = DEFAULT_LIMITS): Router {
  const router = Router()
  const scrypt = { N: config.SCRYPT_N, r: 8, p: 1 }
  const provider = passwordProvider(db, scrypt)
  const byIp = new RateLimiter(db, 'login-ip', limits.loginPerIp, 15 * 60)
  const byEmail = new RateLimiter(db, 'login-email', limits.loginPerEmail, 15 * 60)

  const startSession = async (req: Request, res: Response, userId: string) => {
    // A fresh token at every sign-in, so a token planted before sign-in is useless after it.
    if (req.sessionToken) await deleteSession(db, req.sessionToken)
    const session = await db.tx(async (t) => {
      const s = await createSession(t, userId, { ttlHours: config.SESSION_TTL_HOURS, ip: req.ip, userAgent: req.headers['user-agent'] })
      await audit(t, { action: 'auth.signed_in', actorId: userId, targetType: 'user', targetId: userId, changes: { provider: provider.id }, ip: req.ip })
      return s
    })
    setSessionCookie(res, config, session.token, session.expiresAt)
    if (Math.random() < 0.05) await purgeExpiredSessions(db, config.SESSION_IDLE_HOURS).catch(() => {})
  }

  router.post('/login', async (req, res) => {
    await limit(byIp, req.ip ?? '')
    const body = parse(loginBody, req.body)
    await limit(byEmail, body.email)
    const result = await provider.signIn(body)
    if (!result.ok) {
      // Failures are logged against the user when the email is known. The typed email itself is
      // never logged, because people sometimes type a password into it.
      if (result.userId) {
        await audit(db, { action: 'auth.sign_in_failed', actorId: null, targetType: 'user', targetId: result.userId, changes: { reason: result.reason }, ip: req.ip })
      }
      if (result.reason === 'locked') throw new HttpError(429, `Too many failed attempts. Try again in ${LOCK_MINUTES} minutes.`)
      // Same message for unknown, wrong and disabled.
      throw new HttpError(401, 'Incorrect email or password.')
    }
    await byEmail.reset(body.email)
    await startSession(req, res, result.userId)
    const actor = await loadActor(db, result.userId)
    if (!actor) throw new HttpError(401, 'Incorrect email or password.')
    res.json(me(actor))
  })

  router.post('/logout', async (req, res) => {
    if (req.sessionToken) {
      const actor = req.actor
      await db.tx(async (t) => {
        await deleteSession(t, req.sessionToken!)
        if (actor) await audit(t, { action: 'auth.signed_out', actorId: actor.userId, targetType: 'user', targetId: actor.userId, ip: req.ip })
      })
    }
    clearSessionCookie(res, config)
    res.status(204).end()
  })

  router.post('/logout-all', requireAuth, async (req, res) => {
    const actor = actorOf(req)
    await db.tx(async (t) => {
      await deleteUserSessions(t, actor.userId)
      await audit(t, { action: 'auth.signed_out_everywhere', actorId: actor.userId, targetType: 'user', targetId: actor.userId, ip: req.ip })
    })
    clearSessionCookie(res, config)
    res.status(204).end()
  })

  router.get('/me', requireAuth, (req, res) => {
    res.json(me(actorOf(req)))
  })

  router.post('/password', requireAuth, async (req, res) => {
    const actor = actorOf(req)
    await limit(byIp, req.ip ?? '')
    const body = parse(changePasswordBody, req.body)
    const { rows } = await db.query<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = $1', [actor.userId])
    const stored = rows[0]?.password_hash
    if (!stored || !(await verifyPassword(body.currentPassword, stored))) {
      throw new HttpError(400, 'Check the highlighted fields.', { fields: { currentPassword: 'That is not your current password.' } })
    }
    const hash = await hashPassword(body.newPassword, scrypt)
    await db.tx(async (t) => {
      await t.query('UPDATE users SET password_hash = $2, version = version + 1, updated_at = now() WHERE id = $1', [actor.userId, hash])
      // Every other device signs out.
      await deleteUserSessions(t, actor.userId, req.sessionToken)
      await audit(t, { action: 'user.password_changed', actorId: actor.userId, targetType: 'user', targetId: actor.userId, ip: req.ip })
    })
    res.status(204).end()
  })

  return router
}
