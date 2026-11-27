import express, { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'
import { COLUMNS, importAccounts, MAX_ROWS, TEMPLATE } from './service.ts'

const body = z.strictObject({
  csv: z.string().min(1, 'The file is empty.').max(1_500_000, 'The file is larger than about 1.5 MB. Split it up.'),
  dryRun: z.boolean(),
})

/** CSV import for admins (any owner) and sales managers (their team). Reps cannot import. */
export function importRoutes(db: Db): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (actorOf(req).caps.importScope === 'none') throw forbidden()
    next()
  })
  router.use(express.json({ limit: '2mb' }))
  router.get('/accounts/template', (_req, res) => {
    res.json({ columns: COLUMNS, maxRows: MAX_ROWS, template: TEMPLATE })
  })
  router.post('/accounts', async (req, res) => {
    const { csv, dryRun } = parse(body, req.body)
    const result = await importAccounts(db, actorOf(req), csv, dryRun, req.ip)
    // 422 when a real import was refused, so a client can never mistake it for saved.
    res.status(!dryRun && !result.ok ? 422 : 200).json(result)
  })
  return router
}
