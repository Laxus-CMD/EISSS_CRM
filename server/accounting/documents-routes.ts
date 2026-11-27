import { Router } from 'express'
import { z } from 'zod'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, parse } from '../http.ts'
import { version } from '../validation.ts'
import {
  approveDocument, createDocument, DOCUMENT_STATUSES, documentDetail, documentId, documentInput, listDocuments, postDocument, voidDocument, voidInput,
} from './documents.ts'

/** Thin HTTP wrappers over documents.ts. Mounted under /api/accounting. */
const collection = '/entities/:entityId/documents'
const listQuery = z.object({
  kind: z.enum(['invoice', 'bill', 'expense', 'receipt', 'payment']).optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  account: documentId.optional(),
  open: z.enum(['true']).optional().transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

/** Today as YYYY-MM-DD in the company time zone. */
const todayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export function documentsRouter(db: Db, config: Config): Router {
  const router = Router()
  router.use(collection, (req, _res, next) => {
    if (!actorOf(req).caps.accountingRead) throw forbidden()
    next()
  })
  router.get(collection, async (req, res) => {
    const entityId = parse(documentId, req.params.entityId)
    res.json(await listDocuments(db, actorOf(req), entityId, parse(listQuery, req.query)))
  })
  router.get(collection + '/:id', async (req, res) => {
    res.json({ document: await documentDetail(db, actorOf(req), parse(documentId, req.params.entityId), parse(documentId, req.params.id)) })
  })
  router.post(collection, async (req, res) => {
    const actor = actorOf(req)
    // Role first, so a denied request answers 403 whatever its body holds.
    if (!actor.caps.journalPost) throw forbidden()
    const entityId = parse(documentId, req.params.entityId)
    const body = parse(documentInput, req.body)
    const result = await db.tx(t => createDocument(t, actor, entityId, body, req.ip))
    res.status(result.created ? 201 : 200).json({ document: result.document })
  })
  router.post(collection + '/:id/approve', async (req, res) => {
    const actor = actorOf(req)
    if (!actor.caps.accountingClose) throw forbidden()
    const entityId = parse(documentId, req.params.entityId)
    const id = parse(documentId, req.params.id)
    const input = parse(z.strictObject({ version }), req.body)
    res.json({ document: await db.tx(t => approveDocument(t, actor, entityId, id, input.version, req.ip)) })
  })
  router.post(collection + '/:id/post', async (req, res) => {
    const actor = actorOf(req)
    if (!actor.caps.journalPost) throw forbidden()
    const entityId = parse(documentId, req.params.entityId)
    const id = parse(documentId, req.params.id)
    const input = parse(z.strictObject({ version }), req.body)
    res.json({ document: await db.tx(t => postDocument(t, actor, entityId, id, input.version, req.ip)) })
  })
  router.post(collection + '/:id/void', async (req, res) => {
    const actor = actorOf(req)
    // A draft needs journalPost or accountingClose. A posted document needs accountingClose, checked in the service.
    if (!actor.caps.journalPost && !actor.caps.accountingClose) throw forbidden()
    const entityId = parse(documentId, req.params.entityId)
    const id = parse(documentId, req.params.id)
    const input = parse(voidInput, req.body)
    res.json({ document: await db.tx(t => voidDocument(t, actor, entityId, id, input, todayIn(config.COMPANY_TIMEZONE), req.ip)) })
  })
  return router
}
