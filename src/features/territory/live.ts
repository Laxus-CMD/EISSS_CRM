import type { Selection, TerritoryId } from '@/features/territory/model'
import { TERRITORY_IDS } from '@/features/territory/model'
import { get, qs } from '@/lib/api'

export type Period = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'FY'
export const PERIODS: { value: Period; label: string }[] = [
  { value: 'Q1', label: 'Q1' },
  { value: 'Q2', label: 'Q2' },
  { value: 'Q3', label: 'Q3' },
  { value: 'Q4', label: 'Q4' },
  { value: 'FY', label: 'Full year' },
]
export const CATEGORY_KEYS = ['product_project', 'services', 'trading'] as const
export type Category = (typeof CATEGORY_KEYS)[number]

export interface StageFigure {
  stageId: string
  name: string
  position: number
  pursuits: number
  totalMinor: number
  withAmount: number
}
export interface TargetFigures {
  /** Null means no target is set. It is never zero. */
  totalMinor: number | null
  categories: Record<Category, number | null>
}
export interface TerritoryReport {
  id: string
  name: string
  provisional: boolean
  booked: { totalMinor: number; orders: number; byCategory: Record<Category | 'unclassified', number> }
  confirmedWithoutPo: { orders: number; totalMinor: number }
  pipeline: { stages: StageFigure[]; pursuits: number; totalMinor: number; withAmount: number }
  followUps: { overdue: number; today: number; upcoming: number }
  target: TargetFigures | null
  annualTarget: TargetFigures | null
  /** Calculated here from booked sales and the target. Never the reported figure of a snapshot. */
  progress: { pct: number | null; remainingMinor: number | null; overMinor: number | null; categoryPct: Record<Category, number | null> } | null
}
export interface TerritoryOverview {
  year: number
  period: Period
  /** 'company' when the reader sees every account and the targets; otherwise only their own scope. */
  scope: 'company' | 'partial'
  complete: boolean
  categoryLabels: Record<Category, string>
  territories: TerritoryReport[]
  company: Omit<TerritoryReport, 'id' | 'name' | 'provisional'>
}

/** What a territory is made of. Amounts are centavos. See server/core/territory/profile.ts for what each figure counts. */
export interface RegionProfile {
  id: string
  code: string
  name: string
  provisional: boolean
  customers: number
  openPursuits: number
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
export interface CustomerProfile {
  total: number
  withOpenPursuit: number
  withBookedSales: number
  quiet: number
  top: TopCustomer[]
  disciplines: { discipline: string; pursuits: number; estimateMinor: number }[]
}
export interface Conversion {
  created: number
  withPo: number
  lost: number
  inProgress: number
  /** Null when nothing was created, never zero. */
  conversionPct: number | null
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

export const overviewApi = {
  get: (year: number, period: Period, territory?: string) => get<TerritoryOverview>(`/territory/overview${qs({ year, period, territory })}`),
  access: () => get<{ territories: { id: string; name: string; provisional: boolean }[] }>('/territory/access'),
  profile: (territory: string, year: number, period: Period) => get<TerritoryProfile>(`/territory/profile${qs({ territory, year, period })}`),
  followUps: (territory: string) => get<{ items: FollowUpItem[]; total: number }>(`/territory/follow-ups${qs({ territory })}`),
}

export interface FollowUpItem {
  id: string
  subject: string
  dueOn: string
  group: 'overdue' | 'today' | 'upcoming'
  owner: { id: string; name: string }
  account: { id: string; name: string }
  pursuit: { id: string; name: string } | null
}

/** The report for a selection: the company rollup for nationwide, or one territory. */
export function reportFor(o: TerritoryOverview, selection: Selection): Omit<TerritoryReport, 'id' | 'name' | 'provisional'> & { name: string } {
  if (selection === 'all') return { ...o.company, name: 'Nationwide' }
  const t = o.territories.find((x) => x.id === selection)
  return t ? { ...t, name: t.name } : { ...o.company, name: 'Nationwide' }
}

/** One number per territory for colouring the map, or null where the live data has none. */
export function liveValues(o: TerritoryOverview, metric: 'booked' | 'pipeline'): Record<TerritoryId, number | null> {
  return Object.fromEntries(
    TERRITORY_IDS.map((id) => {
      const t = o.territories.find((x) => x.id === id)
      return [id, t ? (metric === 'booked' ? t.booked.totalMinor : t.pipeline.totalMinor) : null]
    }),
  ) as Record<TerritoryId, number | null>
}

/** The tracker, filtered to a territory, year and optionally a stage or a sort. Territory-wide when no selection. */
export function trackerHref(selection: Selection, year: number | null, extra: { stageId?: string; sort?: string; regionId?: string } = {}): string {
  const p = new URLSearchParams()
  if (selection !== 'all') p.set('territory', selection)
  if (year !== null) p.set('year', String(year))
  if (extra.stageId) p.set('stage', extra.stageId)
  if (extra.regionId) p.set('region', extra.regionId)
  if (extra.sort) p.set('sort', extra.sort)
  return `#/pursuits?${p.toString()}`
}

/** The calendar quarter of a date in the company's own calendar, as the period the dashboard opens on. */
export function currentPeriod(today: string): { year: number; period: Period } {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  return { year, period: (['Q1', 'Q2', 'Q3', 'Q4'] as const)[Math.floor((month - 1) / 3)]! }
}
