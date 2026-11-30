import { niceScale } from '@/components/charts/scale'
import { cn } from '@/lib/cn'

export interface BarGroup {
  id: string
  label: string
  caption?: string
  /** The plan, drawn as an outlined ghost bar. */
  target: { value: number; label: string }
  /** The result, drawn solid. */
  actual: { value: number; label: string }
  /** Printed over the pair, such as the attainment. */
  note?: string
  detail?: string[]
  selected: boolean
  dim: boolean
}

/**
 * Target against actual, side by side for each group, on one scale. Each group is a button, so the
 * chart is also a control: choosing one reports it to the caller, which keeps the map, panel and
 * chart on the same selection. It measures nothing and keeps every figure in text.
 */
export function GroupedBars({
  groups,
  label,
  formatTick,
  onSelect,
  height = 220,
}: {
  groups: BarGroup[]
  label: string
  formatTick: (n: number) => string
  onSelect: (id: string) => void
  height?: number
}) {
  const max = groups.reduce((m, g) => Math.max(m, Number.isFinite(g.target.value) ? g.target.value : 0, Number.isFinite(g.actual.value) ? g.actual.value : 0), 0)
  const { top, ticks } = niceScale(max)
  const pct = (v: number) => (Number.isFinite(v) && v > 0 ? (v / top) * 100 : 0)
  const last = groups.length - 1
  return (
    <div className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-2" role="group" aria-label={label}>
      <div className="relative" style={{ height }} aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} className="num absolute right-0 translate-y-1/2 text-[11px] leading-none text-faint" style={{ bottom: `${(t / top) * 100}%` }}>
            {formatTick(t)}
          </span>
        ))}
      </div>
      <div className="relative mb-12 pt-5" style={{ height: height + 20, marginTop: -20 }}>
        <div className="relative size-full">
          {ticks.map((t) => (
            <i key={t} aria-hidden="true" className="absolute inset-x-0 border-t border-chart-grid" style={{ bottom: `${(t / top) * 100}%`, borderTopStyle: t === 0 ? 'solid' : 'dashed' }} />
          ))}
          <ul className="absolute inset-0 m-0 flex list-none items-stretch gap-3 p-0 sm:gap-6">
            {groups.map((g, i) => {
              const at = last > 0 ? i / last : 0.5
              const edge = at < 0.34 ? 'left-0' : at > 0.66 ? 'right-0' : 'left-1/2 -translate-x-1/2'
              return (
                <li key={g.id} className="relative flex min-w-0 flex-1">
                  <button
                    type="button"
                    aria-pressed={g.selected}
                    aria-label={`${g.label}: target ${g.target.label}, actual ${g.actual.label}${g.note ? `, ${g.note}` : ''}${g.detail?.length ? `. ${g.detail.join('. ')}` : ''}`}
                    onClick={() => onSelect(g.id)}
                    className={cn(
                      'group/grp relative flex w-full min-w-0 cursor-pointer items-end justify-center gap-1.5 rounded-t-[10px] transition-opacity duration-[var(--dur-panel)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      g.dim && 'opacity-45 hover:opacity-80',
                      g.selected && 'bg-chart-track',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="bar-grow-y block w-full max-w-[40px] rounded-t-[7px] border border-dashed border-line-strong"
                      style={{ height: `${pct(g.target.value)}%`, background: 'color-mix(in srgb, var(--text-primary) 5%, transparent)' }}
                    />
                    <span
                      aria-hidden="true"
                      className="bar-grow-y block w-full max-w-[40px] rounded-t-[7px] transition-[filter] duration-[var(--dur-hover)] group-hover/grp:brightness-125"
                      style={{
                        height: `${pct(g.actual.value)}%`,
                        background: 'linear-gradient(180deg, color-mix(in srgb, var(--color-chart) 88%, transparent), color-mix(in srgb, var(--color-chart) 6%, transparent))',
                        boxShadow: `inset 0 1px 0 color-mix(in srgb, var(--color-chart) 85%, white)${g.selected ? ', 0 -2px 24px color-mix(in srgb, var(--color-chart) 36%, transparent)' : ''}`,
                      }}
                    />
                    {g.note ? (
                      <span className="num pointer-events-none absolute left-1/2 -translate-x-1/2 text-[12px] leading-none font-medium whitespace-nowrap text-ink" style={{ bottom: `calc(${Math.max(pct(g.target.value), pct(g.actual.value))}% + 8px)` }} aria-hidden="true">
                        {g.note}
                      </span>
                    ) : null}
                    <span className="absolute top-full right-0 left-0 mt-3 block text-center" aria-hidden="true">
                      <span className="block text-[12px] text-muted sm:text-[12.5px]">{g.label}</span>
                      {g.caption ? <span className="block truncate text-[11px] text-faint">{g.caption}</span> : null}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'pointer-events-none absolute z-10 w-max max-w-[200px] translate-y-1 rounded-[10px] bg-raised px-3 py-2 text-left opacity-0 shadow-pop ring-1 ring-line-strong transition-[opacity,transform] duration-[var(--dur-menu)] group-hover/grp:translate-y-0 group-hover/grp:opacity-100 group-focus-visible/grp:translate-y-0 group-focus-visible/grp:opacity-100',
                        edge,
                      )}
                      style={{ bottom: `calc(${Math.max(pct(g.target.value), pct(g.actual.value))}% + 34px)` }}
                    >
                      <span className="block text-[12px] text-muted">{g.label}</span>
                      <span className="num block text-[12px] text-faint">Target {g.target.label}</span>
                      <span className="num block text-[14px] font-medium text-ink">Actual {g.actual.label}</span>
                      {g.detail?.map((d) => (
                        <span key={d} className="num block text-[11.5px] text-faint">
                          {d}
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}
