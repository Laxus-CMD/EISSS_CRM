// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Regression tests for the review of the pursuit tracker. Synthetic data and thresholds only.
let h: Harness
let director: Person, rep: Person, admin: Person
let stages: Record<string, { id: string }>
let account: { id: string; version: number }

const q = <T = any>(sql: string, params: unknown[] = []) => h.db.query<T>(sql, params).then((r) => r.rows)
const names = (res: { json: { pursuits: { name: string }[] } }) => res.json.pursuits.map((p) => p.name)
const sorted = (xs: string[]) => [...xs].sort()
const list = (p: Person, qs = '') => p.as.get(`/pursuits${qs ? `?${qs}` : ''}`)
const newDeal = async (name: string, extra: Record<string, unknown> = {}) => {
  const res = await rep.as.post('/deals', { accountId: account.id, name, stageId: stages.Qualify!.id, ...extra })
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.deal as { id: string; version: number }
}
const setLines = (dealId: string, lines: Record<string, unknown>[]) => rep.as.put(`/pursuits/${dealId}/lines`, { lines })

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  rep = await person(h, ['sales_rep'])
  admin = await person(h, ['admin'])
  const found = (await rep.as.get('/stages')).json.stages as { id: string; name: string }[]
  stages = Object.fromEntries(found.map((s) => [s.name, s]))
  account = (await rep.as.post('/accounts', { name: 'Review Co', isCustomer: true, isSupplier: false })).json.account
  await q(`INSERT INTO classification_config (key, value) VALUES ('profitability', '{"highMinBp": 2000, "mediumMinBp": 1000}'), ('customer_tier', '{"basis": "pursuit_amount", "highMinMinor": 800000, "mediumMinMinor": 300000}')`)
})
afterAll(() => h.close())

describe('discipline display', () => {
  it('does not call a pursuit unclassified when all its lines share one discipline', async () => {
    const d = await newDeal('Twin lines')
    await setLines(d.id, [
      { description: 'One', discipline: 'electrical' },
      { description: 'Two', discipline: 'electrical' },
    ])
    expect((await list(rep, 'q=Twin')).json.pursuits[0].disciplines).toEqual(['electrical'])
    expect(names(await list(rep, 'discipline=unclassified&q=Twin'))).toEqual([])
  })

  it('does call it unclassified, in the display and the filter, when one line has no discipline', async () => {
    const d = await newDeal('Mixed lines')
    await setLines(d.id, [{ description: 'One', discipline: 'electrical' }, { description: 'Two' }])
    expect([...(await list(rep, 'q=Mixed')).json.pursuits[0].disciplines].sort()).toEqual(['electrical', 'unclassified'])
    expect(names(await list(rep, 'discipline=unclassified&q=Mixed'))).toEqual(['Mixed lines'])
  })
})

describe('thresholds at their boundaries and in bad configuration', () => {
  it('applies the thresholds exactly at their boundaries in the SQL', async () => {
    for (const bp of [2000, 1999, 1000, 999]) {
      const d = await newDeal(`Margin ${bp}`)
      await setLines(d.id, [{ description: 'L', expectedMarginBp: bp }])
    }
    for (const amount of [800_000, 799_999, 300_000, 299_999]) await newDeal(`Tier ${amount}`, { amountMinor: amount })
    expect(names(await list(rep, 'profitability=high&q=Margin'))).toEqual(['Margin 2000'])
    expect(sorted(names(await list(rep, 'profitability=medium&q=Margin')))).toEqual(['Margin 1000', 'Margin 1999'])
    expect(names(await list(rep, 'profitability=low&q=Margin'))).toEqual(['Margin 999'])
    expect(names(await list(rep, 'tier=high&q=Tier'))).toEqual(['Tier 800000'])
    expect(sorted(names(await list(rep, 'tier=medium&q=Tier')))).toEqual(['Tier 300000', 'Tier 799999'])
    expect(names(await list(rep, 'tier=low&q=Tier'))).toEqual(['Tier 299999'])
  })

  it('treats a fractional threshold in the configuration as no rule, and keeps answering', async () => {
    const [saved] = await q('SELECT value FROM classification_config WHERE key = $1', ['profitability'])
    await q(`UPDATE classification_config SET value = '{"highMinBp": 2000.5, "mediumMinBp": 1000}' WHERE key = 'profitability'`)
    try {
      const res = await list(rep, 'q=Margin')
      expect(res.status).toBe(200)
      expect(res.json.pursuits.every((p: { profitability: string[] }) => p.profitability.every((x) => x === 'unclassified'))).toBe(true)
    } finally {
      await q('UPDATE classification_config SET value = $1 WHERE key = $2', [saved!.value, 'profitability'])
    }
  })
})

describe('indexes', () => {
  it('indexes what the tracker reads for every row: lines, follow-ups, orders and quotes by deal', async () => {
    const found = (await q<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE indexname IN ('pursuit_lines_deal_idx', 'activities_deal_id_idx', 'sales_orders_deal_idx', 'quotes_deal_idx')`)).map((r) => r.indexname)
    expect(sorted(found)).toEqual(['activities_deal_id_idx', 'pursuit_lines_deal_idx', 'quotes_deal_idx', 'sales_orders_deal_idx'])
  })
})

describe('dates', () => {
  it('puts a late-evening UTC creation time on the next calendar day in Manila, and a time just before midnight on the same day', async () => {
    const late = await newDeal('Late night')
    const early = await newDeal('Just in time')
    await q(`UPDATE deals SET created_at = '2031-05-31T17:00:00Z' WHERE id = $1`, [late.id]) // 01:00 on 1 June in Manila
    await q(`UPDATE deals SET created_at = '2031-05-31T15:59:00Z' WHERE id = $1`, [early.id]) // 23:59 on 31 May in Manila
    expect(names(await list(rep, 'year=2031&month=6&q=Late night'))).toEqual(['Late night'])
    expect(names(await list(rep, 'year=2031&month=5&q=Late night'))).toEqual([])
    expect(names(await list(rep, 'year=2031&month=5&q=Just in time'))).toEqual(['Just in time'])
    expect((await list(rep, 'year=2031&month=6&q=Late night')).json.pursuits[0].createdOn).toBe('2031-06-01')
  })
})

describe('writes', () => {
  it('refuses to change the lines or thread of an archived pursuit', async () => {
    const d = await newDeal('Archived soon')
    await rep.as.post(`/deals/${d.id}/archive`, { version: d.version })
    expect((await setLines(d.id, [{ description: 'x' }])).status).toBe(400)
    expect((await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'x' })).status).toBe(400)
  })

  it('accepts a line that names a real item, and refuses an archived one', async () => {
    const [item] = await q<{ id: string }>(`INSERT INTO items (sku, name, kind) VALUES ('PUR-1', 'Test item', 'goods') RETURNING id`)
    const d = await newDeal('With item')
    const ok = await setLines(d.id, [{ description: 'Uses the item', itemId: item!.id }])
    expect(ok.status).toBe(200)
    expect(ok.json.lines[0].itemId).toBe(item!.id)
    await q('UPDATE items SET archived_at = now(), archived_by = $2 WHERE id = $1', [item!.id, admin.userId])
    expect((await setLines(d.id, [{ description: 'Uses the item', itemId: item!.id }])).status).toBe(400)
  })

  it('sets and clears winnability through the deal, and logs the change', async () => {
    const d = await newDeal('Winnable edit')
    const set = await rep.as.patch(`/deals/${d.id}`, { version: d.version, winnability: 'low' })
    expect(set.json.deal.winnability).toBe('low')
    expect((await list(rep, 'q=Winnable edit')).json.pursuits[0].winnability).toBe('low')
    const cleared = await rep.as.patch(`/deals/${d.id}`, { version: set.json.deal.version, winnability: null })
    expect(cleared.json.deal.winnability).toBeNull()
    expect((await list(rep, 'q=Winnable edit')).json.pursuits[0].winnability).toBe('unclassified')
    expect((await rep.as.patch(`/deals/${d.id}`, { version: cleared.json.deal.version, winnability: 'certain' })).status).toBe(400)
    expect(JSON.stringify(await auditFor(h, d.id))).toContain('winnability')
  })
})

describe('the thread and the board', () => {
  it('keeps the newest entries of a very long thread, and returns the post just written', async () => {
    const d = await newDeal('Long thread')
    await q(`INSERT INTO pursuit_thread (deal_id, kind, body, actor_id) SELECT $1, 'post', 'old ' || g, $2 FROM generate_series(1, 502) g`, [d.id, rep.userId])
    const post = await rep.as.post(`/pursuits/${d.id}/thread`, { body: 'The newest post' })
    expect(post.status).toBe(201)
    expect(post.json.entry).toMatchObject({ kind: 'post', body: 'The newest post' })
    const thread = (await rep.as.get(`/pursuits/${d.id}/thread`)).json.thread
    expect(thread).toHaveLength(500)
    expect(thread[thread.length - 1].body).toBe('The newest post')
  })

  it('keeps the rows, the total and the board in agreement under a real filter', async () => {
    const res = await list(director, 'year=2031')
    expect(res.json.total).toBe(res.json.pursuits.length)
    expect(res.json.stages.reduce((n: number, s: { pursuits: number }) => n + s.pursuits, 0)).toBe(res.json.total)
    expect(res.json.total).toBeGreaterThan(0)
  })
})
