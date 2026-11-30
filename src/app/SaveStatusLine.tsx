// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { Dot } from '@/components/ui/Chip'
import { useSaveStore, useSaveStatus, type SaveStatus } from '@/store/useSaveStore'

const LINES: Record<SaveStatus, { short: string; color: string }> = {
  saved: { short: 'All changes saved', color: 'var(--color-good)' },
  saving: { short: 'Saving…', color: 'var(--color-warn)' },
  'not-saved': { short: 'Not saved', color: 'var(--color-bad)' },
}

/** Where your latest change is: saved, saving or not saved. Words first, the dot only helps. */
export function SaveStatusLine() {
  const status = useSaveStatus()
  const failed = useSaveStore((s) => s.failed.length)
  const line = LINES[status]
  return (
    <span role="status" aria-live="polite" className="flex items-center gap-1.5 truncate" data-save-status={status} title={line.short}>
      <Dot color={line.color} className="size-2 lg:group-data-[collapsed=true]/side:size-2.5" />
      <span className="truncate lg:group-data-[collapsed=true]/side:sr-only">{status === 'not-saved' && failed > 1 ? `${failed} changes not saved` : line.short}</span>
    </span>
  )
}
