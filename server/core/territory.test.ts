// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { todayIn } from '../../shared/dates.ts'
import { auditFor, person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Synthetic names, amounts and targets only. No company figure belongs in this file.
let h: Harness
let director: Person, leadership: Person, finance: Person, manager: Person, rep: Person, rep2: Person, admin: Person, hr: Person
let stages: Record<string, { id: string }>
let regionBy: Record<string, string>
const acct: Record<string, { id: string }> = {}
let counter = 0
const TODAY = todayIn('Asia/Manila', new Date())
const addDays = (iso: string, n: number) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n)).toISOString().slice(0, 10)

const q = <T = any>(sql: string, params: unknown[] = []) => h.db.query<T>(sql, params).then((r) => r.rows)
const overview = (p: Person, qs: string) => p.as.get(`/territory/overview?${qs}`)
const by = (res: { json: { territories: { id: string }[] } }, id: string) => res.json.territories.find((t) => t.id === id) as any

/** A confirmed order with one or more lines and, optionally, a customer PO date. Amounts in centavos. */
const order = async (opts: { account: string; po?: string | null; lines: { total: number; category?: string | null }[]; sample?: boolean; cancel?: boolean; draft?: boolean; deal?: string }) => {
  counter += 1
  const [o] = await q<{ id: string }>(
    `INSERT INTO sales_orders (account_id, request_id, request_hash, ordered_on, created_by, is_sample, deal_id) VALUES ($1, gen_random_uuid(), repeat('a', 64), '2031-01-05', $2, $3, $4) RETURNING id`,
    [opts.account, rep.userId, opts.sample ?? false, opts.deal ?? null],
  )
  for (const [i, l] of opts.lines.entries()) {
    await q(`INSERT INTO sales_order_lines (order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor, quota_category) VALUES ($1, $2, 'L', 1000, $3, $3, $4)`, [o!.id, i + 1, l.total, l.category ?? null])
  }
  if (opts.po) await q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES ($1, $2, $3)`, [o!.id, `PO-${counter}`, opts.po])
  if (!opts.draft) {
    await q(`INSERT INTO operations_counters (kind, last_number) VALUES ('sales_order', $1) ON CONFLICT (kind) DO UPDATE SET last_number = EXCLUDED.last_number`, [20_000 + counter])
    await q(`UPDATE sales_orders SET status = 'confirmed', number = $2, version = version + 1 WHERE id = $1`, [o!.id, 20_000 + counter])
    if (opts.cancel) await q(`UPDATE sales_orders SET status = 'cancelled', version = version + 1 WHERE id = $1`, [o!.id])
  }
  return o!.id
}
const followUp = (accountId: string, due: string | null, extra: { done?: boolean; sample?: boolean; archived?: boolean } = {}) =>
  q(
    `INSERT INTO activities (kind, subject, account_id, due_on, assigned_to, done_at, done_by, is_sample, archived_at, archived_by, created_by) VALUES ('task', 'Call', $1, $2, $3, $4, $5, $6, $7, $8, $3)`,
    [accountId, due, rep.userId, extra.done ? new Date() : null, extra.done ? rep.userId : null, extra.sample ?? false, extra.archived ? new Date() : null, extra.archived ? rep.userId : null],
  )

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  leadership = await person(h, ['leadership'])
  finance = await person(h, ['finance_staff'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  admin = await person(h, ['admin'])
  hr = await person(h, ['hr'])
  const found = (await rep.as.get('/stages')).json.stages as { id: string; name: string }[]
  stages = Object.fromEntries(found.map((s) => [s.name, s]))
  const regions = (await rep.as.get('/regions')).json.territories.flatMap((t: { regions: { id: string; code: string }[] }) => t.regions)
  regionBy = Object.fromEntries(regions.map((r: { id: string; code: string }) => [r.code, r.id]))

  const mk = async (p: Person, name: string, region?: string) => {
    const a = (await p.as.post('/accounts', { name, isCustomer: true, isSupplier: false })).json.account
    if (region) await p.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: regionBy[region] })
    return a as { id: string }
  }
  acct.A = await mk(rep, 'Alder Works', 'VII') // TL2
  acct.B = await mk(rep2, 'Birch Supply', 'III') // TL1
  acct.C = await mk(rep, 'Cedar Marine') // unassigned

  // Booked sales, by customer PO date.
  await order({ account: acct.A!.id, po: '2031-02-10', lines: [{ total: 600_000, category: 'product_project' }, { total: 400_000, category: 'services' }] }) // TL2 Q1
  await order({ account: acct.A!.id, po: '2031-05-01', lines: [{ total: 250_000 }] }) // TL2 Q2, unclassified
  await order({ account: acct.B!.id, po: '2031-03-31', lines: [{ total: 100_000, category: 'trading' }] }) // TL1 last day of Q1
  await order({ account: acct.B!.id, po: '2031-04-01', lines: [{ total: 50_000, category: 'services' }] }) // TL1 first day of Q2
  await order({ account: acct.C!.id, po: '2031-02-01', lines: [{ total: 70_000 }] }) // unassigned Q1
  // Never booked.
  await order({ account: acct.A!.id, po: '2031-02-11', lines: [{ total: 200_000 }], cancel: true })
  await order({ account: acct.A!.id, po: '2031-02-12', lines: [{ total: 999_999 }], sample: true })
  await order({ account: acct.A!.id, po: '2031-02-13', lines: [{ total: 888_888 }], draft: true })
  await order({ account: acct.A!.id, po: null, lines: [{ total: 90_000 }] }) // confirmed with no PO date

  // Pipeline.
  await rep.as.post('/deals', { accountId: acct.A!.id, name: 'Alpha', stageId: stages.Qualify!.id, amountMinor: 1_000_000 })
  await rep.as.post('/deals', { accountId: acct.A!.id, name: 'Beta', stageId: stages.Proposal!.id })
  await rep2.as.post('/deals', { accountId: acct.B!.id, name: 'Gamma', stageId: stages.Qualify!.id, amountMinor: 500_000 })
  await rep.as.post('/deals', { accountId: acct.C!.id, name: 'Delta', stageId: stages.Negotiation!.id, amountMinor: 250_000 })
  const sample = (await rep.as.post('/deals', { accountId: acct.A!.id, name: 'Sample deal', stageId: stages.Qualify!.id, amountMinor: 7_000_000 })).json.deal
  await q('UPDATE deals SET is_sample = true WHERE id = $1', [sample.id])
  const gone = (await rep.as.post('/deals', { accountId: acct.A!.id, name: 'Archived deal', stageId: stages.Qualify!.id, amountMinor: 6_000_000 })).json.deal
  await rep.as.post(`/deals/${gone.id}/archive`, { version: gone.version })

  // Follow-ups on customers.
  await followUp(acct.A!.id, addDays(TODAY, -1)) // overdue
  await followUp(acct.A!.id, TODAY) // today
  await followUp(acct.A!.id, addDays(TODAY, 1)) // upcoming
  await followUp(acct.A!.id, addDays(TODAY, 6)) // upcoming, the last day
  await followUp(acct.A!.id, addDays(TODAY, 7)) // later: not counted
  await followUp(acct.A!.id, addDays(TODAY, -3), { done: true })
  await followUp(acct.A!.id, addDays(TODAY, -3), { sample: true })
  await followUp(acct.A!.id, addDays(TODAY, -3), { archived: true })
  await followUp(acct.A!.id, null)
  await followUp(acct.B!.id, addDays(TODAY, -2)) // TL1 overdue
})
afterAll(() => h.close())

describe('booked sales by territory and quarter', () => {
  it('books confirmed orders to the territory of the customer’s region, by quarter of the customer PO date', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    expect(res.status).toBe(200)
    expect(res.json.scope).toBe('company')
    expect(by(res, 'TL2').booked).toMatchObject({ totalMinor: 1_000_000, orders: 1, byCategory: { product_project: 600_000, services: 400_000, trading: 0, unclassified: 0 } })
    expect(by(res, 'TL1').booked).toMatchObject({ totalMinor: 100_000, orders: 1, byCategory: { trading: 100_000 } })
    expect(by(res, 'unassigned').booked).toMatchObject({ totalMinor: 70_000, orders: 1, byCategory: { unclassified: 70_000 } })
    expect(by(res, 'TL3').booked).toMatchObject({ totalMinor: 0, orders: 0 })
    expect(res.json.company.booked.totalMinor).toBe(1_170_000)
  })

  it('puts the last day of a quarter in it and the next day in the next one', async () => {
    const q1 = await overview(director, 'year=2031&period=Q1')
    const q2 = await overview(director, 'year=2031&period=Q2')
    expect(by(q1, 'TL1').booked.totalMinor).toBe(100_000) // 31 March
    expect(by(q2, 'TL1').booked.totalMinor).toBe(50_000) // 1 April
    expect(by(q2, 'TL2').booked.totalMinor).toBe(250_000)
    expect(q1.json.company.booked.totalMinor + q2.json.company.booked.totalMinor).toBe(1_170_000 + 300_000)
  })

  it('adds the quarters up to the year, and a year with no sales is zeros, not an error', async () => {
    const fy = await overview(director, 'year=2031&period=FY')
    expect(fy.json.company.booked.totalMinor).toBe(1_470_000)
    const none = await overview(director, 'year=2040&period=FY')
    expect(none.status).toBe(200)
    expect(none.json.company.booked).toMatchObject({ totalMinor: 0, orders: 0 })
  })

  it('leaves out cancelled orders, sample orders, drafts and orders with no customer PO date', async () => {
    const fy = await overview(director, 'year=2031&period=FY')
    // Only the five booked orders: nothing from the cancelled, sample, draft or no-PO ones.
    expect(fy.json.company.booked.orders).toBe(5)
    expect(fy.json.company.booked.totalMinor).toBe(600_000 + 400_000 + 250_000 + 100_000 + 50_000 + 70_000)
  })

  it('lists a confirmed order with no customer PO date as an exception, in no quarter', async () => {
    const q1 = await overview(director, 'year=2031&period=Q1')
    expect(by(q1, 'TL2').confirmedWithoutPo).toEqual({ orders: 1, totalMinor: 90_000 })
    expect(by(q1, 'TL1').confirmedWithoutPo).toEqual({ orders: 0, totalMinor: 0 })
    expect(by(q1, 'TL2').booked.totalMinor).toBe(1_000_000)
  })

  it('counts a split order once as an order, and its money once', async () => {
    const q1 = await overview(director, 'year=2031&period=Q1')
    expect(by(q1, 'TL2').booked.orders).toBe(1)
    const cats = by(q1, 'TL2').booked.byCategory
    expect(cats.product_project + cats.services + cats.trading + cats.unclassified).toBe(by(q1, 'TL2').booked.totalMinor)
  })
})

describe('who sees what', () => {
  it('shows a company-wide reader every territory and the targets, and a narrower reader only their own scope', async () => {
    const own = await overview(rep, 'year=2031&period=Q1')
    expect(own.json.scope).toBe('partial')
    expect(by(own, 'TL2').booked.totalMinor).toBe(1_000_000)
    expect(by(own, 'unassigned').booked.totalMinor).toBe(70_000)
    expect(by(own, 'TL1').booked.totalMinor).toBe(0)
    expect(own.json.company.booked.totalMinor).toBe(1_070_000)
    const other = await overview(rep2, 'year=2031&period=Q1')
    expect(by(other, 'TL1').booked.totalMinor).toBe(100_000)
    expect(other.json.company.booked.totalMinor).toBe(100_000)
    const team = await overview(manager, 'year=2031&period=Q1')
    expect(team.json.company.booked.totalMinor).toBe(1_070_000)
  })

  it('gives a reader without territory reporting no targets and no progress, even over every account', async () => {
    for (const p of [rep, finance]) {
      const res = await overview(p, 'year=2031&period=Q1')
      expect(res.json.scope).toBe('partial')
      expect(res.json.company.target).toBeNull()
      expect(res.json.company.progress).toBeNull()
      expect(by(res, 'TL2').target).toBeNull()
      expect(by(res, 'TL2').progress).toBeNull()
    }
    expect((await overview(finance, 'year=2031&period=Q1')).json.company.booked.totalMinor).toBe(1_170_000)
  })

  it('refuses roles that read no accounts, and bad queries', async () => {
    for (const p of [admin, hr]) expect((await overview(p, 'year=2031&period=Q1')).status).toBe(403)
    expect((await overview(director, 'period=Q1')).status).toBe(400)
    expect((await overview(director, 'year=2031&period=Q5')).status).toBe(400)
    expect((await overview(director, 'year=1800&period=Q1')).status).toBe(400)
  })
})

describe('estimated pipeline and follow-ups', () => {
  it('counts open pursuits by stage at their estimates, counting a missing estimate but not summing it', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    const tl2 = by(res, 'TL2').pipeline
    expect(tl2.pursuits).toBe(2)
    expect(tl2.totalMinor).toBe(1_000_000)
    expect(tl2.withAmount).toBe(1)
    const stage = (name: string) => tl2.stages.find((s: { name: string }) => s.name === name)
    expect(stage('Qualify')).toMatchObject({ pursuits: 1, totalMinor: 1_000_000, withAmount: 1 })
    expect(stage('Proposal')).toMatchObject({ pursuits: 1, totalMinor: 0, withAmount: 0 })
    expect(by(res, 'unassigned').pipeline.totalMinor).toBe(250_000)
    expect(res.json.company.pipeline.totalMinor).toBe(1_750_000)
  })

  it('leaves out sample and archived pursuits, and never reads an estimate as booked sales', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    expect(by(res, 'TL2').pipeline.totalMinor).toBe(1_000_000)
    expect(by(res, 'TL2').booked.totalMinor).toBe(1_000_000)
    // The pipeline and the booked figure come from different records and are never added.
    const fy = await overview(director, 'year=2031&period=FY')
    expect(by(fy, 'TL2').booked.totalMinor).toBe(1_250_000)
  })

  it('narrows the pipeline to the reader’s scope', async () => {
    expect((await overview(rep, 'year=2031&period=FY')).json.company.pipeline.totalMinor).toBe(1_250_000)
    expect((await overview(rep2, 'year=2031&period=FY')).json.company.pipeline.totalMinor).toBe(500_000)
  })

  it('counts follow-ups overdue, due today, and in the six days after, and no others', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    expect(by(res, 'TL2').followUps).toEqual({ overdue: 1, today: 1, upcoming: 2 })
    expect(by(res, 'TL1').followUps).toEqual({ overdue: 1, today: 0, upcoming: 0 })
    expect(res.json.company.followUps).toEqual({ overdue: 2, today: 1, upcoming: 2 })
  })

  it('shows a rep only the follow-ups on their own customers', async () => {
    expect((await overview(rep2, 'year=2031&period=Q1')).json.company.followUps).toEqual({ overdue: 1, today: 0, upcoming: 0 })
  })
})

describe('one booking source', () => {
  it('leaves a pursuit out of the open pipeline once a confirmed order is linked to it', async () => {
    const before = (await overview(director, 'year=2031&period=Q1')).json.company.pipeline.totalMinor
    const deal = (await rep.as.post('/deals', { accountId: acct.A!.id, name: 'Won by order', stageId: stages.Qualify!.id, amountMinor: 123_000 })).json.deal
    expect((await overview(director, 'year=2031&period=Q1')).json.company.pipeline.totalMinor).toBe(before + 123_000)
    await order({ account: acct.A!.id, po: '2036-02-20', lines: [{ total: 123_000 }], deal: deal.id })
    const after = await overview(director, 'year=2031&period=Q1')
    expect(after.json.company.pipeline.totalMinor).toBe(before)
    expect(by(await overview(director, 'year=2036&period=Q1'), 'TL2').booked.totalMinor).toBe(123_000)
  })

  it('counts a pursuit in an archived open stage rather than dropping it', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    expect(res.json.company.pipeline.pursuits).toBe(res.json.territories.reduce((n: number, t: { pipeline: { pursuits: number } }) => n + t.pipeline.pursuits, 0))
  })

  it('says whether a rollup covers every account', async () => {
    expect((await overview(director, 'year=2031&period=Q1')).json.complete).toBe(true)
    expect((await overview(finance, 'year=2031&period=Q1')).json.complete).toBe(true)
    expect((await overview(rep, 'year=2031&period=Q1')).json.complete).toBe(false)
  })
})

describe('targets and progress', () => {
  const put = (p: Person, body: Record<string, unknown>) => p.as.put('/territory/targets', body)

  beforeAll(async () => {
    const set = (extra: Record<string, unknown>) => put(admin, { year: 2031, period: 'Q1', source: 'Invented for tests', ...extra })
    expect((await set({ scope: 'territory', territoryId: 'TL2', amountMinor: 800_000 })).status).toBe(200)
    expect((await set({ scope: 'territory', territoryId: 'TL2', category: 'product_project', amountMinor: 500_000 })).status).toBe(200)
    expect((await set({ scope: 'territory', territoryId: 'TL1', amountMinor: 400_000 })).status).toBe(200)
    expect((await set({ scope: 'company', amountMinor: 2_000_000 })).status).toBe(200)
    expect((await set({ scope: 'company', category: 'services', amountMinor: 300_000 })).status).toBe(200)
    expect((await put(admin, { year: 2031, period: 'FY', scope: 'territory', territoryId: 'TL2', amountMinor: 3_000_000 })).status).toBe(200)
  })

  it('calculates progress from booked sales and the configured target, labelled as calculated', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    const tl2 = by(res, 'TL2')
    expect(tl2.target.totalMinor).toBe(800_000)
    expect(tl2.progress.pct).toBeCloseTo(125, 5)
    expect(tl2.progress.remainingMinor).toBe(0)
    expect(tl2.progress.overMinor).toBe(200_000)
    expect(by(res, 'TL1').progress).toMatchObject({ remainingMinor: 300_000, overMinor: 0 })
    expect(tl2.progress.categoryPct.product_project).toBeCloseTo(120, 5)
    expect(tl2.annualTarget.totalMinor).toBe(3_000_000)
    expect(by(res, 'TL1').progress.pct).toBeCloseTo(25, 5)
  })

  it('shows no target and no progress where none is configured, never zero', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    const tl3 = by(res, 'TL3')
    expect(tl3.target).toEqual({ totalMinor: null, categories: { product_project: null, services: null, trading: null } })
    expect(tl3.progress.pct).toBeNull()
    expect(tl3.progress.remainingMinor).toBeNull()
    // A category with no target has no attainment, even where the territory has a total target.
    expect(by(res, 'TL2').progress.categoryPct.services).toBeNull()
    expect(by(res, 'TL2').target.categories.services).toBeNull()
    expect((await overview(director, 'year=2031&period=Q2')).json.company.progress.pct).toBeNull()
  })

  it('uses the company target for the rollup, not a sum of territory targets, and tracks company categories apart', async () => {
    const res = await overview(director, 'year=2031&period=Q1')
    expect(res.json.company.target.totalMinor).toBe(2_000_000)
    expect(res.json.company.target.categories).toEqual({ product_project: null, services: 300_000, trading: null })
    expect(res.json.company.progress.pct).toBeCloseTo((1_170_000 / 2_000_000) * 100, 5)
    expect(res.json.company.progress.categoryPct.services).toBeCloseTo(((400_000 + 0) / 300_000) * 100, 5)
    expect(res.json.company.progress.categoryPct.trading).toBeNull()
  })

  it('names the Product / Project category from configuration, defaulting to its plain name', async () => {
    expect((await overview(director, 'year=2031&period=Q1')).json.categoryLabels).toEqual({ product_project: 'Product / Project', services: 'Services', trading: 'Trading' })
    await q(`INSERT INTO classification_config (key, value) VALUES ('label_product_project', '"Products and Projects"')`)
    expect((await overview(director, 'year=2031&period=Q1')).json.categoryLabels.product_project).toBe('Products and Projects')
  })

  it('lets only targetsWrite set or remove a target, and only territoryRead read them', async () => {
    const body = { year: 2032, period: 'Q1', scope: 'company', amountMinor: 1 }
    for (const p of [director, leadership, rep, finance, hr]) expect((await put(p, body)).status).toBe(403)
    expect((await put(admin, body)).status).toBe(200)
    expect((await director.as.get('/territory/targets?year=2031')).json.targets.length).toBe(6)
    for (const p of [rep, finance, hr]) expect((await p.as.get('/territory/targets?year=2031')).status).toBe(403)
    // The person who sets targets can list them, so a wrong one can be corrected or removed.
    expect((await admin.as.get('/territory/targets?year=2031')).status).toBe(200)
    const id = (await admin.as.get('/territory/targets?year=2032')).json.targets[0].id
    expect((await director.as.call('DELETE', `/territory/targets/${id}`, {})).status).toBe(403)
    expect((await admin.as.call('DELETE', `/territory/targets/${id}`, {})).status).toBe(204)
    expect((await director.as.get('/territory/targets?year=2032')).json.targets).toEqual([])
  })

  it('keeps one target for each year, period, scope and category: setting it again changes it', async () => {
    const body = { year: 2033, period: 'Q3', scope: 'territory', territoryId: 'TL3', amountMinor: 100 }
    const first = await put(admin, body)
    const second = await put(admin, { ...body, amountMinor: 250 })
    expect(second.json.id).toBe(first.json.id)
    expect(second.json.version).toBe(2)
    const list = (await director.as.get('/territory/targets?year=2033')).json.targets
    expect(list).toHaveLength(1)
    expect(list[0].amountMinor).toBe(250)
  })

  it('refuses a target that does not make sense', async () => {
    const ok = { year: 2034, period: 'Q1', scope: 'company', amountMinor: 1 }
    expect((await put(admin, { ...ok, scope: 'territory' })).status).toBe(400)
    expect((await put(admin, { ...ok, territoryId: 'TL1' })).status).toBe(400)
    expect((await put(admin, { ...ok, period: 'Q5' })).status).toBe(400)
    expect((await put(admin, { ...ok, amountMinor: -1 })).status).toBe(400)
    expect((await put(admin, { ...ok, amountMinor: 1.5 })).status).toBe(400)
    expect((await put(admin, { ...ok, category: 'gifts' })).status).toBe(400)
    expect((await put(admin, { ...ok, territoryId: 'TL9', scope: 'territory' })).status).toBe(400)
    expect((await put(admin, { ...ok, extra: true })).status).toBe(400)
  })

  it('logs a target change without its amount', async () => {
    const res = await put(admin, { year: 2035, period: 'Q1', scope: 'company', amountMinor: 7_654_321 })
    const log = JSON.stringify(await auditFor(h, res.json.id))
    expect(log).toContain('target.set')
    expect(log).not.toContain('7654321')
  })
})

describe('reporting snapshots', () => {
  const body = {
    periodLabel: 'Synthetic test period',
    basis: 'Year-to-date sales, million PHP',
    source: 'Invented for tests',
    asOf: '2031-06-30',
    nationwide: { targetM: 60, actualM: 52, reportedPct: 87 },
    rows: [
      { territory: 'TL1', targetM: 30, actualM: 27, reportedPct: 90 },
      { territory: 'TL2', targetM: 20, actualM: 18, reportedPct: 90 },
      { territory: 'TL3', targetM: 10, actualM: 7, reportedPct: 72 },
    ],
  }

  it('imports a snapshot as reported, and shows it, labelled as history, only to territory readers', async () => {
    expect((await admin.as.post('/territory/snapshots', body)).status).toBe(201)
    const res = await director.as.get('/territory/snapshot')
    expect(res.status).toBe(200)
    const s = res.json.snapshots[0]
    expect(s).toMatchObject({ periodLabel: 'Synthetic test period', synthetic: false, unit: 'PHP million', asOf: '2031-06-30' })
    expect(s.nationwide).toEqual({ targetM: 60, actualM: 52, reportedPct: 87 })
    // 7 of 10 calculates to 70%, the report says 72%: stored and returned exactly as reported.
    expect(s.rows.find((r: { territory: string }) => r.territory === 'TL3')).toMatchObject({ targetM: 10, actualM: 7, reportedPct: 72 })
    for (const p of [rep, finance, admin, hr]) expect((await p.as.get('/territory/snapshot')).status).toBe(403)
  })

  it('lets only targetsWrite import, and refuses a snapshot that repeats a territory or is malformed', async () => {
    for (const p of [director, leadership, rep]) expect((await p.as.post('/territory/snapshots', body)).status).toBe(403)
    expect((await admin.as.post('/territory/snapshots', { ...body, rows: [body.rows[0], body.rows[0]] })).status).toBe(400)
    expect((await admin.as.post('/territory/snapshots', { ...body, rows: [{ territory: null, targetM: 1, actualM: 1 }, { territory: null, targetM: 2, actualM: 2 }] })).status).toBe(400)
    expect((await admin.as.post('/territory/snapshots', { ...body, nationwide: { ...body.nationwide, targetM: -1 } })).status).toBe(400)
    expect((await admin.as.post('/territory/snapshots', { ...body, nationwide: { ...body.nationwide, actualM: 1.2345 } })).status).toBe(400)
    expect((await admin.as.post('/territory/snapshots', { ...body, periodLabel: '' })).status).toBe(400)
  })

  it('keeps a failed import whole: nothing of it is stored, and the log has no figures', async () => {
    const before = (await q('SELECT count(*)::int AS n FROM reporting_snapshots'))[0]!.n
    await admin.as.post('/territory/snapshots', { ...body, rows: [body.rows[0], body.rows[0]] })
    expect((await q('SELECT count(*)::int AS n FROM reporting_snapshots'))[0]!.n).toBe(before)
    const log = JSON.stringify(await q(`SELECT changes FROM audit_log WHERE action = 'snapshot.imported'`))
    expect(log).not.toContain('"actual')
    expect(log).not.toContain('27')
  })

  it('shows an unassigned row as its own territory, never folded into one', async () => {
    await admin.as.post('/territory/snapshots', { ...body, periodLabel: 'With unassigned', rows: [...body.rows, { territory: null, targetM: 0, actualM: 1, reportedPct: null }] })
    const snap = (await director.as.get('/territory/snapshot')).json.snapshots.find((s: { periodLabel: string }) => s.periodLabel === 'With unassigned')
    expect(snap.rows.find((r: { territory: string }) => r.territory === 'unassigned')).toMatchObject({ actualM: 1, reportedPct: null })
  })
})
