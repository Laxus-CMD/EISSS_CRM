// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Synthetic values only. No company figure belongs in this file.
let h: Harness
let rep: Person
let admin: Person
let stages: Record<string, { id: string }>
let account: { id: string }

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  rep = await person(h, ['sales_rep'])
  admin = await person(h, ['admin'])
  const list = (await rep.as.get('/stages')).json.stages as { id: string; name: string }[]
  stages = Object.fromEntries(list.map((s) => [s.name, s]))
  account = (await rep.as.post('/accounts', { name: 'Pursuit Co', isCustomer: true, isSupplier: false })).json.account
})
afterAll(() => h.close())

const q = <T = any>(sql: string, params: unknown[] = []) => h.db.query<T>(sql, params).then((r) => r.rows)
const newDeal = async (name: string) => {
  const res = await rep.as.post('/deals', { accountId: account.id, name, stageId: stages.Qualify!.id })
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.deal as { id: string; version: number }
}

describe('territories and regions', () => {
  it('seeds three territories and seventeen regions, each region inside exactly one territory, all provisional', async () => {
    expect((await q('SELECT id, name, provisional FROM territories ORDER BY position')).map((r) => [r.id, r.name, r.provisional])).toEqual([
      ['TL1', 'Luzon', true],
      ['TL2', 'Visayas', true],
      ['TL3', 'Mindanao', true],
    ])
    const regions = await q('SELECT territory_id, provisional FROM regions')
    expect(regions).toHaveLength(17)
    expect(regions.every((r) => r.provisional)).toBe(true)
    const counts = await q('SELECT territory_id, count(*)::int AS n FROM regions GROUP BY territory_id ORDER BY territory_id')
    expect(counts.map((c) => [c.territory_id, c.n])).toEqual([['TL1', 8], ['TL2', 3], ['TL3', 6]])
  })

  it('refuses a region with no territory or an unknown one, so a territory can only come from a region', async () => {
    await expect(q(`INSERT INTO regions (territory_id, code, name) VALUES (NULL, 'X1', 'Nowhere')`)).rejects.toThrow(/null value|not-null/i)
    await expect(q(`INSERT INTO regions (territory_id, code, name) VALUES ('TL9', 'X2', 'Nowhere Else')`)).rejects.toThrow(/foreign key|violates/i)
  })

  it('leaves every account Unassigned until it is given a region, and derives the territory from the region', async () => {
    expect((await q('SELECT region_id FROM accounts WHERE id = $1', [account.id]))[0]!.region_id).toBeNull()
    const [vis] = await q(`SELECT id, territory_id FROM regions WHERE code = 'VII'`)
    await q('UPDATE accounts SET region_id = $1 WHERE id = $2', [vis!.id, account.id])
    const [row] = await q('SELECT r.territory_id FROM accounts a JOIN regions r ON r.id = a.region_id WHERE a.id = $1', [account.id])
    expect(row!.territory_id).toBe('TL2')
    await q('UPDATE accounts SET region_id = NULL WHERE id = $1', [account.id])
  })
})

describe('the pursuit model on deals', () => {
  it('has no winnability until one is set, and only high, medium or low', async () => {
    const d = await newDeal('Winnable?')
    expect((await q('SELECT winnability FROM deals WHERE id = $1', [d.id]))[0]!.winnability).toBeNull()
    await q(`UPDATE deals SET winnability = 'medium' WHERE id = $1`, [d.id])
    await expect(q(`UPDATE deals SET winnability = 'certain' WHERE id = $1`, [d.id])).rejects.toThrow(/check constraint|winnability/i)
  })

  it('keeps a missing estimate, discipline and margin as null, never zero or a default', async () => {
    const d = await newDeal('Lines')
    await q(`INSERT INTO pursuit_lines (deal_id, line_no, description) VALUES ($1, 1, 'Unrated line')`, [d.id])
    const [l] = await q('SELECT discipline, estimate_minor, expected_margin_bp FROM pursuit_lines WHERE deal_id = $1', [d.id])
    expect(l).toEqual({ discipline: null, estimate_minor: null, expected_margin_bp: null })
  })

  it('allows several disciplines on one pursuit, and refuses an unknown one', async () => {
    const d = await newDeal('Many disciplines')
    for (const [i, disc] of ['automation', 'electrical', 'mechanical', 'asset_optimization'].entries()) {
      await q(`INSERT INTO pursuit_lines (deal_id, line_no, description, discipline) VALUES ($1, $2, 'L', $3)`, [d.id, i + 1, disc])
    }
    expect((await q('SELECT count(DISTINCT discipline)::int AS n FROM pursuit_lines WHERE deal_id = $1', [d.id]))[0]!.n).toBe(4)
    await expect(q(`INSERT INTO pursuit_lines (deal_id, line_no, description, discipline) VALUES ($1, 9, 'L', 'plumbing')`, [d.id])).rejects.toThrow(/check constraint|discipline/i)
  })

  it('starts with no classification rules, so nothing is classified by an assumed threshold', async () => {
    expect((await q('SELECT count(*)::int AS n FROM classification_config'))[0]!.n).toBe(0)
  })
})

describe('the pursuit thread', () => {
  it('logs a stage change, once, with who, from and to, when a deal is moved through the API', async () => {
    const d = await newDeal('Moves')
    const moved = await rep.as.patch(`/deals/${d.id}`, { version: d.version, stageId: stages.Proposal!.id })
    expect(moved.status).toBe(200)
    const rows = await q('SELECT kind, from_stage_id, to_stage_id, actor_id, body FROM pursuit_thread WHERE deal_id = $1', [d.id])
    expect(rows).toEqual([{ kind: 'stage_change', from_stage_id: stages.Qualify!.id, to_stage_id: stages.Proposal!.id, actor_id: rep.userId, body: null }])
  })

  it('logs no entry for a change that is not a stage move, and keeps every move in order', async () => {
    const d = await newDeal('Renamed and moved')
    const renamed = await rep.as.patch(`/deals/${d.id}`, { version: d.version, name: 'Renamed' })
    expect((await q('SELECT count(*)::int AS n FROM pursuit_thread WHERE deal_id = $1', [d.id]))[0]!.n).toBe(0)
    const m1 = await rep.as.patch(`/deals/${d.id}`, { version: renamed.json.deal.version, stageId: stages.Proposal!.id })
    await rep.as.patch(`/deals/${d.id}`, { version: m1.json.deal.version, stageId: stages.Negotiation!.id })
    const rows = await q('SELECT to_stage_id FROM pursuit_thread WHERE deal_id = $1 ORDER BY created_at, id', [d.id])
    expect(rows.map((r) => r.to_stage_id)).toEqual([stages.Proposal!.id, stages.Negotiation!.id])
  })

  it('refuses a stage move made with no known actor, rather than logging it under a guess', async () => {
    const d = await newDeal('Unattributed')
    await expect(q('UPDATE deals SET stage_id = $1 WHERE id = $2', [stages.Proposal!.id, d.id])).rejects.toThrow(/needs to know who made it/)
    expect((await q('SELECT stage_id FROM deals WHERE id = $1', [d.id]))[0]!.stage_id).toBe(stages.Qualify!.id)
  })

  it('logs the actor the transaction names, and the move and its log row stand or fall together', async () => {
    const d = await newDeal('Atomic')
    await h.db.tx(async (t) => {
      await t.query(`SELECT set_config('app.actor_id', $1, true)`, [admin.userId])
      await t.query('UPDATE deals SET stage_id = $1 WHERE id = $2', [stages.Proposal!.id, d.id])
    })
    expect((await q('SELECT actor_id FROM pursuit_thread WHERE deal_id = $1', [d.id]))[0]!.actor_id).toBe(admin.userId)
    await expect(
      h.db.tx(async (t) => {
        await t.query(`SELECT set_config('app.actor_id', $1, true)`, [rep.userId])
        await t.query('UPDATE deals SET stage_id = $1 WHERE id = $2', [stages.Negotiation!.id, d.id])
        throw new Error('roll back')
      }),
    ).rejects.toThrow('roll back')
    expect((await q('SELECT count(*)::int AS n FROM pursuit_thread WHERE deal_id = $1', [d.id]))[0]!.n).toBe(1)
    expect((await q('SELECT stage_id FROM deals WHERE id = $1', [d.id]))[0]!.stage_id).toBe(stages.Proposal!.id)
  })

  it('does not carry one transaction’s actor into the next', async () => {
    const d = await newDeal('No leak')
    await h.db.tx(async (t) => {
      await t.query(`SELECT set_config('app.actor_id', $1, true)`, [admin.userId])
    })
    await expect(q('UPDATE deals SET stage_id = $1 WHERE id = $2', [stages.Proposal!.id, d.id])).rejects.toThrow(/who made it/)
  })

  it('is append-only: entries are never edited, removed or truncated', async () => {
    const d = await newDeal('Append only')
    await q(`INSERT INTO pursuit_thread (deal_id, kind, body, actor_id) VALUES ($1, 'post', 'First update', $2)`, [d.id, rep.userId])
    await expect(q(`UPDATE pursuit_thread SET body = 'Edited' WHERE deal_id = $1`, [d.id])).rejects.toThrow(/append-only/)
    await expect(q('DELETE FROM pursuit_thread WHERE deal_id = $1', [d.id])).rejects.toThrow(/append-only/)
    await expect(q('TRUNCATE pursuit_thread')).rejects.toThrow(/append-only/)
    expect((await q('SELECT body FROM pursuit_thread WHERE deal_id = $1', [d.id]))[0]!.body).toBe('First update')
  })

  it('keeps the shape of an entry honest: a post has text and no stages, a stage change has two different stages and no text', async () => {
    const d = await newDeal('Shapes')
    const ins = (kind: string, body: string | null, from: string | null, to: string | null) =>
      q('INSERT INTO pursuit_thread (deal_id, kind, body, from_stage_id, to_stage_id, actor_id) VALUES ($1, $2, $3, $4, $5, $6)', [d.id, kind, body, from, to, rep.userId])
    await expect(ins('post', '   ', null, null)).rejects.toThrow()
    await expect(ins('post', null, null, null)).rejects.toThrow()
    await expect(ins('post', 'hi', stages.Qualify!.id, null)).rejects.toThrow()
    await expect(ins('stage_change', null, stages.Qualify!.id, stages.Qualify!.id)).rejects.toThrow()
    await expect(ins('stage_change', 'text', stages.Qualify!.id, stages.Proposal!.id)).rejects.toThrow()
    await expect(ins('shout', 'hi', null, null)).rejects.toThrow()
    await ins('post', 'A real update', null, null)
  })
})

describe('customer POs and booked sales', () => {
  let n = 0
  /** A draft sales order with one line, a customer PO, then confirmed. Amounts are in centavos. */
  const order = async (opts: { poDate?: string | null; confirm?: boolean; dealId?: string; lines?: { total: number; category: string | null }[] }) => {
    n += 1
    const [o] = await q<{ id: string }>(
      `INSERT INTO sales_orders (account_id, deal_id, request_id, request_hash, ordered_on, created_by) VALUES ($1, $3, gen_random_uuid(), repeat('a', 64), '2026-01-15', $2) RETURNING id`,
      [account.id, rep.userId, opts.dealId ?? null],
    )
    const id = o!.id
    const lines = opts.lines ?? [{ total: 100_000, category: null }]
    for (const [i, l] of lines.entries()) {
      await q(
        `INSERT INTO sales_order_lines (order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor, quota_category) VALUES ($1, $2, 'L', 1000, $3, $3, $4)`,
        [id, i + 1, l.total, l.category],
      )
    }
    if (opts.poDate !== null) await q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES ($1, $2, $3)`, [id, `PO-${n}`, opts.poDate ?? '2026-02-10'])
    if (opts.confirm !== false) {
      await q(`INSERT INTO operations_counters (kind, last_number) VALUES ('sales_order', $1) ON CONFLICT (kind) DO UPDATE SET last_number = EXCLUDED.last_number`, [1000 + n])
      await q(`UPDATE sales_orders SET status = 'confirmed', number = $2, version = version + 1 WHERE id = $1`, [id, 1000 + n])
    }
    return id
  }
  const booked = (orderId: string) => q('SELECT po_year, po_quarter, quota_category, amount_minor::text AS amount FROM sales_booked WHERE order_id = $1 ORDER BY quota_category NULLS LAST', [orderId])

  it('books a confirmed order, once, at the sum of its lines, in the year and quarter of its customer PO date', async () => {
    const id = await order({ poDate: '2026-05-20', lines: [{ total: 60_000, category: null }, { total: 40_000, category: null }] })
    expect(await booked(id)).toEqual([{ po_year: 2026, po_quarter: 2, quota_category: null, amount: '100000' }])
  })

  it('puts quarter boundaries where the calendar does, from the date alone', async () => {
    const cases: [string, number, number][] = [
      ['2026-03-31', 2026, 1],
      ['2026-04-01', 2026, 2],
      ['2026-06-30', 2026, 2],
      ['2026-07-01', 2026, 3],
      ['2026-09-30', 2026, 3],
      ['2026-10-01', 2026, 4],
      ['2026-12-31', 2026, 4],
      ['2027-01-01', 2027, 1],
    ]
    for (const [date, year, quarter] of cases) {
      const id = await order({ poDate: date })
      expect([date, (await booked(id))[0]!.po_year, (await booked(id))[0]!.po_quarter]).toEqual([date, year, quarter])
    }
  })

  it('splits an order across quota categories without losing or inventing a peso, with unclassified counted apart', async () => {
    const id = await order({ lines: [{ total: 50_000, category: 'product_project' }, { total: 30_000, category: 'services' }, { total: 20_000, category: null }] })
    const rows = await booked(id)
    expect(rows.map((r) => [r.quota_category, r.amount])).toEqual([['product_project', '50000'], ['services', '30000'], [null, '20000']])
    expect(rows.reduce((s, r) => s + Number(r.amount), 0)).toBe(100_000)
  })

  it('does not book a confirmed order that has no customer PO date, and does not invent one', async () => {
    const id = await order({ poDate: null })
    expect(await booked(id)).toEqual([])
  })

  it('does not book a draft, and drops an order that is later cancelled', async () => {
    const draft = await order({ confirm: false })
    expect(await booked(draft)).toEqual([])
    const id = await order({})
    expect(await booked(id)).toHaveLength(1)
    await q(`UPDATE sales_orders SET status = 'cancelled', version = version + 1 WHERE id = $1`, [id])
    expect(await booked(id)).toEqual([])
  })

  it('never reads the estimate on a deal as a sale: booking comes only from confirmed orders', async () => {
    const d = await newDeal('Estimate only')
    await q('UPDATE deals SET amount_minor = 999999999 WHERE id = $1', [d.id])
    expect(await q('SELECT 1 FROM sales_booked WHERE deal_id = $1', [d.id])).toEqual([])
  })

  it('counts a linked order once, and never adds the deal’s own estimate, so a pursuit and its order cannot both earn credit', async () => {
    const d = await newDeal('Linked')
    await q('UPDATE deals SET amount_minor = 500000 WHERE id = $1', [d.id])
    await order({ dealId: d.id, poDate: '2026-08-12', lines: [{ total: 70_000, category: null }] })
    const [sum] = await q('SELECT count(*)::int AS orders, sum(amount_minor)::text AS booked FROM sales_booked WHERE deal_id = $1', [d.id])
    expect(sum).toEqual({ orders: 1, booked: '70000' })
  })

  it('freezes the customer PO once the order is confirmed, and lets a draft change it', async () => {
    const draft = await order({ confirm: false, poDate: '2026-02-01' })
    await q(`UPDATE sales_order_customer_pos SET customer_po_date = '2026-02-02' WHERE order_id = $1`, [draft])
    const done = await order({ poDate: '2026-02-03' })
    await expect(q(`UPDATE sales_order_customer_pos SET customer_po_date = '2026-09-09' WHERE order_id = $1`, [done])).rejects.toThrow(/only while the sales order is a draft/)
    await expect(q('DELETE FROM sales_order_customer_pos WHERE order_id = $1', [done])).rejects.toThrow(/only while the sales order is a draft/)
    await expect(q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES ($1, 'LATE', '2026-02-04')`, [done])).rejects.toThrow(/only while the sales order is a draft/)
  })

  it('leaves the existing protection of confirmed orders exactly as it was', async () => {
    const done = await order({})
    await expect(q(`UPDATE sales_orders SET memo = 'changed' WHERE id = $1`, [done])).rejects.toThrow()
    await expect(q('DELETE FROM sales_orders WHERE id = $1', [done])).rejects.toThrow()
  })

  it('does not let a draft’s customer PO move to a different order', async () => {
    const a = await order({ confirm: false, poDate: '2026-02-01' })
    const b = await order({ confirm: false, poDate: null })
    await expect(q('UPDATE sales_order_customer_pos SET order_id = $1 WHERE order_id = $2', [b, a])).rejects.toThrow(/cannot move to another sales order/)
  })

  it('counts a split order once when counted by order, and its money once when summed', async () => {
    const id = await order({ lines: [{ total: 10_000, category: 'product_project' }, { total: 20_000, category: 'services' }, { total: 30_000, category: null }] })
    const [r] = await q('SELECT count(*)::int AS rows, count(DISTINCT order_id)::int AS orders, sum(amount_minor)::text AS money FROM sales_booked WHERE order_id = $1', [id])
    expect(r).toEqual({ rows: 3, orders: 1, money: '60000' })
  })

  it('lists a confirmed order with no customer PO as an exception, with its amount, instead of dropping it silently', async () => {
    const missing = await order({ poDate: null, lines: [{ total: 42_000, category: null }] })
    const booked = await order({ poDate: '2026-02-10' })
    const listed = await q('SELECT order_id, amount_minor::text AS amount FROM sales_confirmed_without_po')
    expect(listed.find((x) => x.order_id === missing)).toEqual({ order_id: missing, amount: '42000' })
    expect(listed.find((x) => x.order_id === booked)).toBeUndefined()
    const draft = await order({ confirm: false, poDate: null })
    expect((await q('SELECT 1 FROM sales_confirmed_without_po WHERE order_id = $1', [draft])).length).toBe(0)
  })

  it('refuses a blank customer PO number and a PO that points at nothing', async () => {
    const draft = await order({ confirm: false, poDate: null })
    await expect(q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES ($1, '   ', '2026-02-04')`, [draft])).rejects.toThrow(/check constraint|customer_po_no/i)
    await expect(q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES (gen_random_uuid(), 'X', '2026-02-04')`)).rejects.toThrow(/only while the sales order is a draft/)
  })
})

describe('targets and reporting snapshots', () => {
  it('starts with no targets and no snapshots, so nothing is assumed', async () => {
    expect((await q('SELECT count(*)::int AS n FROM quota_targets'))[0]!.n).toBe(0)
    expect((await q('SELECT count(*)::int AS n FROM reporting_snapshots'))[0]!.n).toBe(0)
  })

  it('keeps one target for each year, period, scope and category, null categories included', async () => {
    const add = (scope: string, territory: string | null, category: string | null, amount = 100) =>
      q(`INSERT INTO quota_targets (year, period, scope, territory_id, category, amount_minor, set_by) VALUES (2031, 'Q1', $1, $2, $3, $4, $5)`, [scope, territory, category, amount, admin.userId])
    await add('territory', 'TL1', null)
    await expect(add('territory', 'TL1', null, 200)).rejects.toThrow()
    await add('territory', 'TL1', 'services')
    await add('company', null, 'trading')
    await expect(add('company', null, 'trading', 5)).rejects.toThrow()
    await add('company', null, null)
    await expect(add('company', null, null, 5)).rejects.toThrow()
  })

  it('ties a territory target to a territory and a company target to none', async () => {
    const add = (scope: string, territory: string | null) =>
      q(`INSERT INTO quota_targets (year, period, scope, territory_id, amount_minor, set_by) VALUES (2032, 'FY', $1, $2, 1, $3)`, [scope, territory, admin.userId])
    await expect(add('territory', null)).rejects.toThrow()
    await expect(add('company', 'TL2')).rejects.toThrow()
    await expect(add('territory', 'TL9')).rejects.toThrow()
    await expect(q(`INSERT INTO quota_targets (year, period, scope, amount_minor, set_by) VALUES (2032, 'Q5', 'company', 1, $1)`, [admin.userId])).rejects.toThrow()
  })

  /** Imports a snapshot the way the import will: the snapshot and all its rows in one transaction. */
  const importSnapshot = (rows: [string | null, number, number, number | null][]) =>
    h.db.tx(async (t) => {
      const { rows: s } = await t.query<{ id: string }>(
        `INSERT INTO reporting_snapshots (period_label, basis, source, nationwide_target_m, nationwide_actual_m, nationwide_reported_pct, imported_by)
         VALUES ('Synthetic test period', 'Test basis', 'Invented for tests', 100, 80, 80, $1) RETURNING id`,
        [admin.userId],
      )
      for (const [territory, target, actual, pct] of rows) {
        await t.query('INSERT INTO reporting_snapshot_rows (snapshot_id, territory_id, target_m, actual_m, reported_pct) VALUES ($1, $2, $3, $4, $5)', [s[0]!.id, territory, target, actual, pct])
      }
      return s[0]!.id
    })

  it('stores a snapshot as reported, including a reported attainment its figures do not reproduce', async () => {
    // 19 of 30 calculates to 63%, but the report says 61: stored exactly as reported.
    const id = await importSnapshot([['TL3', 30, 19, 61], [null, 0, 0, null]])
    expect(Number((await q('SELECT reported_pct FROM reporting_snapshot_rows WHERE snapshot_id = $1 AND territory_id = $2', [id, 'TL3']))[0]!.reported_pct)).toBe(61)
    expect((await q('SELECT count(*)::int AS n FROM reporting_snapshot_rows WHERE snapshot_id = $1', [id]))[0]!.n).toBe(2)
  })

  it('keeps one row per territory in a snapshot and one unassigned row at most', async () => {
    await expect(importSnapshot([['TL1', 1, 1, null], ['TL1', 2, 2, null]])).rejects.toThrow(/duplicate key|unique/i)
    await expect(importSnapshot([[null, 1, 1, null], [null, 2, 2, null]])).rejects.toThrow(/duplicate key|unique/i)
    await expect(importSnapshot([['TL9', 1, 1, null]])).rejects.toThrow(/foreign key|violates/i)
  })

  it('never changes a snapshot after import: no edit, delete, truncate, or added row', async () => {
    const id = await importSnapshot([['TL2', 40, 44, 110]])
    await expect(q('UPDATE reporting_snapshots SET nationwide_actual_m = 1 WHERE id = $1', [id])).rejects.toThrow(/never changes/)
    await expect(q('UPDATE reporting_snapshot_rows SET actual_m = 20 WHERE snapshot_id = $1', [id])).rejects.toThrow(/never changes/)
    await expect(q('DELETE FROM reporting_snapshots WHERE id = $1', [id])).rejects.toThrow(/never changes/)
    await expect(q('DELETE FROM reporting_snapshot_rows WHERE snapshot_id = $1', [id])).rejects.toThrow(/never changes/)
    await expect(q('TRUNCATE reporting_snapshot_rows')).rejects.toThrow(/never changes/)
    // A row added later, in another transaction, would change what the snapshot reports.
    await expect(q(`INSERT INTO reporting_snapshot_rows (snapshot_id, territory_id, target_m, actual_m) VALUES ($1, 'TL1', 1, 1)`, [id])).rejects.toThrow(/rows are added only when it is imported/)
    expect((await q('SELECT count(*)::int AS n FROM reporting_snapshot_rows WHERE snapshot_id = $1', [id]))[0]!.n).toBe(1)
  })
})
