import type { ProjectStatus } from './api'

export const PROJECT_LABELS: Record<ProjectStatus, string> = { active: 'Active', on_hold: 'On hold', closed: 'Closed' }
