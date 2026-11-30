import type { MetricId, Selection, Snapshot, SnapshotRow, TerritoryId } from '@/features/territory/model'
import { TERRITORY_IDS } from '@/features/territory/model'

/**
 * Attainment two ways, side by side. `reportedPct` is what the report printed. `computedPct` is
 * actual over target from the figures given. They can differ when the figures were rounded, and the
 * difference is flagged for checking, never silently resolved.
 */
export interface AttainmentCheck {
  reportedPct: number | null
  computedPct: number | null
  /** The two differ by a whole percent or more. */
  discrepancy: boolean
  /**
   * The reported figure is reachable if both figures were rounded to whole millions: the true actual
   * and target could each be half a million either side. An assumption about the report, not a verdict.
   */
  withinRounding: boolean
}

export function attainmentCheck(actualM: number, targetM: number, reportedPct: number | null): AttainmentCheck {
  if (!(targetM > 0)) return { reportedPct, computedPct: null, discrepancy: false, withinRounding: false }
  const computedPct = Math.round((actualM / targetM) * 100)
  const discrepancy = reportedPct !== null && Math.abs(computedPct - reportedPct) >= 1
  // A reported whole percent stands for anything within half a point of it.
  const lo = (Math.max(actualM - 0.5, 0) / (targetM + 0.5)) * 100
  const hi = ((actualM + 0.5) / Math.max(targetM - 0.5, 0.0001)) * 100
  return { reportedPct, computedPct, discrepancy, withinRounding: reportedPct !== null && reportedPct + 0.5 >= lo && reportedPct - 0.5 <= hi }
}

export interface TerritoryRow {
  id: TerritoryId
  /** False when the snapshot has no row for this territory. Its amounts are then not figures: say so, never zero. */
  present: boolean
  targetM: number
  actualM: number
  remainingM: number
  /** Share of the nationwide actual, calculated from the territory rows. Null when nationwide actual is zero. */
  contributionPct: number | null
  check: AttainmentCheck
  /** Exactly what is shown as attainment: the reported figure if there is one, otherwise the computed one. */
  attainmentPct: number | null
  attainmentSource: 'reported' | 'calculated' | null
}

export interface TerritoryView {
  snapshot: Snapshot
  rows: TerritoryRow[]
  /** What the report assigns to no territory. Present even when zero, so it can never go missing. */
  unassigned: { targetM: number; actualM: number }
  nationwide: TerritoryRow & { sumsMatchReport: boolean }
  /** The selected territory's row, or the nationwide one. */
  focus: TerritoryRow
  selection: Selection
  /** The metric's value for each territory, for colouring. Null where it is not defined. */
  values: Record<TerritoryId, number | null>
}

export function metricValue(row: TerritoryRow, metric: MetricId): number | null {
  switch (metric) {
    case 'attainment':
      return row.attainmentPct
    case 'actual':
      return row.actualM
    case 'target':
      return row.targetM
    case 'remaining':
      return Math.max(row.remainingM, 0)
  }
}

const rowFor = (r: SnapshotRow | undefined, nationalActual: number): Omit<TerritoryRow, 'id'> => {
  const targetM = r?.targetM ?? 0
  const actualM = r?.actualM ?? 0
  const check = attainmentCheck(actualM, targetM, r?.reportedPct ?? null)
  const attainmentPct = check.reportedPct ?? check.computedPct
  return {
    present: r !== undefined,
    targetM,
    actualM,
    remainingM: targetM - actualM,
    contributionPct: nationalActual > 0 ? (actualM / nationalActual) * 100 : null,
    check,
    attainmentPct,
    attainmentSource: check.reportedPct !== null ? 'reported' : check.computedPct !== null ? 'calculated' : null,
  }
}

/**
 * The one place a snapshot and a selection become what the page shows. The map, panel and charts
 * all read this, so no component filters on its own. Nationwide is never split across territories:
 * every territory figure is that territory's own row.
 */
export function deriveView(snapshot: Snapshot, selection: Selection, metric: MetricId): TerritoryView {
  const byTerritory = new Map(snapshot.rows.map((r) => [r.territory, r]))
  const territoryActual = TERRITORY_IDS.reduce((s, id) => s + (byTerritory.get(id)?.actualM ?? 0), 0)
  const unassignedRow = byTerritory.get('unassigned')
  const nationalActual = snapshot.nationwide.actualM
  const rows: TerritoryRow[] = TERRITORY_IDS.map((id) => ({ id, ...rowFor(byTerritory.get(id), nationalActual) }))
  const territoryTarget = rows.reduce((s, r) => s + r.targetM, 0)
  const nation: TerritoryRow = { id: 'TL1', ...rowFor({ territory: 'TL1', targetM: snapshot.nationwide.targetM, actualM: snapshot.nationwide.actualM, reportedPct: snapshot.nationwide.reportedPct }, nationalActual) }
  const unassigned = { targetM: unassignedRow?.targetM ?? 0, actualM: unassignedRow?.actualM ?? 0 }
  // Reported figures may carry decimals, so compare with a small tolerance rather than exactly.
  const near = (x: number, y: number) => Math.abs(x - y) < 0.05
  const sumsMatchReport = near(territoryTarget + unassigned.targetM, snapshot.nationwide.targetM) && near(territoryActual + unassigned.actualM, snapshot.nationwide.actualM)
  const values = Object.fromEntries(rows.map((r) => [r.id, metricValue(r, metric)])) as Record<TerritoryId, number | null>
  return {
    snapshot,
    rows,
    unassigned,
    nationwide: { ...nation, sumsMatchReport },
    focus: selection === 'all' ? nation : rows.find((r) => r.id === selection)!,
    selection,
    values,
  }
}
