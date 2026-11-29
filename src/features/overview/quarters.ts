import { get } from '@/lib/api'

export type Quarter = 'all' | 'q1' | 'q2' | 'q3' | 'q4'

export const QUARTERS: { value: Quarter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'q1', label: 'Q1' },
  { value: 'q2', label: 'Q2' },
  { value: 'q3', label: 'Q3' },
  { value: 'q4', label: 'Q4' },
]

/** The calendar quarter (1 to 4) of a YYYY-MM-DD date, or null when it is not a date. */
export function quarterOf(date: string | null): 1 | 2 | 3 | 4 | null {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(date ?? '')
  if (!m) return null
  const month = Number(m[2])
  return month >= 1 && month <= 12 ? (Math.ceil(month / 3) as 1 | 2 | 3 | 4) : null
}

export const yearOf = (date: string | null): number | null => {
  const m = /^(\d{4})-/.exec(date ?? '')
  return m ? Number(m[1]) : null
}

/** The open deals a quarter view needs: only what the grouping reads. */
export interface OpenDeal {
  stageId: string
  amountMinor: number | null
  expectedCloseOn: string | null
}

export interface StageRow {
  stageId: string
  name: string
  deals: number
  totalMinor: number
  withAmount: number
}

export interface QuarterView {
  rows: StageRow[]
  /** Open deals whose expected close falls in the chosen quarter. */
  inQuarter: number
  /** Open deals with no expected close date. They belong to no quarter, so they are counted apart. */
  noDate: number
  /** Open deals expected to close in some other quarter or year. */
  elsewhere: number
}

/**
 * Open deals grouped by stage for one quarter of one year, by expected close date. Every stage of
 * the pipeline stays in the list (with zeros), so the chart keeps its shape. A deal with no
 * date or no amount is never dropped silently: it is counted in noDate, or in withAmount's gap.
 */
export function byQuarter(deals: OpenDeal[], stages: { stageId: string; name: string }[], year: number, quarter: Exclude<Quarter, 'all'>): QuarterView {
  const want = Number(quarter.slice(1))
  const rows = new Map<string, StageRow>(stages.map((s) => [s.stageId, { stageId: s.stageId, name: s.name, deals: 0, totalMinor: 0, withAmount: 0 }]))
  let noDate = 0
  let elsewhere = 0
  let inQuarter = 0
  for (const d of deals) {
    const q = quarterOf(d.expectedCloseOn)
    if (q === null) {
      noDate += 1
      continue
    }
    if (yearOf(d.expectedCloseOn) !== year || q !== want) {
      elsewhere += 1
      continue
    }
    const row = rows.get(d.stageId)
    if (!row) continue
    inQuarter += 1
    row.deals += 1
    if (d.amountMinor !== null) {
      row.totalMinor += d.amountMinor
      row.withAmount += 1
    }
  }
  return { rows: [...rows.values()], inQuarter, noDate, elsewhere }
}

/** Most pages of open deals the quarter view will read. */
const PAGE = 500
const MAX_PAGES = 10

/** Every open deal the person may see, read in pages. `truncated` is set if there were more than the cap. */
export async function fetchOpenDeals(): Promise<{ deals: OpenDeal[]; total: number; truncated: boolean }> {
  type Row = { stage: { id: string; kind: 'open' | 'won' | 'lost' }; amountMinor: number | null; expectedCloseOn: string | null }
  const out: OpenDeal[] = []
  let total = 0
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await get<{ deals: Row[]; total: number }>(`/deals?kind=open&limit=${PAGE}&offset=${page * PAGE}`)
    total = r.total
    // The server filters by kind; this keeps the result right even if a client or demo ignores it.
    for (const d of r.deals) if (d.stage.kind === 'open') out.push({ stageId: d.stage.id, amountMinor: d.amountMinor, expectedCloseOn: d.expectedCloseOn })
    if ((page + 1) * PAGE >= total || r.deals.length === 0) return { deals: out, total, truncated: false }
  }
  return { deals: out, total, truncated: true }
}
