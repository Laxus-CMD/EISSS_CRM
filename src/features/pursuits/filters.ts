import { DISCIPLINES, type DateBasis } from '@/features/pursuits/api'

export type SortKey = 'newest' | 'oldest' | 'amount' | 'name' | 'customer' | 'stage' | 'follow_up'
export type GroupKey = 'territory_region_customer' | 'territory' | 'region' | 'customer' | 'stage' | 'none'
export type ViewKind = 'board' | 'table'

/** Every filter the tracker offers. One object, shared by the board, the table and the URL. */
export interface PursuitFilters {
  q: string
  /** TL1 to TL3, or 'unassigned'. */
  territory: string[]
  /** Region ids, or 'unassigned'. */
  region: string[]
  account: string[]
  stage: string[]
  winnability: string[]
  profitability: string[]
  tier: string[]
  /** The four disciplines, or 'unclassified'. */
  discipline: string[]
  year?: number
  month?: number
  basis: DateBasis
  sort: SortKey
  group: GroupKey
}

/** Territory, then region, then customer; newest first; the creation date. */
export const DEFAULT_FILTERS: PursuitFilters = {
  q: '',
  territory: [],
  region: [],
  account: [],
  stage: [],
  winnability: [],
  profitability: [],
  tier: [],
  discipline: [],
  basis: 'created',
  sort: 'newest',
  group: 'territory_region_customer',
}

export const BASIS_LABEL: Record<DateBasis, string> = { created: 'Created', expected_close: 'Expected close', customer_po: 'Customer PO date' }
export const SORT_LABEL: Record<SortKey, string> = { newest: 'Newest first', oldest: 'Oldest first', amount: 'Estimate, largest first', name: 'Pursuit name', customer: 'Customer', stage: 'Stage', follow_up: 'Next follow-up' }
export const GROUP_LABEL: Record<GroupKey, string> = {
  territory_region_customer: 'Territory, region, customer',
  territory: 'Territory',
  region: 'Region',
  customer: 'Customer',
  stage: 'Stage',
  none: 'No grouping',
}
export const RATING_LABEL = { high: 'High', medium: 'Medium', low: 'Low', unclassified: 'Unclassified' } as const
export const DISCIPLINE_LABEL: Record<string, string> = {
  automation: 'Automation',
  electrical: 'Electrical',
  mechanical: 'Mechanical',
  asset_optimization: 'Asset Optimization / Digitalization',
  unclassified: 'Unclassified',
}

const RATINGS = ['high', 'medium', 'low', 'unclassified']
const TERRITORIES = ['TL1', 'TL2', 'TL3', 'unassigned']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const oneOf = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback)
const list = (v: string | null, ok: (s: string) => boolean): string[] => (v ? [...new Set(v.split(',').map((s) => s.trim()).filter(ok))].slice(0, 30) : [])
const int = (v: string | null, lo: number, hi: number): number | undefined => {
  const n = Number(v)
  return v !== null && v !== '' && Number.isInteger(n) && n >= lo && n <= hi ? n : undefined
}

/** Filters and the view from the part of the URL after the question mark. Anything unrecognised is ignored. */
export function filtersFromQuery(search: string | undefined): { filters: PursuitFilters; view: ViewKind } {
  const p = new URLSearchParams(search ?? '')
  const year = int(p.get('year'), 2000, 2100)
  const month = year === undefined ? undefined : int(p.get('month'), 1, 12)
  return {
    view: oneOf(p.get('view'), ['board', 'table'] as const, 'board'),
    filters: {
      q: (p.get('q') ?? '').slice(0, 100),
      territory: list(p.get('territory'), (s) => TERRITORIES.includes(s)),
      region: list(p.get('region'), (s) => s === 'unassigned' || UUID.test(s)),
      account: list(p.get('account'), (s) => UUID.test(s)),
      stage: list(p.get('stage'), (s) => UUID.test(s)),
      winnability: list(p.get('winnability'), (s) => RATINGS.includes(s)),
      profitability: list(p.get('profitability'), (s) => RATINGS.includes(s)),
      tier: list(p.get('tier'), (s) => RATINGS.includes(s)),
      discipline: list(p.get('discipline'), (s) => s === 'unclassified' || (DISCIPLINES as readonly string[]).includes(s)),
      year,
      month,
      basis: oneOf(p.get('basis'), ['created', 'expected_close', 'customer_po'] as const, 'created'),
      sort: oneOf(p.get('sort'), ['newest', 'oldest', 'amount', 'name', 'customer', 'stage', 'follow_up'] as const, 'newest'),
      group: oneOf(p.get('group'), ['territory_region_customer', 'territory', 'region', 'customer', 'stage', 'none'] as const, 'territory_region_customer'),
    },
  }
}

/** The URL form: only what differs from the defaults, so a plain tracker has a plain address. */
export function filtersToQuery(f: PursuitFilters, view: ViewKind): string {
  const p = new URLSearchParams()
  if (view !== 'board') p.set('view', view)
  if (f.q) p.set('q', f.q)
  for (const k of ['territory', 'region', 'account', 'stage', 'winnability', 'profitability', 'tier', 'discipline'] as const) if (f[k].length) p.set(k, f[k].join(','))
  if (f.year !== undefined) p.set('year', String(f.year))
  if (f.year !== undefined && f.month !== undefined) p.set('month', String(f.month))
  if (f.basis !== DEFAULT_FILTERS.basis) p.set('basis', f.basis)
  if (f.sort !== DEFAULT_FILTERS.sort) p.set('sort', f.sort)
  if (f.group !== DEFAULT_FILTERS.group) p.set('group', f.group)
  return p.toString()
}

/** How many filters are narrowing the list, not counting sort, group or view. */
export function activeFilterCount(f: PursuitFilters): number {
  return (
    (f.q ? 1 : 0) +
    (['territory', 'region', 'account', 'stage', 'winnability', 'profitability', 'tier', 'discipline'] as const).filter((k) => f[k].length).length +
    (f.year !== undefined ? 1 : 0)
  )
}
