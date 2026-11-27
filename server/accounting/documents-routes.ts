import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../db.ts'
import { actorOf, forbidden, parse } from '../http.ts'
import { version } from '../validation.ts'
import { approveDocument, createDocument, documentId, documentInput, listDocuments, postDocument, readDocument } from './documents.ts'

/** Thin HTTP wrappers over documents.ts. Not mounted in app.ts until build plan 3.3. */
const collection = '/entities/:entityId/documents'

export function documentsRouter(db: Db): Router {
  const router = Router()
  router.use(collection, (req, _res, next) => {
    if (!actorOf(req).caps.accountingRead) throw forbidden()
    next()
  })
  router.get(collection, async (req, res) => {
    res.json({ documents: await listDocuments(db, parse(documentId, req.params.entityId)) })
  })
  router.get(collection + '/:id', async (req, res) => {
    res.json({ document: await readDocument(db, parse(documentId, req.params.entityId), parse(documentId, req.params.id)) })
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
  return router
}
