import { Router, type Response } from 'express'
import { z } from 'zod'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, parse } from '../http.ts'
import { isoDate, version } from '../validation.ts'
import { exportInvoice, exportInvoices, toCsv, type InvoiceExport } from './documents-export.ts'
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

const exportFormat = z.enum(['json', 'csv']).default('json')
const exportOne = z.object({ format: exportFormat })
const exportMany = z.object({ kind: z.literal('invoice').default('invoice'), from: isoDate.optional(), through: isoDate.optional(), format: exportFormat })
  .refine((q) => !q.from || !q.through || q.from <= q.through, { message: 'The start date is after the end date.', path: ['through'] })

/** The file the browser saves. The name is fixed, never built from user input. */
function send(res: Response, out: InvoiceExport, format: 'json' | 'csv', name: string) {
  res.setHeader('Content-Disposition', `attachment; filename="${name}.${format}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (format === 'csv') res.type('text/csv; charset=utf-8').send(toCsv(out))
  else res.type('application/json; charset=utf-8').send(JSON.stringify(out))
}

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
  // Before /:id, so "export" is not read as a document id.
  router.get(collection + '/export', async (req, res) => {
    const q = parse(exportMany, req.query)
    const out = await db.tx(t => exportInvoices(t, actorOf(req), parse(documentId, req.params.entityId), q, q.format, req.ip))
    send(res, out, q.format, 'eisss-invoices-export')
  })
  router.get(collection + '/:id/export', async (req, res) => {
    const { format } = parse(exportOne, req.query)
    const out = await db.tx(t => exportInvoice(t, actorOf(req), parse(documentId, req.params.entityId), parse(documentId, req.params.id), format, req.ip))
    send(res, out, format, 'eisss-invoice-export')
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
