// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import type { z } from 'zod'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { findSession, type Actor } from './sessions.ts'
import { fieldErrors } from './validation.ts'

declare module 'express-serve-static-core' {
  interface Request {
    actor?: Actor
    sessionToken?: string
  }
}

/** An error with an HTTP status and a message that is safe to show. */
export class HttpError extends Error {
  readonly status: number
  readonly fields?: Record<string, string>
  readonly retryAfter?: number
  /** For a 409: the record as it is now, so the app can show what changed. */
  readonly current?: unknown

  constructor(
    status: number,
    message: string,
    extra: { fields?: Record<string, string>; retryAfter?: number; current?: unknown } = {},
  ) {
    super(message)
    this.status = status
    this.fields = extra.fields
    this.retryAfter = extra.retryAfter
    this.current = extra.current
  }
}

/** 404 for records that do not exist and for records outside your scope, so existence never leaks. */
export const notFound = (what = 'record') => new HttpError(404, `That ${what} does not exist or you cannot see it.`)
export const forbidden = () => new HttpError(403, 'Your roles do not allow this.')

/** Checks input against a strict schema, or answers 400 with a message per field. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input ?? {})
  if (!result.success) throw new HttpError(400, 'Check the highlighted fields.', { fields: fieldErrors(result.error) })
  return result.data
}

/** `__Host-` makes the browser refuse the cookie unless it is Secure, host-only and Path=/. */
export const cookieName = (config: Config) => (config.isProduction ? '__Host-sid' : 'sid')

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim()
      return /^[A-Za-z0-9_-]{20,100}$/.test(value) ? value : undefined
    }
  }
  return undefined
}

export function setSessionCookie(res: Response, config: Config, token: string, expiresAt: Date): void {
  res.cookie(cookieName(config), token, { httpOnly: true, secure: config.isProduction, sameSite: 'lax', path: '/', expires: expiresAt })
}

export function clearSessionCookie(res: Response, config: Config): void {
  res.clearCookie(cookieName(config), { httpOnly: true, secure: config.isProduction, sameSite: 'lax', path: '/' })
}

/** Loads the signed-in actor, with their current roles, onto req.actor. */
export function loadSession(db: Db, config: Config): RequestHandler {
  return async (req, _res, next) => {
    const token = readCookie(req, cookieName(config))
    if (token) {
      const actor = await findSession(db, token, config.SESSION_IDLE_HOURS)
      if (actor) {
        req.actor = actor
        req.sessionToken = token
      }
    }
    next()
  }
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.actor) throw new HttpError(401, 'Please sign in.')
  next()
}

/** The actor of a request that passed requireAuth. */
export function actorOf(req: Request): Actor {
  if (!req.actor) throw new HttpError(401, 'Please sign in.')
  return req.actor
}

/**
 * CSRF defense on top of SameSite=Lax cookies: state-changing requests must send JSON (a
 * cross-site form cannot without a CORS preflight we never approve) and, when the browser sends an
 * Origin, it must be ours. A cross-site Sec-Fetch-Site is refused even without an Origin.
 */
export function csrfGuard(config: Config): RequestHandler {
  const allowed = new Set(config.APP_ORIGINS)
  return (req, _res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next()
    const origin = req.headers.origin
    if (origin && !allowed.has(origin)) throw new HttpError(403, 'Request blocked: unknown origin.')
    if (!origin && req.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'Request blocked: cross-site.')
    if (req.headers['content-length'] !== '0' && !req.is('application/json')) {
      throw new HttpError(415, 'Send JSON with Content-Type: application/json.')
    }
    next()
  }
}

export function httpsOnly(config: Config): RequestHandler {
  return (req, res, next) => {
    if (!config.FORCE_HTTPS || req.secure || req.path === '/api/health') return next()
    if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(308, `https://${req.hostname}${req.originalUrl}`)
    throw new HttpError(403, 'Use HTTPS.')
  }
}

/** Postgres puts the row itself into `detail` and `where`. Business data must not end up in logs. */
function withoutRowData(err: unknown): unknown {
  if (!(err instanceof Error) || !('severity' in err)) return err
  const { code, table, constraint } = err as { code?: string; table?: string; constraint?: string }
  return Object.assign(new Error(err.message), { name: err.name, stack: err.stack, code, table, constraint })
}

export function errorHandler(log: (msg: string, err?: unknown) => void) {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      if (err.retryAfter) res.setHeader('Retry-After', String(err.retryAfter))
      res.status(err.status).json({
        error: err.message,
        ...(err.fields ? { fields: err.fields } : {}),
        ...(err.current !== undefined ? { current: err.current } : {}),
      })
      return
    }
    const status = (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: status === 413 ? 'Request is too large.' : 'Could not read the request.' })
      return
    }
    log('Unhandled error', withoutRowData(err))
    res.status(500).json({ error: 'Something went wrong on our side. Nothing was saved. Please try again.' })
  }
}
