import type { FailedSave } from '@/store/useSaveStore'

export interface ActionItem {
  id: 'overdue-follow-ups' | 'overdue-collections' | 'overdue-bills' | 'inactive-login' | 'ownerless-accounts' | 'no-department'
  urgent: boolean
  title: string
  detail: string
  count: number
  more?: number
  items: { kind: 'employee' | 'account'; id: string; label: string }[]
}

export type Focus =
  | { kind: 'failed-save'; title: string; detail: string }
  | { kind: 'action'; title: string; detail: string; action: ActionItem }
  | { kind: 'unknown'; title: string; detail: string }
  | { kind: 'all-clear'; title: string; detail: string }

/**
 * What the focus banner says, in order: a failed save first (the person may think it is saved),
 * then the most urgent action item, then an all-clear. If Overview could not load, it says so
 * instead of claiming all is clear.
 */
export function focusFor(failed: FailedSave[], actions: ActionItem[] | null, loadError: string | null, roleNote: string): Focus {
  if (failed.length) {
    const latest = failed[0]!
    return {
      kind: 'failed-save',
      title: failed.length === 1 ? `Not saved: ${latest.label}` : `${failed.length} changes are not saved`,
      detail: `${latest.reason} Open it again and save, or dismiss this if you meant to drop it.`,
    }
  }
  if (actions === null) {
    return { kind: 'unknown', title: 'Could not check what needs action', detail: loadError ?? 'Overview did not load.' }
  }
  const next = [...actions].sort((a, b) => Number(b.urgent) - Number(a.urgent))[0]
  if (next) return { kind: 'action', title: next.title, detail: next.detail, action: next }
  return { kind: 'all-clear', title: 'Nothing needs your action right now', detail: roleNote }
}

/** What the all-clear adds, by role: what will appear here once it is built. */
export function roleNote(roles: string[]): string {
  if (roles.includes('sales_rep') || roles.includes('sales_manager') || roles.includes('director')) {
    return 'No overdue follow-ups. Set one from any lead, account or deal.'
  }
  if (roles.includes('finance_staff') || roles.includes('finance_approver')) return 'No overdue collections or bills. Approvals will show here from Phase 3.'
  if (roles.includes('operations')) return 'Orders, receiving and stock alerts will show here from Phase 4.'
  if (roles.includes('hr')) return 'Leave requests will show here from Phase 5.'
  return 'Your own leave requests will show here from Phase 5.'
}
