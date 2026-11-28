import { Router } from 'express'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { orderRoutes } from './orderRoutes.ts'
import { projectRoutes } from './projectRoutes.ts'
import { purchaseRoutes } from './purchaseRoutes.ts'
import { receivingRoutes } from './receivingRoutes.ts'
import { quoteRoutes } from './quoteRoutes.ts'
import { itemRoutes } from './routes.ts'
import { stockRoutes } from './stockRoutes.ts'

/**
 * Operations: items, quotes, sales orders and purchase orders now, stock and projects. Mounted at
 * /api/operations. Accounting and core/accounts never import this folder (a test checks it).
 * See docs/phase-4-design.md.
 */
export function operationsRoutes(db: Db, config: Config): Router {
  const router = Router()
  router.use('/items', itemRoutes(db))
  router.use('/quotes', quoteRoutes(db, config))
  router.use('/sales-orders', orderRoutes(db, config))
  router.use(receivingRoutes(db, config))
  router.use('/purchase-orders', purchaseRoutes(db, config))
  router.use('/stock', stockRoutes(db, config))
  router.use('/projects', projectRoutes(db, config))
  return router
}
