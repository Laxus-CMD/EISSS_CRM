import { canSeeTerritory } from '../../../shared/access.ts'
import { accountsVisible, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import type { Actor } from '../../sessions.ts'
import { quarterOf, type Period } from './service.ts'

/**
 * What a territory is made of, for its dashboard. Three things, each from live records and each
 * read through the same account row rules as the rest of territory reporting, so a person's figures
 * never cover a customer they may not read. Sample records are left out of every figure.
 *
 *   regions       the regions of the territory, with their customers, open pursuits and booked sales
 *   customers     who the customers are: how many are active, the largest, and what they are buying
 *   conversion    of the pursuits created in the period, how many got a customer PO
 *
 * A pursuit "got a PO" by the same rule the system enforces to move it into the PO stage: it has a
 * linked order that is not cancelled and carries a customer PO number and date. That is a rule about
 * the paperwork, not a claim that the order is confirmed or booked; booked sales stay the single
 * definition used everywhere else (confirmed orders, by the customer PO date).
 */

export interface RegionProfile {
  id: string
  code: string
  name: string
  provisional: boolean
  customers: number
  openPursuits: number
  /** Open pursuits at their estimates. Never sales, and a missing estimate is not zero. */
  pipelineMinor: number
  pipelineWithAmount: number
  bookedMinor: number
  bookedOrders: number
}

export interface TopCustomer {
  id: string
  name: string
  regionCode: string
  bookedMinor: number
  pipelineMinor: number
  openPursuits: number
}

export interface DisciplineMix {
  /** automation, electrical, mechanical, asset_optimization or unclassified. */
  discipline: string
  pursuits: number
  estimateMinor: number
}

export interface CustomerProfile {
  /** Open customer accounts in the territory that the reader may see. */
  total: number
  withOpenPursuit: number
  withBookedSales: number
  /** Neither an open pursuit nor booked sales in the period. */
  quiet: number
  top: TopCustomer[]
  /** Open pipeline by discipline, from pursuit line items. A pursuit with no lines is not in it. */
  disciplines: DisciplineMix[]
}

export interface Conversion {
  /** Pursuits created in the period. */
  created: number
  withPo: number
  /** Lost, and never got a PO. */
  lost: number
  /** Everything else: still being worked, or closed without a PO on record. */
  inProgress: number
  /** Null when no pursuit was created, never zero. */
  conversionPct: number | null
  /** Median days from creation to the earliest customer PO date, for those that got one. */
  medianDaysToPo: number | null
  createdEstimateMinor: number
  createdWithAmount: number
  poEstimateMinor: number
  poWithAmount: number
}

export interface TerritoryProfile {
  territory: { id: string; name: string; provisional: boolean }
  year: number
  period: Period
  scope: 'company' | 'partial'
  complete: boolean
  regions: RegionProfile[]
  customers: CustomerProfile
  conversion: Conversion
}

const TOP = 5
/** Open pursuits: not archived, not a sample, and not already linked to a confirmed order (which is booked sales, not pipeline). */
const OPEN_PURSUIT = `d.archived_at IS NULL AND a.archived_at IS NULL AND NOT d.is_sample
          AND NOT EXISTS (SELECT 1 FROM sales_orders o WHERE o.deal_id = d.id AND o.status = 'confirmed')`

export async function territoryProfile(t: Queryable, actor: Actor, territoryId: string, year: number, period: Period, timeZone: string): Promise<TerritoryProfile> {
  const quarter = quarterOf(period)
  const { rows: terr } = await t.query<{ id: string; name: string; provisional: boolean }>('SELECT id, name, provisional FROM territories WHERE id = $1', [territoryId])
  const territory = terr[0]!

  // Regions: reference data, so every region of the territory is listed, including one with no customer yet.
  const { rows: regionRows } = await t.query<{ id: string; code: string; name: string; provisional: boolean }>(
    'SELECT id, code, name, provisional FROM regions WHERE territory_id = $1 AND archived_at IS NULL ORDER BY code',
    [territoryId],
  )
  const regions = new Map<string, RegionProfile>(
    regionRows.map((r) => [r.id, { ...r, customers: 0, openPursuits: 0, pipelineMinor: 0, pipelineWithAmount: 0, bookedMinor: 0, bookedOrders: 0 }]),
  )

  // Customers: open customer accounts the reader may see.
  const customers = new Map<string, TopCustomer & { regionId: string }>()
  {
    const p = new Params([territoryId])
    const { rows } = await t.query<{ id: string; name: string; region_id: string; code: string }>(
      `SELECT a.id, a.name, r.id AS region_id, r.code
         FROM accounts a JOIN regions r ON r.id = a.region_id
        WHERE r.territory_id = $1 AND a.is_customer AND a.archived_at IS NULL AND NOT a.is_sample AND ${accountsVisible(actor, p)}`,
      p.values,
    )
    for (const r of rows) {
      customers.set(r.id, { id: r.id, name: r.name, regionCode: r.code, regionId: r.region_id, bookedMinor: 0, pipelineMinor: 0, openPursuits: 0 })
      const reg = regions.get(r.region_id)
      if (reg) reg.customers += 1
    }
  }

  // Open pursuits, by account and by region, at their estimates.
  {
    const p = new Params([territoryId])
    const { rows } = await t.query<{ account_id: string; region_id: string; n: number; total: string; with_amount: number }>(
      `SELECT d.account_id, a.region_id, count(*)::int AS n, coalesce(sum(d.amount_minor), 0)::text AS total, count(d.amount_minor)::int AS with_amount
         FROM deals d
         JOIN accounts a ON a.id = d.account_id
         JOIN regions r ON r.id = a.region_id
         JOIN deal_stages s ON s.id = d.stage_id AND s.kind = 'open' AND s.archived_at IS NULL
        WHERE r.territory_id = $1 AND ${accountsVisible(actor, p)} AND ${OPEN_PURSUIT}
        GROUP BY d.account_id, a.region_id`,
      p.values,
    )
    for (const r of rows) {
      const reg = regions.get(r.region_id)
      if (reg) {
        reg.openPursuits += r.n
        reg.pipelineMinor += Number(r.total)
        reg.pipelineWithAmount += r.with_amount
      }
      const c = customers.get(r.account_id)
      if (c) {
        c.openPursuits += r.n
        c.pipelineMinor += Number(r.total)
      }
    }
  }

  // Booked sales in the period: the single booking definition, confirmed orders by customer PO date.
  {
    const p = new Params([territoryId])
    const { rows } = await t.query<{ account_id: string; region_id: string; amount: string; orders: number }>(
      `SELECT sb.account_id, a.region_id, sum(sb.amount_minor)::text AS amount, count(DISTINCT sb.order_id)::int AS orders
         FROM sales_booked sb
         JOIN sales_orders so ON so.id = sb.order_id AND NOT so.is_sample
         JOIN accounts a ON a.id = sb.account_id
         JOIN regions r ON r.id = a.region_id
        WHERE r.territory_id = $1 AND ${accountsVisible(actor, p)} AND sb.po_year = ${p.add(year)}${quarter ? ` AND sb.po_quarter = ${p.add(quarter)}` : ''}
        GROUP BY sb.account_id, a.region_id`,
      p.values,
    )
    for (const r of rows) {
      const reg = regions.get(r.region_id)
      if (reg) {
        reg.bookedMinor += Number(r.amount)
        reg.bookedOrders += r.orders
      }
      const c = customers.get(r.account_id)
      if (c) c.bookedMinor += Number(r.amount)
    }
  }

  // What the open pipeline is made of, by discipline, from line items.
  const disciplines: DisciplineMix[] = []
  {
    const p = new Params([territoryId])
    const { rows } = await t.query<{ discipline: string; n: number; total: string }>(
      `SELECT coalesce(pl.discipline, 'unclassified') AS discipline, count(DISTINCT d.id)::int AS n, coalesce(sum(pl.estimate_minor), 0)::text AS total
         FROM pursuit_lines pl
         JOIN deals d ON d.id = pl.deal_id
         JOIN accounts a ON a.id = d.account_id
         JOIN regions r ON r.id = a.region_id
         JOIN deal_stages s ON s.id = d.stage_id AND s.kind = 'open' AND s.archived_at IS NULL
        WHERE r.territory_id = $1 AND ${accountsVisible(actor, p)} AND ${OPEN_PURSUIT}
        GROUP BY 1
        ORDER BY sum(pl.estimate_minor) DESC NULLS LAST, 1`,
      p.values,
    )
    for (const r of rows) disciplines.push({ discipline: r.discipline, pursuits: r.n, estimateMinor: Number(r.total) })
  }

  // Pursuits created in the period, and how many of them got a customer PO.
  const conversion: Conversion = {
    created: 0,
    withPo: 0,
    lost: 0,
    inProgress: 0,
    conversionPct: null,
    medianDaysToPo: null,
    createdEstimateMinor: 0,
    createdWithAmount: 0,
    poEstimateMinor: 0,
    poWithAmount: 0,
  }
  {
    const p = new Params([territoryId])
    const tz = p.add(timeZone)
    const { rows } = await t.query<{
      created: number
      with_po: number
      lost: number
      created_minor: string
      created_with_amount: number
      po_minor: string
      po_with_amount: number
      median_days: string | null
    }>(
      `WITH cohort AS (
         SELECT d.amount_minor, s.kind AS stage_kind, (d.created_at AT TIME ZONE ${tz})::date AS created_on,
                (SELECT min(c.customer_po_date) FROM sales_orders so JOIN sales_order_customer_pos c ON c.order_id = so.id
                  WHERE so.deal_id = d.id AND so.status <> 'cancelled' AND btrim(c.customer_po_no) <> '' AND c.customer_po_date IS NOT NULL) AS po_on
           FROM deals d
           JOIN accounts a ON a.id = d.account_id
           JOIN regions r ON r.id = a.region_id
           JOIN deal_stages s ON s.id = d.stage_id
          WHERE r.territory_id = $1 AND ${accountsVisible(actor, p)} AND d.archived_at IS NULL AND a.archived_at IS NULL AND NOT d.is_sample
            AND EXTRACT(YEAR FROM d.created_at AT TIME ZONE ${tz}) = ${p.add(year)}${quarter ? ` AND EXTRACT(QUARTER FROM d.created_at AT TIME ZONE ${tz}) = ${p.add(quarter)}` : ''}
       )
       SELECT count(*)::int AS created,
              count(*) FILTER (WHERE po_on IS NOT NULL)::int AS with_po,
              count(*) FILTER (WHERE po_on IS NULL AND stage_kind = 'lost')::int AS lost,
              coalesce(sum(amount_minor), 0)::text AS created_minor,
              count(amount_minor)::int AS created_with_amount,
              coalesce(sum(amount_minor) FILTER (WHERE po_on IS NOT NULL), 0)::text AS po_minor,
              (count(amount_minor) FILTER (WHERE po_on IS NOT NULL))::int AS po_with_amount,
              (percentile_cont(0.5) WITHIN GROUP (ORDER BY greatest(po_on - created_on, 0)) FILTER (WHERE po_on IS NOT NULL))::text AS median_days
         FROM cohort`,
      p.values,
    )
    const r = rows[0]!
    conversion.created = r.created
    conversion.withPo = r.with_po
    conversion.lost = r.lost
    conversion.inProgress = r.created - r.with_po - r.lost
    conversion.conversionPct = r.created > 0 ? (r.with_po / r.created) * 100 : null
    conversion.medianDaysToPo = r.median_days === null ? null : Math.round(Number(r.median_days) * 10) / 10
    conversion.createdEstimateMinor = Number(r.created_minor)
    conversion.createdWithAmount = r.created_with_amount
    conversion.poEstimateMinor = Number(r.po_minor)
    conversion.poWithAmount = r.po_with_amount
  }

  const all = [...customers.values()]
  const withOpenPursuit = all.filter((c) => c.openPursuits > 0).length
  const withBookedSales = all.filter((c) => c.bookedMinor > 0).length
  const quiet = all.filter((c) => c.openPursuits === 0 && c.bookedMinor === 0).length
  const top = all
    .filter((c) => c.bookedMinor > 0 || c.pipelineMinor > 0)
    .sort((a, b) => b.bookedMinor - a.bookedMinor || b.pipelineMinor - a.pipelineMinor || a.name.localeCompare(b.name))
    .slice(0, TOP)
    .map(({ regionId: _r, ...c }) => c)

  return {
    territory,
    year,
    period,
    scope: canSeeTerritory(actor.caps) ? 'company' : 'partial',
    complete: actor.caps.accountsRead === 'all',
    regions: [...regions.values()],
    customers: { total: all.length, withOpenPursuit, withBookedSales, quiet, top, disciplines },
    conversion,
  }
}
