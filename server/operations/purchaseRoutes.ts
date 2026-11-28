import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../http.ts'
import { likePattern, uuid, version } from '../validation.ts'
import { checkWritable, createPurchaseOrder, getPurchaseOrder, listPurchaseOrders, movePurchaseOrder, PO_STATUSES, RECEIVING_STATES, poCreateInput, poUpdateInput, rejectInput, replacePurchaseOrder } from './purchasing.ts'

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PO_STATUSES).optional(),
  supplier: uuid.optional(),
  decidable: z.enum(['yes']).optional(),
  receiving: z.enum(RECEIVING_STATES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
const versionBody = z.strictObject({ version })

const idOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That purchase order does not exist or you cannot see it.')
  return id.data
}

/** Mounted at /api/operations/purchase-orders. Reads need purchasingRead and see every row. */
export function purchaseRoutes(db: Db, config: Config): Router {
  const router = Router()
  const today = () => todayIn(config.COMPANY_TIMEZONE)
  // Role checks come first, so a denied request answers 403 before any body or id is looked at.
  router.use((req, _res, next) => {
    if (!actorOf(req).caps.purchasingRead) throw forbidden()
    next()
  })
  const needWrite = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.purchasingWrite) throw forbidden()
    next()
  }
  const needApprove = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.purchasingApprove) throw forbidden()
    next()
  }

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listPurchaseOrders(db, actorOf(req), { status: q.status, receiving: q.receiving, supplierId: q.supplier, decidable: q.decidable === 'yes', pattern: likePattern(q.q), limit: q.limit, offset: q.offset }))
  })

  router.get('/:id', async (req, res) => {
    res.json({ purchaseOrder: await getPurchaseOrder(db, actorOf(req), idOf(req.params.id)) })
  })

  router.post('/', needWrite, async (req, res) => {
    const body = parse(poCreateInput, req.body)
    const out = await db.tx((t) => createPurchaseOrder(t, actorOf(req), body, today(), req.ip))
    res.status(out.created ? 201 : 200).json({ purchaseOrder: out.purchaseOrder })
  })

  router.put('/:id', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    await db.tx((t) => checkWritable(t, actorOf(req), id))
    const body = parse(poUpdateInput, req.body)
    res.json({ purchaseOrder: await db.tx((t) => replacePurchaseOrder(t, actorOf(req), id, body, req.ip)) })
  })

  for (const move of ['submit', 'cancel'] as const) {
    router.post(`/:id/${move}`, needWrite, async (req, res) => {
      const id = idOf(req.params.id)
      await db.tx((t) => checkWritable(t, actorOf(req), id))
      const { version: v } = parse(versionBody, req.body)
      res.json({ purchaseOrder: await db.tx((t) => movePurchaseOrder(t, actorOf(req), id, v, move, undefined, req.ip)) })
    })
  }

  router.post('/:id/approve', needApprove, async (req, res) => {
    const id = idOf(req.params.id)
    await db.tx((t) => getPurchaseOrder(t, actorOf(req), id))
    const { version: v } = parse(versionBody, req.body)
    res.json({ purchaseOrder: await db.tx((t) => movePurchaseOrder(t, actorOf(req), id, v, 'approve', undefined, req.ip)) })
  })

  router.post('/:id/reject', needApprove, async (req, res) => {
    const id = idOf(req.params.id)
    await db.tx((t) => getPurchaseOrder(t, actorOf(req), id))
    const body = parse(rejectInput, req.body)
    res.json({ purchaseOrder: await db.tx((t) => movePurchaseOrder(t, actorOf(req), id, body.version, 'reject', body.reason, req.ip)) })
  })

  return router
}
