import { Pill, type Tone } from '@/components/ui/Chip'
import { STATUS_TONES } from '@/features/accounting/documentsApi'
import type { PoStatus, Receipt, ReceivingState } from './api'
import { billLabel, PO_LABELS, RECEIVING_LABELS } from './poLabels'

const TONES: Record<PoStatus, Tone> = { draft: 'neutral', submitted: 'accent', approved: 'good', rejected: 'bad', cancelled: 'neutral' }
const RECEIVING_TONES: Record<ReceivingState, Tone> = { open: 'neutral', partial: 'warn', received: 'good' }

export function PoStatusPill({ status }: { status: PoStatus }) {
  return <Pill tone={TONES[status]}>{PO_LABELS[status]}</Pill>
}

export function ReceivingPill({ state }: { state: ReceivingState }) {
  return <Pill tone={RECEIVING_TONES[state]}>{RECEIVING_LABELS[state]}</Pill>
}

export function BillStatusPill({ bill }: { bill: Receipt['bill'] }) {
  if (!bill) return <Pill tone="neutral">None</Pill>
  return <Pill tone={bill.status ? STATUS_TONES[bill.status] : 'neutral'}>{billLabel(bill)}</Pill>
}
