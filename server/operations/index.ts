import { Router } from 'express'
import type { Db } from '../db.ts'
import { itemRoutes } from './routes.ts'

/**
 * Operations: items now, then quotes, orders, purchasing, stock and projects. Mounted at
 * /api/operations. Accounting and core/accounts never import this folder (a test checks it).
 * See docs/phase-4-design.md.
 */
export function operationsRoutes(db: Db): Router {
  const router = Router()
  router.use('/items', itemRoutes(db))
  return router
}
