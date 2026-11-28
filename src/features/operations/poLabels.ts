import type { PoStatus } from './api'

export const PO_LABELS: Record<PoStatus, string> = { draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' }
