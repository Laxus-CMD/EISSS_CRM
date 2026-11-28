import { Router, type NextFunction, type Request, type Response } from 'express'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../http.ts'
import { uuid } from '../validation.ts'
import { billReceipt, billReceiptInput, checkBillable, checkReceivable, getReceipt, listReceipts, receiptInput, receiveGoods } from './receiving.ts'

const poIdOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That purchase order does not exist or you cannot see it.')
  return id.data
}
const receiptIdOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That receipt does not exist or you cannot see it.')
  return id.data
}

/**
 * Mounted at /api/operations, with full paths: /purchase-orders/:id/receipts, /receipts/:id and
 * /receipts/:id/bill. Role checks come first, so a denied request answers 403 before any body or id is read.
 */
export function receivingRoutes(db: Db, config: Config): Router {
  const router = Router()
  const today = () => todayIn(config.COMPANY_TIMEZONE)
  const needRead = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.purchasingRead) throw forbidden()
    next()
  }
  const needWrite = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.purchasingWrite) throw forbidden()
    next()
  }
  const needBill = (req: Request, _res: Response, next: NextFunction) => {
    const caps = actorOf(req).caps
    if (!caps.purchasingRead || !caps.journalPost) throw forbidden()
    next()
  }

  router.get('/purchase-orders/:id/receipts', needRead, async (req, res) => {
    res.json({ receipts: await listReceipts(db, actorOf(req), poIdOf(req.params.id)) })
  })

  router.post('/purchase-orders/:id/receipts', needWrite, async (req, res) => {
    const id = poIdOf(req.params.id)
    await db.tx((t) => checkReceivable(t, actorOf(req), id))
    const body = parse(receiptInput, req.body)
    const out = await db.tx((t) => receiveGoods(t, actorOf(req), id, body, today(), req.ip))
    res.status(out.created ? 201 : 200).json({ receipt: out.receipt })
  })

  router.get('/receipts/:id', needRead, async (req, res) => {
    res.json({ receipt: await getReceipt(db, actorOf(req), receiptIdOf(req.params.id)) })
  })

  router.post('/receipts/:id/bill', needBill, async (req, res) => {
    const id = receiptIdOf(req.params.id)
    await db.tx((t) => checkBillable(t, actorOf(req), id))
    const body = parse(billReceiptInput, req.body)
    const out = await db.tx((t) => billReceipt(t, actorOf(req), id, body, req.ip))
    res.status(out.created ? 201 : 200).json({ receipt: out.receipt })
  })

  return router
}
