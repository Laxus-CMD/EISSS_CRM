import { RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Donut } from '@/components/charts/Donut'
import { GroupedBars, type BarGroup } from '@/components/charts/GroupedBars'
import { DONUT_STEPS } from '@/components/charts/scale'
import { Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { ErrorState, Loading } from '@/components/ui/States'
import { Pill } from '@/components/ui/Chip'
import { Button } from '@/components/ui/Button'
import { LivePanel } from '@/features/territory/LivePanel'
import { currentPeriod, overviewApi, PERIODS, reportFor, type Period, type TerritoryOverview } from '@/features/territory/live'
import TerritoryDashboard from '@/features/territory/TerritoryDashboard'
import { TerritoryMap } from '@/features/territory/TerritoryMap'
import { TerritoryPanel } from '@/features/territory/TerritoryPanel'
import {
  METRICS,
  selectionFromSlug,
  slugOf,
  TERRITORIES,
  territoryName,
  UNAVAILABLE_METRICS,
  type Selection,
  type Snapshot,
  type SnapshotResponse,
} from '@/features/territory/model'
import { fmtM, fmtPct, makeScale } from '@/features/territory/scales'
import { useTerritoryStore } from '@/features/territory/useTerritoryStore'
import { deriveView, type TerritoryView } from '@/features/territory/view'
import { ApiError, get } from '@/lib/api'
import { cn } from '@/lib/cn'
import { navigate, routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useAuthStore } from '@/store/useAuthStore'
import { canSeeTerritory } from '@shared/access'
import { formatPeso } from '@shared/money'

/** What the page reads: the snapshots, or the fact that none are connected. A 404 means not connected, never "zero sales". */
type Loaded = { connected: true; snapshots: Snapshot[] } | { connected: false; snapshots: Snapshot[] }
const load = (): Promise<Loaded> =>
  get<SnapshotResponse>('/territory/snapshot').then(
    // A reply without a snapshot list is treated as none connected, not as a crash.
    (r) => (Array.isArray(r?.snapshots) ? { connected: true as const, snapshots: r.snapshots } : { connected: false as const, snapshots: [] }),
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { connected: false as const, snapshots: [] }
      throw e
    },
  )

/** The dependency list: what the page shows now, and what each missing part is waiting for. */
function Coverage({ snapshots }: { snapshots: Snapshot[] }) {
  const rows: { section: string; status: 'ok' | 'limited' | 'missing'; note: string }[] = [
    { section: 'Target against actual by territory', status: snapshots.length ? 'ok' : 'missing', note: snapshots.length ? 'From a historical reporting snapshot.' : 'Needs a reporting snapshot to be connected.' },
    { section: 'Sales distribution', status: snapshots.length ? 'ok' : 'missing', note: snapshots.length ? 'Actual sales by territory, from the same snapshot.' : 'Needs a reporting snapshot.' },
    { section: 'Historical performance', status: snapshots.length > 1 ? 'ok' : 'limited', note: snapshots.length > 1 ? `${snapshots.length} snapshots on file.` : 'Needs more than one snapshot per territory to show a trend.' },
    { section: 'Pipeline opportunities', status: 'missing', note: 'Deals carry no territory.' },
    { section: 'Work orders', status: 'missing', note: 'The CRM has no work-order records.' },
    { section: 'Billing and collections', status: 'missing', note: 'Invoices and accounts carry no territory.' },
    { section: 'Customer accounts', status: 'missing', note: 'Accounts carry no territory or location.' },
  ]
  const tone = { ok: 'good', limited: 'warn', missing: 'neutral' } as const
  const word = { ok: 'Shown', limited: 'Limited', missing: 'Not available' } as const
  return (
    <Card aria-label="Data coverage">
      <div className="mb-4">
        <h2 className="text-[15px] font-medium tracking-[-0.01em]">What this page can show</h2>
        <p className="mt-1 text-xs text-faint">Sections appear only when real data supports them. Nothing below is estimated.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="dt min-w-[420px]">
          <caption className="sr-only">Sections of Territory Intelligence and whether their data exists</caption>
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col">Status</th>
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.section}>
                <td className="font-medium">{r.section}</td>
                <td>
                  <Pill tone={tone[r.status]}>{word[r.status]}</Pill>
                </td>
                <td className="text-muted">{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/** Target against actual for every territory, and each territory's share of the nationwide actual. */
function Comparison({ view, selection, onSelect }: { view: TerritoryView; selection: Selection; onSelect: (s: Selection) => void }) {
  const groups: BarGroup[] = view.rows.map((r) => ({
    id: r.id,
    label: r.id,
    caption: territoryName(r.id),
    target: { value: r.present ? r.targetM : 0, label: r.present ? fmtM(r.targetM) : 'no figures' },
    actual: { value: r.present ? r.actualM : 0, label: r.present ? fmtM(r.actualM) : 'no figures' },
    note: !r.present ? 'No figures' : r.attainmentPct === null ? undefined : `${fmtPct(r.attainmentPct)}${r.check.discrepancy ? ' *' : ''}`,
    detail: !r.present
      ? ['No row for this territory in the snapshot']
      : [r.attainmentSource === 'reported' ? 'Attainment as reported' : 'Attainment calculated', ...(r.check.discrepancy ? ['Reported and calculated differ: needs checking'] : [])],
    selected: selection === r.id,
    dim: selection !== 'all' && selection !== r.id,
  }))
  const total = view.rows.reduce((s, r) => s + (r.present ? r.actualM : 0), 0)
  // What the report places in no territory: the figures reported, or else whatever the territories fail to add up to.
  const gapM = view.nationwide.actualM - total - view.unassigned.actualM
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <Card aria-label="Territory performance comparison">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-medium tracking-[-0.01em]">Target against actual</h2>
            <p className="mt-1 text-xs text-faint">{view.snapshot.periodLabel}. Dashed is the target, solid the actual. Choose a territory to select it everywhere.</p>
          </div>
        </div>
        <GroupedBars groups={groups} label="Sales target and actual by territory" formatTick={(n) => fmtM(n)} onSelect={(id) => onSelect(selection === id ? 'all' : (id as Selection))} height={210} />
        {view.rows.some((r) => r.check.discrepancy) ? <p className="mt-1 text-xs text-faint">* Reported and calculated attainment differ. Shown as reported.</p> : null}
      </Card>
      <Card aria-label="Sales distribution">
        <h2 className="mb-1 text-[15px] font-medium tracking-[-0.01em]">Sales distribution</h2>
        <p className="mb-4 text-xs text-faint">Each territory's share of actual sales, calculated from the snapshot.</p>
        <div className="flex items-center gap-5">
          <div className="size-[140px] shrink-0">
            <Donut label="Share of actual sales by territory" segments={view.rows.map((r) => ({ id: r.id, label: `${r.id} ${territoryName(r.id)}`, value: r.actualM }))} centerValue={String(Math.round(total))} centerLabel="₱M, territories" />
          </div>
          <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-1 p-0">
            {view.rows.map((r, i) => (
              <li key={r.id}>
                <button
                  type="button"
                  aria-pressed={selection === r.id}
                  onClick={() => onSelect(selection === r.id ? 'all' : r.id)}
                  className={cn('flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors duration-[var(--dur-hover)] hover:bg-interactive/60', selection === r.id && 'bg-chart-track')}
                >
                  <i aria-hidden="true" className="size-2 shrink-0 rounded-[3px]" style={{ background: `color-mix(in srgb, var(--color-chart) ${DONUT_STEPS[i]}%, var(--bg-surface))` }} />
                  <span className="min-w-0 flex-1 truncate">
                    {r.id} · {territoryName(r.id)}
                  </span>
                  <span className="num text-muted">{!r.present || r.contributionPct === null ? 'n/a' : `${r.contributionPct.toFixed(1)}%`}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {view.unassigned.actualM !== 0 || view.unassigned.targetM !== 0 ? (
          <p className="mt-3 text-xs text-faint">Unassigned: {fmtM(view.unassigned.actualM)} actual, not in the ring.</p>
        ) : view.nationwide.sumsMatchReport ? (
          <p className="mt-3 text-xs text-faint">Unassigned: ₱0M. The snapshot places every peso in a territory.</p>
        ) : (
          <p role="note" className="mt-3 text-xs text-warn">
            The territories add up to {fmtM(total)}, but the nationwide line reports {fmtM(view.nationwide.actualM)}. The {fmtM(Math.abs(gapM))} difference is not placed in any territory: needs checking.
          </p>
        )}
      </Card>
    </div>
  )
}

/**
 * Territory Intelligence: the map is the controller. One selection (in the URL), one period and one
 * metric (in the store) feed a single derived view, which the map, panel and charts all read.
 * Figures come from a historical reporting snapshot, say so, and are never presented as live CRM sales.
 */
export default function TerritoryPage({ route }: { route: Route }) {
  const { selection } = selectionFromSlug(route.tab)
  // A territory's address opens its dashboard; the map and the rollup are on the landing page.
  return selection === 'all' ? <Landing route={route} /> : <TerritoryDashboard key={selection} id={selection} route={route} />
}

/** Each territory with what it has booked, as a way into its dashboard. Only live figures, from the same report the panel above reads. */
function LiveTerritoryList({ overview, onSelect }: { overview: TerritoryOverview; onSelect: (s: Selection) => void }) {
  return (
    <Card aria-label="Open a territory" className="flex flex-col gap-4">
      <div>
        <h2 className="text-[15px] font-medium tracking-[-0.01em]">Open a territory</h2>
        <p className="mt-1 text-[13px] text-muted">Each dashboard has booked sales against target, follow-ups, the open pipeline and the sales mix.</p>
      </div>
      <ul className="m-0 flex list-none flex-col divide-y divide-line/50 p-0">
        {TERRITORIES.map((t) => {
          const r = reportFor(overview, t.id)
          return (
            <li key={t.id}>
              <a
                href={routeHref({ page: 'territory', tab: slugOf(t.id) })}
                onClick={(e) => {
                  e.preventDefault()
                  onSelect(t.id)
                }}
                className="-mx-2 flex items-baseline justify-between gap-3 rounded-lg px-2 py-3 hover:bg-fill/60"
              >
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium">
                    {t.id} · {t.name}
                  </span>
                  <span className="num block text-[13px] text-muted">
                    {r.booked.orders === 1 ? '1 confirmed order' : `${r.booked.orders} confirmed orders`}
                    {r.progress?.pct != null ? ` · ${fmtPct(r.progress.pct)} of target` : ''}
                  </span>
                </span>
                <span className="num shrink-0 text-[14px] font-medium">{formatPeso(r.booked.totalMinor)}</span>
              </a>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Landing({ route }: { route: Route }) {
  const { known } = selectionFromSlug(route.tab)
  const selection: Selection = 'all'
  const caps = useAuthStore((s) => s.me?.caps)
  // The historical snapshot is for company-wide reporting roles only. Others have the live view alone.
  const canHistorical = caps ? canSeeTerritory(caps) : false
  const visited = useTerritoryStore((s) => s.visited)
  const chosen = useTerritoryStore((s) => s.mode)
  const metric = useTerritoryStore((s) => s.metric)
  const periodId = useTerritoryStore((s) => s.periodId)
  const layers = useTerritoryStore((s) => s.layers)
  const { setMode, setMetric, setPeriod, toggleLayer } = useTerritoryStore.getState()
  const mode: 'live' | 'historical' = canHistorical && chosen === 'historical' ? 'historical' : 'live'
  const historical = mode === 'historical'
  // Each view reads only its own data, so Live never waits on a snapshot and Historical never claims live figures.
  const data = useLoad(() => (historical ? load() : Promise.resolve<Loaded>({ connected: false, snapshots: [] })), `territory-snapshot-${historical}`)
  const loaded = data.state === 'ready' ? data.data : null
  const snapshot = loaded?.snapshots.find((s) => s.id === periodId) ?? loaded?.snapshots[0] ?? null

  const [start] = useState(() => currentPeriod(new Date().toISOString().slice(0, 10)))
  const [year, setYear] = useState(start.year)
  const [period, setPeriod2] = useState<Period>(start.period)
  const live = useLoad(() => (historical ? Promise.resolve<TerritoryOverview | null>(null) : overviewApi.get(year, period)), `territory-live-${historical}-${year}-${period}`)

  // Choosing a territory, on the map or in the controls, opens its dashboard.
  const select = (s: Selection) => navigate({ page: 'territory', tab: slugOf(s) })
  const view = useMemo(() => (historical && snapshot ? deriveView(snapshot, selection, metric) : null), [historical, snapshot, selection, metric])
  const scale = useMemo(() => makeScale(metric, view ? Object.values(view.values) : []), [metric, view])
  const liveData = live.state === 'ready' ? live.data : null

  return (
    <>
      <PageHeader
        title="Territories"
        subtitle={historical ? 'The historical reporting snapshot, by territory. Choose a territory on the map to open its dashboard.' : 'Live sales by territory, from confirmed orders and open pursuits. Choose a territory to open its dashboard.'}
        actions={
          <>
            {canHistorical ? (
              <SegmentedTabs
                label="Data"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'live', label: 'Live' },
                  { value: 'historical', label: 'Historical' },
                ]}
              />
            ) : null}
            <Button size="sm" onClick={() => select('all')} disabled={selection === 'all'}>
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Reset view
            </Button>
          </>
        }
      />

      {/* One period control for the view you are in. */}
      <div className="panel mb-5 flex flex-wrap items-end gap-x-5 gap-y-3 px-4 py-4 sm:px-5" role="group" aria-label="Territory controls">
        {historical ? (
          <label className="flex flex-col gap-1.5 text-[13px] text-muted">
            Reporting period
            <Select value={snapshot?.id ?? ''} onChange={(e) => setPeriod(e.target.value)} disabled={!loaded || loaded.snapshots.length === 0} className="w-[13rem]">
              {loaded?.snapshots.length ? loaded.snapshots.map((s) => <option key={s.id} value={s.id}>{s.periodLabel}</option>) : <option value="">No snapshot</option>}
            </Select>
          </label>
        ) : (
          <>
            <label className="flex flex-col gap-1.5 text-[13px] text-muted">
              Year
              <Select value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-[6.5rem]">
                {[start.year - 2, start.year - 1, start.year, start.year + 1].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] text-muted">
              Quarter
              <Select value={period} onChange={(e) => setPeriod2(e.target.value as Period)} className="w-[8rem]">
                {PERIODS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </label>
          </>
        )}
        <label className="flex flex-col gap-1.5 text-[13px] text-muted">
          Territory
          <Select value={selection} onChange={(e) => select(e.target.value as Selection)}>
            <option value="all">Nationwide</option>
            {TERRITORIES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id} · {t.name}
              </option>
            ))}
          </Select>
        </label>
        {historical ? (
          <label className="flex flex-col gap-1.5 text-[13px] text-muted">
            Map shows
            <Select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)} className="w-[13rem]">
              {METRICS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              <optgroup label="Not available by territory yet">
                {UNAVAILABLE_METRICS.map((m) => (
                  <option key={m.id} value={m.id} disabled>
                    {m.label} ({m.reason})
                  </option>
                ))}
              </optgroup>
            </Select>
          </label>
        ) : null}
        <p className="ml-auto flex max-w-[34rem] flex-wrap items-center gap-2 text-[13px] text-muted" aria-label="Data freshness">
          {historical ? (
            <>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-warn" />
              {snapshot ? (
                <>
                  Historical reporting snapshot · {snapshot.periodLabel}
                  {snapshot.asOf ? ` · as of ${snapshot.asOf}` : ''}. Not live CRM sales.
                  {snapshot.synthetic ? <Pill tone="warn">Synthetic demo figures</Pill> : null}
                </>
              ) : (
                'No reporting snapshot is connected.'
              )}
            </>
          ) : (
            <>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-good" />
              Live CRM sales and estimates, as of now.
            </>
          )}
        </p>
      </div>

      {!known ? (
        <p role="note" className="well mb-4 px-4 py-2.5 text-[13px] text-muted">
          There is no territory called “{route.tab}”. Showing nationwide.
        </p>
      ) : null}

      {historical && data.state === 'loading' ? <Loading label="Loading territory figures" /> : null}
      {historical && data.state === 'error' ? (
        <div className="mb-4">
          <ErrorState message={data.error} onRetry={data.reload} />
        </div>
      ) : null}
      {!historical && live.state === 'loading' ? <Loading label="Loading live sales" /> : null}
      {!historical && live.state === 'error' ? (
        <div className="mb-4">
          <ErrorState message={live.error} onRetry={live.reload} />
        </div>
      ) : null}

      <div className="flex flex-col gap-5">
        {historical ? (
          <>
            <div className="grid items-stretch gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <Card className="p-3 sm:p-4" aria-label="Philippine territory map">
                <TerritoryMap view={view} selection={selection} onSelect={select} scale={scale} layersOn={layers} onToggleLayer={toggleLayer} marked={visited} />
              </Card>
              {view ? (
                <TerritoryPanel view={view} selection={selection} onSelect={select} />
              ) : data.state === 'loading' ? null : (
                <section aria-label="Territory intelligence" className="panel p-5 sm:p-6">
                  <h2 className="text-[15px] font-medium tracking-[-0.01em]">{loaded && !loaded.connected ? 'Territory figures are not connected yet' : 'No territory figures'}</h2>
                  <p className="mt-2 text-[13px] leading-relaxed text-muted">
                    The map shows the three territories, but there is no sales target or actual to put on them. Targets and actuals come from a reporting snapshot that has not been connected to this
                    system. Nothing is estimated in the meantime.
                  </p>
                </section>
              )}
            </div>
            {view ? <Comparison view={view} selection={selection} onSelect={select} /> : null}
            {data.state !== 'loading' ? <Coverage snapshots={loaded?.snapshots ?? []} /> : null}
          </>
        ) : (
          <>
            {liveData ? <LivePanel overview={liveData} selection={selection} /> : null}
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <Card className="p-3 sm:p-4" aria-label="Philippine territory map">
                <TerritoryMap view={null} plain selection={selection} onSelect={select} scale={scale} layersOn={layers} onToggleLayer={toggleLayer} marked={visited} />
              </Card>
              {liveData ? <LiveTerritoryList overview={liveData} onSelect={select} /> : null}
            </div>
          </>
        )}
      </div>
    </>
  )
}
