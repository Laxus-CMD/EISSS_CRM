import { describe, expect, it } from 'vitest'
import { DEFAULT_FILTERS, type PursuitFilters } from '@/features/pursuits/filters'
import { queryPursuits, type DemoPursuit } from './pursuitQuery'

// Invented fixtures: the demo's stand-in for the server's filters must follow the same rules.
const RULES = { profitability: { highMinBp: 2000, mediumMinBp: 1000 }, tier: { basis: 'pursuit_amount' as const, highMinMinor: 800_000, mediumMinMinor: 300_000 } }
const STAGES = [
  { id: 's1', name: 'Lead', kind: 'open', position: 1 },
  { id: 's2', name: 'RFQ', kind: 'open', position: 2 },
]
const item = (name: string, o: Partial<DemoPursuit['row']> & { lines?: DemoPursuit['lines'] } = {}): DemoPursuit => ({
  row: {
    id: name,
    version: 1,
    name,
    account: { id: `a-${name}`, name: `${name} Co` },
    owner: { id: 'u', name: 'Owner', isActive: true },
    stage: { id: 's1', name: 'Lead', kind: 'open', position: 1 },
    amountMinor: 500_000,
    winnability: 'medium',
    expectedCloseOn: '2031-03-15',
    createdOn: '2031-01-05',
    customerPoOn: null,
    dateOn: null,
    region: { id: 'r7', code: 'VII', name: 'Central Visayas' },
    territory: { id: 'TL2', name: 'Visayas', provisional: true },
    nextFollowUpOn: null,
    canEdit: true,
    ...o,
  },
  lines: o.lines ?? [],
})
const q = (items: DemoPursuit[], f: Partial<PursuitFilters> = {}, limit = 200, offset = 0) => queryPursuits(items, { ...DEFAULT_FILTERS, ...f }, RULES, STAGES, limit, offset)
const names = (r: ReturnType<typeof q>) => r.pursuits.map((p) => p.name)

const ITEMS = [
  item('Alpha', { amountMinor: 1_000_000, winnability: 'high', lines: [{ discipline: 'automation', marginBp: 3000 }, { discipline: 'electrical', marginBp: 500 }] }),
  item('Beta', { account: { id: 'a-Alpha', name: 'Alpha Co' }, amountMinor: null, winnability: null, stage: { id: 's2', name: 'RFQ', kind: 'open', position: 2 }, expectedCloseOn: '2031-04-02', createdOn: '2031-02-01' }),
  item('Gamma', { amountMinor: 500_000, winnability: 'low', territory: { id: 'TL1', name: 'Luzon', provisional: true }, region: { id: 'r3', code: 'III', name: 'Central Luzon' }, expectedCloseOn: null, lines: [{ discipline: 'mechanical', marginBp: null }] }),
  item('Delta', { amountMinor: 250_000, territory: null, region: null, expectedCloseOn: '2032-01-10', createdOn: '2032-01-02', lines: [{ discipline: null, marginBp: 1500 }] }),
]

describe('the demo’s pursuit query follows the server’s rules', () => {
  it('filters by territory with Unassigned as its own choice, and constrains region by territory', () => {
    expect(names(q(ITEMS, { territory: ['TL2'] })).sort()).toEqual(['Alpha', 'Beta'])
    expect(names(q(ITEMS, { territory: ['unassigned'] }))).toEqual(['Delta'])
    expect(names(q(ITEMS, { territory: ['TL1'], region: ['r7'] }))).toEqual([])
    expect(names(q(ITEMS, { region: ['unassigned'] }))).toEqual(['Delta'])
  })

  it('counts and sums every stage under the other filters, and a missing estimate is counted but not summed', () => {
    const r = q(ITEMS, { stage: ['s1'] })
    expect(names(r).sort()).toEqual(['Alpha', 'Delta', 'Gamma'])
    const by = Object.fromEntries(r.stages.map((s) => [s.name, s]))
    expect(by.Lead).toMatchObject({ pursuits: 3, totalMinor: 1_750_000, withAmount: 3 })
    expect(by.RFQ).toMatchObject({ pursuits: 1, totalMinor: 0, withAmount: 0 })
  })

  it('shows a pursuit once however many lines match, and tests line filters on the same line', () => {
    const both = q(ITEMS, { discipline: ['automation', 'electrical'] })
    expect(names(both)).toEqual(['Alpha'])
    expect(both.total).toBe(1)
    expect(names(q(ITEMS, { discipline: ['automation'], profitability: ['high'] }))).toEqual(['Alpha'])
    expect(names(q(ITEMS, { discipline: ['automation'], profitability: ['low'] }))).toEqual([])
    expect(names(q(ITEMS, { discipline: ['electrical'], profitability: ['low'] }))).toEqual(['Alpha'])
  })

  it('treats a missing discipline, margin, amount or winnability as Unclassified, never low', () => {
    expect(names(q(ITEMS, { discipline: ['unclassified'] })).sort()).toEqual(['Beta', 'Delta'])
    expect(names(q(ITEMS, { profitability: ['unclassified'] })).sort()).toEqual(['Beta', 'Gamma'])
    expect(names(q(ITEMS, { winnability: ['unclassified'] }))).toEqual(['Beta'])
    expect(names(q(ITEMS, { tier: ['unclassified'] }))).toEqual(['Beta'])
    expect(names(q(ITEMS, { tier: ['high'] }))).toEqual(['Alpha'])
    expect(names(q(ITEMS, { tier: ['medium'] }))).toEqual(['Gamma'])
  })

  it('filters by year and month on the chosen date basis, with no date meaning no year', () => {
    expect(names(q(ITEMS, { basis: 'expected_close', year: 2031 })).sort()).toEqual(['Alpha', 'Beta'])
    expect(names(q(ITEMS, { basis: 'expected_close', year: 2031, month: 3 }))).toEqual(['Alpha'])
    expect(names(q(ITEMS, { basis: 'expected_close', year: 2032 }))).toEqual(['Delta'])
    expect(names(q(ITEMS, { basis: 'created', year: 2032 }))).toEqual(['Delta'])
    expect(names(q(ITEMS, { basis: 'customer_po', year: 2031 }))).toEqual([])
    expect(q(ITEMS, { basis: 'created' }).dateBasis).toBe('created')
  })

  it('puts the active date basis on each row, so the screen can show it', () => {
    const created = q(ITEMS, { basis: 'created' }).pursuits.find((p) => p.name === 'Alpha')!
    expect(created.dateOn).toBe('2031-01-05')
    expect(q(ITEMS, { basis: 'expected_close' }).pursuits.find((p) => p.name === 'Alpha')!.dateOn).toBe('2031-03-15')
    expect(q(ITEMS, { basis: 'customer_po' }).pursuits.find((p) => p.name === 'Alpha')!.dateOn).toBeNull()
  })

  it('orders by territory, region, customer, then newest first, with Unassigned last', () => {
    expect(names(q(ITEMS))).toEqual(['Gamma', 'Beta', 'Alpha', 'Delta'])
  })

  it('sorts by amount with a missing estimate last, and can drop the grouping', () => {
    expect(names(q(ITEMS, { sort: 'amount', group: 'none' }))).toEqual(['Alpha', 'Gamma', 'Delta', 'Beta'])
    expect(names(q(ITEMS, { sort: 'name', group: 'none' }))).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma'])
  })

  it('searches names and pages while keeping the total', () => {
    expect(names(q(ITEMS, { q: 'gam' }))).toEqual(['Gamma'])
    expect(names(q(ITEMS, { q: 'alpha co' })).sort()).toEqual(['Alpha', 'Beta'])
    const page = q(ITEMS, { sort: 'name', group: 'none' }, 2, 2)
    expect(names(page)).toEqual(['Delta', 'Gamma'])
    expect(page.total).toBe(4)
  })
})
