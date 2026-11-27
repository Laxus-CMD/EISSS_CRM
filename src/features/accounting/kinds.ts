/** Document kinds as the app shows them. The database kind `payment` is a bill payment. */
export type DocumentKind = 'invoice' | 'receipt' | 'bill' | 'expense' | 'payment'
export const KIND_LABELS: Record<DocumentKind, string> = {
  invoice: 'Invoice', receipt: 'Receipt', bill: 'Bill', expense: 'Expense', payment: 'Bill payment',
}
