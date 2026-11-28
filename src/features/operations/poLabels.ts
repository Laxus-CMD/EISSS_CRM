import { STATUS_LABELS } from '@/features/accounting/documentsApi'
import type { PoStatus, Receipt, ReceivingState } from './api'

export const PO_LABELS: Record<PoStatus, string> = { draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' }

export const RECEIVING_LABELS: Record<ReceivingState, string> = { open: 'Nothing received', partial: 'Partly received', received: 'Fully received' }

/** None until finance makes a bill from the receipt, then the live state of that bill. */
export const billLabel = (bill: Receipt['bill']) => (!bill ? 'None' : bill.status === 'draft' ? 'Draft bill' : bill.status ? STATUS_LABELS[bill.status] : 'Bill')
