import { Pill, type Tone } from '@/components/ui/Chip'
import type { Quote, QuoteStatus } from './api'
import { quoteStatusLabel } from './quoteMath'

const TONES: Record<QuoteStatus, Tone> = { draft: 'neutral', sent: 'accent', accepted: 'good', rejected: 'bad', cancelled: 'neutral' }

/** Expired is computed by the server from valid until. It shows in place of Sent. */
export function QuoteStatusPill({ quote }: { quote: Pick<Quote, 'status' | 'expired'> }) {
  return <Pill tone={quote.expired ? 'warn' : TONES[quote.status]}>{quoteStatusLabel(quote)}</Pill>
}
