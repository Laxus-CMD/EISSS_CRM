import { Router } from 'express'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { orderRoutes } from './orderRoutes.ts'
import { quoteRoutes } from './quoteRoutes.ts'
import { itemRoutes } from './routes.ts'

/**
 * Operations: items, quotes and sales orders now, then purchasing, stock and projects. Mounted at
 * /api/operations. Accounting and core/accounts never import this folder (a test checks it).
 * See docs/phase-4-design.md.
 */
export function operationsRoutes(db: Db, config: Config): Router {
  const router = Router()
  router.use('/items', itemRoutes(db))
  router.use('/quotes', quoteRoutes(db, config))
  router.use('/sales-orders', orderRoutes(db, config))
  return router
}
