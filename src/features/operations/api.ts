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
  /** Stock movements exist, so the unit and stock tracking are locked. */
  hasMovements: boolean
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
  /** The order made from this quote, if any. */
  orderId: string | null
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
  list: (f: { q?: string; status?: QuoteFilterStatus; ordered?: 'yes' | 'no'; offset?: number }) =>
    get<{ quotes: Quote[]; total: number }>(`/operations/quotes${qs({ ...f, limit: QUOTE_PAGE_SIZE })}`),
  get: (id: string) => get<{ quote: Quote }>(`/operations/quotes/${id}`),
  create: (body: QuoteBody & { requestId: string; accountId: string }) => post<{ quote: Quote }>('/operations/quotes', body),
  replace: (id: string, version: number, body: QuoteBody) => put<{ quote: Quote }>(`/operations/quotes/${id}`, { version, ...body }),
  move: (id: string, version: number, move: QuoteMove) => post<{ quote: Quote }>(`/operations/quotes/${id}/${move}`, { version }),
  customers: (q: string) => get<{ accounts: { id: string; name: string }[] }>(`/accounts${qs({ kind: 'customer', q, limit: 20 })}`),
  deals: (accountId: string) => get<{ deals: { id: string; name: string }[] }>(`/deals${qs({ account: accountId, limit: 200 })}`),
}

export type OrderStatus = 'draft' | 'confirmed' | 'cancelled'
export type InvoiceState = 'draft' | 'awaiting_approval' | 'approved' | 'posted' | 'voided'

export interface OrderInvoice {
  entityId: string
  documentId: string
  /** Null if accounting no longer holds the document. */
  status: InvoiceState | null
  number: string | null
  totalMinor: string | null
}

export interface SalesOrder {
  id: string
  number: string | null
  status: OrderStatus
  account: { id: string; name: string | null }
  deal: { id: string; name: string | null } | null
  quote: { id: string; number: string | null } | null
  orderedOn: string
  memo: string | null
  lineCount: number
  totalMinor: string
  invoice: OrderInvoice | null
  isSample: boolean
  version: number
  createdAt: string
  updatedAt: string
  canEdit: boolean
  canInvoice: boolean
  lines?: QuoteLine[]
}

export interface OrderBody {
  dealId: string | null
  orderedOn: string
  memo: string | null
  lines: QuoteLineBody[]
}

export interface InvoiceBody {
  requestId: string
  entityId: string
  entryOn: string
  dueOn?: string
  taxCode?: string
  memo?: string
}

export type InvoicedFilter = 'yes' | 'no'
export type OrderMove = 'confirm' | 'cancel'

export const ordersApi = {
  list: (f: { q?: string; status?: OrderStatus; invoiced?: InvoicedFilter; offset?: number }) =>
    get<{ orders: SalesOrder[]; total: number }>(`/operations/sales-orders${qs({ ...f, limit: QUOTE_PAGE_SIZE })}`),
  get: (id: string) => get<{ order: SalesOrder }>(`/operations/sales-orders/${id}`),
  create: (body: Omit<OrderBody, 'orderedOn'> & { orderedOn?: string; requestId: string; accountId: string }) => post<{ order: SalesOrder }>('/operations/sales-orders', body),
  fromQuote: (body: { requestId: string; quoteId: string; orderedOn?: string }) => post<{ order: SalesOrder }>('/operations/sales-orders', body),
  replace: (id: string, version: number, body: OrderBody) => put<{ order: SalesOrder }>(`/operations/sales-orders/${id}`, { version, ...body }),
  move: (id: string, version: number, move: OrderMove) => post<{ order: SalesOrder }>(`/operations/sales-orders/${id}/${move}`, { version }),
  invoice: (id: string, body: InvoiceBody) => post<{ order: SalesOrder }>(`/operations/sales-orders/${id}/invoice`, body),
}

export type ReceivingState = 'open' | 'partial' | 'received'

/** A PO line. The receiving fields are summed from receipt lines, never stored. */
export interface PoLine extends QuoteLine {
  /** The PO line id. A receipt names its lines by it. */
  id: string
  /** Thousandths of a unit, as text. */
  receivedMilli: string
  remainingMilli: string
  /** Receiving adds to stock for this line. */
  tracksStock: boolean
}

export type PoStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled'

export interface PurchaseOrder {
  id: string
  number: string | null
  status: PoStatus
  supplier: { id: string; name: string | null }
  /** The project this order's cost belongs to. Only a draft can change it. */
  project: { id: string; code: string; name: string } | null
  orderedOn: string
  expectedOn: string | null
  memo: string | null
  lineCount: number
  totalMinor: string
  /** Derived from receipts. Null unless the PO is approved. */
  receiving: ReceivingState | null
  submittedBy: string | null
  submittedAt: string | null
  decidedBy: string | null
  decidedAt: string | null
  rejectReason: string | null
  isSample: boolean
  version: number
  createdBy: string
  createdAt: string
  updatedAt: string
  /** The actor holds purchasingWrite. */
  canEdit: boolean
  /** The actor may approve or reject it now: submitted, and not made or submitted by them. */
  canDecide: boolean
  lines?: PoLine[]
}

export interface PoBody {
  projectId?: string | null
  orderedOn: string
  expectedOn: string | null
  memo: string | null
  lines: QuoteLineBody[]
}

export type PoMove = 'submit' | 'approve' | 'cancel'

export const posApi = {
  list: (f: { q?: string; status?: PoStatus; receiving?: ReceivingState; decidable?: 'yes'; offset?: number }) =>
    get<{ purchaseOrders: PurchaseOrder[]; total: number }>(`/operations/purchase-orders${qs({ ...f, limit: QUOTE_PAGE_SIZE })}`),
  get: (id: string) => get<{ purchaseOrder: PurchaseOrder }>(`/operations/purchase-orders/${id}`),
  create: (body: Omit<PoBody, 'orderedOn'> & { orderedOn?: string; requestId: string; supplierId: string }) => post<{ purchaseOrder: PurchaseOrder }>('/operations/purchase-orders', body),
  replace: (id: string, version: number, body: PoBody) => put<{ purchaseOrder: PurchaseOrder }>(`/operations/purchase-orders/${id}`, { version, ...body }),
  move: (id: string, version: number, move: PoMove) => post<{ purchaseOrder: PurchaseOrder }>(`/operations/purchase-orders/${id}/${move}`, { version }),
  reject: (id: string, version: number, reason: string) => post<{ purchaseOrder: PurchaseOrder }>(`/operations/purchase-orders/${id}/reject`, { version, reason }),
  suppliers: (q: string) => get<{ accounts: { id: string; name: string }[] }>(`/accounts${qs({ kind: 'supplier', q, limit: 20 })}`),
}

export interface StockRow {
  itemId: string
  sku: string
  name: string
  uom: string
  /** Thousandths of a unit, as text. */
  onHandMilli: string
  reorderLevelMilli: string | null
  belowReorder: boolean
  archived: boolean
}

export type MovementKind = 'receipt' | 'issue' | 'adjustment'

export interface StockMovement {
  id: string
  itemId: string
  kind: MovementKind
  /** Signed thousandths of a unit, as text. */
  qtyDeltaMilli: string
  occurredOn: string
  reason: string | null
  createdAt: string
}

export interface MovementBody {
  requestId: string
  itemId: string
  kind: 'issue' | 'adjustment'
  direction?: 'in' | 'out'
  qtyMilli: string
  occurredOn: string
  reason: string
}

export const STOCK_PAGE_SIZE = 50
export const MOVEMENT_PAGE_SIZE = 20

export const stockApi = {
  list: (f: { q?: string; belowReorder?: 'yes' | 'no'; includeZero?: 'yes' | 'no'; offset?: number }) =>
    get<{ stock: StockRow[]; total: number }>(`/operations/stock${qs({ ...f, limit: STOCK_PAGE_SIZE })}`),
  movements: (itemId: string, offset = 0) =>
    get<{ item: StockRow; movements: StockMovement[]; total: number }>(`/operations/stock/items/${itemId}/movements${qs({ offset, limit: MOVEMENT_PAGE_SIZE })}`),
  post: (body: MovementBody) => post<{ movement: StockMovement; onHandMilli: string }>('/operations/stock/movements', body),
}

export interface ReceiptLine {
  id: string
  lineNo: number
  poLineId: string
  poLineNo: number
  itemId: string | null
  itemSku: string | null
  description: string
  quantityMilli: string
  unitPriceMinor: number
  /** Quantity times the agreed price, exact, as text. */
  lineTotalMinor: string
  stockIn: boolean
}

export type BillState = 'draft' | 'awaiting_approval' | 'approved' | 'posted' | 'voided'

export interface Receipt {
  id: string
  number: string
  po: { id: string; number: string | null; supplier: { id: string; name: string | null } }
  receivedOn: string
  receivedBy: string
  memo: string | null
  supplierInvoiceRef: string | null
  totalMinor: string
  bill: { entityId: string; documentId: string; status: BillState | null; number: string | null; totalMinor: string | null } | null
  isSample: boolean
  version: number
  createdAt: string
  /** Finance staff may make a bill from a receipt with none. */
  canBill: boolean
  lines: ReceiptLine[]
}

export interface ReceiveBody {
  requestId: string
  receivedOn: string
  memo?: string
  supplierInvoiceRef?: string
  lines: { poLineId: string; quantityMilli: string }[]
}

export interface BillReceiptBody {
  requestId: string
  entityId: string
  entryOn: string
  dueOn?: string
  taxCode?: string
  memo?: string
}

export const receivingApi = {
  list: (poId: string) => get<{ receipts: Receipt[] }>(`/operations/purchase-orders/${poId}/receipts`),
  receive: (poId: string, body: ReceiveBody) => post<{ receipt: Receipt }>(`/operations/purchase-orders/${poId}/receipts`, body),
  bill: (id: string, body: BillReceiptBody) => post<{ receipt: Receipt }>(`/operations/receipts/${id}/bill`, body),
}

export type ProjectStatus = 'active' | 'on_hold' | 'closed'

export interface Project {
  id: string
  code: string
  name: string
  account: { id: string; name: string | null } | null
  status: ProjectStatus
  startsOn: string | null
  endsOn: string | null
  /** Whole centavos. Null means no budget set, which is not zero. */
  budgetMinor: number | null
  currency: 'PHP'
  memo: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface ProjectFields {
  code: string
  name: string
  accountId: string | null
  status: ProjectStatus
  startsOn: string | null
  endsOn: string | null
  budgetMinor: number | null
  memo: string | null
}

export interface TaggedDocument {
  documentId: string
  entityId: string
  kind: 'bill' | 'expense'
  status: BillState
  number: string | null
  entryOn: string
  /** Before tax, as text. */
  netMinor: string
  live: boolean
  taggedAt: string
}

/** Present only for people who can read Accounting. Never sent to anyone else. */
export interface ProjectActuals {
  asOf: string
  budgetMinor: number | null
  actualMinor: string
  /** Absent when no budget is set. */
  varianceMinor?: string
  pending: { count: number; netMinor: string }
  scheduled: { count: number; netMinor: string }
  counts: { actual: number; pending: number; scheduled: number; voided: number; total: number }
  isSample: boolean
  documents: TaggedDocument[]
  totalDocuments: number
  /** More tags exist than were read, so the figures cover only some of them. */
  truncated: boolean
}

export interface DocumentTag {
  documentId: string
  project: { id: string; code: string; name: string; status: ProjectStatus }
}

export const PROJECT_PAGE_SIZE = 50
export const TAGGED_PAGE_SIZE = 20

export const projectsApi = {
  list: (f: { q?: string; status?: ProjectStatus; archived?: boolean; offset?: number; limit?: number }) =>
    get<{ projects: Project[]; total: number }>(`/operations/projects${qs({ limit: PROJECT_PAGE_SIZE, ...f, archived: f.archived ? 'true' : undefined })}`),
  get: (id: string) => get<{ project: Project }>(`/operations/projects/${id}`),
  summary: (id: string, offset = 0) => get<{ project: Project; actuals?: ProjectActuals }>(`/operations/projects/${id}/summary${qs({ limit: TAGGED_PAGE_SIZE, offset })}`),
  create: (body: ProjectFields) => post<{ project: Project }>('/operations/projects', body),
  update: (id: string, version: number, body: Partial<ProjectFields>) => patch<{ project: Project }>(`/operations/projects/${id}`, { version, ...body }),
  archive: (id: string, version: number) => post<{ project: Project }>(`/operations/projects/${id}/archive`, { version }),
  restore: (id: string, version: number) => post<{ project: Project }>(`/operations/projects/${id}/restore`, { version }),
  tag: (projectId: string, body: { entityId: string; documentId: string }) => post<{ tag: DocumentTag }>(`/operations/projects/${projectId}/documents`, body),
  tagOf: (documentId: string) => get<{ tag: DocumentTag | null }>(`/operations/projects/documents/${documentId}`),
  accounts: (q: string) => get<{ accounts: { id: string; name: string }[] }>(`/accounts${qs({ q, limit: 20 })}`),
}
