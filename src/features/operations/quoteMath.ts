import { MAX_MILLI } from '@shared/quantity'
import type { Quote, QuoteStatus } from './api'

const LABELS: Record<QuoteStatus, string> = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected', cancelled: 'Cancelled' }

/** Expired is computed by the server and shows in place of Sent. */
export const quoteStatusLabel = (q: Pick<Quote, 'status' | 'expired'>) => (q.expired ? 'Expired' : LABELS[q.status])

/** One line total is at most this many centavos, the same cap the database holds. */
const MAX_LINE_MINOR = 100_000_000_000_000n

export type LineTotal = { ok: true; minor: bigint } | { ok: false; error: string }

/**
 * Quantity (thousandths) times unit price (centavos) over 1000, in BigInt. A line that would need
 * rounding is refused, the same rule the server and the database apply.
 */
export function lineTotal(milli: bigint, priceMinor: number): LineTotal {
  if (milli <= 0n || milli > MAX_MILLI) return { ok: false, error: 'Enter a quantity above zero.' }
  const product = milli * BigInt(priceMinor)
  if (product % 1000n !== 0n) return { ok: false, error: 'This line needs rounding, set by accountant. Change the quantity or the price.' }
  const total = product / 1000n
  if (total > MAX_LINE_MINOR) return { ok: false, error: 'This line is too large. A line total is at most ₱1,000,000,000,000.00.' }
  return { ok: true, minor: total }
}
