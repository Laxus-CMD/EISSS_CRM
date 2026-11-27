import { Router } from 'express'
import { z } from 'zod'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, notFound, parse } from '../http.ts'
import { isoDate, line, uuid, version } from '../validation.ts'
import { addNextPeriod, closePeriod, getJournal, nextPeriod, postJournal, reverseJournal } from './ledger.ts'

const minorUnits = z.string().regex(/^(0|[1-9][0-9]{0,18})$/).refine((value) => value.length < 19 || value <= '9223372036854775807')
const canonicalId = uuid.transform((value) => value.toLowerCase())
const journalFields = { requestId: canonicalId, entryOn: isoDate, memo: line(500, 'Memo').min(1) }
const lineBody = z.strictObject({ accountId: canonicalId, debitMinor: minorUnits, creditMinor: minorUnits })
const postBody = z.strictObject({ ...journalFields, lines: z.array(lineBody).min(2).max(100) })
const reverseBody = z.strictObject(journalFields)

export function accountingRoutes(db: Db, config: Config): Router {
  const router = Router()
  router.use((req, _res, next) => {
    if (!actorOf(req).caps.accountingRead) throw forbidden()
    next()
  })
  router.get('/entities', async (_req, res) => {
    const { rows } = await db.query('SELECT id, name, currency, is_sample AS "isSample" FROM legal_entities ORDER BY name, id')
    res.json({ entities: rows })
  })
  router.get('/entities/:entityId/setup', async (req, res) => {
    const entityId = parse(canonicalId, req.params.entityId)
    const { rows: [entity] } = await db.query('SELECT id, name, currency, is_sample AS "isSample" FROM legal_entities WHERE id = $1', [entityId])
    if (!entity) throw notFound('legal entity')
    const [accounts, periods, next] = await Promise.all([
      db.query('SELECT id, code, name FROM accounting_accounts WHERE entity_id = $1 ORDER BY code', [entityId]),
      db.query(`SELECT id, starts_on::text AS "startsOn", ends_on::text AS "endsOn", closed_at AS "closedAt", version
                  FROM accounting_periods WHERE entity_id = $1 ORDER BY starts_on DESC`, [entityId]),
      nextPeriod(db, entityId, new Date(), config.COMPANY_TIMEZONE),
    ])
    res.json({ entity, accounts: accounts.rows, periods: periods.rows, nextPeriod: next })
  })
  router.post('/entities/:entityId/periods', async (req, res) => {
    if (!actorOf(req).caps.accountingClose) throw forbidden()
    const entityId = parse(canonicalId, req.params.entityId)
    const body = parse(z.strictObject({ startsOn: isoDate }), req.body)
    const period = await db.tx((t) => addNextPeriod(t, actorOf(req), entityId, body.startsOn, new Date(), config.COMPANY_TIMEZONE, req.ip))
    res.status(201).json({ period })
  })
  router.get('/entities/:entityId/journals/:id', async (req, res) => {
    res.json({ journal: await getJournal(db, parse(canonicalId, req.params.entityId), parse(canonicalId, req.params.id)) })
  })
  router.post('/entities/:entityId/journals', async (req, res) => {
    const entityId = parse(canonicalId, req.params.entityId)
    const body = parse(postBody, req.body)
    const result = await db.tx((t) => postJournal(t, actorOf(req), entityId, body, req.ip))
    res.status(result.created ? 201 : 200).json({ journal: result.journal })
  })
  router.post('/entities/:entityId/journals/:id/reverse', async (req, res) => {
    const entityId = parse(canonicalId, req.params.entityId)
    const id = parse(canonicalId, req.params.id)
    const body = parse(reverseBody, req.body)
    const result = await db.tx((t) => reverseJournal(t, actorOf(req), entityId, id, body, req.ip))
    res.status(result.created ? 201 : 200).json({ journal: result.journal })
  })
  router.post('/entities/:entityId/periods/:id/close', async (req, res) => {
    const entityId = parse(canonicalId, req.params.entityId)
    const id = parse(canonicalId, req.params.id)
    const body = parse(z.strictObject({ version }), req.body)
    const period = await db.tx((t) => closePeriod(t, actorOf(req), entityId, id, body.version, req.ip))
    res.json({ period })
  })
  return router
}
