import { Router } from 'express'
import { z } from 'zod'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import { getAccount } from '../core/accounts/service.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, parse } from '../http.ts'
import { documentId } from './documents.ts'
import { accountReceivables } from './receivables.ts'

/**
 * Customer 360 money. Mounted at /api/receivables, not under /api/accounting, because sales reps
 * may read it for their own accounts and the accounting guard answers 403 to them.
 */
const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

export function receivablesRoutes(db: Db, config: Config): Router {
  const router = Router()
  router.get('/accounts/:accountId', async (req, res) => {
    const actor = actorOf(req)
    if (!actor.caps.receivablesRead || actor.caps.accountsRead === 'none') throw forbidden()
    const accountId = parse(documentId, req.params.accountId)
    const page = parse(pageQuery, req.query)
    const now = new Date()
    // The account check first: out of scope and missing both answer 404.
    await getAccount(db, actor, accountId)
    res.json(await accountReceivables(db, accountId, todayIn(config.COMPANY_TIMEZONE, now), now, config.COMPANY_TIMEZONE, page))
  })
  return router
}
