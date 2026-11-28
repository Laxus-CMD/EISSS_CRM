import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { MAX_MILLI } from '../../shared/quantity.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../http.ts'
import { amountMinor, likePattern, line, multiline, uuid, version } from '../validation.ts'
import { createItem, getItem, listItems, setItemArchived, updateItem } from './items.ts'

const milli = z
  .string({ error: 'Send the level as thousandths of a unit, as text.' })
  .regex(/^\d{1,13}$/, 'Send the level as thousandths of a unit, as text.')
  .refine((v) => BigInt(v) <= MAX_MILLI, 'That quantity is too large.')
  .nullable()

const fields = {
  sku: line(40, 'SKU')
    .min(1, 'Enter a SKU.')
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'A SKU uses letters, digits and . _ / - only.'),
  name: line(160, 'Name').min(1, 'Enter the item name.'),
  description: multiline(2000, 'Description'),
  kind: z.enum(['goods', 'service']),
  uom: line(20, 'Unit').min(1, 'Enter a unit like pc or kg.'),
  tracksStock: z.boolean(),
  salePriceMinor: amountMinor,
  reorderLevelMilli: milli,
}

const createBody = z.strictObject({
  ...fields,
  description: fields.description.default(null),
  uom: fields.uom.default('pc'),
  tracksStock: fields.tracksStock.default(false),
  salePriceMinor: fields.salePriceMinor.default(null),
  reorderLevelMilli: fields.reorderLevelMilli.default(null),
})
const updateBody = z
  .strictObject({
    version,
    sku: fields.sku.optional(),
    name: fields.name.optional(),
    description: fields.description.optional(),
    kind: fields.kind.optional(),
    uom: fields.uom.optional(),
    tracksStock: fields.tracksStock.optional(),
    salePriceMinor: fields.salePriceMinor.optional(),
    reorderLevelMilli: fields.reorderLevelMilli.optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
const versionBody = z.strictObject({ version })
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(['goods', 'service']).optional(),
  archived: z.enum(['true', 'false']).default('false'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

const idOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That item does not exist or you cannot see it.')
  return id.data
}

export function itemRoutes(db: Db): Router {
  const router = Router()
  // Role checks come first, so a denied request answers 403 before any body or id is looked at.
  router.use((req, _res, next) => {
    if (!actorOf(req).caps.itemsRead) throw forbidden()
    next()
  })
  const needWrite = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.itemsWrite) throw forbidden()
    next()
  }

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listItems(db, actorOf(req), { pattern: likePattern(q.q), kind: q.kind, archived: q.archived === 'true', limit: q.limit, offset: q.offset }))
  })

  router.get('/:id', async (req, res) => {
    res.json({ item: await getItem(db, actorOf(req), idOf(req.params.id)) })
  })

  router.post('/', needWrite, async (req, res) => {
    const body = parse(createBody, req.body)
    res.status(201).json({ item: await db.tx((t) => createItem(t, actorOf(req), body, req.ip)) })
  })

  router.patch('/:id', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ item: await db.tx((t) => updateItem(t, actorOf(req), id, v, patch, req.ip)) })
  })

  router.post('/:id/archive', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    const { version: v } = parse(versionBody, req.body)
    res.json({ item: await db.tx((t) => setItemArchived(t, actorOf(req), id, v, true, req.ip)) })
  })

  router.post('/:id/restore', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    const { version: v } = parse(versionBody, req.body)
    res.json({ item: await db.tx((t) => setItemArchived(t, actorOf(req), id, v, false, req.ip)) })
  })

  return router
}
