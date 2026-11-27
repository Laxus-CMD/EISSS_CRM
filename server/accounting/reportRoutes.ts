import { Router, type Request } from 'express'
import { z } from 'zod'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, notFound, parse } from '../http.ts'
import { isoDate, line, uuid, version } from '../validation.ts'
import { createAccount, createTaxRate, listAccounts, listTaxRates, updateAccount, updateTaxRate } from './config.ts'
import { agingReport, ledgerReport, type AgingSource } from './reports.ts'

const canonicalId = uuid.transform((value) => value.toLowerCase())
const account = z.strictObject({
  code: line(40, 'Code').min(1),
  name: line(160, 'Name').min(1),
  classification: z.enum(['asset', 'liability', 'equity', 'income', 'expense']),
})
const taxRate = z.strictObject({
  code: line(40, 'Code').min(1),
  startsOn: isoDate,
  basisPoints: z.number().int().min(0).max(10000),
})
const kinds = z.enum(['general-ledger', 'trial-balance', 'balance-sheet', 'profit-and-loss', 'receivables-aging', 'payables-aging'])

/** Reports, chart of accounts and tax rates. Mounted after accountingRoutes, which checks accountingRead. */
export function reportRoutes(db: Db, agingSource?: AgingSource): Router {
  const router = Router()

  async function entityOf(req: Request): Promise<string> {
    if (!actorOf(req).caps.accountingRead) throw forbidden()
    const entityId = parse(canonicalId, req.params.entityId)
    const { rows } = await db.query('SELECT id FROM legal_entities WHERE id = $1', [entityId])
    if (!rows.length) throw notFound('legal entity')
    return entityId
  }
  // Role first, so a denied request answers 403 whatever its body holds.
  async function editableEntityOf(req: Request): Promise<string> {
    if (!actorOf(req).caps.accountingConfig) throw forbidden()
    return entityOf(req)
  }
  const idOf = (req: Request) => parse(canonicalId, req.params.id)

  router.get('/entities/:entityId/reports/:kind', async (req, res) => {
    const entityId = await entityOf(req)
    const kind = parse(kinds, req.params.kind)
    const { through, from } = parse(z.strictObject({ through: isoDate, from: isoDate.optional() }), req.query)
    if (from && (from > through || !['general-ledger', 'profit-and-loss'].includes(kind))) throw new HttpError(400, 'Invalid start date for this report.')
    if (kind === 'receivables-aging' || kind === 'payables-aging') {
      // Aging needs posted documents and their settlements (build plan 3.4).
      if (!agingSource) throw new HttpError(503, 'Aging reports arrive with posted documents.')
      res.json(agingReport(await agingSource(entityId, kind, through), through))
    } else res.json(await ledgerReport(db, entityId, kind, through, from))
  })

  router.get('/entities/:entityId/chart', async (req, res) => {
    const entityId = await entityOf(req)
    res.json({ rows: await listAccounts(db, entityId) })
  })
  router.post('/entities/:entityId/chart', async (req, res) => {
    const entityId = await editableEntityOf(req)
    const body = parse(account, req.body)
    res.status(201).json({ row: await db.tx((t) => createAccount(t, actorOf(req), entityId, body, req.ip)) })
  })
  router.put('/entities/:entityId/chart/:id', async (req, res) => {
    const entityId = await editableEntityOf(req)
    const id = idOf(req)
    const { version: v, ...body } = parse(account.extend({ version }), req.body)
    res.json({ row: await db.tx((t) => updateAccount(t, actorOf(req), entityId, id, v, body, req.ip)) })
  })

  router.get('/entities/:entityId/tax-rates', async (req, res) => {
    const entityId = await entityOf(req)
    res.json({ rows: await listTaxRates(db, entityId) })
  })
  router.post('/entities/:entityId/tax-rates', async (req, res) => {
    const entityId = await editableEntityOf(req)
    const body = parse(taxRate, req.body)
    res.status(201).json({ row: await db.tx((t) => createTaxRate(t, actorOf(req), entityId, body, req.ip)) })
  })
  router.put('/entities/:entityId/tax-rates/:id', async (req, res) => {
    const entityId = await editableEntityOf(req)
    const id = idOf(req)
    const { version: v, ...body } = parse(taxRate.extend({ version }), req.body)
    res.json({ row: await db.tx((t) => updateTaxRate(t, actorOf(req), entityId, id, v, body, req.ip)) })
  })
  return router
}
