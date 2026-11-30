import { Router } from 'express'
import { z } from 'zod'
import type { Config } from '../../config.ts'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'
import { amountMinor, isoDate, likePattern, line, optionalLine, uuid, version } from '../../validation.ts'
import { idOf } from '../accounts/routes.ts'
import { createDeal, getDeal, listDeals, pipelineByStage, setDealArchived, updateDeal, wonThisMonth } from './service.ts'
import { createStage, listStages, setStageArchived, updateStage } from './stages.ts'

const winnability = z.enum(['high', 'medium', 'low'])
const fields = {
  name: line(160, 'Name').min(1, 'Name the deal.'),
  ownerId: uuid,
  stageId: uuid,
  amountMinor,
  expectedCloseOn: isoDate.nullable(),
  lostReason: optionalLine(200, 'Reason'),
}
const createBody = z.strictObject({
  accountId: uuid,
  ...fields,
  ownerId: uuid.optional(),
  amountMinor: amountMinor.default(null),
  expectedCloseOn: isoDate.nullable().default(null),
  lostReason: optionalLine(200, 'Reason').default(null),
  winnability: winnability.nullable().default(null),
})
const updateBody = z
  .strictObject({
    version,
    accountId: uuid.optional(),
    name: fields.name.optional(),
    ownerId: uuid.optional(),
    stageId: uuid.optional(),
    amountMinor: amountMinor.optional(),
    expectedCloseOn: isoDate.nullable().optional(),
    lostReason: optionalLine(200, 'Reason').optional(),
    winnability: winnability.nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
const versionBody = z.strictObject({ version })
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  account: z.uuid().optional(),
  stage: z.uuid().optional(),
  kind: z.enum(['open', 'won', 'lost']).optional(),
  archived: z.enum(['true', 'false']).default('false'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

export function dealRoutes(db: Db, config: Config): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (actorOf(req).caps.accountsRead === 'none') throw forbidden()
    next()
  })

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(
      await listDeals(db, actorOf(req), { pattern: likePattern(q.q), accountId: q.account, stageId: q.stage, kind: q.kind, archived: q.archived === 'true', limit: q.limit, offset: q.offset }),
    )
  })

  router.get('/summary', async (req, res) => {
    const actor = actorOf(req)
    const stages = await pipelineByStage(db, actor, true)
    res.json({ stages, pipeline: stages.filter((stage) => stage.kind === 'open'), won: await wonThisMonth(db, actor, new Date(), config.COMPANY_TIMEZONE) })
  })

  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body)
    res.status(201).json({ deal: await db.tx((t) => createDeal(t, actorOf(req), body, req.ip)) })
  })

  router.get('/:id', async (req, res) => {
    res.json({ deal: await getDeal(db, actorOf(req), idOf(req.params.id, 'deal')) })
  })

  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'deal')
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ deal: await db.tx((t) => updateDeal(t, actorOf(req), id, v, patch, req.ip)) })
  })

  router.post('/:id/archive', async (req, res) => {
    const id = idOf(req.params.id, 'deal')
    const { version: v } = parse(versionBody, req.body)
    res.json({ deal: await db.tx((t) => setDealArchived(t, actorOf(req), id, v, true, req.ip)) })
  })

  router.post('/:id/restore', async (req, res) => {
    const id = idOf(req.params.id, 'deal')
    const { version: v } = parse(versionBody, req.body)
    res.json({ deal: await db.tx((t) => setDealArchived(t, actorOf(req), id, v, false, req.ip)) })
  })

  return router
}

const stageName = line(60, 'Name').min(1, 'Name the stage.')

/** Everyone signed in reads the stages. Sales managers, the director and admins change them. */
export function stageRoutes(db: Db): Router {
  const router = Router()
  router.get('/', async (req, res) => {
    res.json({ stages: await listStages(db, actorOf(req), req.query.archived === 'true') })
  })
  router.post('/', async (req, res) => {
    const { name } = parse(z.strictObject({ name: stageName }), req.body)
    res.status(201).json({ stage: await db.tx((t) => createStage(t, actorOf(req), name, req.ip)) })
  })
  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'stage')
    const { version: v, ...patch } = parse(
      z.strictObject({ version, name: stageName.optional(), position: z.number().int().min(0).max(99).optional() }).refine((b) => Object.keys(b).length > 1, 'Nothing to change.'),
      req.body,
    )
    res.json({ stage: await db.tx((t) => updateStage(t, actorOf(req), id, v, patch, req.ip)) })
  })
  router.post('/:id/archive', async (req, res) => {
    const id = idOf(req.params.id, 'stage')
    const { version: v } = parse(versionBody, req.body)
    res.json({ stage: await db.tx((t) => setStageArchived(t, actorOf(req), id, v, true, req.ip)) })
  })
  router.post('/:id/restore', async (req, res) => {
    const id = idOf(req.params.id, 'stage')
    const { version: v } = parse(versionBody, req.body)
    res.json({ stage: await db.tx((t) => setStageArchived(t, actorOf(req), id, v, false, req.ip)) })
  })
  return router
}
