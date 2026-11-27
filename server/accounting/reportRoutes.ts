import { Router, type Request } from 'express'
import { z } from 'zod'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, notFound, parse } from '../http.ts'
import { isoDate, line, uuid, version } from '../validation.ts'
import { createAccount, createMapping, createTaxRate, listAccounts, listMappings, listTaxRates, updateAccount, updateMapping, updateTaxRate } from './config.ts'
import { agingReport, ledgerReport, type AgingSource } from './reports.ts'

const canonicalId = uuid.transform((value) => value.toLowerCase())
const account = z.strictObject({
  code: line(40, 'Code').min(1),
  name: line(160, 'Name').min(1),
  classification: z.enum(['asset', 'liability', 'equity', 'income', 'expense']),
})
// Rounding is optional and has no default: both left out (or null) means not configured yet.
const taxRate = z.strictObject({
  code: line(40, 'Code').min(1),
  startsOn: isoDate,
  basisPoints: z.number().int().min(0).max(10000),
  roundingScope: z.enum(['line', 'document']).nullable().optional().transform((v) => v ?? null),
  roundingMode: z.enum(['half_up', 'half_even']).nullable().optional().transform((v) => v ?? null),
})
const bothOrNeither = (a: unknown, b: unknown) => (a === null) === (b === null)
const roundingChecks = <T extends z.ZodType<{ roundingScope: unknown; roundingMode: unknown }>>(schema: T) => schema.refine(
  (v) => bothOrNeither(v.roundingScope, v.roundingMode),
  { message: 'Set both the rounding scope and the rounding mode, or neither.', path: ['roundingMode'] },
)
const taxRateCreate = roundingChecks(taxRate)
const taxRateUpdate = roundingChecks(taxRate.extend({ version }))
const mappingFields = z.strictObject({
  kind: z.enum(['invoice', 'bill', 'expense', 'receipt', 'payment']),
  startsOn: isoDate,
  debitAccountId: canonicalId,
  creditAccountId: canonicalId,
  taxAccountId: canonicalId.nullable(),
  taxSide: z.enum(['debit', 'credit']).nullable(),
})
type MappingShape = { debitAccountId: string; creditAccountId: string; taxAccountId: string | null; taxSide: string | null }
const mappingChecks = <T extends z.ZodType<MappingShape>>(schema: T) => schema
  .refine((v) => bothOrNeither(v.taxAccountId, v.taxSide), { message: 'Set both the tax account and the tax side, or neither.', path: ['taxSide'] })
  .refine((v) => v.debitAccountId !== v.creditAccountId, { message: 'The debit and credit accounts must differ.', path: ['creditAccountId'] })
const mappingCreate = mappingChecks(mappingFields)
const mappingUpdate = mappingChecks(mappingFields.extend({ version }))
const kinds = z.enum(['general-ledger', 'trial-balance', 'balance-sheet', 'profit-and-loss', 'receivables-aging', 'payables-aging'])

/** Reports, chart of accounts, tax rates and posting mappings. Mounted after accountingRoutes, which checks accountingRead. */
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
    const body = parse(taxRateCreate, req.body)
    res.status(201).json({ row: await db.tx((t) => createTaxRate(t, actorOf(req), entityId, body, req.ip)) })
  })
  router.put('/entities/:entityId/tax-rates/:id', async (req, res) => {
    const entityId = await editableEntityOf(req)
    const id = idOf(req)
    const { version: v, ...body } = parse(taxRateUpdate, req.body)
    res.json({ row: await db.tx((t) => updateTaxRate(t, actorOf(req), entityId, id, v, body, req.ip)) })
  })

  router.get('/entities/:entityId/posting-mappings', async (req, res) => {
    const entityId = await entityOf(req)
    res.json({ rows: await listMappings(db, entityId) })
  })
  router.post('/entities/:entityId/posting-mappings', async (req, res) => {
    const entityId = await editableEntityOf(req)
    const body = parse(mappingCreate, req.body)
    res.status(201).json({ row: await db.tx((t) => createMapping(t, actorOf(req), entityId, body, req.ip)) })
  })
  router.put('/entities/:entityId/posting-mappings/:id', async (req, res) => {
    const entityId = await editableEntityOf(req)
    const id = idOf(req)
    const { version: v, ...body } = parse(mappingUpdate, req.body)
    res.json({ row: await db.tx((t) => updateMapping(t, actorOf(req), entityId, id, v, body, req.ip)) })
  })
  return router
}
