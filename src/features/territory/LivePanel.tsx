import { formatPeso } from '@shared/money'
import { BarList } from '@/components/charts/BarList'
import { BigMoney } from '@/components/ui/BigMoney'
import { Card } from '@/components/ui/Card'
import { Pill } from '@/components/ui/Chip'
import { CATEGORY_KEYS, reportFor, trackerHref, type Category, type Period, type TerritoryOverview } from '@/features/territory/live'
import type { Selection } from '@/features/territory/model'
import { fmtPct } from '@/features/territory/scales'

const periodWord = (p: Period) => (p === 'FY' ? 'full year' : p)

/**
 * Live sales for the selected territory and quarter, from confirmed sales orders and open
 * pursuits. Three measures stay apart and are labelled so: booked sales (confirmed orders by the
 * date of the customer PO), the estimated pipeline (open pursuits at their estimates, never
 * counted as sales) and follow-ups. Progress is calculated here from the target and is not the
 * reported attainment of a historical snapshot. No target means "no target", never zero.
 */
export function LivePanel({ overview, selection }: { overview: TerritoryOverview; selection: Selection }) {
  const r = reportFor(overview, selection)
  const label = overview.categoryLabels
  const company = overview.scope === 'company'
  const when = `${periodWord(overview.period)} ${overview.year}`
  const catRows = [...CATEGORY_KEYS, 'unclassified' as const].map((k) => ({
    key: k,
    label: k === 'unclassified' ? 'Unclassified' : label[k],
    booked: r.booked.byCategory[k],
    target: k === 'unclassified' ? null : (r.target?.categories[k] ?? null),
    pct: k === 'unclassified' ? null : (r.progress?.categoryPct[k] ?? null),
  }))
  const hasCategoryTarget = catRows.some((c) => c.target !== null)
  const stageRows = r.pipeline.stages.map((s) => ({
    id: s.stageId,
    label: s.name,
    value: s.totalMinor,
    valueLabel: s.withAmount ? formatPeso(s.totalMinor) : 'No estimates',
    meta: `${s.pursuits === 1 ? '1 pursuit' : `${s.pursuits} pursuits`}${s.pursuits > s.withAmount ? `, ${s.pursuits - s.withAmount} with no estimate, not summed` : ''}`,
    href: trackerHref(selection, overview.year, { stageId: s.stageId }),
  }))
  const remaining = r.progress?.remainingMinor ?? null
  const over = r.progress?.overMinor ?? null

  return (
    <Card aria-label="Live sales" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-medium tracking-[-0.01em]">
            Live sales · {r.name} · {when}
          </h2>
          <p className="mt-1 max-w-[52rem] text-xs text-faint">From confirmed sales orders and open pursuits. This is live data, not the historical reporting snapshot, and the estimated pipeline is never counted as sales. Confirmed orders with no customer PO date are listed across all periods.</p>
        </div>
        <a className="text-xs text-accent hover:underline" href={trackerHref(selection, overview.year)}>
          Open these pursuits
        </a>
      </div>

      {!overview.complete ? (
        <p role="note" className="well px-4 py-2.5 text-[13px] text-muted">
          Your own scope: these totals cover only the customers you may read. Targets and company-wide progress are shown to company-wide reporting roles.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label="Booked sales">
          <p className="text-[13px] text-muted">Booked sales</p>
          <p className="mt-2 text-[34px] leading-none font-medium tracking-[-0.04em]">
            <BigMoney minor={r.booked.totalMinor} />
          </p>
          <p className="mt-2 text-xs text-faint">
            {r.booked.orders === 1 ? '1 confirmed order' : `${r.booked.orders} confirmed orders`}, by the date of the customer PO
          </p>
          {company ? (
            <div className="mt-4 text-[13px]">
              {r.target && r.target.totalMinor !== null ? (
                <>
                  <p className="num">
                    Target {formatPeso(r.target.totalMinor)} · <b className="font-medium">{fmtPct(r.progress?.pct ?? null)}</b> <span className="text-faint">calculated</span>
                  </p>
                  {remaining !== null ? <p className="num mt-1 text-muted">{over && over > 0 ? `${formatPeso(over)} over target` : remaining > 0 ? `Remaining ${formatPeso(remaining)}` : 'Target met'}</p> : null}
                </>
              ) : (
                <p className="text-muted">No target is set for {when}.</p>
              )}
              {r.annualTarget && r.annualTarget.totalMinor !== null && overview.period !== 'FY' ? <p className="num mt-1 text-xs text-faint">Annual target {formatPeso(r.annualTarget.totalMinor)}</p> : null}
            </div>
          ) : null}
          {r.confirmedWithoutPo.orders > 0 ? (
            <p role="note" className="well mt-4 px-3 py-2.5 text-xs leading-snug text-muted">
              <span className="font-medium text-warn">Not booked.</span> {r.confirmedWithoutPo.orders === 1 ? '1 confirmed order has' : `${r.confirmedWithoutPo.orders} confirmed orders have`} no customer PO date ({formatPeso(r.confirmedWithoutPo.totalMinor)}), so{' '}
              {r.confirmedWithoutPo.orders === 1 ? 'it is' : 'they are'} in no quarter.
            </p>
          ) : null}
        </section>

        <section aria-label="Sales by quota category">
          <p className="mb-3 text-[13px] text-muted">By quota category</p>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {catRows.map((c) => (
              <li key={c.key} className="text-[13px]">
                <span className="flex items-baseline justify-between gap-3">
                  <span>{c.label}</span>
                  <span className="num font-medium">{formatPeso(c.booked)}</span>
                </span>
                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-chart-track" aria-hidden="true">
                  <span className="bar-grow block h-full rounded-full bg-chart" style={{ width: `${r.booked.totalMinor > 0 ? Math.max((c.booked / r.booked.totalMinor) * 100, c.booked > 0 ? 1.5 : 0) : 0}%` }} />
                </span>
                <span className="num mt-1 block text-xs text-faint">
                  {c.target !== null ? `Target ${formatPeso(c.target)} · ${fmtPct(c.pct)} calculated` : c.key === 'unclassified' ? 'Counted in the total only' : company ? 'No category target' : ''}
                </span>
              </li>
            ))}
          </ul>
          {company && !hasCategoryTarget ? <p className="mt-2 text-xs text-faint">Category attainment appears only where a category target is configured.</p> : null}
        </section>
      </div>

      <section aria-label="Estimated open pipeline" className="rule border-t pt-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[13px] font-medium">
            Estimated open pipeline <Pill tone="neutral">Not sales</Pill>
          </h3>
          <span className="num text-xs text-faint">
            {r.pipeline.pursuits} open {r.pipeline.pursuits === 1 ? 'pursuit' : 'pursuits'}
            {r.pipeline.withAmount ? ` · ${formatPeso(r.pipeline.totalMinor)} estimated` : ''}
          </span>
        </div>
        {r.pipeline.pursuits === 0 ? <p className="text-[13px] text-muted">No open pursuits.</p> : <BarList label="Estimated pipeline value by stage" rows={stageRows} />}
      </section>

      <section aria-label="Follow-ups" className="rule border-t pt-5">
        <h3 className="mb-3 text-[13px] font-medium">Follow-ups on these customers</h3>
        <ul className="m-0 flex list-none flex-wrap gap-x-8 gap-y-2 p-0 text-[13px]">
          <li>
            <a href={trackerHref(selection, overview.year, { sort: 'follow_up' })} className="hover:underline">
              <b className={`num font-medium ${r.followUps.overdue ? 'text-bad' : ''}`}>{r.followUps.overdue}</b> overdue
            </a>
          </li>
          <li>
            <b className="num font-medium">{r.followUps.today}</b> due today
          </li>
          <li>
            <b className="num font-medium">{r.followUps.upcoming}</b> in the next six days
          </li>
        </ul>
      </section>
    </Card>
  )
}

export type { Category }
