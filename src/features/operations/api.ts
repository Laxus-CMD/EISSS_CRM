import { get, patch, post, put, qs } from '@/lib/api'

export type ItemKind = 'goods' | 'service'

export interface Item {
  id: string
  sku: string
  name: string
  description: string | null
  kind: ItemKind
  uom: string
  tracksStock: boolean
  salePriceMinor: number | null
  /** Thousandths of a unit, as text. */
  reorderLevelMilli: string | null
  currency: 'PHP'
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export type ItemFields = Pick<Item, 'sku' | 'name' | 'description' | 'kind' | 'uom' | 'tracksStock' | 'salePriceMinor' | 'reorderLevelMilli'>

export const itemsApi = {
  list: (f: { q?: string; kind?: ItemKind; archived?: boolean; offset?: number }) =>
    get<{ items: Item[]; total: number }>(`/operations/items${qs({ ...f, archived: f.archived ? 'true' : undefined, limit: 50 })}`),
  create: (body: ItemFields) => post<{ item: Item }>('/operations/items', body),
  update: (id: string, version: number, body: Partial<ItemFields>) => patch<{ item: Item }>(`/operations/items/${id}`, { version, ...body }),
  archive: (id: string, version: number) => post<{ item: Item }>(`/operations/items/${id}/archive`, { version }),
  restore: (id: string, version: number) => post<{ item: Item }>(`/operations/items/${id}/restore`, { version }),
}

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'cancelled'

export interface QuoteLine {
  lineNo: number
  itemId: string | null
  itemSku: string | null
  description: string
  /** Thousandths of a unit, as text. */
  quantityMilli: string
  unitPriceMinor: number
  /** Whole centavos, as text. */
  lineTotalMinor: string
}

export interface Quote {
  id: string
  number: string | null
  status: QuoteStatus
  /** Computed by the server: sent and past its valid until date. */
  expired: boolean
  account: { id: string; name: string | null }
  deal: { id: string; name: string | null } | null
  validUntil: string | null
  memo: string | null
  lineCount: number
  totalMinor: string
  isSample: boolean
  version: number
  createdAt: string
  updatedAt: string
  canEdit: boolean
  lines?: QuoteLine[]
}

export interface QuoteLineBody {
  itemId: string | null
  description: string
  quantityMilli: string
  unitPriceMinor: number
}

export interface QuoteBody {
  dealId: string | null
  validUntil: string | null
  memo: string | null
  lines: QuoteLineBody[]
}

export type QuoteMove = 'send' | 'accept' | 'reject' | 'cancel'
export type QuoteFilterStatus = QuoteStatus | 'expired'

export const QUOTE_PAGE_SIZE = 50

export const quotesApi = {
  list: (f: { q?: string; status?: QuoteFilterStatus; offset?: number }) =>
    get<{ quotes: Quote[]; total: number }>(`/operations/quotes${qs({ ...f, limit: QUOTE_PAGE_SIZE })}`),
  get: (id: string) => get<{ quote: Quote }>(`/operations/quotes/${id}`),
  create: (body: QuoteBody & { requestId: string; accountId: string }) => post<{ quote: Quote }>('/operations/quotes', body),
  replace: (id: string, version: number, body: QuoteBody) => put<{ quote: Quote }>(`/operations/quotes/${id}`, { version, ...body }),
  move: (id: string, version: number, move: QuoteMove) => post<{ quote: Quote }>(`/operations/quotes/${id}/${move}`, { version }),
  customers: (q: string) => get<{ accounts: { id: string; name: string }[] }>(`/accounts${qs({ kind: 'customer', q, limit: 20 })}`),
  deals: (accountId: string) => get<{ deals: { id: string; name: string }[] }>(`/deals${qs({ account: accountId, limit: 200 })}`),
}
