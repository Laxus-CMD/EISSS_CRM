import { Router } from 'express'
import { z } from 'zod'
import type { Config } from '../../config.ts'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'
import { amountMinor, isoDate, likePattern, line, uuid } from '../../validation.ts'
import { idOf } from '../accounts/routes.ts'
import { updateDeal } from '../deals/service.ts'
import { customerPursuitFeed, logOnPursuit, pursuitFeed } from './feed.ts'
import { DISCIPLINES, getPursuit, listPursuits, listThread, loadRules, postThread, pursuitStageTotals, replaceLines, type PursuitFilter } from './service.ts'
import { listTerritories } from './regions.ts'

/** A list from the query string: repeated (a=1&a=2) or comma-separated (a=1,2). */
const list = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) => (v === undefined ? [] : (Array.isArray(v) ? v : String(v).split(',')).map((s) => String(s).trim()).filter(Boolean)),
    z.array(item).max(30),
  )

const rating = z.enum(['high', 'medium', 'low', 'unclassified'])
const query = z
  .object({
    q: z.string().trim().max(100).optional(),
    territory: list(z.string().regex(/^(TL[1-3]|unassigned)$/)),
    region: list(z.union([z.uuid(), z.literal('unassigned')])),
    account: list(z.uuid()),
    stage: list(z.uuid()),
    winnability: list(rating),
    profitability: list(rating),
    tier: list(rating),
    discipline: list(z.enum([...DISCIPLINES, 'unclassified'])),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    month: z.coerce.number().int().min(1).max(12).optional(),
    basis: z.enum(['created', 'expected_close', 'customer_po']).default('created'),
    sort: z.enum(['newest', 'oldest', 'amount', 'name', 'customer', 'stage', 'follow_up']).default('newest'),
    group: z.enum(['territory_region_customer', 'territory', 'region', 'customer', 'stage', 'none']).default('territory_region_customer'),
    limit: z.coerce.number().int().min(1).max(500).default(200),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  })
  .refine((q) => q.month === undefined || q.year !== undefined, { message: 'Pick a year to filter by month.', path: ['month'] })

const lineBody = z.strictObject({
  itemId: uuid.nullable().default(null),
  description: line(200, 'Description').min(1, 'Describe the line.'),
  discipline: z.enum(DISCIPLINES).nullable().default(null),
  estimateMinor: amountMinor.default(null),
  expectedMarginBp: z.number().int().min(-1_000_000).max(10_000).nullable().default(null),
})
const linesBody = z.strictObject({ lines: z.array(lineBody).max(50) })
const postBody = z.strictObject({ body: z.string().trim().min(1, 'Write something to post.').max(4000, 'Keep it under 4000 characters.') })

/**
 * The pursuit tracker: deals seen as a pipeline. It reads and writes the same records as the deals
 * API, and every query starts from the account row rules, so a person sees only their own scope.
 * Moving a pursuit between stages is PATCH /api/deals/:id, which the database logs in the thread.
 */
export function pursuitRoutes(db: Db, config: Config): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (actorOf(req).caps.accountsRead === 'none') throw forbidden()
    next()
  })

  const filterOf = (q: z.infer<typeof query>): PursuitFilter => ({
    pattern: likePattern(q.q),
    territory: q.territory,
    region: q.region,
    account: q.account,
    stage: q.stage,
    winnability: q.winnability,
    profitability: q.profitability,
    tier: q.tier,
    discipline: q.discipline,
    year: q.year,
    month: q.month,
    basis: q.basis,
    timeZone: config.COMPANY_TIMEZONE,
  })

  router.get('/', async (req, res) => {
    const q = parse(query, req.query)
    const actor = actorOf(req)
    const filter = filterOf(q)
    // The rating rules are read once and shared, so the rows and the board classify identically.
    const rules = await loadRules(db)
    const [rows, stages] = await Promise.all([
      listPursuits(db, actor, { filter, sort: q.sort, group: q.group, limit: q.limit, offset: q.offset }, rules),
      pursuitStageTotals(db, actor, filter, rules),
    ])
    res.json({ ...rows, stages })
  })

  // A customer's recent pursuit activity. Registered before '/:id' so 'feed' is not read as an id.
  router.get('/feed', async (req, res) => {
    const { account } = parse(z.object({ account: z.uuid() }), req.query)
    res.json({ feed: await customerPursuitFeed(db, actorOf(req), account) })
  })

  router.get('/:id', async (req, res) => {
    res.json(await getPursuit(db, actorOf(req), idOf(req.params.id, 'pursuit')))
  })

  router.put('/:id/lines', async (req, res) => {
    const id = idOf(req.params.id, 'pursuit')
    const { lines } = parse(linesBody, req.body)
    res.json({ lines: await db.tx((t) => replaceLines(t, actorOf(req), id, lines, req.ip)) })
  })

  // The board's drag and drop and the keyboard and touch control both come here. The same checks as
  // any other stage change apply (they live in updateDeal), and a refusal changes nothing.
  router.post('/:id/move', async (req, res) => {
    const id = idOf(req.params.id, 'pursuit')
    const { toStageId, version } = parse(z.strictObject({ toStageId: uuid, version: z.number().int().min(1) }), req.body)
    res.json({ deal: await db.tx((t) => updateDeal(t, actorOf(req), id, version, { stageId: toStageId }, req.ip)) })
  })

  router.get('/:id/thread', async (req, res) => {
    res.json({ thread: await listThread(db, actorOf(req), idOf(req.params.id, 'pursuit')) })
  })

  router.get('/:id/feed', async (req, res) => {
    res.json({ feed: await pursuitFeed(db, actorOf(req), idOf(req.params.id, 'pursuit')) })
  })

  // Logs a call, meeting, email, note or follow-up task on the pursuit. The account comes from the pursuit.
  router.post('/:id/activities', async (req, res) => {
    const id = idOf(req.params.id, 'pursuit')
    const b = parse(z.strictObject({ kind: z.enum(['call', 'email', 'meeting', 'note', 'task']), subject: line(200, 'Subject').min(1, 'Add a subject.'), notes: z.string().trim().max(4000).nullable().default(null), dueOn: isoDate.nullable().default(null), assignedTo: z.uuid().optional() }), req.body)
    res.status(201).json({ activity: await db.tx((t) => logOnPursuit(t, actorOf(req), id, b, req.ip)) })
  })

  router.post('/:id/thread', async (req, res) => {
    const id = idOf(req.params.id, 'pursuit')
    const { body } = parse(postBody, req.body)
    res.status(201).json({ entry: await db.tx((t) => postThread(t, actorOf(req), id, body, req.ip)) })
  })

  return router
}

/** Territories and their regions, for the pickers. Anyone who reads accounts may read the list. */
export function regionRoutes(db: Db): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (actorOf(req).caps.accountsRead === 'none') throw forbidden()
    next()
  })
  router.get('/', async (_req, res) => {
    res.json(await listTerritories(db))
  })
  return router
}
