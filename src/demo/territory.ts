import type { SnapshotResponse } from '@/features/territory/model'
import type { FollowUpItem, TerritoryOverview, TerritoryProfile } from '@/features/territory/live'
import { demoRegions } from './pursuits'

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

/** Customers the demo names in each territory. Invented, like every figure here. */
const DEMO_CUSTOMERS: Record<string, string[]> = {
  TL1: ['Luzon Pharma Supply', 'Harbor Light Foods'],
  TL2: ['Mabini Textile Works', 'Sampaguita Hotels'],
  TL3: ['Davao Cacao Traders'],
}
/** Invented sales activity per territory: pursuits created, got a PO, lost, and days to a PO. */
const DEMO_ACTIVITY: Record<string, { created: number; withPo: number; lost: number; days: number }> = {
  TL1: { created: 9, withPo: 3, lost: 1, days: 21 },
  TL2: { created: 6, withPo: 1, lost: 1, days: 34 },
  TL3: { created: 4, withPo: 1, lost: 0, days: 18 },
}

/**
 * What a territory is made of, for the demo. Built from the demo's own overview, so the regions add
 * up to the booked sales and pipeline the cards above show, as they do on the real server. The
 * territory's figures are spread over its first two regions, and the rest are listed with zeros.
 */
export function demoTerritoryProfile(id: string, year: number, period: string, company: boolean, accounts: { id: string; name: string }[]): TerritoryProfile {
  const overview = demoTerritoryOverview(year, period, company)
  const rep = overview.territories.find((t) => t.id === id)!
  const regions = demoRegions().territories.find((t) => t.id === id)?.regions ?? []
  const split = (n: number): [number, number] => [Math.ceil(n * 0.6), n - Math.ceil(n * 0.6)]
  const [p0, p1] = split(rep.pipeline.pursuits)
  // Booked sales can only be in a second region when there is a second order to put there.
  const book0 = rep.booked.orders > 1 ? Math.round(rep.booked.totalMinor * 0.7) : rep.booked.totalMinor
  const book1 = rep.booked.totalMinor - book0
  const orders0 = rep.booked.orders > 1 ? rep.booked.orders - 1 : rep.booked.orders
  const orders1 = rep.booked.orders - orders0
  const PER = 150_000_00
  const names = DEMO_CUSTOMERS[id] ?? []
  // One more customer with nothing going on, so "No activity" has something to show.
  const customerCounts = [names.length ? 2 : 0, Math.max(names.length - 1, 0)]
  const figures = [
    { customers: customerCounts[0]!, open: p0, booked: book0, orders: orders0 },
    { customers: customerCounts[1]!, open: p1, booked: book1, orders: orders1 },
  ]
  const idOf = (name: string) => accounts.find((a) => a.name === name)?.id ?? name
  const a = DEMO_ACTIVITY[id] ?? { created: 0, withPo: 0, lost: 0, days: 0 }
  const total = rep.pipeline.totalMinor
  const mix = [
    { discipline: 'automation', share: 0.5 },
    { discipline: 'electrical', share: 0.3 },
    { discipline: 'unclassified', share: 0.2 },
  ].filter(() => rep.pipeline.pursuits > 0)
  return {
    territory: { id, name: rep.name, provisional: true },
    year,
    period: period as TerritoryProfile['period'],
    scope: company ? 'company' : 'partial',
    complete: true,
    regions: regions.map((r, i) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      provisional: r.provisional,
      customers: figures[i]?.customers ?? 0,
      openPursuits: figures[i]?.open ?? 0,
      pipelineMinor: (figures[i]?.open ?? 0) * PER,
      pipelineWithAmount: figures[i]?.open ?? 0,
      bookedMinor: figures[i]?.booked ?? 0,
      bookedOrders: figures[i]?.orders ?? 0,
    })),
    customers: {
      total: customerCounts[0]! + customerCounts[1]!,
      withOpenPursuit: names.length,
      withBookedSales: names.filter((_, i) => figures[Math.min(i, 1)]!.booked > 0).length,
      quiet: names.length ? 1 : 0,
      top: names.map((name, i) => ({
        id: idOf(name),
        name,
        regionCode: regions[Math.min(i, 1)]?.code ?? '',
        bookedMinor: figures[Math.min(i, 1)]!.booked,
        pipelineMinor: figures[Math.min(i, 1)]!.open * PER,
        openPursuits: figures[Math.min(i, 1)]!.open,
      })),
      disciplines: mix.map((m) => ({ discipline: m.discipline, pursuits: Math.max(1, Math.round(rep.pipeline.pursuits * m.share)), estimateMinor: Math.round(total * m.share) })),
    },
    conversion: {
      created: a.created,
      withPo: a.withPo,
      lost: a.lost,
      inProgress: a.created - a.withPo - a.lost,
      conversionPct: a.created ? (a.withPo / a.created) * 100 : null,
      medianDaysToPo: a.withPo ? a.days : null,
      createdEstimateMinor: (a.created - 1) * PER,
      createdWithAmount: Math.max(a.created - 1, 0),
      poEstimateMinor: a.withPo * PER,
      poWithAmount: a.withPo,
    },
  }
}
