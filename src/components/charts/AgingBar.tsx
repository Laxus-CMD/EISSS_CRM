import { DUE_GROUPS, type DueGroup } from '@shared/due'
import { cn } from '@/lib/cn'

const FILL: Record<DueGroup, string> = {
  overdue: 'bg-bad',
  today: 'bg-warn',
  'this-week': 'bg-chart',
  later: 'bg-line-strong',
}

/**
 * One stacked bar of money by due group, drawn from the full per-group amounts (never from the
 * capped item list). It is decorative: the counts and the table beside it say the same in text.
 * Draws nothing when there is no money, so it never shows an empty or invented shape.
 */
export function AgingBar({ amountMinor }: { amountMinor: Record<DueGroup, string> }) {
  const parts = DUE_GROUPS.map((g) => ({ id: g.id, v: Number(amountMinor[g.id]) })).map((p) => ({ ...p, v: Number.isFinite(p.v) && p.v > 0 ? p.v : 0 }))
  const total = parts.reduce((s, p) => s + p.v, 0)
  if (total <= 0) return null
  return (
    <div className="mb-3 flex h-2 gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
      {parts
        .filter((p) => p.v > 0)
        .map((p) => (
          <span key={p.id} className={cn('bar-grow-x h-full min-w-[3px] first:rounded-l-full last:rounded-r-full', FILL[p.id])} style={{ flexGrow: p.v, flexBasis: 0 }} />
        ))}
    </div>
  )
}
