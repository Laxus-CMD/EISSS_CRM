import { Pill, type Tone } from '@/components/ui/Chip'
import type { ProjectStatus } from './api'
import { PROJECT_LABELS } from './projectLabels'

const TONES: Record<ProjectStatus, Tone> = { active: 'good', on_hold: 'warn', closed: 'neutral' }

export function ProjectStatusPill({ status }: { status: ProjectStatus }) {
  return <Pill tone={TONES[status]}>{PROJECT_LABELS[status]}</Pill>
}
