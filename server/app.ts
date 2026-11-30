// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import express from 'express'
import helmet from 'helmet'
import { documentsRouter } from './accounting/documents-routes.ts'
import { reportRoutes } from './accounting/reportRoutes.ts'
import { receivablesRoutes } from './accounting/receivablesRoutes.ts'
import { accountingRoutes } from './accounting/routes.ts'
import { authRoutes, DEFAULT_LIMITS, type AuthLimits } from './auth/routes.ts'
import type { Config } from './config.ts'
import { accountRoutes } from './core/accounts/routes.ts'
import { activityRoutes } from './core/activities/routes.ts'
import { dealRoutes, stageRoutes } from './core/deals/routes.ts'
import { pursuitRoutes, regionRoutes } from './core/pursuits/routes.ts'
import { territoryRoutes } from './core/territory/routes.ts'
import { importRoutes } from './core/import/routes.ts'
import { leadRoutes } from './core/leads/routes.ts'
import { auditRoutes } from './core/audit/routes.ts'
import { contactRoutes } from './core/contacts/routes.ts'
import { departmentRoutes, employeeRoutes } from './core/employees/routes.ts'
import { overviewRoutes } from './core/overview/routes.ts'
import { searchRoutes } from './core/search/routes.ts'
import { operationsRoutes } from './operations/index.ts'
import { userRoutes } from './core/users/routes.ts'
import type { Db } from './db.ts'
import { csrfGuard, errorHandler, HttpError, httpsOnly, loadSession, requireAuth } from './http.ts'

export interface Logger {
  info(msg: string): void
  error(msg: string, err?: unknown): void
}

export const consoleLogger: Logger = {
  info: (msg) => console.log(`[api] ${msg}`),
  error: (msg, err) => console.error(`[api] ${msg}`, err),
}

export interface AppOptions {
  log?: Logger
  limits?: AuthLimits
}

export function createApp(db: Db, config: Config, { log = consoleLogger, limits = DEFAULT_LIMITS }: AppOptions = {}) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', config.TRUST_PROXY)

  // The API only returns JSON, so the strictest CSP applies. HSTS only in production.
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      strictTransportSecurity: config.isProduction ? { maxAge: 63_072_000, includeSubDomains: true, preload: false } : false,
    }),
  )
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })
  app.use(httpsOnly(config))

  if (config.NODE_ENV !== 'test') {
    app.use((req, res, next) => {
      const start = performance.now()
      // Method, path and status only. Never bodies, cookies or query strings.
      res.on('finish', () => log.info(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Math.round(performance.now() - start)}ms`))
      next()
    })
  }

  app.get('/api/health', async (_req, res) => {
    try {
      await db.query('SELECT 1')
      res.json({ ok: true })
    } catch {
      res.status(503).json({ ok: false })
    }
  })

  // Bodies stay small. CSV imports carry a whole file, so their route reads its own body, and only
  // after the sign-in and role checks.
  const smallJson = express.json({ limit: '32kb' })
  app.use('/api', csrfGuard(config), loadSession(db, config), (req, res, next) => (req.path.startsWith('/import/') ? next() : smallJson(req, res, next)))
  app.use('/api/auth', authRoutes(db, config, limits))
  // Everything below needs a signed-in, active user. Roles are checked per route and in services.
  app.use('/api', requireAuth)
  app.use('/api/admin/users', userRoutes(db, config))
  app.use('/api/admin/audit', auditRoutes(db))
  app.use('/api/accounts', accountRoutes(db))
  app.use('/api/contacts', contactRoutes(db))
  app.use('/api/employees', employeeRoutes(db))
  app.use('/api/departments', departmentRoutes(db))
  app.use('/api/leads', leadRoutes(db))
  app.use('/api/deals', dealRoutes(db, config))
  app.use('/api/stages', stageRoutes(db))
  app.use('/api/pursuits', pursuitRoutes(db, config))
  app.use('/api/regions', regionRoutes(db))
  app.use('/api/territory', territoryRoutes(db, config))
  app.use('/api/activities', activityRoutes(db))
  app.use('/api/import', importRoutes(db))
  app.use('/api/search', searchRoutes(db))
  app.use('/api/accounting', accountingRoutes(db, config), reportRoutes(db), documentsRouter(db, config))
  app.use('/api/receivables', receivablesRoutes(db, config))
  app.use('/api/operations', operationsRoutes(db, config))
  app.use('/api/overview', overviewRoutes(db, config))
  app.get('/api/config', (_req, res) => {
    res.json({ timeZone: config.COMPANY_TIMEZONE })
  })
  app.use('/api', () => {
    throw new HttpError(404, 'Not found.')
  })

  app.use(errorHandler(log.error))
  return app
}
