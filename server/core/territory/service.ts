import { canSeeTerritory } from '../../../shared/access.ts'
import { accountsVisible, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { HttpError } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { audit } from '../audit/audit.ts'

/**
 * Territory reporting, from live records. Three measures, kept apart on purpose:
 *   booked sales      confirmed sales orders only, by the year and quarter of their customer PO date
 *   estimated pipeline open pursuits by stage, at their estimates (never counted as sales)
 *   follow-ups        open follow-ups on customers
 * Targets are read from a protected table, and progress is calculated here from them. A historical
 * reporting snapshot is a fourth, separate thing, read by its own route.
 *
 * Every query starts from the account row rules, so a person's totals never cover a customer they
 * may not read. Only a company-wide reader (territoryRead with every account) sees targets.
 * Sample records are left out of every total: reporting is of real business.
 */

export type Period = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'FY'
export const CATEGORIES = ['product_project', 'services', 'trading'] as const
export type Category = (typeof CATEGORIES)[number]
export const TERRITORY_IDS = ['TL1', 'TL2', 'TL3'] as const

export interface StageFigure {
  stageId: string
  name: string
  position: number
  pursuits: number
  totalMinor: number
  /** How many of those pursuits have an estimate. The rest are counted but not summed. */
  withAmount: number
}

export interface TargetFigures {
  /** Null means no target is set: never zero. */
  totalMinor: number | null
  categories: Record<Category, number | null>
}

export interface TerritoryReport {
  id: string
  name: string
  provisional: boolean
  booked: { totalMinor: number; orders: number; byCategory: Record<Category | 'unclassified', number> }
  /** Confirmed orders with no customer PO date: in no quarter, listed so the gap is visible. */
  confirmedWithoutPo: { orders: number; totalMinor: number }
  pipeline: { stages: StageFigure[]; pursuits: number; totalMinor: number; withAmount: number }
  followUps: { overdue: number; today: number; upcoming: number }
  /** Null unless the reader is company-wide. */
  target: TargetFigures | null
  annualTarget: TargetFigures | null
  /** Calculated: booked against the target. Null when there is no target. Never the reported figure. */
  progress: { pct: number | null; remainingMinor: number | null; overMinor: number | null; categoryPct: Record<Category, number | null> } | null
}

export interface TerritoryOverview {
  year: number
  period: Period
  /** 'company' when the reader sees every account and may read targets; otherwise only their own scope. */
  scope: 'company' | 'partial'
  /** True only when the totals cover every account. A partial reader's rollup covers their own scope and must be labelled so. */
  complete: boolean
  categoryLabels: Record<Category, string>
  territories: TerritoryReport[]
  company: Omit<TerritoryReport, 'id' | 'name' | 'provisional'>
}

const zeroBooked = () => ({ totalMinor: 0, orders: 0, byCategory: { product_project: 0, services: 0, trading: 0, unclassified: 0 } as Record<Category | 'unclassified', number> })
const noTargets = (): TargetFigures => ({ totalMinor: null, categories: { product_project: null, services: null, trading: null } })

export const quarterOf = (p: Period): number | null => (p === 'FY' ? null : Number(p.slice(1)))

/** Booked, pipeline and follow-ups by territory under the actor's account scope. */
export async function territoryOverview(t: Queryable, actor: Actor, year: number, period: Period, today: string): Promise<TerritoryOverview> {
  const company = canSeeTerritory(actor.caps)
  const quarter = quarterOf(period)

  const { rows: ters } = await t.query<{ id: string; name: string; provisional: boolean }>('SELECT id, name, provisional FROM territories ORDER BY position')
  const reports = new Map<string, TerritoryReport>()
  for (const x of [...ters, { id: 'unassigned', name: 'Unassigned', provisional: false }]) {
    reports.set(x.id, {
      id: x.id,
      name: x.name,
      provisional: x.provisional,
      booked: zeroBooked(),
      confirmedWithoutPo: { orders: 0, totalMinor: 0 },
      pipeline: { stages: [], pursuits: 0, totalMinor: 0, withAmount: 0 },
      followUps: { overdue: 0, today: 0, upcoming: 0 },
      target: company ? noTargets() : null,
      annualTarget: company ? noTargets() : null,
      progress: null,
    })
  }
  const into = (id: string | null) => reports.get(id ?? 'unassigned') ?? reports.get('unassigned')!

  // Booked sales: the single booking definition, confirmed orders by customer PO date, sample orders left out.
  {
    const p = new Params()
    const { rows } = await t.query<{ territory: string; category: string; amount: string }>(
      `SELECT coalesce(r.territory_id, 'unassigned') AS territory, coalesce(sb.quota_category, 'unclassified') AS category, sum(sb.amount_minor)::text AS amount
         FROM sales_booked sb
         JOIN sales_orders so ON so.id = sb.order_id AND NOT so.is_sample
         JOIN accounts a ON a.id = sb.account_id
         LEFT JOIN regions r ON r.id = a.region_id
        WHERE ${accountsVisible(actor, p)} AND sb.po_year = ${p.add(year)}${quarter ? ` AND sb.po_quarter = ${p.add(quarter)}` : ''}
        GROUP BY 1, 2`,
      p.values,
    )
    for (const r of rows) {
      const b = into(r.territory).booked
      const n = Number(r.amount)
      b.totalMinor += n
      b.byCategory[r.category as Category | 'unclassified'] += n
    }
    const q = new Params()
    const { rows: counts } = await t.query<{ territory: string; orders: number }>(
      `SELECT coalesce(r.territory_id, 'unassigned') AS territory, count(DISTINCT sb.order_id)::int AS orders
         FROM sales_booked sb
         JOIN sales_orders so ON so.id = sb.order_id AND NOT so.is_sample
         JOIN accounts a ON a.id = sb.account_id
         LEFT JOIN regions r ON r.id = a.region_id
        WHERE ${accountsVisible(actor, q)} AND sb.po_year = ${q.add(year)}${quarter ? ` AND sb.po_quarter = ${q.add(quarter)}` : ''}
        GROUP BY 1`,
      q.values,
    )
    for (const c of counts) into(c.territory).booked.orders = c.orders
  }

  // Confirmed orders with no customer PO date: not booked, never given a date, shown as an exception.
  {
    const p = new Params()
    const { rows } = await t.query<{ territory: string; orders: number; amount: string }>(
      `SELECT coalesce(r.territory_id, 'unassigned') AS territory, count(*)::int AS orders, sum(x.amount_minor)::text AS amount
         FROM sales_confirmed_without_po x
         JOIN sales_orders so ON so.id = x.order_id AND NOT so.is_sample
         JOIN accounts a ON a.id = x.account_id
         LEFT JOIN regions r ON r.id = a.region_id
        WHERE ${accountsVisible(actor, p)}
        GROUP BY 1`,
      p.values,
    )
    for (const r of rows) into(r.territory).confirmedWithoutPo = { orders: r.orders, totalMinor: Number(r.amount) }
  }

  // Estimated pipeline: open pursuits by stage. An estimate is not a sale, and a missing one is not zero.
  {
    const { rows: stages } = await t.query<{ id: string; name: string; position: number }>(`SELECT id, name, position FROM deal_stages WHERE kind = 'open' AND archived_at IS NULL ORDER BY position`)
    const p = new Params()
    const { rows } = await t.query<{ territory: string; stage_id: string; n: number; total: string; with_amount: number }>(
      `SELECT coalesce(r.territory_id, 'unassigned') AS territory, d.stage_id, count(*)::int AS n, coalesce(sum(d.amount_minor), 0)::text AS total, count(d.amount_minor)::int AS with_amount
         FROM deals d
         JOIN accounts a ON a.id = d.account_id
         JOIN deal_stages s ON s.id = d.stage_id AND s.kind = 'open' AND s.archived_at IS NULL
         LEFT JOIN regions r ON r.id = a.region_id
        WHERE ${accountsVisible(actor, p)} AND d.archived_at IS NULL AND a.archived_at IS NULL AND NOT d.is_sample
          AND NOT EXISTS (SELECT 1 FROM sales_orders o WHERE o.deal_id = d.id AND o.status = 'confirmed')
        GROUP BY 1, 2`,
      p.values,
    )
    for (const rep of reports.values()) {
      rep.pipeline.stages = stages.map((s) => ({ stageId: s.id, name: s.name, position: s.position, pursuits: 0, totalMinor: 0, withAmount: 0 }))
    }
    for (const r of rows) {
      const rep = into(r.territory)
      const st = rep.pipeline.stages.find((s) => s.stageId === r.stage_id)
      if (!st) continue
      st.pursuits = r.n
      st.totalMinor = Number(r.total)
      st.withAmount = r.with_amount
      rep.pipeline.pursuits += r.n
      rep.pipeline.totalMinor += Number(r.total)
      rep.pipeline.withAmount += r.with_amount
    }
  }

  // Follow-ups on customers: overdue, due today, and the six days after.
  {
    const p = new Params()
    const day = p.add(today)
    const { rows } = await t.query<{ territory: string; overdue: number; today: number; upcoming: number }>(
      `SELECT coalesce(r.territory_id, 'unassigned') AS territory,
              count(*) FILTER (WHERE ac.due_on < ${day}::date)::int AS overdue,
              count(*) FILTER (WHERE ac.due_on = ${day}::date)::int AS today,
              count(*) FILTER (WHERE ac.due_on > ${day}::date AND ac.due_on <= ${day}::date + 6)::int AS upcoming
         FROM activities ac
         JOIN accounts a ON a.id = ac.account_id
         LEFT JOIN regions r ON r.id = a.region_id
        WHERE ${accountsVisible(actor, p)} AND ac.done_at IS NULL AND ac.archived_at IS NULL AND ac.due_on IS NOT NULL AND a.archived_at IS NULL AND NOT ac.is_sample
        GROUP BY 1`,
      p.values,
    )
    for (const r of rows) into(r.territory).followUps = { overdue: r.overdue, today: r.today, upcoming: r.upcoming }
  }

  // Targets, only for a company-wide reader.
  const companyTarget = noTargets()
  const companyAnnual = noTargets()
  if (company) {
    const { rows } = await t.query<{ period: string; scope: string; territory_id: string | null; category: Category | null; amount_minor: string }>(
      `SELECT period, scope, territory_id, category, amount_minor::text FROM quota_targets WHERE year = $1 AND period = ANY($2::text[])`,
      [year, period === 'FY' ? ['FY'] : [period, 'FY']],
    )
    const put = (fig: TargetFigures, cat: Category | null, minor: number) => (cat ? (fig.categories[cat] = minor) : (fig.totalMinor = minor))
    for (const r of rows) {
      const minor = Number(r.amount_minor)
      const annual = r.period === 'FY' && period !== 'FY'
      if (r.scope === 'company') put(annual ? companyAnnual : companyTarget, r.category, minor)
      else if (r.territory_id && reports.has(r.territory_id)) {
        const rep = reports.get(r.territory_id)!
        put(annual ? rep.annualTarget! : rep.target!, r.category, minor)
      }
    }
  }

  const progressOf = (booked: TerritoryReport['booked'], target: TargetFigures): TerritoryReport['progress'] => {
    const pct = target.totalMinor !== null && target.totalMinor > 0 ? (booked.totalMinor / target.totalMinor) * 100 : null
    const catPct = Object.fromEntries(CATEGORIES.map((c) => [c, target.categories[c] !== null && target.categories[c]! > 0 ? (booked.byCategory[c] / target.categories[c]!) * 100 : null])) as Record<Category, number | null>
    const gap = target.totalMinor === null ? null : target.totalMinor - booked.totalMinor
    return { pct, remainingMinor: gap === null ? null : Math.max(gap, 0), overMinor: gap === null ? null : Math.max(-gap, 0), categoryPct: catPct }
  }

  const list = [...reports.values()]
  if (company) for (const r of list) r.progress = r.target ? progressOf(r.booked, r.target) : null

  // The company rollup is the sum of what the reader may see. Its target is the company-wide target, not a sum of territory targets.
  const sum = list.reduce(
    (acc, r) => {
      acc.booked.totalMinor += r.booked.totalMinor
      acc.booked.orders += r.booked.orders
      for (const k of Object.keys(acc.booked.byCategory) as (Category | 'unclassified')[]) acc.booked.byCategory[k] += r.booked.byCategory[k]
      acc.confirmedWithoutPo.orders += r.confirmedWithoutPo.orders
      acc.confirmedWithoutPo.totalMinor += r.confirmedWithoutPo.totalMinor
      acc.pipeline.pursuits += r.pipeline.pursuits
      acc.pipeline.totalMinor += r.pipeline.totalMinor
      acc.pipeline.withAmount += r.pipeline.withAmount
      r.pipeline.stages.forEach((s, i) => {
        const cur = (acc.pipeline.stages[i] ??= { ...s, pursuits: 0, totalMinor: 0, withAmount: 0 })
        cur.pursuits += s.pursuits
        cur.totalMinor += s.totalMinor
        cur.withAmount += s.withAmount
      })
      acc.followUps.overdue += r.followUps.overdue
      acc.followUps.today += r.followUps.today
      acc.followUps.upcoming += r.followUps.upcoming
      return acc
    },
    { booked: zeroBooked(), confirmedWithoutPo: { orders: 0, totalMinor: 0 }, pipeline: { stages: [] as StageFigure[], pursuits: 0, totalMinor: 0, withAmount: 0 }, followUps: { overdue: 0, today: 0, upcoming: 0 } },
  )
  const rollup: TerritoryOverview['company'] = { ...sum, target: company ? companyTarget : null, annualTarget: company ? companyAnnual : null, progress: company ? progressOf(sum.booked, companyTarget) : null }

  const { rows: lab } = await t.query<{ value: unknown }>(`SELECT value FROM classification_config WHERE key = 'label_product_project'`)
  const configured = typeof lab[0]?.value === 'string' ? lab[0].value : typeof (lab[0]?.value as { label?: unknown } | undefined)?.label === 'string' ? (lab[0]!.value as { label: string }).label : null
  return {
    year,
    period,
    scope: company ? 'company' : 'partial',
    complete: actor.caps.accountsRead === 'all',
    categoryLabels: { product_project: configured && configured.trim() ? configured.trim().slice(0, 60) : 'Product / Project', services: 'Services', trading: 'Trading' },
    territories: list,
    company: rollup,
  }
}

// ---- reporting snapshots (history) and targets (protected, written by targetsWrite)

export interface SnapshotOut {
  id: string
  periodLabel: string
  basis: string
  unit: 'PHP million'
  source: string
  asOf: string | null
  synthetic: false
  rows: { territory: string; targetM: number; actualM: number; reportedPct: number | null }[]
  nationwide: { targetM: number; actualM: number; reportedPct: number | null }
}

/** Historical snapshots, newest first. Read with territoryRead only. They are history, not live sales. */
export async function listSnapshots(t: Queryable): Promise<SnapshotOut[]> {
  const { rows: heads } = await t.query<{ id: string; period_label: string; basis: string; source: string; as_of: string | null; nt: string; na: string; np: string | null }>(
    `SELECT id, period_label, basis, source, to_char(as_of, 'YYYY-MM-DD') AS as_of, nationwide_target_m::text AS nt, nationwide_actual_m::text AS na, nationwide_reported_pct::text AS np
       FROM reporting_snapshots ORDER BY imported_at DESC, id LIMIT 24`,
  )
  if (!heads.length) return []
  const { rows } = await t.query<{ snapshot_id: string; territory_id: string | null; target_m: string; actual_m: string; reported_pct: string | null }>(
    `SELECT snapshot_id, territory_id, target_m::text, actual_m::text, reported_pct::text FROM reporting_snapshot_rows WHERE snapshot_id = ANY($1::uuid[])`,
    [heads.map((h) => h.id)],
  )
  return heads.map((h) => ({
    id: h.id,
    periodLabel: h.period_label,
    basis: h.basis,
    unit: 'PHP million',
    source: h.source,
    asOf: h.as_of,
    synthetic: false,
    rows: rows.filter((r) => r.snapshot_id === h.id).map((r) => ({ territory: r.territory_id ?? 'unassigned', targetM: Number(r.target_m), actualM: Number(r.actual_m), reportedPct: r.reported_pct === null ? null : Number(r.reported_pct) })),
    nationwide: { targetM: Number(h.nt), actualM: Number(h.na), reportedPct: h.np === null ? null : Number(h.np) },
  }))
}

export interface SnapshotInput {
  periodLabel: string
  basis: string
  source: string
  asOf: string | null
  nationwide: { targetM: number; actualM: number; reportedPct: number | null }
  rows: { territory: string | null; targetM: number; actualM: number; reportedPct: number | null }[]
}

/** Imports one snapshot, with all its rows, in one transaction. A snapshot never changes afterwards. */
export async function importSnapshot(t: Queryable, actor: Actor, input: SnapshotInput, ip?: string): Promise<string> {
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO reporting_snapshots (period_label, basis, source, as_of, nationwide_target_m, nationwide_actual_m, nationwide_reported_pct, imported_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [input.periodLabel, input.basis, input.source, input.asOf, input.nationwide.targetM, input.nationwide.actualM, input.nationwide.reportedPct, actor.userId],
  )
  const id = rows[0]!.id
  for (const r of input.rows) {
    await t.query('INSERT INTO reporting_snapshot_rows (snapshot_id, territory_id, target_m, actual_m, reported_pct) VALUES ($1, $2, $3, $4, $5)', [id, r.territory, r.targetM, r.actualM, r.reportedPct])
  }
  // The figures themselves are private business data: the log records that an import happened, not what it held.
  await audit(t, { action: 'snapshot.imported', actorId: actor.userId, targetType: 'reporting_snapshot', targetId: id, changes: { rows: [null, input.rows.length] }, ip })
  return id
}

export interface TargetInput {
  year: number
  period: Period
  scope: 'company' | 'territory'
  territoryId: string | null
  category: Category | null
  amountMinor: number
  source: string | null
}

/** Sets a target, or changes the one for that year, period, scope and category. The audit log keeps no amount. */
export async function setTarget(t: Queryable, actor: Actor, input: TargetInput, ip?: string): Promise<{ id: string; version: number }> {
  if ((input.scope === 'territory') !== (input.territoryId !== null)) {
    throw new HttpError(400, 'Check the highlighted fields.', { fields: { territoryId: input.scope === 'territory' ? 'Pick a territory.' : 'A company target has no territory.' } })
  }
  // One atomic upsert on the unique key, so two first writes cannot collide into an error.
  const { rows } = await t.query<{ id: string; version: number }>(
    `INSERT INTO quota_targets (year, period, scope, territory_id, category, amount_minor, source, set_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (year, period, scope, coalesce(territory_id, ''), coalesce(category, ''))
     DO UPDATE SET amount_minor = EXCLUDED.amount_minor, source = EXCLUDED.source, version = quota_targets.version + 1, set_by = EXCLUDED.set_by, set_at = now()
     RETURNING id, version`,
    [input.year, input.period, input.scope, input.territoryId, input.category, input.amountMinor, input.source, actor.userId],
  )
  const id = rows[0]!.id
  const version = rows[0]!.version
  await audit(t, {
    action: 'target.set',
    actorId: actor.userId,
    targetType: 'quota_target',
    targetId: id,
    changes: { year: [null, input.year], period: [null, input.period], scope: [null, input.scope], territoryId: [null, input.territoryId], category: [null, input.category], version: [null, version] },
    ip,
  })
  return { id, version }
}

/** The configured targets for a year, for a company-wide reader. */
export async function listTargets(t: Queryable, year: number) {
  const { rows } = await t.query<{ id: string; period: Period; scope: string; territory_id: string | null; category: Category | null; amount_minor: string; source: string | null; version: number }>(
    `SELECT id, period, scope, territory_id, category, amount_minor::text, source, version FROM quota_targets WHERE year = $1 ORDER BY period, scope, territory_id NULLS FIRST, category NULLS FIRST`,
    [year],
  )
  return rows.map((r) => ({ id: r.id, year, period: r.period, scope: r.scope, territoryId: r.territory_id, category: r.category, amountMinor: Number(r.amount_minor), source: r.source, version: r.version }))
}

export async function deleteTarget(t: Queryable, actor: Actor, id: string, ip?: string): Promise<void> {
  const { rows } = await t.query('DELETE FROM quota_targets WHERE id = $1 RETURNING id', [id])
  if (!rows[0]) throw new HttpError(404, 'That target does not exist.')
  await audit(t, { action: 'target.removed', actorId: actor.userId, targetType: 'quota_target', targetId: id, changes: {}, ip })
}

// ---- territory access and follow-up lists (one dashboard per territory)

export interface TerritoryRef {
  id: string
  name: string
  provisional: boolean
}

/**
 * The territories this person may open a dashboard for. A company-wide reader (territoryRead over
 * every account) may open all of them. Anyone else may open a territory only where they can read at
 * least one account with a region (customers and suppliers alike, as every figure here counts), so a dashboard never exists for a place they have no account in. The
 * dashboard's own figures are then still limited to the customers they can read.
 */
export async function accessibleTerritories(t: Queryable, actor: Actor): Promise<TerritoryRef[]> {
  if (canSeeTerritory(actor.caps)) {
    const { rows } = await t.query<TerritoryRef>('SELECT id, name, provisional FROM territories ORDER BY position')
    return rows
  }
  if (actor.caps.accountsRead === 'none') return []
  const p = new Params()
  const { rows } = await t.query<TerritoryRef>(
    `SELECT tr.id, tr.name, tr.provisional
       FROM territories tr
      WHERE EXISTS (SELECT 1 FROM accounts a JOIN regions r ON r.id = a.region_id
                     WHERE r.territory_id = tr.id AND a.archived_at IS NULL AND ${accountsVisible(actor, p)})
      ORDER BY tr.position`,
    p.values,
  )
  return rows
}

/** Throws a plain refusal (no hint whether the territory exists) unless the person may open this territory. */
export async function assertTerritoryAccess(t: Queryable, actor: Actor, territoryId: string): Promise<void> {
  if (!(await accessibleTerritories(t, actor)).some((x) => x.id === territoryId)) throw new HttpError(403, 'You do not have access to this territory.')
}

export interface FollowUpItem {
  id: string
  subject: string
  dueOn: string
  group: 'overdue' | 'today' | 'upcoming'
  owner: { id: string; name: string }
  account: { id: string; name: string }
  /** The pursuit it belongs to, when it has one. */
  pursuit: { id: string; name: string } | null
}

/**
 * Open follow-ups in a territory that are overdue, due today, or due in the next six days, oldest
 * first. The same definition as the dashboard counts: customers' follow-ups, never done, archived
 * or sample, on customers the person can read.
 */
export async function territoryFollowUps(t: Queryable, actor: Actor, territoryId: string, today: string, limit = 25): Promise<{ items: FollowUpItem[]; total: number }> {
  await assertTerritoryAccess(t, actor, territoryId)
  const p = new Params()
  const day = p.add(today)
  const terr = p.add(territoryId)
  const where = `${accountsVisible(actor, p)} AND r.territory_id = ${terr} AND ac.done_at IS NULL AND ac.archived_at IS NULL AND ac.due_on IS NOT NULL
        AND a.archived_at IS NULL AND NOT ac.is_sample AND ac.due_on <= ${day}::date + 6`
  const { rows } = await t.query<{ id: string; subject: string; due_on: string; "group": FollowUpItem['group']; owner_id: string; owner_name: string; account_id: string; account_name: string; deal_id: string | null; deal_name: string | null; total: number }>(
    `SELECT ac.id, ac.subject, to_char(ac.due_on, 'YYYY-MM-DD') AS due_on,
            CASE WHEN ac.due_on < ${day}::date THEN 'overdue' WHEN ac.due_on = ${day}::date THEN 'today' ELSE 'upcoming' END AS "group",
            u.id AS owner_id, u.name AS owner_name, a.id AS account_id, a.name AS account_name, d.id AS deal_id, d.name AS deal_name,
            count(*) OVER ()::int AS total
       FROM activities ac
       JOIN accounts a ON a.id = ac.account_id
       JOIN regions r ON r.id = a.region_id
       JOIN users u ON u.id = ac.assigned_to
       LEFT JOIN deals d ON d.id = ac.deal_id AND d.account_id = ac.account_id AND d.archived_at IS NULL
      WHERE ${where}
      ORDER BY ac.due_on, ac.id
      LIMIT ${p.add(limit)}`,
    p.values,
  )
  return {
    total: rows[0]?.total ?? 0,
    items: rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      dueOn: r.due_on,
      group: r.group,
      owner: { id: r.owner_id, name: r.owner_name },
      account: { id: r.account_id, name: r.account_name },
      pursuit: r.deal_id ? { id: r.deal_id, name: r.deal_name! } : null,
    })),
  }
}
