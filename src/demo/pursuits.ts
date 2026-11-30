import { rateMargin, rateTier } from '@shared/pursuitRatings'
import type { Deal } from '@/features/crm/api'
import type { FeedItem, PursuitDetail, PursuitLine, TerritoryRegions, ThreadEntry } from '@/features/pursuits/api'
import type { Demo } from './data'
import type { DemoPursuit, DemoRules } from './pursuitQuery'

/**
 * Synthetic territory, region and pursuit data for the demo. Invented: it assigns the demo's fake
 * customers to regions and gives its fake deals lines, winnability and a few thread entries, so the
 * Sales Pursuits screens have something to show. The territories and regions are the same 17 the
 * database seeds, from public geography, and are marked provisional like the real ones.
 */
const REGION_ROWS: [string, string, string][] = [
  ['TL1', 'NCR', 'National Capital Region'],
  ['TL1', 'CAR', 'Cordillera Administrative Region'],
  ['TL1', 'I', 'Ilocos Region'],
  ['TL1', 'II', 'Cagayan Valley'],
  ['TL1', 'III', 'Central Luzon'],
  ['TL1', 'IV-A', 'CALABARZON'],
  ['TL1', 'IV-B', 'MIMAROPA'],
  ['TL1', 'V', 'Bicol Region'],
  ['TL2', 'VI', 'Western Visayas'],
  ['TL2', 'VII', 'Central Visayas'],
  ['TL2', 'VIII', 'Eastern Visayas'],
  ['TL3', 'IX', 'Zamboanga Peninsula'],
  ['TL3', 'X', 'Northern Mindanao'],
  ['TL3', 'XI', 'Davao Region'],
  ['TL3', 'XII', 'SOCCSKSARGEN'],
  ['TL3', 'XIII', 'Caraga'],
  ['TL3', 'BARMM', 'Bangsamoro Autonomous Region in Muslim Mindanao'],
]
const TERRITORY_NAMES: Record<string, string> = { TL1: 'Luzon', TL2: 'Visayas', TL3: 'Mindanao' }
const regionId = (n: number) => `0000001a-0000-4000-8000-${(n + 1).toString(16).padStart(12, '0')}`

export const demoRegions = (): TerritoryRegions => ({
  territories: Object.entries(TERRITORY_NAMES).map(([id, name]) => ({
    id,
    name,
    provisional: true,
    regions: REGION_ROWS.map((r, i) => ({ r, i }))
      .filter(({ r }) => r[0] === id)
      .map(({ r, i }) => ({ id: regionId(i), code: r[1], name: r[2], provisional: true })),
  })),
})

/** Invented thresholds, so the demo shows ratings. The real ones are the company's to configure. */
export const DEMO_RULES: DemoRules = {
  profitability: { highMinBp: 2000, mediumMinBp: 1000 },
  tier: { basis: 'pursuit_amount', highMinMinor: 80_000_000, mediumMinMinor: 40_000_000 },
}

const DISCIPLINES = ['automation', 'electrical', 'mechanical', 'asset_optimization']
const MARGINS = [3000, 1500, 500, null]
const WINNABILITY = ['high', 'medium', 'low', null] as const
const CODES = ['NCR', 'VII', 'XI', 'III', 'VI', 'V', 'X']

export interface DemoPursuitData {
  items: DemoPursuit[]
  regions: TerritoryRegions
}

type DealRow = Deal & { canEdit: boolean }

/** The demo's pursuits from its deals: nothing is stored, it is all worked out from the fake records. */
export function buildDemoPursuits(demo: Demo, deals: DealRow[], timeZone: string): DemoPursuitData {
  void timeZone
  const regions = demoRegions()
  const flat = regions.territories.flatMap((t) => t.regions.map((r) => ({ ...r, territory: t })))
  const regionOfAccount = new Map(demo.accounts.map((a, i) => [a.id, i % 6 === 5 ? null : flat.find((r) => r.code === CODES[i % CODES.length])!]))
  const position = new Map(demo.stages.map((s) => [s.id, s.position]))
  const items: DemoPursuit[] = deals
    .filter((d) => !d.archivedAt)
    .map((d, i) => {
      const reg = regionOfAccount.get(d.account.id) ?? null
      const lineCount = d.amountMinor === null ? 0 : (i % 3) + 1
      const follow = demo.activities.filter((a) => a.deal?.id === d.id && !a.doneAt && a.dueOn).map((a) => a.dueOn!)
      return {
        row: {
          id: d.id,
          version: d.version,
          name: d.name,
          account: d.account,
          owner: d.owner,
          stage: { ...d.stage, position: position.get(d.stage.id) ?? 0 },
          amountMinor: d.amountMinor,
          winnability: WINNABILITY[i % 4]!,
          expectedCloseOn: d.expectedCloseOn,
          createdOn: d.createdAt.slice(0, 10),
          customerPoOn: null,
          dateOn: null,
          region: reg ? { id: reg.id, code: reg.code, name: reg.name } : null,
          territory: reg ? { id: reg.territory.id, name: reg.territory.name, provisional: true } : null,
          nextFollowUpOn: follow.sort()[0] ?? null,
          canEdit: d.canEdit,
        },
        lines: Array.from({ length: lineCount }, (_, k) => ({ discipline: k === 2 ? null : DISCIPLINES[(i + k) % 4]!, marginBp: MARGINS[(i + k) % 4]! })),
      }
    })
  return { items, regions }
}

/** A short invented thread for some deals, so the activity panel has a conversation to show. */
function threadFor(demo: Demo, deal: DealRow, index: number): ThreadEntry[] {
  if (index % 3 !== 0) return []
  const actor = { id: deal.owner.id, name: deal.owner.name }
  const open = demo.stages.filter((s) => s.kind === 'open').sort((a, b) => a.position - b.position)
  const from = open[0]
  const to = open.find((s) => s.id === deal.stage.id) ?? open[1]
  const at = deal.createdAt
  const entries: ThreadEntry[] = [{ id: `demo-${deal.id}-1`, kind: 'post', body: 'Invented demo note: intro call done, waiting on a site visit.', actor, fromStage: null, toStage: null, createdAt: at }]
  if (from && to && from.id !== to.id) {
    entries.push({ id: `demo-${deal.id}-2`, kind: 'stage_change', body: null, actor, fromStage: { id: from.id, name: from.name }, toStage: { id: to.id, name: to.name }, createdAt: at })
  }
  return entries
}

export function demoPursuitDetail(demo: Demo, data: DemoPursuitData, deals: DealRow[], id: string, salesRead: boolean): PursuitDetail | null {
  const index = deals.findIndex((d) => d.id === id)
  const deal = deals[index]
  const item = data.items.find((p) => p.row.id === id)
  if (!deal || !item) return null
  const lines: PursuitLine[] = item.lines.map((l, k) => ({
    id: `demo-line-${id}-${k}`,
    lineNo: k + 1,
    itemId: null,
    description: `Line ${k + 1} (invented)`,
    discipline: (l.discipline as PursuitLine['discipline']) ?? null,
    estimateMinor: deal.amountMinor === null ? null : Math.round(deal.amountMinor / item.lines.length),
    expectedMarginBp: l.marginBp,
    profitability: rateMargin(l.marginBp, DEMO_RULES.profitability),
  }))
  return {
    deal: {
      id: deal.id,
      name: deal.name,
      account: deal.account,
      owner: deal.owner,
      stage: deal.stage,
      amountMinor: deal.amountMinor,
      winnability: item.row.winnability,
      expectedCloseOn: deal.expectedCloseOn,
      version: deal.version,
      archivedAt: deal.archivedAt,
      canEdit: deal.canEdit,
      isSample: deal.isSample,
      createdAt: deal.createdAt,
    },
    region: item.row.region,
    territory: item.row.territory,
    customerTier: rateTier(deal.amountMinor, DEMO_RULES.tier),
    lines,
    followUps: demo.activities.filter((a) => a.deal?.id === id && !a.doneAt).map((a) => ({ id: a.id, subject: a.subject, dueOn: a.dueOn, assignedTo: a.assignedTo.name })),
    quotes: salesRead ? demo.quotes.filter((q) => q.deal?.id === id).map((q) => ({ id: q.id, number: q.number === null ? null : Number(q.number), status: q.status })) : null,
    orders: salesRead ? demo.orders.filter((o) => o.deal?.id === id).map((o) => ({ id: o.id, number: o.number === null ? null : Number(o.number), status: o.status, customerPoNo: null, customerPoOn: null })) : null,
    thread: threadFor(demo, deal, index),
  }
}

export const demoThread = (demo: Demo, deals: DealRow[], id: string): ThreadEntry[] | null => {
  const i = deals.findIndex((d) => d.id === id)
  return i < 0 ? null : threadFor(demo, deals[i]!, i)
}

/** A demo thread entry as a feed item. The demo logs no calls or tasks of its own. */
export function demoFeedItem(e: ThreadEntry, pursuit: { id: string; name: string } | null): FeedItem {
  return {
    id: e.id,
    type: e.kind === 'post' ? 'message' : e.kind,
    origin: 'pursuit',
    at: e.createdAt,
    actor: e.actor,
    body: e.body,
    subject: null,
    fromStage: e.fromStage,
    toStage: e.toStage,
    task: null,
    pursuit,
  }
}
