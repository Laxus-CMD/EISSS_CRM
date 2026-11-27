import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'
import { isoDate, line, multiline, uuid, version } from '../../validation.ts'
import { idOf } from '../accounts/routes.ts'
import { createActivity, getActivity, listActivities, setActivityArchived, setDone, updateActivity } from './service.ts'

const kind = z.enum(['call', 'email', 'meeting', 'note', 'task'])
const createBody = z.strictObject({
  kind,
  subject: line(200, 'Subject').min(1, 'Add a subject.'),
  notes: multiline(4000, 'Notes').default(null),
  leadId: uuid.nullable().default(null),
  accountId: uuid.nullable().default(null),
  contactId: uuid.nullable().default(null),
  dealId: uuid.nullable().default(null),
  dueOn: isoDate.nullable().default(null),
  assignedTo: uuid.optional(),
})
const updateBody = z
  .strictObject({
    version,
    kind: kind.optional(),
    subject: line(200, 'Subject').min(1, 'Add a subject.').optional(),
    notes: multiline(4000, 'Notes').optional(),
    contactId: uuid.nullable().optional(),
    dealId: uuid.nullable().optional(),
    dueOn: isoDate.nullable().optional(),
    assignedTo: uuid.optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
const versionBody = z.strictObject({ version })
const listQuery = z.object({
  lead: z.uuid().optional(),
  account: z.uuid().optional(),
  deal: z.uuid().optional(),
  mine: z.enum(['true', 'false']).optional(),
  open: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
})

export function activityRoutes(db: Db): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (actorOf(req).caps.accountsRead === 'none') throw forbidden()
    next()
  })
  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(
      await listActivities(db, actorOf(req), { leadId: q.lead, accountId: q.account, dealId: q.deal, mine: q.mine === 'true', open: q.open === 'true', limit: q.limit }),
    )
  })
  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body)
    res.status(201).json({ activity: await db.tx((t) => createActivity(t, actorOf(req), body, req.ip)) })
  })
  router.get('/:id', async (req, res) => {
    res.json({ activity: await getActivity(db, actorOf(req), idOf(req.params.id, 'activity')) })
  })
  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'activity')
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ activity: await db.tx((t) => updateActivity(t, actorOf(req), id, v, patch, req.ip)) })
  })
  router.post('/:id/done', async (req, res) => {
    const id = idOf(req.params.id, 'activity')
    const { version: v } = parse(versionBody, req.body)
    res.json({ activity: await db.tx((t) => setDone(t, actorOf(req), id, v, true, req.ip)) })
  })
  router.post('/:id/reopen', async (req, res) => {
    const id = idOf(req.params.id, 'activity')
    const { version: v } = parse(versionBody, req.body)
    res.json({ activity: await db.tx((t) => setDone(t, actorOf(req), id, v, false, req.ip)) })
  })
  router.post('/:id/archive', async (req, res) => {
    const id = idOf(req.params.id, 'activity')
    const { version: v } = parse(versionBody, req.body)
    await db.tx((t) => setActivityArchived(t, actorOf(req), id, v, req.ip))
    res.status(204).end()
  })
  return router
}
