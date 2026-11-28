import type { DueGroup } from '@shared/due'
import { get, qs } from '@/lib/api'

export type InvoiceStatus = 'open' | 'partial' | 'paid' | 'voided'

export interface InvoiceRow {
  id: string
  entityId: string
  isSample: boolean
  number: string
  entryOn: string
  dueOn: string
  totalMinor: string
  outstandingMinor: string
  status: InvoiceStatus
  group?: DueGroup
}

export interface ReceiptRow {
  id: string
  entityId: string
  isSample: boolean
  number: string
  entryOn: string
  totalMinor: string
  appliesToId: string | null
  appliesToNumber: string | null
  status: 'received' | 'voided'
}

export interface AccountMoneyData {
  asOf: string
  invoices: { items: InvoiceRow[]; total: number }
  receipts: { items: ReceiptRow[]; total: number }
  summary: { invoicedMinor: string; receivedMinor: string; balanceMinor: string; openCount: number; overdueMinor: string; overdueCount: number }
}

export const RECEIVABLES_PAGE_SIZE = 50

export const receivablesApi = {
  forAccount: (id: string, offset = 0) => get<AccountMoneyData>(`/receivables/accounts/${id}${qs({ limit: RECEIVABLES_PAGE_SIZE, offset })}`),
}
