import type { Tone } from '@/components/ui/Chip'
import { get, post, qs } from '@/lib/api'
import type { DocumentKind } from './kinds'

export const DOCUMENT_PAGE_SIZE = 50

export type DocumentStatus = 'draft' | 'awaiting_approval' | 'approved' | 'posted' | 'voided'

export const STATUS_LABELS: Record<DocumentStatus, string> = {
  draft: 'Draft', awaiting_approval: 'Awaiting approval', approved: 'Approved', posted: 'Posted', voided: 'Voided',
}

export interface DocumentSummary {
  id: string
  kind: DocumentKind
  status: DocumentStatus
  accountId: string
  accountName: string | null
  dealId: string | null
  dealName: string | null
  entryOn: string
  dueOn: string | null
  memo: string
  appliesTo: string | null
  creator: string
  approver: string | null
  journalId: string | null
  number: string | null
  netMinor: string
  taxMinor: string
  totalMinor: string
  version: number
  voidedAt: string | null
  voidJournalId: string | null
  voidReason: string | null
  isSample: boolean
  /** For posted invoices and bills: what live receipts or bill payments have applied. */
  settledMinor: string | null
}

export interface DocumentDetail extends DocumentSummary {
  payload: { items: { description: string; netMinor: string }[]; taxCode?: string }
}

export interface DocumentFilter { kind?: DocumentKind; status?: DocumentStatus; account?: string; open?: boolean; offset?: number }

export interface NewDocument {
  requestId: string
  kind: DocumentKind
  accountId: string
  dealId?: string
  appliesTo?: string
  entryOn: string
  dueOn?: string
  memo: string
  taxCode?: string
  items: { description: string; netMinor: string }[]
}

export interface Party { id: string; name: string }
export interface DealOption { id: string; name: string }
export interface JournalView { id: string; memo: string; entryOn: string; lines: { accountId: string; debitMinor: string; creditMinor: string }[] }

/** The customer or supplier a document kind needs. */
export const partyKind = (kind: DocumentKind): 'customer' | 'supplier' => (kind === 'invoice' || kind === 'receipt' ? 'customer' : 'supplier')

/** Today as YYYY-MM-DD in the company time zone, or '' until the zone is known. Never the browser's zone. */
export function todayIn(timeZone: string | null): string {
  return timeZone ? new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) : ''
}

/** What is left to settle on a posted invoice or bill, in centavos as text. */
export const openBalance = (d: Pick<DocumentSummary, 'totalMinor' | 'settledMinor'>) => String(BigInt(d.totalMinor) - BigInt(d.settledMinor ?? '0'))

export const documentsApi = {
  list: (path: string, f: DocumentFilter, limit = DOCUMENT_PAGE_SIZE) =>
    get<{ documents: DocumentSummary[]; total: number }>(`${path}/documents${qs({ ...f, open: f.open ? 'true' : undefined, limit })}`),
  get: (path: string, id: string) => get<{ document: DocumentDetail }>(`${path}/documents/${id}`),
  create: (path: string, body: NewDocument) => post<{ document: DocumentDetail }>(`${path}/documents`, body),
  approve: (path: string, d: { id: string; version: number }) => post<{ document: DocumentDetail }>(`${path}/documents/${d.id}/approve`, { version: d.version }),
  post: (path: string, d: { id: string; version: number }) => post<{ document: DocumentDetail }>(`${path}/documents/${d.id}/post`, { version: d.version }),
  void: (path: string, d: { id: string; version: number }, body: { requestId: string; voidOn: string; reason: string }) =>
    post<{ document: DocumentDetail }>(`${path}/documents/${d.id}/void`, { version: d.version, ...body }),
  journal: (path: string, id: string) => get<{ journal: JournalView }>(`${path}/journals/${id}`),
  parties: (kind: 'customer' | 'supplier', q: string) => get<{ accounts: Party[] }>(`/accounts${qs({ kind, q, limit: 20 })}`),
  deals: (accountId: string) => get<{ deals: DealOption[] }>(`/deals${qs({ account: accountId, limit: 200 })}`),
}

export const STATUS_TONES: Record<DocumentStatus, Tone> = { draft: 'neutral', awaiting_approval: 'warn', approved: 'accent', posted: 'good', voided: 'bad' }
