import { niceScale } from '@/components/charts/scale'
import { cn } from '@/lib/cn'

export type ColumnTone = 'accent' | 'bad' | 'warn' | 'muted'

export interface Column {
  id: string
  label: string
  /** Under the label, such as a deal count. */
  caption?: string
  /** What the bar height encodes. Negative and non-finite values draw no bar. */
  value: number
  /** The exact figure as text. Printed over the bar, so nothing depends on hover. */
  valueLabel: string
  /** A shorter figure printed on the chart on narrow screens. The exact one stays in the tooltip. */
  shortLabel?: string
  /** Extra lines in the tooltip. */
  detail?: string[]
  tone?: ColumnTone
}

const FILL: Record<ColumnTone, string> = {
  accent: 'var(--color-chart)',
  bad: 'var(--color-bad)',
  warn: 'var(--color-warn)',
  muted: 'color-mix(in srgb, var(--text-primary) 38%, var(--bg-surface))',
}

/**
 * Columns on a shared scale with an axis, hairline gridlines, rounded gradient bars and a custom
 * tooltip. Built from plain layout with percentage heights, so it measures nothing.
 *
 * Each column is one image-like stop for assistive technology: a focusable element named with the
 * full sentence, whose visual children are presentational, so a figure is read once. The tooltip
 * opens on hover or keyboard focus and closes with Escape. The bar with the greatest value is lit,
 * and every figure is also printed on the chart (a short form on narrow screens, with the exact
 * one in the tooltip and the table view that sits beside each chart).
 */
export function ColumnChart({
  columns,
  label,
  formatTick,
  height = 232,
  className,
}: {
  columns: Column[]
  label: string
  formatTick: (value: number) => string
  height?: number
  className?: string
}) {
  const max = columns.reduce((m, c) => (Number.isFinite(c.value) && c.value > m ? c.value : m), 0)
  const { top, ticks } = niceScale(max)
  const last = columns.length - 1
  // With many columns on a phone there is no room to print every figure; the tooltip and table carry them.
  const dense = columns.length > 5
  return (
    <div className={cn('grid grid-cols-[3rem_minmax(0,1fr)] gap-x-2', className)} role="group" aria-label={label}>
      <div className="relative" style={{ height }} aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} className="num absolute right-0 translate-y-1/2 text-[11px] leading-none text-faint" style={{ bottom: `${(t / top) * 100}%` }}>
            {formatTick(t)}
          </span>
        ))}
      </div>
      <div className="relative mb-12" style={{ height }}>
        {ticks.map((t) => (
          <i
            key={t}
            aria-hidden="true"
            className="absolute inset-x-0 border-t border-chart-grid"
            style={{ bottom: `${(t / top) * 100}%`, borderTopStyle: t === 0 ? 'solid' : 'dashed' }}
          />
        ))}
        <ul className="absolute inset-0 m-0 flex list-none items-stretch gap-2 p-0 sm:gap-5">
          {columns.map((c, i) => {
            const v = Number.isFinite(c.value) && c.value > 0 ? c.value : 0
            const pct = (v / top) * 100
            const lit = v > 0 && v === max
            const tone = FILL[c.tone ?? 'accent']
            // Keep the tooltip inside the plot: left columns open rightwards, right columns leftwards.
            const at = last > 0 ? i / last : 0.5
            const edge = at < 0.34 ? 'left-0' : at > 0.66 ? 'right-0' : 'left-1/2 -translate-x-1/2'
            return (
              <li key={c.id} className="relative flex min-w-0 flex-1">
                <div
                  role="img"
                  tabIndex={0}
                  aria-label={`${c.label}: ${c.valueLabel}${c.caption ? `, ${c.caption}` : ''}${c.detail?.length ? `. ${c.detail.join('. ')}` : ''}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') e.currentTarget.blur()
                  }}
                  className="group/col relative flex w-full min-w-0 cursor-default flex-col justify-end rounded-t-[10px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span
                    className={cn('num pointer-events-none absolute left-1/2 -translate-x-1/2 text-[12px] leading-none font-medium whitespace-nowrap text-ink', dense && 'max-sm:hidden')}
                    style={{ bottom: `calc(${pct}% + 8px)` }}
                  >
                    {c.shortLabel ? (
                      <>
                        <span className="sm:hidden">{c.shortLabel}</span>
                        <span className="max-sm:hidden">{c.valueLabel}</span>
                      </>
                    ) : (
                      c.valueLabel
                    )}
                  </span>
                  <span
                    className="bar-grow-y mx-auto block w-full max-w-[84px] rounded-t-[8px] transition-[filter] duration-[var(--dur-hover)] group-hover/col:brightness-125 group-focus-visible/col:brightness-125"
                    style={{
                      height: `${pct}%`,
                      background: `linear-gradient(180deg, color-mix(in srgb, ${tone} ${lit ? 92 : 62}%, transparent) 0%, color-mix(in srgb, ${tone} 4%, transparent) 100%)`,
                      boxShadow: `inset 0 1px 0 color-mix(in srgb, ${tone} 85%, white)${lit ? `, 0 -2px 26px color-mix(in srgb, ${tone} 34%, transparent)` : ''}`,
                    }}
                  />
                  <span className="absolute top-full right-0 left-0 mt-3 block text-center">
                    <span className="block text-[11px] leading-tight [overflow-wrap:anywhere] text-muted sm:text-[12.5px]">{c.label}</span>
                    {c.caption ? <span className="block truncate text-[11px] text-faint">{c.caption}</span> : null}
                  </span>
                  {/* Custom tooltip: opens on hover or focus. Its content is also the column's accessible name. */}
                  <span
                    className={cn(
                      'pointer-events-none absolute z-10 w-max max-w-[180px] translate-y-1 rounded-[10px] bg-raised px-3 py-2 text-left opacity-0 shadow-pop ring-1 ring-line-strong transition-[opacity,transform] duration-[var(--dur-menu)] ease-[var(--ease-out)] group-hover/col:translate-y-0 group-hover/col:opacity-100 group-focus-visible/col:translate-y-0 group-focus-visible/col:opacity-100 sm:max-w-[220px]',
                      edge,
                    )}
                    style={{ bottom: `calc(${pct}% + 32px)` }}
                  >
                    <span className="block text-[12px] text-muted">{c.label}</span>
                    <span className="num mt-0.5 block text-[14px] font-medium text-ink">{c.valueLabel}</span>
                    {c.detail?.map((d) => (
                      <span key={d} className="num block text-[11.5px] text-faint">
                        {d}
                      </span>
                    ))}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
