// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Synthetic names, amounts and thresholds only.
/**
 *   director
 *   ├── manager ── rep
 *   └── rep2
 */
let h: Harness
let director: Person, manager: Person, rep: Person, rep2: Person, leadership: Person, admin: Person, hr: Person
let stages: Record<string, { id: string }>
let regionBy: Record<string, string>
const acct: Record<string, { id: string; version: number }> = {}
const deal: Record<string, { id: string; version: number }> = {}

const q = <T = any>(sql: string, params: unknown[] = []) => h.db.query<T>(sql, params).then((r) => r.rows)
const names = (res: { json: { pursuits: { name: string }[] } }) => res.json.pursuits.map((p) => p.name)
const sorted = (xs: string[]) => [...xs].sort()
const list = (p: Person, qs = '') => p.as.get(`/pursuits${qs ? `?${qs}` : ''}`)

const newAccount = async (p: Person, name: string, regionCode?: string) => {
  const a = (await p.as.post('/accounts', { name, isCustomer: true, isSupplier: false })).json.account
  if (!regionCode) return a as { id: string; version: number }
  const set = await p.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: regionBy[regionCode] })
  expect(set.status).toBe(200)
  return set.json.account as { id: string; version: number }
}
const newDeal = async (p: Person, accountId: string, name: string, stage: string, extra: Record<string, unknown> = {}) => {
  const res = await p.as.post('/deals', { accountId, name, stageId: stages[stage]!.id, ...extra })
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.deal as { id: string; version: number }
}
const setLines = (p: Person, dealId: string, lines: Record<string, unknown>[]) => p.as.put(`/pursuits/${dealId}/lines`, { lines })

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  leadership = await person(h, ['leadership'])
  admin = await person(h, ['admin'])
  hr = await person(h, ['hr'])
  const list = (await rep.as.get('/stages')).json.stages as { id: string; name: string }[]
  stages = Object.fromEntries(list.map((s) => [s.name, s]))
  const regions = (await rep.as.get('/regions')).json.territories.flatMap((t: { regions: { id: string; code: string }[] }) => t.regions)
  regionBy = Object.fromEntries(regions.map((r: { id: string; code: string }) => [r.code, r.id]))

  acct.A = await newAccount(rep, 'Alder Works', 'VII') // TL2
  acct.B = await newAccount(rep2, 'Birch Supply', 'III') // TL1
  acct.C = await newAccount(rep, 'Cedar Marine') // unassigned

  deal.Alpha = await newDeal(rep, acct.A!.id, 'Alpha', 'Qualify', { amountMinor: 1_000_000, winnability: 'high', expectedCloseOn: '2031-03-15' })
  deal.Beta = await newDeal(rep, acct.A!.id, 'Beta', 'Proposal', { winnability: null, expectedCloseOn: '2031-04-02' })
  deal.Gamma = await newDeal(rep2, acct.B!.id, 'Gamma', 'Qualify', { amountMinor: 500_000, winnability: 'low', expectedCloseOn: '2032-01-10' })
  deal.Delta = await newDeal(rep, acct.C!.id, 'Delta', 'Negotiation', { amountMinor: 250_000, winnability: 'medium' })

  expect((await setLines(rep, deal.Alpha!.id, [
    { description: 'Controls', discipline: 'automation', estimateMinor: 600_000, expectedMarginBp: 3000 },
    { description: 'Switchgear', discipline: 'electrical', estimateMinor: 400_000, expectedMarginBp: 500 },
  ])).status).toBe(200)
  expect((await setLines(rep2, deal.Gamma!.id, [{ description: 'Pump', discipline: 'mechanical', estimateMinor: 500_000, expectedMarginBp: null }])).status).toBe(200)
  expect((await setLines(rep, deal.Delta!.id, [{ description: 'Monitoring', discipline: 'asset_optimization', estimateMinor: 250_000, expectedMarginBp: 1500 }])).status).toBe(200)
})
afterAll(() => h.close())

describe('who sees which pursuits', () => {
  it('follows the account rules: own, team, all, and nothing for roles without account rights', async () => {
    expect(sorted(names(await list(rep)))).toEqual(['Alpha', 'Beta', 'Delta'])
    expect(sorted(names(await list(rep2)))).toEqual(['Gamma'])
    expect(sorted(names(await list(manager)))).toEqual(['Alpha', 'Beta', 'Delta'])
    expect(sorted(names(await list(director)))).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma'])
    expect(sorted(names(await list(leadership)))).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma'])
    for (const p of [admin, hr]) expect((await list(p)).status).toBe(403)
  })

  it('answers 404 for another person’s pursuit, for detail, lines and thread alike', async () => {
    expect((await rep.as.get(`/pursuits/${deal.Gamma!.id}`)).status).toBe(404)
    expect((await rep.as.get(`/pursuits/${deal.Gamma!.id}/thread`)).status).toBe(404)
    expect((await rep.as.post(`/pursuits/${deal.Gamma!.id}/thread`, { body: 'hi' })).status).toBe(404)
    expect((await setLines(rep2, deal.Alpha!.id, [{ description: 'Sneak' }])).status).toBe(404)
  })

  it('counts and totals only the person’s own scope, so a total never crosses it', async () => {
    const mine = (await list(rep)).json.stages as { name: string; pursuits: number; totalMinor: number }[]
    expect(mine.find((s) => s.name === 'Qualify')).toMatchObject({ pursuits: 1, totalMinor: 1_000_000 })
    const all = (await list(director)).json.stages as { name: string; pursuits: number; totalMinor: number }[]
    expect(all.find((s) => s.name === 'Qualify')).toMatchObject({ pursuits: 2, totalMinor: 1_500_000 })
  })
})

describe('territory and region', () => {
  it('filters by territory, with Unassigned as its own explicit choice', async () => {
    expect(sorted(names(await list(director, 'territory=TL2')))).toEqual(['Alpha', 'Beta'])
    expect(names(await list(director, 'territory=TL1'))).toEqual(['Gamma'])
    expect(names(await list(director, 'territory=unassigned'))).toEqual(['Delta'])
    expect(sorted(names(await list(director, 'territory=TL1&territory=unassigned')))).toEqual(['Delta', 'Gamma'])
    expect(names(await list(director, 'territory=TL3'))).toEqual([])
  })

  it('constrains region by territory: a region outside the chosen territory matches nothing', async () => {
    expect(sorted(names(await list(director, `region=${regionBy.VII}`)))).toEqual(['Alpha', 'Beta'])
    expect(names(await list(director, `territory=TL1&region=${regionBy.VII}`))).toEqual([])
    expect(names(await list(director, 'region=unassigned'))).toEqual(['Delta'])
  })

  it('shows each pursuit’s region and territory, marked provisional, or null when unassigned', async () => {
    const rows = (await list(director)).json.pursuits as { name: string; region: { code: string } | null; territory: { id: string; provisional: boolean } | null }[]
    expect(rows.find((r) => r.name === 'Alpha')).toMatchObject({ region: { code: 'VII' }, territory: { id: 'TL2', provisional: true } })
    expect(rows.find((r) => r.name === 'Delta')).toMatchObject({ region: null, territory: null })
  })

  it('lists the territories and regions for any account reader, and only them', async () => {
    const res = await rep.as.get('/regions')
    expect(res.json.territories.map((t: { id: string }) => t.id)).toEqual(['TL1', 'TL2', 'TL3'])
    expect(res.json.territories.flatMap((t: { regions: unknown[] }) => t.regions)).toHaveLength(17)
    expect((await admin.as.get('/regions')).status).toBe(403)
  })
})

describe('setting an account’s region', () => {
  it('sets, versions and logs it for the owner, and clears it back to Unassigned', async () => {
    const a = await newAccount(rep, 'Elm Fabrication')
    const set = await rep.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: regionBy.XI })
    expect(set.status).toBe(200)
    expect(set.json.account.version).toBe(a.version + 1)
    expect(JSON.stringify(await auditFor(h, a.id))).toContain('account.region_set')
    const cleared = await rep.as.put(`/accounts/${a.id}/region`, { version: set.json.account.version, regionId: null })
    expect(cleared.status).toBe(200)
    expect((await q('SELECT region_id FROM accounts WHERE id = $1', [a.id]))[0]!.region_id).toBeNull()
  })

  it('refuses a stale version, an unknown region, another person’s account and a read-only role', async () => {
    const a = await newAccount(rep, 'Fir Controls')
    expect((await rep.as.put(`/accounts/${a.id}/region`, { version: a.version + 5, regionId: regionBy.XI })).status).toBe(409)
    expect((await rep.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: '11111111-1111-4111-8111-111111111111' })).status).toBe(400)
    expect((await rep2.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: regionBy.XI })).status).toBe(404)
    expect((await leadership.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: regionBy.XI })).status).toBe(403)
    expect((await rep.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: 'not-a-uuid' })).status).toBe(400)
  })
})

describe('combined filters, board totals and ordering', () => {
  it('counts and sums every stage under the same filters, and a stage filter narrows the rows but not the board', async () => {
    const res = await list(director, 'territory=TL2&stage=' + stages.Qualify!.id)
    expect(names(res)).toEqual(['Alpha'])
    const by = Object.fromEntries((res.json.stages as { name: string; pursuits: number; totalMinor: number; withAmount: number }[]).map((s) => [s.name, s]))
    expect(by.Qualify).toMatchObject({ pursuits: 1, totalMinor: 1_000_000, withAmount: 1 })
    // Beta has no estimate: it is counted, and its missing amount is not summed as zero.
    expect(by.Proposal).toMatchObject({ pursuits: 1, totalMinor: 0, withAmount: 0 })
    expect(by.Negotiation).toMatchObject({ pursuits: 0, totalMinor: 0, withAmount: 0 })
  })

  it('keeps rows, total and board counts in agreement for the same filters', async () => {
    const res = await list(director, 'winnability=high,medium,low,unclassified')
    expect(res.json.total).toBe(res.json.pursuits.length)
    expect(res.json.stages.reduce((n: number, s: { pursuits: number }) => n + s.pursuits, 0)).toBe(res.json.total)
  })

  it('filters by winnability independent of stage, with Unclassified for a missing one', async () => {
    expect(names(await list(director, 'winnability=high'))).toEqual(['Alpha'])
    expect(names(await list(director, 'winnability=unclassified'))).toEqual(['Beta'])
    expect(sorted(names(await list(director, 'winnability=low,medium')))).toEqual(['Delta', 'Gamma'])
  })

  it('searches deal and customer names', async () => {
    expect(names(await list(director, 'q=Alp'))).toEqual(['Alpha'])
    expect(sorted(names(await list(director, 'q=Birch')))).toEqual(['Gamma'])
  })

  it('orders by territory, then region, then customer, newest first, with Unassigned last by default', async () => {
    expect(names(await list(director))).toEqual(['Gamma', 'Beta', 'Alpha', 'Delta'])
  })

  it('sorts by amount with a missing estimate last, never as zero, and can drop the grouping', async () => {
    expect(names(await list(director, 'sort=amount&group=none'))).toEqual(['Alpha', 'Gamma', 'Delta', 'Beta'])
    expect(names(await list(director, 'sort=name&group=none'))).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma'])
  })

  it('pages the list while keeping the total', async () => {
    const page = await list(director, 'sort=name&group=none&limit=2&offset=2')
    expect(names(page)).toEqual(['Delta', 'Gamma'])
    expect(page.json.total).toBe(4)
  })

  it('refuses filter values it cannot read, and a month with no year', async () => {
    expect((await list(director, 'territory=TL9')).status).toBe(400)
    expect((await list(director, 'stage=nope')).status).toBe(400)
    expect((await list(director, 'discipline=plumbing')).status).toBe(400)
    expect((await list(director, 'month=3')).status).toBe(400)
    expect((await list(director, 'year=1900')).status).toBe(400)
  })

  it('leaves out archived pursuits and the pursuits of archived accounts', async () => {
    const gone = await newDeal(rep, acct.A!.id, 'Gone', 'Qualify')
    expect(names(await list(rep, 'q=Gone'))).toEqual(['Gone'])
    expect((await rep.as.post(`/deals/${gone.id}/archive`, { version: gone.version })).status).toBe(200)
    expect(names(await list(rep, 'q=Gone'))).toEqual([])
  })
})

describe('year and month on three date bases', () => {
  it('uses the creation date by default and says which basis is active', async () => {
    const year = new Date().getFullYear()
    const res = await list(director, `year=${year}`)
    expect(res.json.dateBasis).toBe('created')
    expect(res.json.total).toBeGreaterThanOrEqual(4)
    const row = res.json.pursuits.find((p: { name: string }) => p.name === 'Alpha')
    expect(row.dateOn).toBe(row.createdOn)
    expect(names(await list(director, `year=${year - 5}`))).toEqual([])
  })

  it('filters by expected close, and a pursuit with no close date is in no year or month', async () => {
    expect(sorted(names(await list(director, 'basis=expected_close&year=2031')))).toEqual(['Alpha', 'Beta'])
    expect(names(await list(director, 'basis=expected_close&year=2031&month=3'))).toEqual(['Alpha'])
    expect(names(await list(director, 'basis=expected_close&year=2031&month=5'))).toEqual([])
    expect(names(await list(director, 'basis=expected_close&year=2032'))).toEqual(['Gamma'])
    const all = await list(director, 'basis=expected_close&year=2031')
    expect(all.json.dateBasis).toBe('expected_close')
    expect(names(all)).not.toContain('Delta')
  })

  it('filters by customer PO date from the pursuit’s sales orders, ignoring cancelled ones', async () => {
    let n = 0
    const order = async (dealId: string, poDate: string, cancel = false) => {
      n += 1
      const [o] = await q<{ id: string }>(
        `INSERT INTO sales_orders (account_id, deal_id, request_id, request_hash, ordered_on, created_by) VALUES ($1, $2, gen_random_uuid(), repeat('a', 64), '2031-01-05', $3) RETURNING id`,
        [acct.A!.id, dealId, rep.userId],
      )
      await q(`INSERT INTO sales_order_lines (order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, 1, 'L', 1000, 50000, 50000)`, [o!.id])
      await q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES ($1, $2, $3)`, [o!.id, `PO-${n}`, poDate])
      await q(`INSERT INTO operations_counters (kind, last_number) VALUES ('sales_order', $1) ON CONFLICT (kind) DO UPDATE SET last_number = EXCLUDED.last_number`, [9000 + n])
      await q(`UPDATE sales_orders SET status = 'confirmed', number = $2, version = version + 1 WHERE id = $1`, [o!.id, 9000 + n])
      if (cancel) await q(`UPDATE sales_orders SET status = 'cancelled', version = version + 1 WHERE id = $1`, [o!.id])
    }
    await order(deal.Alpha!.id, '2031-07-20')
    await order(deal.Beta!.id, '2031-09-02', true)
    expect(names(await list(director, 'basis=customer_po&year=2031&month=7'))).toEqual(['Alpha'])
    expect(names(await list(director, 'basis=customer_po&year=2031&month=9'))).toEqual([])
    const res = await list(director, 'basis=customer_po&year=2031')
    expect(res.json.dateBasis).toBe('customer_po')
    expect(res.json.pursuits[0].dateOn).toBe('2031-07-20')
  })
})

describe('line-item filters without any configured rule', () => {
  it('shows each matching pursuit once, however many of its lines match, and several disciplines on one pursuit', async () => {
    const both = await list(director, 'discipline=automation,electrical')
    expect(names(both)).toEqual(['Alpha'])
    expect(both.json.total).toBe(1)
    const row = both.json.pursuits[0]
    expect(row.disciplines.sort()).toEqual(['automation', 'electrical'])
    expect(row.lineCount).toBe(2)
    expect(names(await list(director, 'discipline=mechanical'))).toEqual(['Gamma'])
  })

  it('treats a pursuit with no lines as unclassified, and a missing discipline as Unclassified, not a default', async () => {
    expect(names(await list(director, 'discipline=unclassified'))).toEqual(['Beta'])
  })

  it('leaves every profitability unclassified until a rule is configured, never calling a line low', async () => {
    expect(names(await list(director, 'profitability=high'))).toEqual([])
    expect(names(await list(director, 'profitability=low'))).toEqual([])
    expect(sorted(names(await list(director, 'profitability=unclassified')))).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma'])
    const alpha = (await list(director, 'q=Alpha')).json.pursuits[0]
    expect(alpha.profitability).toEqual(['unclassified'])
    expect(alpha.customerTier).toBe('unclassified')
  })
})

describe('line-item filters with configured rules', () => {
  beforeAll(async () => {
    await q(`INSERT INTO classification_config (key, value) VALUES ('profitability', '{"highMinBp": 2000, "mediumMinBp": 1000}'), ('customer_tier', '{"basis": "pursuit_amount", "highMinMinor": 800000, "mediumMinMinor": 300000}')`)
  })

  it('rates each line by its own expected margin and finds the pursuit once', async () => {
    expect(names(await list(director, 'profitability=high'))).toEqual(['Alpha'])
    expect(names(await list(director, 'profitability=low'))).toEqual(['Alpha'])
    expect(names(await list(director, 'profitability=medium'))).toEqual(['Delta'])
    const alpha = (await list(director, 'q=Alpha')).json.pursuits[0]
    expect([...alpha.profitability].sort()).toEqual(['high', 'low'])
    // Gamma has a line with no margin: unclassified, not low.
    expect(names(await list(director, 'profitability=unclassified'))).toContain('Gamma')
    expect(names(await list(director, 'profitability=low'))).not.toContain('Gamma')
  })

  it('tests line filters together on the same line, not across different lines', async () => {
    expect(names(await list(director, 'discipline=automation&profitability=high'))).toEqual(['Alpha'])
    // Alpha's automation line is high and its electrical line is low, so these do not cross.
    expect(names(await list(director, 'discipline=automation&profitability=low'))).toEqual([])
    expect(names(await list(director, 'discipline=electrical&profitability=low'))).toEqual(['Alpha'])
    expect(names(await list(director, 'discipline=electrical&profitability=high'))).toEqual([])
  })

  it('rates the customer amount tier from the pursuit amount, with a missing amount unclassified', async () => {
    expect(names(await list(director, 'tier=high'))).toEqual(['Alpha'])
    expect(names(await list(director, 'tier=medium'))).toEqual(['Gamma'])
    expect(names(await list(director, 'tier=low'))).toEqual(['Delta'])
    expect(names(await list(director, 'tier=unclassified'))).toEqual(['Beta'])
  })
})

describe('line items', () => {
  it('replaces the lines, numbers them, and logs how many without their content', async () => {
    const d = await newDeal(rep, acct.C!.id, 'Lined', 'Qualify')
    const two = await setLines(rep, d.id, [
      { description: 'First secret line', discipline: 'electrical', estimateMinor: 100 },
      { description: 'Second', discipline: null },
    ])
    expect(two.json.lines.map((l: { lineNo: number; discipline: string | null }) => [l.lineNo, l.discipline])).toEqual([[1, 'electrical'], [2, null]])
    const one = await setLines(rep, d.id, [{ description: 'Only' }])
    expect(one.json.lines).toHaveLength(1)
    const log = JSON.stringify(await auditFor(h, d.id))
    expect(log).toContain('deal.lines_changed')
    expect(log).not.toContain('First secret line')
  })

  it('refuses unknown items, impossible margins, too many lines, and anyone who cannot edit the account', async () => {
    const d = await newDeal(rep, acct.C!.id, 'Strict lines', 'Qualify')
    expect((await setLines(rep, d.id, [{ description: 'x', itemId: '11111111-1111-4111-8111-111111111111' }])).status).toBe(400)
    expect((await setLines(rep, d.id, [{ description: 'x', expectedMarginBp: 10_001 }])).status).toBe(400)
    expect((await setLines(rep, d.id, [{ description: 'x', discipline: 'plumbing' }])).status).toBe(400)
    expect((await setLines(rep, d.id, Array.from({ length: 51 }, () => ({ description: 'x' })))).status).toBe(400)
    expect((await setLines(rep, d.id, [{ description: '' }])).status).toBe(400)
    expect((await setLines(leadership, d.id, [{ description: 'x' }])).status).toBe(403)
    expect((await setLines(director, d.id, [{ description: 'x' }])).status).toBe(403)
  })

  it('shows lines, region, tier and linked documents on the detail, only to people who may read the pursuit', async () => {
    const res = await director.as.get(`/pursuits/${deal.Alpha!.id}`)
    expect(res.status).toBe(200)
    expect(res.json.lines).toHaveLength(2)
    expect(res.json.region).toMatchObject({ code: 'VII' })
    expect(res.json.territory).toMatchObject({ id: 'TL2' })
    expect(res.json.customerTier).toBe('high')
    expect(Array.isArray(res.json.quotes)).toBe(true)
    expect(res.json.orders.some((o: { customerPoNo: string | null }) => o.customerPoNo)).toBe(true)
  })
})

describe('the pursuit thread', () => {
  it('logs a stage change with who, when and the previous and new stage, in the same thread as the posts', async () => {
    const d = await newDeal(rep, acct.C!.id, 'Threaded', 'Qualify')
    const moved = await rep.as.patch(`/deals/${d.id}`, { version: d.version, stageId: stages.Proposal!.id })
    expect(moved.status).toBe(200)
    const post = await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'Sent the budgetary quote.' })
    expect(post.status).toBe(201)
    expect(post.json.entry).toMatchObject({ kind: 'post', body: 'Sent the budgetary quote.' })
    const thread = (await rep.as.get(`/pursuits/${d.id}/thread`)).json.thread
    expect(thread.map((e: { kind: string }) => e.kind)).toEqual(['stage_change', 'post'])
    expect(thread[0]).toMatchObject({ fromStage: { name: 'Qualify' }, toStage: { name: 'Proposal' }, body: null })
    expect(thread[0].actor.id).toBe(rep.userId)
    expect(typeof thread[0].createdAt).toBe('string')
  })

  it('keeps the conversation attached across later stage moves, in order', async () => {
    const d = await newDeal(rep, acct.C!.id, 'Keeps talking', 'Qualify')
    await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'First note' })
    const m1 = await rep.as.patch(`/deals/${d.id}`, { version: d.version, stageId: stages.Proposal!.id })
    await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'Second note' })
    await rep.as.patch(`/deals/${d.id}`, { version: m1.json.deal.version, stageId: stages.Negotiation!.id })
    const kinds = (await rep.as.get(`/pursuits/${d.id}/thread`)).json.thread.map((e: { kind: string; body: string | null; toStage: { name: string } | null }) => e.body ?? e.toStage?.name)
    expect(kinds).toEqual(['First note', 'Proposal', 'Second note', 'Negotiation'])
  })

  it('lets those who may edit the account post, and others read but not post', async () => {
    const d = await newDeal(rep, acct.C!.id, 'Shared', 'Qualify')
    const byManager = await manager.as.post(`/pursuits/${d.id}/thread`, { body: 'Manager here.' })
    expect(byManager.status).toBe(201)
    expect(byManager.json.entry.actor.id).toBe(manager.userId)
    // Leadership and the director read every account but do not edit sales records.
    for (const p of [leadership, director]) {
      expect((await p.as.get(`/pursuits/${d.id}/thread`)).status).toBe(200)
      expect((await p.as.post(`/pursuits/${d.id}/thread`, { body: 'Read only.' })).status).toBe(403)
    }
    expect((await rep2.as.get(`/pursuits/${d.id}/thread`)).status).toBe(404)
  })

  it('cannot be written as a stage change by a client, and refuses blank or oversize posts', async () => {
    const d = await newDeal(rep, acct.C!.id, 'Forgery', 'Qualify')
    const forged = await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'x', kind: 'stage_change', fromStageId: stages.Qualify!.id, toStageId: stages.Won!.id })
    expect(forged.status).toBe(400)
    expect((await rep.as.post(`/pursuits/${d.id}/thread`, { body: '   ' })).status).toBe(400)
    expect((await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'a'.repeat(4001) })).status).toBe(400)
    expect((await rep.as.get(`/pursuits/${d.id}/thread`)).json.thread).toEqual([])
  })

  it('logs a post in the audit log without copying its text', async () => {
    const d = await newDeal(rep, acct.C!.id, 'Audited', 'Qualify')
    await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'A private remark about the customer.' })
    const log = JSON.stringify(await auditFor(h, d.id))
    expect(log).toContain('deal.thread_posted')
    expect(log).not.toContain('private remark')
  })
})
