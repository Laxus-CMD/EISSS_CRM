import type { SnapshotResponse } from '@/features/territory/model'
import type { FollowUpItem, TerritoryOverview } from '@/features/territory/live'

/**
 * The demo's territory snapshot. Every figure here is invented for the demo. None is a company
 * figure: the real reporting snapshot is not in this repository and must never be added to it,
 * because the repository and this demo are public.
 *
 * It is built to exercise the page: one territory whose reported attainment does not match its
 * rounded figures (TL3: 19 of 30 calculates to 63%, the report says 61%), and a nationwide line that
 * is reported on its own.
 */
export const DEMO_TERRITORY_SNAPSHOTS: SnapshotResponse = {
  snapshots: [
    {
      id: 'demo-2026-h2',
      periodLabel: 'Demo period (synthetic)',
      basis: 'Year-to-date sales, million PHP',
      unit: 'PHP million',
      source: 'Invented for the demo. Not a company report.',
      asOf: null,
      synthetic: true,
      rows: [
        { territory: 'TL1', targetM: 125, actualM: 98, reportedPct: 78 },
        { territory: 'TL2', targetM: 60, actualM: 66, reportedPct: 110 },
        { territory: 'TL3', targetM: 30, actualM: 19, reportedPct: 61 },
      ],
      nationwide: { targetM: 215, actualM: 183, reportedPct: 85 },
    },
  ],
}

/**
 * The demo's live-sales overview. Invented, like everything in the demo: small round figures in
 * centavos, with no target for TL3 so the "no target" state shows, and one confirmed order with no
 * customer PO date so the "not booked" note shows.
 */
export function demoTerritoryOverview(year: number, period: string, company: boolean): TerritoryOverview {
  const none = { totalMinor: null, categories: { product_project: null, services: null, trading: null } }
  const stages = (n: number[]) =>
    ['Sales Lead', 'Budgetary', 'RFQ', 'PO'].map((name, i) => ({ stageId: `demo-stage-${i + 1}`, name, position: i + 1, pursuits: n[i]!, totalMinor: n[i]! * 150_000_00, withAmount: n[i]! }))
  const mk = (id: string, name: string, booked: number, parts: [number, number, number, number], n: number[], target: number | null): TerritoryOverview['territories'][number] => ({
    id,
    name,
    provisional: true,
    booked: { totalMinor: booked, orders: Math.max(1, Math.round(booked / 4_000_000_00)), byCategory: { product_project: parts[0], services: parts[1], trading: parts[2], unclassified: parts[3] } },
    confirmedWithoutPo: id === 'TL2' ? { orders: 1, totalMinor: 900_000_00 } : { orders: 0, totalMinor: 0 },
    pipeline: { stages: stages(n), pursuits: n.reduce((a, b) => a + b, 0), totalMinor: n.reduce((a, b) => a + b, 0) * 150_000_00, withAmount: n.reduce((a, b) => a + b, 0) },
    followUps: { overdue: id === 'TL3' ? 2 : 1, today: 1, upcoming: 3 },
    target: company ? (target === null ? none : { totalMinor: target, categories: { product_project: null, services: null, trading: null } }) : null,
    annualTarget: company ? none : null,
    progress: company ? { pct: target ? (booked / target) * 100 : null, remainingMinor: target === null ? null : Math.max(target - booked, 0), overMinor: target === null ? null : Math.max(booked - target, 0), categoryPct: { product_project: null, services: null, trading: null } } : null,
  })
  const terr = [
    mk('TL1', 'Luzon', 8_000_000_00, [5_000_000_00, 2_000_000_00, 1_000_000_00, 0], [3, 2, 2, 1], 10_000_000_00),
    mk('TL2', 'Visayas', 4_000_000_00, [2_000_000_00, 1_000_000_00, 0, 1_000_000_00], [2, 1, 1, 1], 5_000_000_00),
    mk('TL3', 'Mindanao', 2_000_000_00, [1_000_000_00, 500_000_00, 500_000_00, 0], [1, 1, 0, 1], null),
    mk('unassigned', 'Unassigned', 0, [0, 0, 0, 0], [0, 0, 0, 0], null),
  ]
  const sum = (f: (t: (typeof terr)[number]) => number) => terr.reduce((a, t) => a + f(t), 0)
  const booked = sum((t) => t.booked.totalMinor)
  const sumStages = stages([0, 0, 0, 0]).map((s, i) => ({ ...s, pursuits: sum((t) => t.pipeline.stages[i]!.pursuits), totalMinor: sum((t) => t.pipeline.stages[i]!.totalMinor), withAmount: sum((t) => t.pipeline.stages[i]!.withAmount) }))
  const companyTarget = 20_000_000_00
  return {
    year,
    period: period as TerritoryOverview['period'],
    scope: company ? 'company' : 'partial',
    complete: true,
    categoryLabels: { product_project: 'Product / Project', services: 'Services', trading: 'Trading' },
    territories: terr,
    company: {
      booked: { totalMinor: booked, orders: sum((t) => t.booked.orders), byCategory: { product_project: sum((t) => t.booked.byCategory.product_project), services: sum((t) => t.booked.byCategory.services), trading: sum((t) => t.booked.byCategory.trading), unclassified: sum((t) => t.booked.byCategory.unclassified) } },
      confirmedWithoutPo: { orders: sum((t) => t.confirmedWithoutPo.orders), totalMinor: sum((t) => t.confirmedWithoutPo.totalMinor) },
      pipeline: { stages: sumStages, pursuits: sum((t) => t.pipeline.pursuits), totalMinor: sum((t) => t.pipeline.totalMinor), withAmount: sum((t) => t.pipeline.withAmount) },
      followUps: { overdue: sum((t) => t.followUps.overdue), today: sum((t) => t.followUps.today), upcoming: sum((t) => t.followUps.upcoming) },
      target: company ? { ...none, totalMinor: companyTarget } : null,
      annualTarget: company ? none : null,
      progress: company ? { pct: (booked / companyTarget) * 100, remainingMinor: Math.max(companyTarget - booked, 0), overMinor: Math.max(booked - companyTarget, 0), categoryPct: { product_project: null, services: null, trading: null } } : null,
    },
  }
}

const DEMO_TERRITORIES = [
  { id: 'TL1', name: 'Luzon', provisional: true },
  { id: 'TL2', name: 'Visayas', provisional: true },
  { id: 'TL3', name: 'Mindanao', provisional: true },
]
/** Company-wide readers open all three. Anyone else, in the demo, only Visayas (invented). */
export const demoTerritoryAccess = (company: boolean) => (company ? DEMO_TERRITORIES : DEMO_TERRITORIES.filter((t) => t.id === 'TL2'))

/** Invented follow-ups, so the dashboard's list shows in the demo. The pursuits are the demo's own ids when given. */
export function demoFollowUps(territory: string, today: string, pursuit: { id: string; name: string } | null): { items: FollowUpItem[]; total: number } {
  const day = (n: number) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)) + n)).toISOString().slice(0, 10)
  const owner = { id: 'demo-owner', name: 'Demo Rep' }
  const account = { id: 'demo-account', name: `Demo customer in ${territory}` }
  const items: FollowUpItem[] = [
    { id: `${territory}-1`, subject: 'Chase the budgetary quote', dueOn: day(-2), group: 'overdue', owner, account, pursuit },
    { id: `${territory}-2`, subject: 'Site visit', dueOn: day(0), group: 'today', owner, account, pursuit: null },
    { id: `${territory}-3`, subject: 'Send revised scope', dueOn: day(4), group: 'upcoming', owner, account, pursuit },
  ]
  return { items, total: items.length }
}
