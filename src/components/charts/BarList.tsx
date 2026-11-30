import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface BarRow {
  id: string
  label: string
  /** What the bar length encodes. Negative and non-finite values draw no bar. */
  value: number
  /** The exact figure, as text. */
  valueLabel: ReactNode
  /** Context under the label, such as a deal count. Also read by screen readers. */
  meta?: string
  href?: string
}

/**
 * Horizontal bars for comparing categories on one shared scale (position along a common axis is
 * the most accurate encoding to read). Pure CSS and SVG-free, so it needs no layout measuring.
 * The exact figure is always printed on the row, so nothing depends on hover. Rows link when given an href.
 */
export function BarList({ rows, label, className }: { rows: BarRow[]; label: string; className?: string }) {
  const max = rows.reduce((m, r) => (Number.isFinite(r.value) && r.value > m ? r.value : m), 0)
  return (
    <ul className={cn('m-0 flex list-none flex-col gap-1 p-0', className)} aria-label={label}>
      {rows.map((r) => {
        const pct = max > 0 && Number.isFinite(r.value) && r.value > 0 ? Math.max((r.value / max) * 100, 1.5) : 0
        const body = (
          <>
            <span className="flex min-w-0 items-baseline justify-between gap-3 text-[13px]">
              <span className="truncate">{r.label}</span>
              <span className="num shrink-0 font-medium">{r.valueLabel}</span>
            </span>
            <span className="relative mt-1.5 block h-1.5 overflow-hidden rounded-full bg-chart-track" aria-hidden="true">
              <span
                className="bar-grow absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-chart/45 to-chart"
                style={{
                  width: `${pct}%`,
                  opacity: pct ? 1 : 0,
                  boxShadow: r.value === max && max > 0 ? '0 0 14px color-mix(in srgb, var(--color-chart) 55%, transparent)' : undefined,
                }}
              />
            </span>
            {r.meta ? <span className="mt-1 block text-xs text-faint">{r.meta}</span> : null}
          </>
        )
        const cls = 'block rounded-lg px-2.5 py-2 -mx-2.5 transition-colors duration-[var(--dur-hover)] hover:bg-fill/60 focus-visible:bg-fill/60'
        return (
          <li key={r.id}>
            {r.href ? (
              <a href={r.href} className={cls}>
                {body}
              </a>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
