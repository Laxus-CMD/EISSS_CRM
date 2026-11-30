import { Router } from 'express'
import { z } from 'zod'
import { canSeeTerritory } from '../../../shared/access.ts'
import { todayIn } from '../../../shared/dates.ts'
import type { Config } from '../../config.ts'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, parse } from '../../http.ts'
import { isoDate, line } from '../../validation.ts'
import { idOf } from '../accounts/routes.ts'
import { territoryProfile } from './profile.ts'
import { accessibleTerritories, assertTerritoryAccess, CATEGORIES, deleteTarget, importSnapshot, listSnapshots, listTargets, setTarget, territoryFollowUps, territoryOverview, type Period } from './service.ts'

const PERIODS = ['Q1', 'Q2', 'Q3', 'Q4', 'FY'] as const
const territory = z.string().regex(/^TL[1-3]$/)
/** Millions of pesos with at most three decimals, as a report prints them. */
const millions = z
  .number()
  .min(0)
  .max(1_000_000)
  .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'At most three decimals.')
const pct = z.number().min(0).max(1000).nullable()

const overviewQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  period: z.enum(PERIODS).default('FY'),
  territory: territory.optional(),
})
const targetBody = z.strictObject({
  year: z.number().int().min(2000).max(2100),
  period: z.enum(PERIODS),
  scope: z.enum(['company', 'territory']),
  territoryId: territory.nullable().default(null),
  category: z.enum(CATEGORIES).nullable().default(null),
  amountMinor: z.number().int().min(0).max(100_000_000_000_000),
  source: line(200, 'Source').nullable().default(null),
})
const snapshotBody = z
  .strictObject({
    periodLabel: line(120, 'Period').min(1),
    basis: line(160, 'Basis').min(1),
    source: line(200, 'Source').min(1),
    asOf: isoDate.nullable().default(null),
    nationwide: z.strictObject({ targetM: millions, actualM: millions, reportedPct: pct.default(null) }),
    rows: z.array(z.strictObject({ territory: territory.nullable(), targetM: millions, actualM: millions, reportedPct: pct.default(null) })).max(4),
  })
  .refine((b) => new Set(b.rows.map((r) => r.territory)).size === b.rows.length, { message: 'Each territory appears once, and unassigned once.', path: ['rows'] })

/**
 * Territory reporting. The overview is open to anyone who reads accounts and covers only their own
 * scope; targets appear only for company-wide readers. Snapshots and targets are read with
 * territoryRead and written with targetsWrite, which admin holds without reading any account.
 */
export function territoryRoutes(db: Db, config: Config): Router {
  const router = Router()

  router.get('/overview', async (req, res) => {
    const actor = actorOf(req)
    if (actor.caps.accountsRead === 'none') throw forbidden()
    const q = parse(overviewQuery, req.query)
    // A dashboard for one territory is refused outright where the person has no access to it.
    if (q.territory) await assertTerritoryAccess(db, actor, q.territory)
    res.json(await territoryOverview(db, actor, q.year, q.period as Period, todayIn(config.COMPANY_TIMEZONE, new Date())))
  })

  // The territories this person may open, for the sidebar and the landing page.
  router.get('/access', async (req, res) => {
    const actor = actorOf(req)
    if (actor.caps.accountsRead === 'none') throw forbidden()
    res.json({ territories: await accessibleTerritories(db, actor) })
  })

  // What one territory is made of: its regions, its customers, and how its pursuits became POs.
  router.get('/profile', async (req, res) => {
    const actor = actorOf(req)
    if (actor.caps.accountsRead === 'none') throw forbidden()
    const q = parse(overviewQuery.extend({ territory }), req.query)
    await assertTerritoryAccess(db, actor, q.territory)
    res.json(await territoryProfile(db, actor, q.territory, q.year, q.period as Period, config.COMPANY_TIMEZONE))
  })

  router.get('/follow-ups', async (req, res) => {
    const actor = actorOf(req)
    if (actor.caps.accountsRead === 'none') throw forbidden()
    const { territory: id } = parse(z.object({ territory }), req.query)
    res.json(await territoryFollowUps(db, actor, id, todayIn(config.COMPANY_TIMEZONE, new Date())))
  })

  router.get('/snapshot', async (req, res) => {
    if (!canSeeTerritory(actorOf(req).caps)) throw forbidden()
    res.json({ snapshots: await listSnapshots(db) })
  })

  router.post('/snapshots', async (req, res) => {
    const actor = actorOf(req)
    if (!actor.caps.targetsWrite) throw forbidden()
    const body = parse(snapshotBody, req.body)
    res.status(201).json({ id: await db.tx((t) => importSnapshot(t, actor, body, req.ip)) })
  })

  router.get('/targets', async (req, res) => {
    // Whoever may set targets may also list them, so they can correct or remove one.
    const caps = actorOf(req).caps
    if (!canSeeTerritory(caps) && !caps.targetsWrite) throw forbidden()
    const { year } = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100) }), req.query)
    res.json({ targets: await listTargets(db, year) })
  })

  router.put('/targets', async (req, res) => {
    const actor = actorOf(req)
    if (!actor.caps.targetsWrite) throw forbidden()
    const body = parse(targetBody, req.body)
    res.json(await db.tx((t) => setTarget(t, actor, body, req.ip)))
  })

  router.delete('/targets/:id', async (req, res) => {
    const actor = actorOf(req)
    if (!actor.caps.targetsWrite) throw forbidden()
    const id = idOf(req.params.id, 'target')
    await db.tx((t) => deleteTarget(t, actor, id, req.ip))
    res.status(204).end()
  })

  return router
}
