import { formatPeso } from '@shared/money'
import { Pill, type Tone } from '@/components/ui/Chip'
import type { Rating } from '@/features/pursuits/api'
import { RATING_LABEL } from '@/features/pursuits/filters'

const TONE: Record<Rating, Tone> = { high: 'good', medium: 'accent', low: 'warn', unclassified: 'neutral' }

/** A rating in words. Unclassified is its own state, not a low rating. */
export function RatingPill({ value, label }: { value: Rating; label?: string }) {
  return (
    <Pill tone={TONE[value]} className={value === 'unclassified' ? 'italic' : undefined}>
      {label ? `${label}: ` : ''}
      {RATING_LABEL[value]}
    </Pill>
  )
}

/** An estimate in pesos, or plain words when there is none. A missing estimate is never shown as zero. */
export function Estimate({ minor, className }: { minor: number | null; className?: string }) {
  if (minor === null) return <span className={`text-faint ${className ?? ''}`}>No estimate</span>
  return <span className={`num ${className ?? ''}`}>{formatPeso(minor)}</span>
}
