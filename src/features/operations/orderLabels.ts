import { STATUS_LABELS } from '@/features/accounting/documentsApi'
import type { OrderStatus, SalesOrder } from './api'

export const LABELS: Record<OrderStatus, string> = { draft: 'Draft', confirmed: 'Confirmed', cancelled: 'Cancelled' }

/** None until finance turns the order into an invoice, then the live state of that invoice. */
export const invoiceLabel = (invoice: SalesOrder['invoice']) => (!invoice ? 'None' : invoice.status === 'draft' ? 'Draft invoice' : invoice.status ? STATUS_LABELS[invoice.status] : 'Invoice')
