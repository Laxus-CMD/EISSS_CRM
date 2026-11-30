import { describe, expect, it } from 'vitest'
import { activeFilterCount, DEFAULT_FILTERS, filtersFromQuery, filtersToQuery } from '@/features/pursuits/filters'
import { listParams } from '@/features/pursuits/api'
import { linesTotal, lineFromDraft, ratingToShow } from '@/features/pursuits/lines'

const REGION = '0000001a-0000-4000-8000-000000000002'

describe('filters and the URL', () => {
  it('has a plain address when nothing is filtered, and the defaults the brief asks for', () => {
    expect(filtersToQuery(DEFAULT_FILTERS, 'board')).toBe('')
    expect(DEFAULT_FILTERS).toMatchObject({ group: 'territory_region_customer', sort: 'newest', basis: 'created' })
    expect(filtersFromQuery('').filters).toEqual(DEFAULT_FILTERS)
    expect(filtersFromQuery(undefined).view).toBe('board')
  })

  it('writes only what differs from the defaults, and reads it back unchanged', () => {
    const f = { ...DEFAULT_FILTERS, q: 'pump', territory: ['TL2', 'unassigned'], region: [REGION], winnability: ['high', 'unclassified'], discipline: ['automation'], year: 2031, month: 7, basis: 'customer_po' as const, sort: 'amount' as const, group: 'customer' as const }
    const query = filtersToQuery(f, 'table')
    expect(query).toContain('view=table')
    expect(query).toContain('basis=customer_po')
    const back = filtersFromQuery(query)
    expect(back.view).toBe('table')
    expect(back.filters).toEqual(f)
  })

  it('ignores values it does not recognise instead of passing them on', () => {
    const { filters, view } = filtersFromQuery(`territory=TL9,TL1&region=nope,${REGION}&winnability=certain,low&discipline=plumbing,electrical&basis=never&sort=oops&group=weird&view=map&year=1800`)
    expect(filters.territory).toEqual(['TL1'])
    expect(filters.region).toEqual([REGION])
    expect(filters.winnability).toEqual(['low'])
    expect(filters.discipline).toEqual(['electrical'])
    expect(filters).toMatchObject({ basis: 'created', sort: 'newest', group: 'territory_region_customer', year: undefined })
    expect(view).toBe('board')
  })

  it('drops a month that has no year, so it cannot filter on its own', () => {
    expect(filtersFromQuery('month=3').filters.month).toBeUndefined()
    expect(filtersFromQuery('year=2031&month=13').filters.month).toBeUndefined()
    expect(filtersFromQuery('year=2031&month=3').filters).toMatchObject({ year: 2031, month: 3 })
    expect(filtersToQuery({ ...DEFAULT_FILTERS, month: 3 }, 'board')).toBe('')
  })

  it('counts the filters that narrow the list, not the sort, grouping or view', () => {
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0)
    expect(activeFilterCount({ ...DEFAULT_FILTERS, sort: 'name', group: 'none' })).toBe(0)
    expect(activeFilterCount({ ...DEFAULT_FILTERS, q: 'x', territory: ['TL1'], year: 2031, month: 2 })).toBe(3)
  })

  it('sends the server only the filters that are set, as comma lists, and a month only with a year', () => {
    const p = listParams({ ...DEFAULT_FILTERS, territory: ['TL1', 'TL2'], month: 4 })
    expect(p.territory).toBe('TL1,TL2')
    expect(p.region).toBeUndefined()
    expect(p.month).toBeUndefined()
    expect(listParams({ ...DEFAULT_FILTERS, year: 2031, month: 4 })).toMatchObject({ year: 2031, month: 4 })
  })
})

describe('line items as typed', () => {
  const draft = { key: 1, description: 'Controls', discipline: 'automation' as const, estimate: '1,500.50', margin: '12.5', itemId: null, rating: null, savedMargin: '' }

  it('turns pesos and a margin percentage into centavos and basis points', () => {
    expect(lineFromDraft(draft)).toEqual({ ok: true, line: { itemId: null, description: 'Controls', discipline: 'automation', estimateMinor: 150_050, expectedMarginBp: 1250 } })
  })

  it('keeps a blank estimate, margin and discipline as missing, never as zero', () => {
    const r = lineFromDraft({ ...draft, discipline: '', estimate: '', margin: '' })
    expect(r).toEqual({ ok: true, line: { itemId: null, description: 'Controls', discipline: null, estimateMinor: null, expectedMarginBp: null } })
  })

  it('accepts a negative margin, and says what is wrong with anything else', () => {
    expect(lineFromDraft({ ...draft, margin: '-5' })).toMatchObject({ ok: true, line: { expectedMarginBp: -500 } })
    expect(lineFromDraft({ ...draft, description: '  ' })).toMatchObject({ ok: false, error: 'Describe every line.' })
    expect(lineFromDraft({ ...draft, margin: 'lots' })).toMatchObject({ ok: false })
    expect(lineFromDraft({ ...draft, margin: '150' })).toMatchObject({ ok: false })
    expect(lineFromDraft({ ...draft, estimate: 'abc' })).toMatchObject({ ok: false })
  })
})

describe('what is shown beside a line being edited', () => {
  const saved = { key: 1, description: 'Controls', discipline: 'automation' as const, estimate: '100', margin: '30', itemId: null, rating: 'high' as const, savedMargin: '30' }

  it('shows the saved rating only while its margin is untouched, and nothing for a new line', () => {
    expect(ratingToShow(saved)).toBe('high')
    expect(ratingToShow({ ...saved, margin: '5' })).toBeNull()
    expect(ratingToShow({ ...saved, margin: '' })).toBeNull()
    expect(ratingToShow({ ...saved, rating: null, savedMargin: '' })).toBeNull()
  })

  it('totals the estimates that are filled in, treating a blank as missing and never as zero', () => {
    expect(linesTotal([])).toBeNull()
    expect(linesTotal([{ ...saved, estimate: '' }])).toBeNull()
    expect(linesTotal([{ ...saved, estimate: '100' }, { ...saved, estimate: '' }, { ...saved, estimate: '50.25' }])).toBe(15_025)
    expect(linesTotal([{ ...saved, estimate: 'abc' }, { ...saved, estimate: '1' }])).toBe(100)
  })
})
