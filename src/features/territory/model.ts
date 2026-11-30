import { TERRITORY_IDS, type TerritoryId } from '@/features/territory/geo/assignments'

export { TERRITORY_IDS, type TerritoryId }

/** Nationwide, or one territory. The one selection every part of the page shares. */
export type Selection = 'all' | TerritoryId

export const TERRITORIES: { id: TerritoryId; name: string; slug: string }[] = [
  { id: 'TL1', name: 'Luzon', slug: 'luzon' },
  { id: 'TL2', name: 'Visayas', slug: 'visayas' },
  { id: 'TL3', name: 'Mindanao', slug: 'mindanao' },
]

export const territoryName = (id: TerritoryId): string => TERRITORIES.find((t) => t.id === id)!.name

/** The URL part for a selection: none for nationwide. */
export const slugOf = (s: Selection): string | undefined => (s === 'all' ? undefined : TERRITORIES.find((t) => t.id === s)!.slug)

/** A selection from a URL part. Anything unknown is nationwide, and `known` says it was not recognised. */
export function selectionFromSlug(slug: string | undefined): { selection: Selection; known: boolean } {
  if (!slug) return { selection: 'all', known: true }
  const t = TERRITORIES.find((x) => x.slug === slug)
  return t ? { selection: t.id, known: true } : { selection: 'all', known: false }
}

/**
 * One reporting snapshot: what was reported for a period. It is history, not live CRM sales, and
 * says where it came from. Amounts are millions of pesos, as reported.
 */
export interface SnapshotRow {
  /** 'unassigned' holds any amount the report does not place in a territory. */
  territory: TerritoryId | 'unassigned'
  targetM: number
  actualM: number
  /** The attainment as the report printed it, whole percent. Kept as given and never overwritten. */
  reportedPct: number | null
}

export interface Snapshot {
  id: string
  periodLabel: string
  basis: string
  unit: 'PHP million'
  source: string
  asOf: string | null
  /** True for the demo's invented figures. Shown on every figure from it. */
  synthetic: boolean
  rows: SnapshotRow[]
  /** The nationwide line as reported. It is not computed from the rows, so a mismatch shows. */
  nationwide: { targetM: number; actualM: number; reportedPct: number | null }
}

export interface SnapshotResponse {
  snapshots: Snapshot[]
}

/** What can colour the map and the charts. Only measures with reliable territory-level data are available. */
export type MetricId = 'attainment' | 'actual' | 'target' | 'remaining'

export const METRICS: { id: MetricId; label: string; hint: string }[] = [
  { id: 'attainment', label: 'Sales attainment', hint: 'Actual against target. Diverges at 100%.' },
  { id: 'actual', label: 'Actual sales', hint: 'Volume only. A larger figure is not a better result against target.' },
  { id: 'target', label: 'Sales target', hint: 'What was planned.' },
  { id: 'remaining', label: 'Remaining target', hint: 'Target less actual, where the target is not yet met.' },
]

/** Measures the page cannot show by territory yet, and what is missing. Listed, never faked. */
export const UNAVAILABLE_METRICS: { id: string; label: string; reason: string }[] = [
  { id: 'pipeline', label: 'Pipeline value', reason: 'Deals have no territory yet.' },
  { id: 'receivables', label: 'Outstanding receivables', reason: 'Invoices and accounts have no territory yet.' },
  { id: 'workorders', label: 'Active work orders', reason: 'The CRM has no work-order records.' },
]

export const isMetric = (v: unknown): v is MetricId => METRICS.some((m) => m.id === v)
