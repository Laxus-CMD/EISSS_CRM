import { formatPeso } from '@shared/money'
import { ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BarList } from '@/components/charts/BarList'
import { BigMoney } from '@/components/ui/BigMoney'
import { Card } from '@/components/ui/Card'
import { Pill } from '@/components/ui/Chip'
import { Select } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { ErrorState, Loading } from '@/components/ui/States'
import { CATEGORY_KEYS, currentPeriod, overviewApi, PERIODS, trackerHref, type FollowUpItem, type Period, type TerritoryReport } from '@/features/territory/live'
import { ConversionCard, CustomerProfileCard, LocationsCard } from '@/features/territory/TerritoryProfile'
import { TERRITORIES, type TerritoryId } from '@/features/territory/model'
import { fmtPct } from '@/features/territory/scales'
import { useTerritoryStore } from '@/features/territory/useTerritoryStore'
import { navigate, routeHref, type Route } from '@/lib/route'
import { ApiError } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'

/** The period a dashboard shows, from its address, so it can be bookmarked. */
function readPeriod(query: string | undefined): { year: number; period: Period } {
  const p = new URLSearchParams(query ?? '')
  const now = currentPeriod(new Date().toISOString().slice(0, 10))
  const year = Number(p.get('year'))
  const period = p.get('period')
  return {
    year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : now.year,
    period: PERIODS.some((x) => x.value === period) ? (period as Period) : now.period,
  }
}

const GROUP_LABEL: Record<FollowUpItem['group'], string> = { overdue: 'Overdue', today: 'Due today', upcoming: 'Coming up' }

function QuotaProgress({ r, year, period, company }: { r: TerritoryReport; year: number; period: Period; company: boolean }) {
  const when = `${period === 'FY' ? 'full year' : period} ${year}`
  const target = r.target?.totalMinor ?? null
  const booked = r.booked.totalMinor
  const pct = r.progress?.pct ?? null
  const fill = target && target > 0 ? Math.min((booked / target) * 100, 100) : 0
  return (
    <Card aria-label="Quota progress" className="flex flex-col gap-4">
      <h2 className="text-[15px] font-medium tracking-[-0.01em]">Quota progress · {when}</h2>
      <div>
        <p className="text-[13px] text-muted">Booked sales</p>
        <p className="mt-1.5 text-[34px] leading-none font-medium tracking-[-0.04em]">
          <BigMoney minor={booked} />
        </p>
        <p className="mt-1.5 text-xs text-faint">
          {r.booked.orders === 1 ? '1 confirmed order' : `${r.booked.orders} confirmed orders`}, by customer PO date
        </p>
      </div>
      {!company ? (
        <p role="note" className="well px-3.5 py-2.5 text-[13px] text-muted">
          Targets and attainment are shown to company-wide reporting roles. These booked sales cover only the customers you can read.
        </p>
      ) : target === null ? (
        <p role="note" className="well px-3.5 py-3 text-[13px]">
          <span className="font-medium">No target is set</span> for {r.name} in {when}. Booked sales are shown, but attainment cannot be calculated.
        </p>
      ) : (
        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[13px]">
            <span className="num">
              Target <b className="font-medium">{formatPeso(target)}</b>
            </span>
            <span className="num">
              <b className="font-medium">{fmtPct(pct)}</b> <span className="text-faint">calculated</span>
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-chart-track" role="img" aria-label={`Booked ${formatPeso(booked)} of ${formatPeso(target)} target, ${fmtPct(pct)}`}>
            <div className="bar-grow h-full rounded-full bg-chart" style={{ width: `${fill}%` }} />
          </div>
          <div className="num mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted">
            <span>Booked {formatPeso(booked)}</span>
            <span>{target <= 0 || r.progress?.remainingMinor == null ? null : (r.progress.overMinor ?? 0) > 0 ? `${formatPeso(r.progress.overMinor!)} over target` : r.progress.remainingMinor > 0 ? `Remaining ${formatPeso(r.progress.remainingMinor)}` : 'Target met'}</span>
          </div>
        </div>
      )}
      {r.confirmedWithoutPo.orders > 0 ? (
        <p role="note" className="text-xs text-muted">
          <span className="font-medium text-warn">Not booked:</span> {r.confirmedWithoutPo.orders} confirmed {r.confirmedWithoutPo.orders === 1 ? 'order has' : 'orders have'} no customer PO date ({formatPeso(r.confirmedWithoutPo.totalMinor)}), so in no quarter. Counted across all periods.
        </p>
      ) : null}
    </Card>
  )
}

function Pipeline({ r, id }: { r: TerritoryReport; id: TerritoryId }) {
  const rows = r.pipeline.stages.map((s) => ({
    id: s.stageId,
    label: s.name,
    value: s.totalMinor,
    valueLabel: s.withAmount ? formatPeso(s.totalMinor) : 'No estimates',
    meta: `${s.pursuits === 1 ? '1 pursuit' : `${s.pursuits} pursuits`}${s.pursuits > s.withAmount ? `, ${s.pursuits - s.withAmount} with no estimate, not summed` : ''}`,
    href: trackerHref(id, null, { stageId: s.stageId }),
  }))
  return (
    <Card aria-label="Pipeline" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-medium tracking-[-0.01em]">
          Pipeline <Pill tone="neutral">Estimated, not sales</Pill>
        </h2>
        <span className="num text-xs text-faint">
          {r.pipeline.pursuits} open {r.pipeline.pursuits === 1 ? 'pursuit' : 'pursuits'}
          {r.pipeline.withAmount ? ` · ${formatPeso(r.pipeline.totalMinor)} estimated` : ''}
        </span>
      </div>
      {r.pipeline.pursuits === 0 ? <p className="text-[13px] text-muted">No open pursuits in this territory.</p> : <BarList label="Estimated pipeline value by stage" rows={rows} />}
      <p className="text-xs text-faint">Choose a stage to open the tracker filtered to it.</p>
    </Card>
  )
}

function FollowUps({ id }: { id: TerritoryId }) {
  const data = useLoad(() => overviewApi.followUps(id), `territory-follow-ups-${id}`)
  return (
    <Card aria-label="Follow-ups" className="flex flex-col gap-3">
      <h2 className="text-[15px] font-medium tracking-[-0.01em]">Follow-ups</h2>
      {data.state === 'loading' ? <Loading label="Loading follow-ups" /> : null}
      {data.state === 'error' ? <ErrorState message={data.error} onRetry={data.reload} /> : null}
      {data.state === 'ready' && data.data.items.length === 0 ? <p className="text-[13px] text-muted">Nothing overdue or due in the next six days.</p> : null}
      {data.state === 'ready' && data.data.items.length ? (
        <>
          <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Open follow-ups">
            {data.data.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
                <span className="min-w-0">
                  <span className={i.group === 'overdue' ? 'text-bad' : i.group === 'today' ? 'text-warn' : 'text-muted'}>{GROUP_LABEL[i.group]}</span>
                  {' · '}
                  <a className="text-accent hover:underline" href={i.pursuit ? routeHref({ page: 'pursuits', id: i.pursuit.id }) : routeHref({ page: 'accounts', id: i.account.id })}>
                    {i.subject}
                  </a>
                  <span className="text-faint">
                    {' '}
                    {i.pursuit ? `on ${i.pursuit.name}` : `at ${i.account.name}`} · {i.owner.name}
                  </span>
                </span>
                <span className="num text-xs text-faint">{i.dueOn}</span>
              </li>
            ))}
          </ul>
          {data.data.total > data.data.items.length ? <p className="text-xs text-faint">Showing the first {data.data.items.length} of {data.data.total}.</p> : null}
        </>
      ) : null}
    </Card>
  )
}

function SalesMix({ r, labels, company }: { r: TerritoryReport; labels: Record<(typeof CATEGORY_KEYS)[number], string>; company: boolean }) {
  const rows = [...CATEGORY_KEYS.map((k) => ({ key: k as string, label: labels[k], booked: r.booked.byCategory[k], target: r.target?.categories[k] ?? null, pct: r.progress?.categoryPct[k] ?? null })), { key: 'unclassified', label: 'Unclassified', booked: r.booked.byCategory.unclassified, target: null, pct: null }]
  const total = r.booked.totalMinor
  return (
    <Card aria-label="Sales mix" className="flex flex-col gap-3">
      <h2 className="text-[15px] font-medium tracking-[-0.01em]">Sales mix</h2>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((c) => (
          <li key={c.key} className="text-[13px]">
            <span className="flex items-baseline justify-between gap-3">
              <span>{c.label}</span>
              <span className="num font-medium">{formatPeso(c.booked)}</span>
            </span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-chart-track" aria-hidden="true">
              <span className="bar-grow block h-full rounded-full bg-chart" style={{ width: `${total > 0 ? Math.max((c.booked / total) * 100, c.booked > 0 ? 1.5 : 0) : 0}%` }} />
            </span>
            <span className="num mt-1 block text-xs text-faint">
              {c.target !== null ? `Target ${formatPeso(c.target)} · ${fmtPct(c.pct)} calculated` : c.key === 'unclassified' ? 'Counted in the total only' : company ? 'No category target' : ''}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/**
 * One dashboard for any territory: the same layout for TL1, TL2 and TL3, scoped on the server to
 * the selected territory, year and quarter. The map stays on the Territories landing page.
 */
export default function TerritoryDashboard({ id, route }: { id: TerritoryId; route: Route }) {
  const info = TERRITORIES.find((t) => t.id === id)!
  const { year, period } = readPeriod(route.query)
  const setVisited = useTerritoryStore((s) => s.setVisited)
  const [thisYear] = useState(() => new Date().getFullYear())
  // A refusal is recognised by its status, not its wording.
  const data = useLoad(
    () => overviewApi.get(year, period, id).catch((e: unknown) => (e instanceof ApiError && e.status === 403 ? ('denied' as const) : Promise.reject(e))),
    `territory-dashboard-${id}-${year}-${period}`,
  )
  useEffect(() => setVisited(id), [id, setVisited])
  // What the territory is made of loads on its own, so a slow or failed profile never holds back the figures above it.
  const profile = useLoad(() => overviewApi.profile(id, year, period), `territory-profile-${id}-${year}-${period}`)

  const change = (next: { year?: number; period?: Period }) => {
    const p = new URLSearchParams({ year: String(next.year ?? year), period: next.period ?? period })
    navigate({ page: 'territory', tab: info.slug, query: p.toString() }, { replace: true })
  }

  const denied = data.state === 'ready' && data.data === 'denied'
  const overview = data.state === 'ready' && data.data !== 'denied' ? data.data : null
  const report = overview?.territories.find((t) => t.id === id)
  const company = overview?.scope === 'company'

  return (
    <>
      <PageHeader
        title={`${id} · ${info.name}`}
        subtitle="Sales territory dashboard: booked sales against target, the open pipeline, and the follow-ups to do next."
        actions={
          <>
            <a className="inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-[14px] text-muted hover:bg-interactive hover:text-ink" href={routeHref({ page: 'territory' })}>
              All territories
            </a>
            <a className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-interactive px-4 text-[14px] font-medium text-ink hover:bg-interactive-hover" href={trackerHref(id, null)}>
              View pursuits
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </a>
          </>
        }
      />
      <div className="panel mb-5 flex flex-wrap items-end gap-x-5 gap-y-3 px-4 py-4 sm:px-5" role="group" aria-label="Reporting period">
        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Year
          <Select value={year} onChange={(e) => change({ year: Number(e.target.value) })} className="w-[6.5rem]">
            {[...new Set([thisYear - 2, thisYear - 1, thisYear, thisYear + 1, year])].sort().map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Quarter
          <Select value={period} onChange={(e) => change({ period: e.target.value as Period })} className="w-[8rem]">
            {PERIODS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </label>
        {report?.provisional ? <Pill tone="warn">Provisional territory definition</Pill> : null}
        <p className="ml-auto text-[13px] text-muted">Live sales and estimates, not the historical reporting snapshot.</p>
      </div>

      {data.state === 'loading' ? <Loading label="Loading the dashboard" /> : null}
      {denied ? (
        <Card role="alert" aria-label="No access">
          <h2 className="text-[15px] font-medium">You do not have access to this territory</h2>
          <p className="mt-2 text-[13px] text-muted">
            Territory dashboards open only for territories where you can read a customer, or for company-wide reporting roles. <a className="text-accent hover:underline" href={routeHref({ page: 'territory' })}>Back to Territories</a>
          </p>
        </Card>
      ) : null}
      {data.state === 'error' && !denied ? <ErrorState message={data.error} onRetry={data.reload} /> : null}

      {report && overview ? (
        <div className="flex flex-col gap-5">
          {/* What to look at first: how the quarter is going, and what to do next. */}
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <QuotaProgress r={report} year={year} period={period} company={company} />
            <FollowUps id={id} />
          </div>
          {/* The detail behind it. */}
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Pipeline r={report} id={id} />
            <SalesMix r={report} labels={overview.categoryLabels} company={company} />
          </div>
          {/* What the territory is made of: how its pursuits became POs, who its customers are, and where it is. */}
          {profile.state === 'loading' ? <Loading label="Loading the territory profile" /> : null}
          {profile.state === 'error' ? <ErrorState message={profile.error} onRetry={profile.reload} /> : null}
          {profile.state === 'ready' ? (
            <>
              {/* Reading order is sales activity, customers, locations. From lg the customer profile is the tall column on the right, with locations under sales activity. */}
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_1fr]">
                <div className="lg:col-start-1 lg:row-start-1">
                  <ConversionCard c={profile.data.conversion} id={id} year={year} period={period} />
                </div>
                <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
                  <CustomerProfileCard c={profile.data.customers} complete={profile.data.complete} period={period} />
                </div>
                <div className="lg:col-start-1 lg:row-start-2">
                  <LocationsCard regions={profile.data.regions} id={id} name={info.name} year={year} period={period} />
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

