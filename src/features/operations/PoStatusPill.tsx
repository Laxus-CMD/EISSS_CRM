import { Pill, type Tone } from '@/components/ui/Chip'
import type { PoStatus } from './api'
import { PO_LABELS } from './poLabels'

const TONES: Record<PoStatus, Tone> = { draft: 'neutral', submitted: 'accent', approved: 'good', rejected: 'bad', cancelled: 'neutral' }

export function PoStatusPill({ status }: { status: PoStatus }) {
  return <Pill tone={TONES[status]}>{PO_LABELS[status]}</Pill>
}
