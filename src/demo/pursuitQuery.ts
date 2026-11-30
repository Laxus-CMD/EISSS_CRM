import { rateMargin, rateTier, type ProfitabilityRule, type TierRule } from '@shared/pursuitRatings'
import type { PursuitList, PursuitRow, StageTotal } from '@/features/pursuits/api'
import type { GroupKey, PursuitFilters, SortKey } from '@/features/pursuits/filters'

/** A row with the line-level facts the filters need. The demo's stand-in for the server's SQL. */
export interface DemoPursuit {
  row: Omit<PursuitRow, 'disciplines' | 'profitability' | 'customerTier' | 'lineCount' | 'winnability'> & { winnability: 'high' | 'medium' | 'low' | null }
  lines: { discipline: string | null; marginBp: number | null }[]
}

export interface DemoRules {
  profitability: ProfitabilityRule | null
  tier: TierRule | null
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)]

/** The row as the screens read it, with ratings worked out from the lines under the given rules. */
export function toPursuitRow(p: DemoPursuit, rules: DemoRules, basis: PursuitFilters['basis'] = 'created'): PursuitRow {
  const unclassifiedLine = p.lines.some((l) => l.discipline === null)
  const disciplines = unique(p.lines.map((l) => l.discipline).filter((x): x is string => x !== null))
  return {
    ...p.row,
    dateOn: basis === 'created' ? p.row.createdOn : basis === 'expected_close' ? p.row.expectedCloseOn : p.row.customerPoOn,
    winnability: p.row.winnability ?? 'unclassified',
    disciplines: p.lines.length === 0 || unclassifiedLine ? unique([...disciplines, 'unclassified']) : disciplines,
    profitability: p.lines.length === 0 ? ['unclassified'] : unique(p.lines.map((l) => rateMargin(l.marginBp, rules.profitability))),
    customerTier: rateTier(p.row.amountMinor, rules.tier),
    lineCount: p.lines.length,
  }
}

const dateOf = (r: PursuitRow, basis: PursuitFilters['basis']) => (basis === 'created' ? r.createdOn : basis === 'expected_close' ? r.expectedCloseOn : r.customerPoOn)

/**
 * Filters, sorts and pages demo pursuits by the same rules as the server: account-scoped input,
 * a pursuit counted once however many lines match, line filters tested on the same line, a
 * pursuit with no lines unclassified, and stage totals under every filter except the stage one.
 */
export function queryPursuits(items: DemoPursuit[], f: PursuitFilters, rules: DemoRules, stages: { id: string; name: string; kind: string; position: number }[], limit: number, offset: number): PursuitList {
  const matches = (p: DemoPursuit, withStage: boolean): boolean => {
    const r = toPursuitRow(p, rules, f.basis)
    if (f.q && !`${r.name} ${r.account.name}`.toLowerCase().includes(f.q.toLowerCase())) return false
    if (f.territory.length && !f.territory.includes(r.territory?.id ?? 'unassigned')) return false
    if (f.region.length && !f.region.includes(r.region?.id ?? 'unassigned')) return false
    if (f.account.length && !f.account.includes(r.account.id)) return false
    if (withStage && f.stage.length && !f.stage.includes(r.stage.id)) return false
    if (f.winnability.length && !f.winnability.includes(r.winnability)) return false
    if (f.tier.length && !f.tier.includes(r.customerTier)) return false
    if (f.year !== undefined) {
      const d = dateOf(r, f.basis)
      if (!d || Number(d.slice(0, 4)) !== f.year) return false
      if (f.month !== undefined && Number(d.slice(5, 7)) !== f.month) return false
    }
    if (f.discipline.length || f.profitability.length) {
      const hit = p.lines.some(
        (l) => (!f.discipline.length || f.discipline.includes(l.discipline ?? 'unclassified')) && (!f.profitability.length || f.profitability.includes(rateMargin(l.marginBp, rules.profitability))),
      )
      const noLinesMatch = p.lines.length === 0 && (!f.discipline.length || f.discipline.includes('unclassified')) && (!f.profitability.length || f.profitability.includes('unclassified'))
      if (!hit && !noLinesMatch) return false
    }
    return true
  }

  const rows = items.filter((p) => matches(p, true)).map((p) => toPursuitRow(p, rules, f.basis))
  const key = (r: PursuitRow): (string | number)[] => {
    const t = [r.territory ? 0 : 1, r.territory?.id ?? '', r.region ? 0 : 1, r.region?.name ?? '', r.account.name.toLowerCase()]
    const by: Record<GroupKey, (string | number)[]> = { territory_region_customer: t, territory: t.slice(0, 2), region: t.slice(2, 4), customer: [t[4]!], stage: [r.stage.position], none: [] }
    return by[f.group]
  }
  const date = (r: PursuitRow) => dateOf(r, f.basis) ?? ''
  const sorters: Record<SortKey, (a: PursuitRow, b: PursuitRow) => number> = {
    newest: (a, b) => (date(a) === '' && date(b) === '' ? 0 : date(a) === '' ? 1 : date(b) === '' ? -1 : date(b).localeCompare(date(a))),
    oldest: (a, b) => (date(a) === '' && date(b) === '' ? 0 : date(a) === '' ? 1 : date(b) === '' ? -1 : date(a).localeCompare(date(b))),
    amount: (a, b) => (a.amountMinor === null && b.amountMinor === null ? 0 : a.amountMinor === null ? 1 : b.amountMinor === null ? -1 : b.amountMinor - a.amountMinor),
    name: (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    customer: (a, b) => a.account.name.toLowerCase().localeCompare(b.account.name.toLowerCase()),
    stage: (a, b) => a.stage.position - b.stage.position,
    follow_up: (a, b) => (a.nextFollowUpOn === null && b.nextFollowUpOn === null ? 0 : a.nextFollowUpOn === null ? 1 : b.nextFollowUpOn === null ? -1 : a.nextFollowUpOn.localeCompare(b.nextFollowUpOn)),
  }
  rows.sort((a, b) => {
    const ka = key(a)
    const kb = key(b)
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! < kb[i]! ? -1 : 1
    return sorters[f.sort](a, b) || a.id.localeCompare(b.id)
  })

  const totals: StageTotal[] = stages
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((s) => {
      const inStage = items.filter((p) => matches(p, false) && p.row.stage.id === s.id)
      const amounts = inStage.map((p) => p.row.amountMinor).filter((x): x is number => x !== null)
      return { stageId: s.id, name: s.name, kind: s.kind, position: s.position, pursuits: inStage.length, totalMinor: amounts.reduce((a, b) => a + b, 0), withAmount: amounts.length }
    })
  return { pursuits: rows.slice(offset, offset + limit), total: rows.length, dateBasis: f.basis, stages: totals }
}
