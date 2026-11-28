import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../http.ts'
import { likePattern, uuid, version } from '../validation.ts'
import { checkWritable, createQuote, getQuote, listQuotes, moveQuote, quoteCreateInput, quoteUpdateInput, QUOTE_STATUSES, replaceQuote } from './quotes.ts'

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum([...QUOTE_STATUSES, 'expired']).optional(),
  account: uuid.optional(),
  ordered: z.enum(['yes', 'no']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
const versionBody = z.strictObject({ version })

const idOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That quote does not exist or you cannot see it.')
  return id.data
}

/** Mounted at /api/operations/quotes. Rows follow the account's scope. */
export function quoteRoutes(db: Db, config: Config): Router {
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

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listQuotes(db, actorOf(req), { status: q.status, accountId: q.account, ordered: q.ordered === undefined ? undefined : q.ordered === 'yes', pattern: likePattern(q.q), limit: q.limit, offset: q.offset }, today()))
  })

  router.get('/:id', async (req, res) => {
    res.json({ quote: await getQuote(db, actorOf(req), idOf(req.params.id), today()) })
  })

  router.post('/', needWrite, async (req, res) => {
    const body = parse(quoteCreateInput, req.body)
    const out = await db.tx((t) => createQuote(t, actorOf(req), body, today(), req.ip))
    res.status(out.created ? 201 : 200).json({ quote: out.quote })
  })

  router.put('/:id', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    // Row scope and editability answer before the body is read.
    await db.tx((t) => checkWritable(t, actorOf(req), id, today()))
    const body = parse(quoteUpdateInput, req.body)
    res.json({ quote: await db.tx((t) => replaceQuote(t, actorOf(req), id, body, today(), req.ip)) })
  })

  for (const move of ['send', 'accept', 'reject', 'cancel'] as const) {
    router.post(`/:id/${move}`, needWrite, async (req, res) => {
      const id = idOf(req.params.id)
      await db.tx((t) => checkWritable(t, actorOf(req), id, today()))
      const { version: v } = parse(versionBody, req.body)
      res.json({ quote: await db.tx((t) => moveQuote(t, actorOf(req), id, v, move, today(), req.ip)) })
    })
  }

  return router
}
