import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../http.ts'
import { likePattern, uuid, version } from '../validation.ts'
import { checkWritable, convertOrderToInvoice, createOrder, createOrderFromQuote, getOrder, invoiceOrderInput, listOrders, moveOrder, ORDER_STATUSES, orderCreateInput, orderFromQuoteInput, orderUpdateInput, replaceOrder } from './orders.ts'

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  account: uuid.optional(),
  invoiced: z.enum(['yes', 'no']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
const versionBody = z.strictObject({ version })

const idOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That order does not exist or you cannot see it.')
  return id.data
}

/** Mounted at /api/operations/sales-orders. Rows follow the account's scope. */
export function orderRoutes(db: Db, config: Config): Router {
  const router = Router()
  const today = () => todayIn(config.COMPANY_TIMEZONE)
  // Role checks come first, so a denied request answers 403 before any body or id is looked at.
  router.use((req, _res, next) => {
    if (!actorOf(req).caps.salesRead) throw forbidden()
    next()
  })
  const needWrite = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.salesWrite) throw forbidden()
    next()
  }
  const needInvoice = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.journalPost) throw forbidden()
    next()
  }

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(
      await listOrders(db, actorOf(req), {
        status: q.status,
        accountId: q.account,
        invoiced: q.invoiced === undefined ? undefined : q.invoiced === 'yes',
        pattern: likePattern(q.q),
        limit: q.limit,
        offset: q.offset,
      }),
    )
  })

  router.get('/:id', async (req, res) => {
    res.json({ order: await getOrder(db, actorOf(req), idOf(req.params.id)) })
  })

  // A body with quoteId makes an order from an accepted quote. Without it the order is direct.
  router.post('/', needWrite, async (req, res) => {
    const fromQuote = typeof req.body === 'object' && req.body !== null && 'quoteId' in req.body
    const out = fromQuote
      ? await (() => {
          const body = parse(orderFromQuoteInput, req.body)
          return db.tx((t) => createOrderFromQuote(t, actorOf(req), body, today(), req.ip))
        })()
      : await (() => {
          const body = parse(orderCreateInput, req.body)
          return db.tx((t) => createOrder(t, actorOf(req), body, today(), req.ip))
        })()
    res.status(out.created ? 201 : 200).json({ order: out.order })
  })

  router.put('/:id', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    // Row scope and editability answer before the body is read.
    await db.tx((t) => checkWritable(t, actorOf(req), id))
    const body = parse(orderUpdateInput, req.body)
    res.json({ order: await db.tx((t) => replaceOrder(t, actorOf(req), id, body, req.ip)) })
  })

  for (const move of ['confirm', 'cancel'] as const) {
    router.post(`/:id/${move}`, needWrite, async (req, res) => {
      const id = idOf(req.params.id)
      await db.tx((t) => checkWritable(t, actorOf(req), id))
      const { version: v } = parse(versionBody, req.body)
      res.json({ order: await db.tx((t) => moveOrder(t, actorOf(req), id, v, move, req.ip)) })
    })
  }

  router.post('/:id/invoice', needInvoice, async (req, res) => {
    const id = idOf(req.params.id)
    // Row scope answers 404 before the body is read.
    await db.tx((t) => getOrder(t, actorOf(req), id))
    const body = parse(invoiceOrderInput, req.body)
    const out = await db.tx((t) => convertOrderToInvoice(t, actorOf(req), id, body, req.ip))
    res.status(out.created ? 201 : 200).json({ order: out.order })
  })

  return router
}
