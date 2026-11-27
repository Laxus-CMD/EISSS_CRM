import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'
import { likePattern, optionalEmail, optionalLine, personName, phone, uuid, version } from '../../validation.ts'
import { idOf } from '../accounts/routes.ts'
import { createContact, getContact, listContacts, setContactArchived, updateContact } from './service.ts'

const createBody = z.strictObject({
  accountId: uuid,
  fullName: personName,
  jobTitle: optionalLine(120, 'Job title').default(null),
  email: optionalEmail.default(null),
  phone: phone.default(null),
})
const updateBody = z
  .strictObject({
    version,
    accountId: uuid.optional(),
    fullName: personName.optional(),
    jobTitle: optionalLine(120, 'Job title').optional(),
    email: optionalEmail.optional(),
    phone: phone.optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
const versionBody = z.strictObject({ version })
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  account: z.uuid().optional(),
  archived: z.enum(['true', 'false']).default('false'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

export function contactRoutes(db: Db): Router {
  const router = Router()
  // A role with no account rights gets 403 for the whole resource. Row rules handle the rest.
  router.use((req, _res, next) => {
    if (actorOf(req).caps.accountsRead === 'none') throw forbidden()
    next()
  })

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listContacts(db, actorOf(req), { pattern: likePattern(q.q), accountId: q.account, archived: q.archived === 'true', limit: q.limit, offset: q.offset }))
  })

  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body)
    res.status(201).json({ contact: await db.tx((t) => createContact(t, actorOf(req), body, req.ip)) })
  })

  router.get('/:id', async (req, res) => {
    res.json({ contact: await getContact(db, actorOf(req), idOf(req.params.id, 'contact')) })
  })

  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'contact')
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ contact: await db.tx((t) => updateContact(t, actorOf(req), id, v, patch, req.ip)) })
  })

  router.post('/:id/archive', async (req, res) => {
    const id = idOf(req.params.id, 'contact')
    const { version: v } = parse(versionBody, req.body)
    res.json({ contact: await db.tx((t) => setContactArchived(t, actorOf(req), id, v, true, req.ip)) })
  })

  router.post('/:id/restore', async (req, res) => {
    const id = idOf(req.params.id, 'contact')
    const { version: v } = parse(versionBody, req.body)
    res.json({ contact: await db.tx((t) => setContactArchived(t, actorOf(req), id, v, false, req.ip)) })
  })

  return router
}
