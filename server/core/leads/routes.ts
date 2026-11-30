import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'
import { amountMinor, isoDate, likePattern, line, multiline, optionalEmail, optionalLine, personName, phone, uuid, version } from '../../validation.ts'
import { idOf } from '../accounts/routes.ts'
import { convertLead, createLead, getLead, listLeads, setLeadArchived, updateLead } from './service.ts'

const status = z.enum(['new', 'working', 'disqualified'])
const createBody = z.strictObject({
  fullName: personName,
  companyName: optionalLine(160, 'Company').default(null),
  jobTitle: optionalLine(120, 'Job title').default(null),
  email: optionalEmail.default(null),
  phone: phone.default(null),
  source: optionalLine(80, 'Source').default(null),
  notes: multiline(4000, 'Notes').default(null),
  ownerId: uuid.optional(),
  status: status.default('new'),
  disqualifyReason: optionalLine(200, 'Reason').default(null),
})
const updateBody = z
  .strictObject({
    version,
    fullName: personName.optional(),
    companyName: optionalLine(160, 'Company').optional(),
    jobTitle: optionalLine(120, 'Job title').optional(),
    email: optionalEmail.optional(),
    phone: phone.optional(),
    source: optionalLine(80, 'Source').optional(),
    notes: multiline(4000, 'Notes').optional(),
    ownerId: uuid.optional(),
    status: status.optional(),
    disqualifyReason: optionalLine(200, 'Reason').optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
const convertBody = z.strictObject({
  version,
  account: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('new'), name: line(160, 'Name').min(1, 'Name the account.'), isCustomer: z.boolean(), isSupplier: z.boolean() }),
    z.strictObject({ mode: z.literal('existing'), accountId: uuid }),
  ]),
  createContact: z.boolean(),
  contactId: uuid.nullable().optional(),
  regionId: uuid.nullable().optional(),
  requestId: uuid.nullable().optional(),
  deal: z
    .strictObject({
      name: line(160, 'Name').min(1, 'Name the deal.'),
      stageId: uuid,
      amountMinor: amountMinor.default(null),
      expectedCloseOn: isoDate.nullable().default(null),
    })
    .nullable(),
})
const versionBody = z.strictObject({ version })
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['open', 'new', 'working', 'converted', 'disqualified']).optional(),
  archived: z.enum(['true', 'false']).default('false'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

export function leadRoutes(db: Db): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (actorOf(req).caps.accountsRead === 'none') throw forbidden()
    next()
  })

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listLeads(db, actorOf(req), { pattern: likePattern(q.q), status: q.status, archived: q.archived === 'true', limit: q.limit, offset: q.offset }))
  })
  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body)
    res.status(201).json({ lead: await db.tx((t) => createLead(t, actorOf(req), body, req.ip)) })
  })
  router.get('/:id', async (req, res) => {
    res.json({ lead: await getLead(db, actorOf(req), idOf(req.params.id, 'lead')) })
  })
  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'lead')
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ lead: await db.tx((t) => updateLead(t, actorOf(req), id, v, patch, req.ip)) })
  })
  router.post('/:id/convert', async (req, res) => {
    const id = idOf(req.params.id, 'lead')
    const body = parse(convertBody, req.body)
    res.json(await db.tx((t) => convertLead(t, actorOf(req), id, body, req.ip)))
  })
  router.post('/:id/archive', async (req, res) => {
    const id = idOf(req.params.id, 'lead')
    const { version: v } = parse(versionBody, req.body)
    res.json({ lead: await db.tx((t) => setLeadArchived(t, actorOf(req), id, v, true, req.ip)) })
  })
  router.post('/:id/restore', async (req, res) => {
    const id = idOf(req.params.id, 'lead')
    const { version: v } = parse(versionBody, req.body)
    res.json({ lead: await db.tx((t) => setLeadArchived(t, actorOf(req), id, v, false, req.ip)) })
  })
  return router
}
