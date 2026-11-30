import { get, patch, post, put, qs } from '@/lib/api'
import type { PursuitFilters } from '@/features/pursuits/filters'

export type Rating = 'high' | 'medium' | 'low' | 'unclassified'
export type DateBasis = 'created' | 'expected_close' | 'customer_po'
export const DISCIPLINES = ['automation', 'electrical', 'mechanical', 'asset_optimization'] as const
export type Discipline = (typeof DISCIPLINES)[number]

export interface PursuitRow {
  id: string
  /** The deal's version, for moving its stage or changing it safely. */
  version: number
  name: string
  account: { id: string; name: string }
  owner: { id: string; name: string; isActive: boolean }
  stage: { id: string; name: string; kind: string; position: number }
  amountMinor: number | null
  winnability: Rating
  expectedCloseOn: string | null
  createdOn: string
  customerPoOn: string | null
  /** The date the active date basis uses. */
  dateOn: string | null
  region: { id: string; code: string; name: string } | null
  territory: { id: string; name: string; provisional: boolean } | null
  disciplines: string[]
  profitability: Rating[]
  customerTier: Rating
  lineCount: number
  nextFollowUpOn: string | null
  canEdit: boolean
}

export interface StageTotal {
  stageId: string
  name: string
  kind: string
  position: number
  pursuits: number
  /** Sum of the estimates that exist. A pursuit with no estimate is counted but not summed. */
  totalMinor: number
  withAmount: number
}

export interface PursuitList {
  pursuits: PursuitRow[]
  total: number
  dateBasis: DateBasis
  stages: StageTotal[]
}

export interface ThreadEntry {
  id: string
  kind: 'post' | 'stage_change' | 'system'
  body: string | null
  actor: { id: string; name: string }
  fromStage: { id: string; name: string } | null
  toStage: { id: string; name: string } | null
  createdAt: string
}

export type FeedType = 'message' | 'stage_change' | 'system' | 'call' | 'email' | 'meeting' | 'note' | 'task'
export interface FeedItem {
  id: string
  type: FeedType
  origin: 'pursuit' | 'lead'
  at: string
  actor: { id: string; name: string } | null
  body: string | null
  subject: string | null
  fromStage: { id: string; name: string } | null
  toStage: { id: string; name: string } | null
  task: { owner: { id: string; name: string }; dueOn: string; doneAt: string | null; canComplete: boolean; version: number } | null
  pursuit: { id: string; name: string } | null
}

export interface PursuitLine {
  id: string
  lineNo: number
  itemId: string | null
  description: string
  discipline: Discipline | null
  estimateMinor: number | null
  expectedMarginBp: number | null
  profitability: Rating
}

export interface LineInput {
  itemId: string | null
  description: string
  discipline: Discipline | null
  estimateMinor: number | null
  expectedMarginBp: number | null
}

export interface PursuitDetail {
  deal: {
    id: string
    name: string
    account: { id: string; name: string }
    owner: { id: string; name: string; isActive: boolean }
    stage: { id: string; name: string; kind: string }
    amountMinor: number | null
    winnability: 'high' | 'medium' | 'low' | null
    expectedCloseOn: string | null
    version: number
    archivedAt: string | null
    canEdit: boolean
    isSample: boolean
    createdAt: string
  }
  region: { id: string; code: string; name: string } | null
  territory: { id: string; name: string; provisional: boolean } | null
  customerTier: Rating
  lines: PursuitLine[]
  followUps: { id: string; subject: string; dueOn: string | null; assignedTo: string }[]
  quotes: { id: string; number: number | null; status: string }[] | null
  orders: { id: string; number: number | null; status: string; customerPoNo: string | null; customerPoOn: string | null }[] | null
  thread: ThreadEntry[]
}

export interface TerritoryRegions {
  territories: { id: string; name: string; provisional: boolean; regions: { id: string; code: string; name: string; provisional: boolean }[] }[]
}

/** Filters as the server reads them: lists joined with commas, and nothing for an unset filter. */
export function listParams(f: PursuitFilters, limit = 500, offset = 0) {
  return {
    q: f.q || undefined,
    territory: f.territory.join(',') || undefined,
    region: f.region.join(',') || undefined,
    account: f.account.join(',') || undefined,
    stage: f.stage.join(',') || undefined,
    winnability: f.winnability.join(',') || undefined,
    profitability: f.profitability.join(',') || undefined,
    tier: f.tier.join(',') || undefined,
    discipline: f.discipline.join(',') || undefined,
    year: f.year,
    month: f.year === undefined ? undefined : f.month,
    basis: f.basis,
    sort: f.sort,
    group: f.group,
    limit,
    offset: offset || undefined,
  }
}

export const pursuitsApi = {
  /** The board reads up to 500 at once. The table asks for one page at a time. Stage totals always count every match. */
  list: (f: PursuitFilters, page: { limit?: number; offset?: number } = {}) => get<PursuitList>(`/pursuits${qs(listParams(f, page.limit, page.offset))}`),
  detail: (id: string) => get<PursuitDetail>(`/pursuits/${id}`),
  saveLines: (id: string, lines: LineInput[]) => put<{ lines: PursuitLine[] }>(`/pursuits/${id}/lines`, { lines }),
  post: (id: string, body: string) => post<{ entry: ThreadEntry }>(`/pursuits/${id}/thread`, { body }),
  regions: () => get<TerritoryRegions>('/regions'),
  setRegion: (accountId: string, version: number, regionId: string | null) => put<{ account: { id: string; version: number } }>(`/accounts/${accountId}/region`, { version, regionId }),
  account: (accountId: string) => get<{ account: { id: string; version: number } }>(`/accounts/${accountId}`),
  /** A stage move is a deal update. The database then logs it in the thread. */
  /** Both the board's drag and the Move to control come here. A refusal is a 422 whose `fields.stageId` says what to fix. */
  moveStage: (dealId: string, version: number, stageId: string) => post<{ deal: { version: number } }>(`/pursuits/${dealId}/move`, { toStageId: stageId, version }),
  feed: (id: string) => get<{ feed: FeedItem[] }>(`/pursuits/${id}/feed`),
  customerFeed: (accountId: string) => get<{ feed: FeedItem[] }>(`/pursuits/feed?account=${accountId}`),
  log: (id: string, body: { kind: 'call' | 'email' | 'meeting' | 'note' | 'task'; subject: string; notes: string | null; dueOn: string | null }) => post<{ activity: { id: string } }>(`/pursuits/${id}/activities`, body),
  markDone: (activityId: string, version: number) => post<{ activity: { id: string } }>(`/activities/${activityId}/done`, { version }),
  setWinnability: (dealId: string, version: number, winnability: 'high' | 'medium' | 'low' | null) => patch<{ deal: { version: number } }>(`/deals/${dealId}`, { version, winnability }),
}
