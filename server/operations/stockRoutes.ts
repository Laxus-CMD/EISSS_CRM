import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../http.ts'
import { likePattern, uuid } from '../validation.ts'
import { listMovements, listOnHand, movementInput, postMovement } from './stock.ts'

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  belowReorder: z.enum(['yes', 'no']).optional(),
  includeZero: z.enum(['yes', 'no']).default('no'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

/** Mounted at /api/operations/stock. Reads need itemsRead. Writes need stockWrite, checked before the body is read. */
export function stockRoutes(db: Db, config: Config): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (!actorOf(req).caps.itemsRead) throw forbidden()
    next()
  })
  const needWrite = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.stockWrite) throw forbidden()
    next()
  }

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(
      await listOnHand(db, actorOf(req), {
        pattern: likePattern(q.q),
        belowReorder: q.belowReorder === undefined ? undefined : q.belowReorder === 'yes',
        includeZero: q.includeZero === 'yes',
        limit: q.limit,
        offset: q.offset,
      }),
    )
  })

  router.get('/items/:id/movements', async (req, res) => {
    const id = uuid.safeParse(req.params.id)
    if (!id.success) throw new HttpError(404, 'That item does not exist or you cannot see it.')
    const q = parse(pageQuery, req.query)
    res.json(await listMovements(db, actorOf(req), id.data, q))
  })

  router.post('/movements', needWrite, async (req, res) => {
    const body = parse(movementInput, req.body)
    const out = await db.tx((t) => postMovement(t, actorOf(req), body, todayIn(config.COMPANY_TIMEZONE), req.ip))
    res.status(out.created ? 201 : 200).json({ movement: out.movement, onHandMilli: out.onHandMilli })
  })

  return router
}
