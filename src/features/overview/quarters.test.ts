import { afterEach, describe, expect, it, vi } from 'vitest'
import { byQuarter, fetchOpenDeals, quarterOf, yearOf, type OpenDeal } from '@/features/overview/quarters'
import { fakeApi } from '@/test/fakeApi'

const stages = [
  { stageId: 's1', name: 'Qualified' },
  { stageId: 's2', name: 'Proposal' },
]
const deal = (stageId: string, amountMinor: number | null, expectedCloseOn: string | null): OpenDeal => ({ stageId, amountMinor, expectedCloseOn })

afterEach(() => vi.unstubAllGlobals())

describe('quarterOf and yearOf', () => {
  it('maps months to calendar quarters', () => {
    expect(['2026-01-01', '2026-03-31', '2026-04-01', '2026-06-30', '2026-07-15', '2026-09-30', '2026-10-01', '2026-12-31'].map(quarterOf)).toEqual([1, 1, 2, 2, 3, 3, 4, 4])
  })

  it('returns null for a missing or malformed date, so it can never land in a quarter', () => {
    expect([null, '', 'soon', '2026-13-01', '2026-00-10'].map(quarterOf)).toEqual([null, null, null, null, null])
    expect(yearOf(null)).toBeNull()
    expect(yearOf('2027-02-03')).toBe(2027)
  })
})

describe('byQuarter', () => {
  const deals = [
    deal('s1', 100_00, '2026-11-02'),
    deal('s1', null, '2026-12-30'),
    deal('s2', 250_00, '2026-10-05'),
    deal('s2', 999_00, '2027-01-04'),
    deal('s1', 50_00, '2026-02-01'),
    deal('s2', 70_00, null),
  ]

  it('sums the deals expected in that quarter of that year, per stage', () => {
    const v = byQuarter(deals, stages, 2026, 'q4')
    expect(v.rows).toEqual([
      { stageId: 's1', name: 'Qualified', deals: 2, totalMinor: 100_00, withAmount: 1 },
      { stageId: 's2', name: 'Proposal', deals: 1, totalMinor: 250_00, withAmount: 1 },
    ])
    expect(v.inQuarter).toBe(3)
  })

  it('counts a deal with no date apart, never inside a quarter, and counts other periods', () => {
    const v = byQuarter(deals, stages, 2026, 'q4')
    expect(v.noDate).toBe(1)
    expect(v.elsewhere).toBe(2)
    expect(v.inQuarter + v.noDate + v.elsewhere).toBe(deals.length)
  })

  it('does not mix the same quarter of another year', () => {
    expect(byQuarter(deals, stages, 2027, 'q4').inQuarter).toBe(0)
    expect(byQuarter(deals, stages, 2027, 'q1').inQuarter).toBe(1)
  })

  it('keeps every stage, with zeros, when nothing falls in the quarter', () => {
    const v = byQuarter(deals, stages, 2026, 'q2')
    expect(v.rows.map((r) => [r.deals, r.totalMinor])).toEqual([
      [0, 0],
      [0, 0],
    ])
  })

  it('ignores a deal in a stage the pipeline does not list instead of inventing a row', () => {
    const v = byQuarter([deal('gone', 5_00, '2026-11-01')], stages, 2026, 'q4')
    expect(v.rows).toHaveLength(2)
    expect(v.inQuarter).toBe(0)
  })
})

describe('fetchOpenDeals', () => {
  const row = (id: string, kind: 'open' | 'won') => ({ stage: { id, kind }, amountMinor: 1, expectedCloseOn: '2026-11-01' })

  it('reads open deals and drops any other kind a client might return', async () => {
    fakeApi({ 'GET /deals': () => ({ json: { deals: [row('s1', 'open'), row('s9', 'won')], total: 2 } }) })
    const r = await fetchOpenDeals()
    expect(r.deals.map((d) => d.stageId)).toEqual(['s1'])
    expect(r.truncated).toBe(false)
  })

  it('stops and says so when there are more deals than it will read', async () => {
    fakeApi({ 'GET /deals': () => ({ json: { deals: Array.from({ length: 500 }, (_, i) => row(`s${i}`, 'open')), total: 99_999 } }) })
    const r = await fetchOpenDeals()
    expect(r.truncated).toBe(true)
    expect(r.deals).toHaveLength(5000)
    expect(r.total).toBe(99_999)
  })
})
