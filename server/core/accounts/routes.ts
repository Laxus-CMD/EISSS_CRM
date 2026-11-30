import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../../http.ts'
import { likePattern, line, multiline, optionalEmail, phone, uuid, version, website } from '../../validation.ts'
import { setAccountRegion } from '../pursuits/regions.ts'
import { createAccount, getAccount, listAccounts, ownerCandidates, setArchived, updateAccount } from './service.ts'

const fields = {
  name: line(160, 'Name').min(1, 'Enter the company name.'),
  isCustomer: z.boolean(),
  isSupplier: z.boolean(),
  ownerId: uuid.optional(),
  phone,
  email: optionalEmail,
  website,
  notes: multiline(4000, 'Notes'),
}

const createBody = z
  .strictObject({
    ...fields,
    phone: fields.phone.default(null),
    email: fields.email.default(null),
    website: fields.website.default(null),
    notes: fields.notes.default(null),
  })
  .refine((b) => b.isCustomer || b.isSupplier, { path: ['isCustomer'], message: 'An account is a customer, a supplier or both.' })
const updateBody = z
  .strictObject({
    version,
    name: fields.name.optional(),
    isCustomer: fields.isCustomer.optional(),
    isSupplier: fields.isSupplier.optional(),
    ownerId: uuid.optional(),
    phone: fields.phone.optional(),
    email: fields.email.optional(),
    website: fields.website.optional(),
    notes: fields.notes.optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
const versionBody = z.strictObject({ version })
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(['customer', 'supplier']).optional(),
  archived: z.enum(['true', 'false']).default('false'),
  owner: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

export const idOf = (raw: unknown, what: string) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, `That ${what} does not exist or you cannot see it.`)
  return id.data
}

export function accountRoutes(db: Db): Router {
  const router = Router()
  // A role with no account rights gets 403 for the whole resource. Row rules handle the rest.
  router.use((req, _res, next) => {
    if (actorOf(req).caps.accountsRead === 'none') throw forbidden()
    next()
  })

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(
      await listAccounts(db, actorOf(req), {
        pattern: likePattern(q.q),
        kind: q.kind,
        archived: q.archived === 'true',
        ownerId: q.owner,
        limit: q.limit,
        offset: q.offset,
      }),
    )
  })

  router.get('/owners', async (req, res) => {
    const { kind } = parse(z.object({ kind: z.enum(['sales', 'supplier']).default('sales') }), req.query)
    res.json({ owners: await ownerCandidates(db, actorOf(req), kind) })
  })

  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body)
    res.status(201).json({ account: await db.tx((t) => createAccount(t, actorOf(req), body, req.ip)) })
  })

  router.get('/:id', async (req, res) => {
    res.json({ account: await getAccount(db, actorOf(req), idOf(req.params.id, 'account')) })
  })

  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'account')
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ account: await db.tx((t) => updateAccount(t, actorOf(req), id, v, patch, req.ip)) })
  })

  // Sets or clears the account's region. Its territory follows from the region.
  router.put('/:id/region', async (req, res) => {
    const id = idOf(req.params.id, 'account')
    const { version: v, regionId } = parse(z.strictObject({ version, regionId: z.uuid().nullable() }), req.body)
    res.json({ account: await db.tx((t) => setAccountRegion(t, actorOf(req), id, v, regionId, req.ip)) })
  })

  router.post('/:id/archive', async (req, res) => {
    const id = idOf(req.params.id, 'account')
    const { version: v } = parse(versionBody, req.body)
    res.json({ account: await db.tx((t) => setArchived(t, actorOf(req), id, v, true, req.ip)) })
  })

  router.post('/:id/restore', async (req, res) => {
    const id = idOf(req.params.id, 'account')
    const { version: v } = parse(versionBody, req.body)
    res.json({ account: await db.tx((t) => setArchived(t, actorOf(req), id, v, false, req.ip)) })
  })

  return router
}
