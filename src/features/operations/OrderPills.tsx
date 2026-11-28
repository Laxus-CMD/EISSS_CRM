import { Pill, type Tone } from '@/components/ui/Chip'
import { STATUS_TONES } from '@/features/accounting/documentsApi'
import type { OrderStatus, SalesOrder } from './api'
import { invoiceLabel, LABELS } from './orderLabels'
const TONES: Record<OrderStatus, Tone> = { draft: 'neutral', confirmed: 'good', cancelled: 'neutral' }

export function OrderStatusPill({ status }: { status: OrderStatus }) {
  return <Pill tone={TONES[status]}>{LABELS[status]}</Pill>
}

export function InvoiceStatusPill({ invoice }: { invoice: SalesOrder['invoice'] }) {
  if (!invoice) return <Pill tone="neutral">None</Pill>
  return <Pill tone={invoice.status ? STATUS_TONES[invoice.status] : 'neutral'}>{invoiceLabel(invoice)}</Pill>
}
