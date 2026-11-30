// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Synthetic names and amounts only. Dates are in 2031 so that nothing depends on today.
let h: Harness
let director: Person, rep: Person, rep2: Person, hr: Person
let stages: Record<string, { id: string }>
let regionBy: Record<string, string>
const acct: Record<string, { id: string; version: number }> = {}
const deal: Record<string, string> = {}
let counter = 0

const q = <T = any>(sql: string, params: unknown[] = []) => h.db.query<T>(sql, params).then((r) => r.rows)
const profile = (p: Person, qs: string) => p.as.get(`/territory/profile?${qs}`)
const overview = (p: Person, qs: string) => p.as.get(`/territory/overview?${qs}`)

/** An order for an account, optionally linked to a deal and with a customer PO. Amounts in centavos. */
const order = async (opts: { account: string; deal?: string; po?: string | null; poNo?: string; total: number; status?: 'confirmed' | 'draft' | 'cancelled'; sample?: boolean }) => {
  counter += 1
  const status = opts.status ?? 'confirmed'
  const [o] = await q<{ id: string }>(
    `INSERT INTO sales_orders (account_id, request_id, request_hash, ordered_on, created_by, is_sample, deal_id) VALUES ($1, gen_random_uuid(), repeat('a', 64), '2031-01-05', $2, $3, $4) RETURNING id`,
    [opts.account, rep.userId, opts.sample ?? false, opts.deal ?? null],
  )
  await q(`INSERT INTO sales_order_lines (order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor, quota_category) VALUES ($1, 1, 'L', 1000, $2, $2, 'product_project')`, [o!.id, opts.total])
  if (opts.po !== null && opts.po !== undefined) await q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES ($1, $2, $3)`, [o!.id, opts.poNo ?? `PO-${counter}`, opts.po])
  if (status !== 'draft') {
    await q(`INSERT INTO operations_counters (kind, last_number) VALUES ('sales_order', $1) ON CONFLICT (kind) DO UPDATE SET last_number = EXCLUDED.last_number`, [30_000 + counter])
    await q(`UPDATE sales_orders SET status = 'confirmed', number = $2, version = version + 1 WHERE id = $1`, [o!.id, 30_000 + counter])
    if (status === 'cancelled') await q(`UPDATE sales_orders SET status = 'cancelled', version = version + 1 WHERE id = $1`, [o!.id])
  }
  return o!.id
}

/** A pursuit made through the API, then dated. `at` is the creation instant. */
const pursuit = async (key: string, p: Person, account: string, stage: string, at: string, extra: Record<string, unknown> = {}) => {
  const res = await p.as.post('/deals', { accountId: account, name: key, stageId: stages[stage]!.id, ...extra })
  expect(res.status, JSON.stringify(res.json)).toBe(201)
  deal[key] = res.json.deal.id
  await q('UPDATE deals SET created_at = $2 WHERE id = $1', [deal[key], at])
  return res.json.deal.id as string
}
const line = (dealId: string, no: number, discipline: string | null, estimate: number) =>
  q(`INSERT INTO pursuit_lines (deal_id, line_no, description, discipline, estimate_minor) VALUES ($1, $2, 'L', $3, $4)`, [dealId, no, discipline, estimate])

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  rep = await person(h, ['sales_rep'])
  rep2 = await person(h, ['sales_rep'])
  hr = await person(h, ['hr'])
  const found = (await rep.as.get('/stages')).json.stages as { id: string; name: string }[]
  stages = Object.fromEntries(found.map((s) => [s.name, s]))
  const regions = (await rep.as.get('/regions')).json.territories.flatMap((t: { regions: { id: string; code: string }[] }) => t.regions)
  regionBy = Object.fromEntries(regions.map((r: { id: string; code: string }) => [r.code, r.id]))

  const mk = async (p: Person, name: string, region: string | null, flags: Record<string, unknown> = {}) => {
    const a = (await p.as.post('/accounts', { name, isCustomer: true, isSupplier: false, ...flags })).json.account
    if (region) {
      const set = await p.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: regionBy[region] })
      expect(set.status).toBe(200)
    }
    // Read it back: setting the region changed its version.
    return (await p.as.get(`/accounts/${a.id}`)).json.account as { id: string; version: number }
  }
  acct.A1 = await mk(rep, 'Alder Works', 'VII') // TL2
  acct.A2 = await mk(rep, 'Aspen Foods', 'VI') // TL2
  acct.Quiet = await mk(rep, 'Quiet Co', 'VII') // TL2, nothing going on
  acct.B = await mk(rep2, 'Birch Supply', 'III') // TL1
  const sup = await mk(rep, 'Cobalt Parts', 'VII', { isCustomer: false, isSupplier: true }) // a supplier, not a customer
  const arch = await mk(rep, 'Retired Ltd', 'VI')
  expect((await rep.as.post(`/accounts/${arch.id}/archive`, { version: arch.version })).status).toBe(200)
  const smp = await mk(rep, 'Sample Inc', 'VI')
  await q('UPDATE accounts SET is_sample = true WHERE id = $1', [smp.id])
  expect(sup.id).toBeTruthy()

  // Pursuits created in Q1 2031. 2030-12-31T20:00Z is 04:00 on 1 January in Manila, so it is in 2031.
  const Q1 = '2031-02-01T04:00:00Z'
  await pursuit('P1', rep, acct.A1!.id, 'Qualify', Q1, { amountMinor: 1_000_000 })
  await line(deal.P1!, 1, 'automation', 600_000)
  await line(deal.P1!, 2, 'electrical', 300_000)
  await pursuit('P2', rep, acct.A1!.id, 'Proposal', '2030-12-31T20:00:00Z') // no amount, first day of 2031 in Manila
  await pursuit('P3', rep, acct.A2!.id, 'Negotiation', Q1, { amountMinor: 400_000 })
  await line(deal.P3!, 1, null, 100_000)
  await pursuit('PL', rep, acct.A2!.id, 'Lost', Q1, { amountMinor: 200_000, lostReason: 'Price' })
  // Got a PO: a confirmed order with a customer PO number and date, 10 days after the pursuit was made.
  await pursuit('PW1', rep, acct.A1!.id, 'Negotiation', Q1, { amountMinor: 500_000 })
  await order({ account: acct.A1!.id, deal: deal.PW1!, po: '2031-02-11', total: 500_000 })
  // Got a PO on a draft order: the same rule as moving to the PO stage, 20 days after.
  await pursuit('PW2', rep, acct.A2!.id, 'Negotiation', Q1)
  await order({ account: acct.A2!.id, deal: deal.PW2!, po: '2031-02-21', total: 1, status: 'draft' })
  // Not a PO: the order is cancelled, or has no PO date.
  await pursuit('PX', rep, acct.A2!.id, 'Proposal', Q1, { amountMinor: 100_000 })
  await order({ account: acct.A2!.id, deal: deal.PX!, po: '2031-02-12', total: 1, status: 'cancelled' })
  await pursuit('PY', rep, acct.A1!.id, 'Proposal', Q1)
  await order({ account: acct.A1!.id, deal: deal.PY!, po: null, total: 1, status: 'draft' })
  // Left out of every figure.
  await pursuit('SAMPLE', rep, acct.A1!.id, 'Qualify', Q1, { amountMinor: 9_000_000 })
  await q('UPDATE deals SET is_sample = true WHERE id = $1', [deal.SAMPLE])
  const arch2 = await pursuit('ARCH', rep, acct.A1!.id, 'Qualify', Q1, { amountMinor: 8_000_000 })
  await rep.as.post(`/deals/${arch2}/archive`, { version: 1 })
  // Created in other periods.
  await pursuit('OLD', rep, acct.A1!.id, 'Qualify', '2030-12-31T10:00:00Z') // 18:00 on 31 December in Manila: 2030
  await pursuit('Q2', rep, acct.A1!.id, 'Qualify', '2031-04-01T04:00:00Z')
  await pursuit('GAMMA', rep2, acct.B!.id, 'Qualify', Q1, { amountMinor: 70_000 }) // TL1

  // Booked sales, by customer PO date.
  await order({ account: acct.A1!.id, po: '2031-02-10', total: 1_000_000 }) // VII
  await order({ account: acct.A2!.id, po: '2031-03-31', total: 150_000 }) // VI, last day of Q1
  await order({ account: acct.A2!.id, po: '2031-04-01', total: 60_000 }) // VI, first day of Q2
  await order({ account: acct.A1!.id, po: '2031-02-12', total: 999_999, sample: true })
  await order({ account: acct.B!.id, po: '2031-02-15', total: 77_000 }) // TL1
})
afterAll(() => h.close())

const tl2 = (qs = 'territory=TL2&year=2031&period=Q1') => profile(director, qs)

describe('locations of a territory', () => {
  it('lists every region of the territory, with customers, open pursuits and booked sales', async () => {
    const res = await tl2()
    expect(res.status).toBe(200)
    expect(res.json.territory).toMatchObject({ id: 'TL2', name: 'Visayas' })
    const byCode = Object.fromEntries(res.json.regions.map((r: { code: string }) => [r.code, r]))
    expect(Object.keys(byCode)).toEqual(['VI', 'VII', 'VIII'])
    // Customers are open customer accounts: not the supplier, the archived or the sample account.
    expect(byCode.VII).toMatchObject({ name: 'Central Visayas', provisional: true, customers: 2 })
    expect(byCode.VI.customers).toBe(1)
    // A region with no customer yet is still listed, with zeros.
    expect(byCode.VIII).toMatchObject({ customers: 0, openPursuits: 0, pipelineMinor: 0, bookedMinor: 0, bookedOrders: 0 })
  })

  it('counts open pursuits at their estimates, without summing a missing one, and leaves out the booked, sample and archived', async () => {
    const r = Object.fromEntries((await tl2()).json.regions.map((x: { code: string }) => [x.code, x])) as Record<string, any>
    // VII: P1 (1,000,000), P2 (no estimate), PY (no estimate), the old and Q2 pursuits (no estimate). PW1 has a confirmed order: it is booked, not pipeline.
    expect(r.VII.openPursuits).toBe(5)
    expect(r.VII.pipelineMinor).toBe(1_000_000)
    expect(r.VII.pipelineWithAmount).toBe(1)
    // VI: P3 (400,000), PW2 (draft order only), PX (cancelled order, 100,000). The lost pursuit is not open.
    expect(r.VI.openPursuits).toBe(3)
    expect(r.VI.pipelineMinor).toBe(500_000)
    expect(r.VI.pipelineWithAmount).toBe(2)
  })

  it('books confirmed orders by the quarter of the customer PO date, in the region of the customer', async () => {
    const r = Object.fromEntries((await tl2()).json.regions.map((x: { code: string }) => [x.code, x])) as Record<string, any>
    expect(r.VII).toMatchObject({ bookedMinor: 1_500_000, bookedOrders: 2 })
    expect(r.VI).toMatchObject({ bookedMinor: 150_000, bookedOrders: 1 })
    const fy = Object.fromEntries((await tl2('territory=TL2&year=2031&period=FY')).json.regions.map((x: { code: string }) => [x.code, x])) as Record<string, any>
    expect(fy.VI.bookedMinor).toBe(210_000)
  })

  it('adds up to the same booked and pipeline figures as the territory overview', async () => {
    for (const period of ['Q1', 'Q2', 'FY']) {
      const p = (await tl2(`territory=TL2&year=2031&period=${period}`)).json
      const o = (await overview(director, `year=2031&period=${period}`)).json.territories.find((t: { id: string }) => t.id === 'TL2')
      expect(p.regions.reduce((s: number, r: { bookedMinor: number }) => s + r.bookedMinor, 0)).toBe(o.booked.totalMinor)
      expect(p.regions.reduce((s: number, r: { bookedOrders: number }) => s + r.bookedOrders, 0)).toBe(o.booked.orders)
      expect(p.regions.reduce((s: number, r: { pipelineMinor: number }) => s + r.pipelineMinor, 0)).toBe(o.pipeline.totalMinor)
      expect(p.regions.reduce((s: number, r: { openPursuits: number }) => s + r.openPursuits, 0)).toBe(o.pipeline.pursuits)
    }
  })
})

describe('customer profile', () => {
  it('counts open customers, and how many have an open pursuit, booked sales, or neither', async () => {
    const c = (await tl2()).json.customers
    expect(c.total).toBe(3) // Alder Works, Aspen Foods, Quiet Co
    expect(c.withOpenPursuit).toBe(2)
    expect(c.withBookedSales).toBe(2)
    expect(c.quiet).toBe(1)
  })

  it('lists the largest customers by booked sales, then pipeline, and not one with nothing to show', async () => {
    const top = (await tl2()).json.customers.top
    expect(top.map((x: { name: string }) => x.name)).toEqual(['Alder Works', 'Aspen Foods'])
    expect(top[0]).toMatchObject({ regionCode: 'VII', bookedMinor: 1_500_000, pipelineMinor: 1_000_000, openPursuits: 5 })
    expect(top[1]).toMatchObject({ regionCode: 'VI', bookedMinor: 150_000, pipelineMinor: 500_000, openPursuits: 3 })
    expect(top[0].id).toBe(acct.A1!.id)
  })

  it('shows the open pipeline by discipline from line items, an unrated line as unclassified, largest first', async () => {
    const d = (await tl2()).json.customers.disciplines
    expect(d).toEqual([
      { discipline: 'automation', pursuits: 1, estimateMinor: 600_000 },
      { discipline: 'electrical', pursuits: 1, estimateMinor: 300_000 },
      { discipline: 'unclassified', pursuits: 1, estimateMinor: 100_000 },
    ])
  })
})

describe('sales activity: pursuit to PO', () => {
  it('counts the pursuits created in the quarter and how many got a customer PO, lost, or are still going', async () => {
    const c = (await tl2()).json.conversion
    // Created in Q1 2031 in TL2: P1, P2 (1 Jan in Manila), P3, PL, PW1, PW2, PX, PY. Not the sample, archived, 2030 or Q2 ones.
    expect(c.created).toBe(8)
    expect(c.withPo).toBe(2) // PW1 (confirmed) and PW2 (draft): a non-cancelled order with a customer PO number and date
    expect(c.lost).toBe(1)
    expect(c.inProgress).toBe(5)
    expect(c.withPo + c.lost + c.inProgress).toBe(c.created)
    expect(c.conversionPct).toBe(25)
  })

  it('works out the median days from creation to the customer PO, and the estimated values at their estimates', async () => {
    const c = (await tl2()).json.conversion
    expect(c.medianDaysToPo).toBe(15) // 10 days and 20 days
    expect(c.createdEstimateMinor).toBe(2_200_000) // P1, P3, PL, PW1, PX
    expect(c.createdWithAmount).toBe(5)
    expect(c.poEstimateMinor).toBe(500_000)
    expect(c.poWithAmount).toBe(1)
  })

  it('puts a pursuit in the year and quarter of its creation date in the company time zone, and a full year adds the quarters', async () => {
    // P2 was created at 20:00 UTC on 31 December 2030: already 1 January 2031 in Manila.
    expect((await tl2('territory=TL2&year=2031&period=FY')).json.conversion.created).toBe(9) // the Q2 pursuit too
    expect((await tl2('territory=TL2&year=2031&period=Q2')).json.conversion.created).toBe(1)
    expect((await tl2('territory=TL2&year=2030&period=FY')).json.conversion.created).toBe(1) // OLD, 18:00 on 31 December in Manila
  })

  it('says there is no rate, not zero, when nothing was created, and no median when nothing got a PO', async () => {
    const c = (await tl2('territory=TL2&year=2040&period=FY')).json.conversion
    expect(c).toMatchObject({ created: 0, withPo: 0, lost: 0, inProgress: 0, conversionPct: null, medianDaysToPo: null })
    const q2 = (await tl2('territory=TL2&year=2031&period=Q2')).json.conversion
    expect(q2).toMatchObject({ created: 1, withPo: 0, conversionPct: 0, medianDaysToPo: null })
  })
})

describe('who sees a profile', () => {
  it('shows a narrower reader only the customers they may read, but every region of the territory', async () => {
    const res = await profile(rep, 'territory=TL2&year=2031&period=Q1')
    expect(res.status).toBe(200)
    expect(res.json.scope).toBe('partial')
    expect(res.json.complete).toBe(false)
    expect(res.json.regions.map((r: { code: string }) => r.code)).toEqual(['VI', 'VII', 'VIII'])
    const other = await profile(rep2, 'territory=TL1&year=2031&period=Q1')
    expect(other.json.customers).toMatchObject({ total: 1 })
    expect(other.json.customers.top.map((x: { name: string }) => x.name)).toEqual(['Birch Supply'])
    expect(other.json.conversion.created).toBe(1)
  })

  it('refuses a territory the person has no account in, a role that reads no accounts, and bad queries', async () => {
    expect((await profile(rep2, 'territory=TL2&year=2031&period=Q1')).status).toBe(403)
    expect((await profile(hr, 'territory=TL2&year=2031&period=Q1')).status).toBe(403)
    expect((await profile(director, 'year=2031&period=Q1')).status).toBe(400)
    expect((await profile(director, 'territory=TL9&year=2031&period=Q1')).status).toBe(400)
    expect((await profile(director, 'territory=TL2&period=Q1')).status).toBe(400)
    expect((await profile(director, 'territory=TL2&year=2031&period=Q9')).status).toBe(400)
  })

  it('shows a company-wide reader every territory', async () => {
    for (const id of ['TL1', 'TL2', 'TL3']) expect((await profile(director, `territory=${id}&year=2031&period=FY`)).status).toBe(200)
    expect((await profile(director, 'territory=TL2&year=2031&period=FY')).json.scope).toBe('company')
  })
})
