import type { MenuItem } from '@/app/Sidebar'

export const GROUPS: { id: MenuItem['group']; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'system', label: 'System' },
]

export const SIDEBAR_ID = 'app-sidebar'
