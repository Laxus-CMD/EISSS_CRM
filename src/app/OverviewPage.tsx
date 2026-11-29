import { shortDate } from '@shared/dates'
import { DUE_GROUPS, type DueGroup } from '@shared/due'
import { formatMinorText, formatPeso } from '@shared/money'
import { RotateCw, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { AgingBar } from '@/components/charts/AgingBar'
import { BarList } from '@/components/charts/BarList'
import { compactPeso, DONUT_STEPS } from '@/components/charts/scale'
import { ColumnChart, type Column } from '@/components/charts/ColumnChart'
import { Donut } from '@/components/charts/Donut'
import { BigMoney } from '@/components/ui/BigMoney'
import { Button, IconButton } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Money, Total } from '@/components/ui/Money'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { focusFor, roleNote, type ActionItem, type Focus } from '@/features/overview/focus'
import { byQuarter, fetchOpenDeals, QUARTERS, yearOf, type Quarter, type StageRow } from '@/features/overview/quarters'
import { get } from '@/lib/api'
import { cn } from '@/lib/cn'
import { routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useMe } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'

interface DueMoney {
  counts: Record<DueGroup, number>
  amountMinor: Record<DueGroup, string>
  total: number
  totalMinor: string
  items: { id: string; entityId: string; isSample: boolean; number: string; dueOn: string; group: DueGroup; outstandingMinor: string; account: { id: string; name: string } }[]
}

interface OverviewData {
  generatedAt: string
  counts: {
    accounts?: { open: number; customers: number; suppliers: number; archived: number }
    contacts?: { open: number }
    employees?: { active: number; inactive: number; scope: 'self' | 'tree' | 'all' }
    users?: { active: number; off: number }
    leads?: { open: number }
  }
  actions: ActionItem[]
  followUps?: {
    counts: Record<DueGroup, number>
    total: number
    items: { id: string; subject: string; dueOn: string; group: DueGroup; on: { kind: 'lead' | 'account'; id: string; name: string } }[]
  }
  collections?: DueMoney
  bills?: DueMoney
  pipeline?: { stageId: string; name: string; deals: number; totalMinor: number; withAmount: number }[]
  won?: { deals: number; totalMinor: number; withAmount: number; since: string }
  accountsByOwner?: { ownerId: string; ownerName: string; ownerActive: boolean; count: number }[]
}

const itemHref = (i: { kind: 'employee' | 'account' | 'lead'; id: string }): string =>
  routeHref((i.kind === 'account' ? { page: 'accounts', id: i.id } : i.kind === 'lead' ? { page: 'leads', id: i.id } : { page: 'employees', id: i.id }) as Route)

/**
 * One figure in the metric strip: a quiet label, a large neutral value, and what it covers.
 * Colour never goes on the value. An exception, such as overdue, is flagged in the note.
 */
function Metric({ label, value, note, href }: { label: string; value: ReactNode; note: ReactNode; href?: string }) {
  const body = (
    <>
      <span className="block text-[13px] text-muted">{label}</span>
      <span className="mt-2.5 block text-[32px] leading-none font-medium tracking-[-0.04em] tabular-nums">{typeof value === 'number' ? value.toLocaleString() : value}</span>
      <span className="mt-2.5 block text-xs text-faint">{note}</span>
    </>
  )
  const cls = 'block min-w-0 px-5 py-4'
  return href ? (
    <a href={href} className={cn(cls, 'transition-colors duration-[var(--dur-hover)] hover:bg-fill/40 focus-visible:outline-offset-[-2px]')}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  )
}

/** A supporting count: label, value and note in one row. Not a card. */
function Stat({ label, value, note, href }: { label: string; value: number; note: ReactNode; href?: string }) {
  const inner = (
    <>
      <span className="text-[13px] text-muted">{label}</span>
      <span className="num ml-auto text-[15px] font-medium">{value.toLocaleString()}</span>
      <span className="basis-full text-xs text-faint">{note}</span>
    </>
  )
  const cls = 'flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2.5'
  return href ? (
    <a href={href} className={cn(cls, 'transition-colors duration-[var(--dur-hover)] hover:text-accent')}>
      {inner}
    </a>
  ) : (
    <div className={cls}>{inner}</div>
  )
}

/** A panel heading: the title at section size, with an optional figure or control to the right. */
function PanelHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 className="text-[15px] font-medium tracking-[-0.01em]">{title}</h2>
      <div className="flex items-center gap-3">
        {meta ? <span className="text-xs text-faint tabular-nums">{meta}</span> : null}
        {actions}
      </div>
    </div>
  )
}

const STATUS: Record<Focus['kind'], { label: string; dot: string }> = {
  'failed-save': { label: 'Not saved', dot: 'bg-bad' },
  action: { label: 'Needs action', dot: 'bg-warn' },
  unknown: { label: 'Unknown', dot: 'bg-faint' },
  'all-clear': { label: 'All clear', dot: 'bg-good' },
}

/**
 * Needs action. The small status at the top follows the focus rule: a failed save first, then the
 * most urgent item, then all clear. It never says all clear when Overview could not load.
 */
function NeedsAction({ data, error }: { data: OverviewData | null; error: string | null }) {
  const me = useMe()
  const failed = useSaveStore((s) => s.failed)
  const dismiss = useSaveStore((s) => s.dismiss)
  const focus = focusFor(failed, data ? data.actions : null, error, roleNote(me?.roles ?? []))
  const status = STATUS[focus.kind]
  const actions = data ? [...data.actions].sort((a, b) => Number(b.urgent) - Number(a.urgent)) : []

  return (
    <section aria-label="Focus" data-focus={focus.kind}>
      <PanelHeader
        title="Needs action"
        meta={
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink">
            <i aria-hidden="true" className={cn('size-1.5 rounded-full', status.dot)} />
            {status.label}
          </span>
        }
      />
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {failed.map((f) => (
          <li key={f.key} className="flex items-start gap-2 rounded-lg border border-bad/30 bg-bad/5 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">Not saved: {f.label}</p>
              <p className="text-xs text-muted">{f.reason} Open it again and save, or dismiss if you meant to drop it.</p>
            </div>
            <IconButton label={`Dismiss the failed save of ${f.label}`} onClick={() => dismiss(f.key)} className="size-7">
              <X className="size-3.5" aria-hidden="true" />
            </IconButton>
          </li>
        ))}
        {actions.map((a) => (
          <li key={a.id} className="rule border-b pb-2.5 last:border-0 last:pb-0">
            <p className="flex items-start gap-2 text-[13px] font-medium">
              <i aria-hidden="true" className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', a.urgent ? 'bg-warn' : 'bg-faint')} />
              <span>
                {a.title}
                <span className="sr-only">{a.urgent ? ' (urgent)' : ''}</span>
              </span>
            </p>
            <p className="mt-0.5 pl-3.5 text-xs text-muted">{a.detail}</p>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 pl-3.5 text-xs">
              {a.items.map((i) => (
                <a key={`${i.kind}:${i.id}`} href={itemHref(i)} className="text-accent hover:underline">
                  {i.label}
                </a>
              ))}
              {(a.more ?? (a.count > a.items.length ? a.count - a.items.length : 0)) > 0 ? (
                <span className="text-muted tabular-nums">and {a.more ?? a.count - a.items.length} more{a.more !== undefined ? ' accounts' : ''}</span>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
      {focus.kind === 'all-clear' ? <p className="text-[13px] text-muted">{focus.detail}</p> : null}
      {focus.kind === 'unknown' ? <p className="text-[13px] text-muted">Could not check: {focus.detail}</p> : null}
    </section>
  )
}

const GROUP_TONE = { overdue: 'bad', today: 'warn', 'this-week': 'neutral', later: 'neutral' } as const
const STRIP_DOT = { overdue: 'bg-bad', today: 'bg-warn', 'this-week': 'bg-faint', later: 'bg-faint' } as const

/** One line of counts by due group: the same strip for follow-ups, collections and bills. */
function GroupStrip({ counts, label }: { counts: Record<DueGroup, number>; label: string }) {
  return (
    <p className="mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]" aria-label={label}>
      {DUE_GROUPS.map((g, i) => {
        const n = counts[g.id]
        return (
          <span key={g.id} className="inline-flex items-center gap-1.5">
            {i > 0 ? (
              <span className="text-faint" aria-hidden="true">
                ·
              </span>
            ) : null}
            <i aria-hidden="true" className={cn('size-1.5 rounded-full', n ? STRIP_DOT[g.id] : 'bg-line-strong')} />
            <span className={cn('tabular-nums', g.id === 'overdue' && n ? 'font-medium text-bad' : n ? 'font-medium text-ink' : 'text-muted')}>{n}</span>
            <span className={n ? 'text-ink' : 'text-muted'}>{g.label.toLowerCase()}</span>
          </span>
        )
      })}
    </p>
  )
}

const QUEUE_SHOWN = 5

/**
 * Your follow-ups as a compact queue, most urgent first. Five show; the rest open on request.
 * Counts come from the server for the whole list, and rows from its capped list.
 */
function PriorityQueue({ followUps, today }: { followUps: NonNullable<OverviewData['followUps']>; today: string }) {
  const [all, setAll] = useState(false)
  const shown = all ? followUps.items : followUps.items.slice(0, QUEUE_SHOWN)
  return (
    <section aria-label="Follow-ups">
      <AgingBar amountMinor={Object.fromEntries(DUE_GROUPS.map((g) => [g.id, String(followUps.counts[g.id])])) as Record<DueGroup, string>} />
      <GroupStrip counts={followUps.counts} label="Your follow-ups by due date" />
      {followUps.items.length ? (
        <>
          <ul className="m-0 flex list-none flex-col p-0">
            {shown.map((f) => (
              <li key={f.id} className="rule flex items-center gap-3 border-b py-2 last:border-0">
                <i aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', STRIP_DOT[f.group])} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{f.subject}</span>
                  <a href={itemHref(f.on)} className="block truncate text-xs text-accent hover:underline">
                    {f.on.name}
                  </a>
                </span>
                <span className="shrink-0 text-right text-xs">
                  <span className="block text-muted tabular-nums">{shortDate(f.dueOn, today)}</span>
                  <span className={cn('block', f.group === 'overdue' ? 'font-medium text-bad' : 'text-faint')}>{DUE_GROUPS.find((g) => g.id === f.group)!.label}</span>
                </span>
              </li>
            ))}
          </ul>
          {followUps.items.length > QUEUE_SHOWN ? (
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="mt-2 cursor-pointer text-xs text-accent hover:underline">
              {all ? 'Show fewer' : `Show all ${followUps.items.length}`}
            </button>
          ) : null}
          {followUps.total > followUps.items.length && all ? <p className="mt-2 text-xs text-faint tabular-nums">and {followUps.total - followUps.items.length} more</p> : null}
        </>
      ) : (
        <EmptyState title="No open follow-ups">Set one from any lead, account or deal.</EmptyState>
      )}
    </section>
  )
}

const AGING_TONE = { overdue: 'bad', today: 'warn', 'this-week': 'accent', later: 'muted' } as const

/** Money by due group as columns. The overdue bar is red only when something is overdue. */
function AgingChart({ title, due }: { title: string; due: DueMoney }) {
  const columns: Column[] = DUE_GROUPS.map((g) => {
    const n = due.counts[g.id]
    return {
      id: g.id,
      label: g.label,
      caption: `${n} ${n === 1 ? 'item' : 'items'}`,
      value: Number(due.amountMinor[g.id]),
      valueLabel: formatMinorText(due.amountMinor[g.id]),
      shortLabel: compactPeso(Number(due.amountMinor[g.id])),
      tone: AGING_TONE[g.id],
    }
  })
  return <ColumnChart className="mb-3 pt-6" columns={columns} label={`${title} amount by due date`} formatTick={compactPeso} height={112} />
}

/** Unpaid invoices or bills by due date. Counts and rows come from the same list on the server. */
function DueMoneySection({ title, kind, due, today, empty }: { title: string; kind: 'Invoice' | 'Bill'; due: DueMoney; today: string; empty: string }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-3 text-[15px] font-medium tracking-[-0.01em]">
        {title}
        {due.total ? (
          <span className="ml-2 font-normal text-faint tabular-nums">
            {due.total} open, <Money minor={due.totalMinor} />
          </span>
        ) : null}
      </h3>
      {due.total === 0 ? (
        <p className="text-[13px] text-muted">{empty}</p>
      ) : (
        <>
          <AgingChart title={title} due={due} />
          <GroupStrip counts={due.counts} label={`${title} by due date`} />
          <div className="overflow-x-auto">
            <table className="dt min-w-[480px]">
              <caption className="sr-only">{title}, earliest due first</caption>
              <thead>
                <tr>
                  <th scope="col">{kind}</th>
                  <th scope="col">Account</th>
                  <th scope="col">Due</th>
                  <th scope="col" className="r">
                    Outstanding
                  </th>
                  <th scope="col" className="r">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {due.items.map((i) => (
                  <tr key={i.id}>
                    <td className="whitespace-nowrap">
                      <span className="mono">#{i.number}</span> {i.isSample ? <SampleBadge /> : null}
                    </td>
                    <td className="max-w-[14rem] truncate">
                      <a href={routeHref({ page: 'accounts', id: i.account.id })} className="text-accent hover:underline">
                        {i.account.name}
                      </a>
                    </td>
                    <td className="whitespace-nowrap text-muted tabular-nums">{shortDate(i.dueOn, today)}</td>
                    <td className="r">
                      <Money minor={i.outstandingMinor} />
                    </td>
                    <td className="r">
                      <Pill tone={GROUP_TONE[i.group]}>{DUE_GROUPS.find((g) => g.id === i.group)!.label}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {due.total > due.items.length ? <p className="mt-2 text-xs text-faint tabular-nums">and {due.total - due.items.length} more</p> : null}
          </div>
        </>
      )}
    </section>
  )
}

/** Money owed to us and by us, each only when the server sent it. A missing section means no access, never zero. */
function Obligations({ collections, bills, today }: { collections?: DueMoney; bills?: DueMoney; today: string }) {
  if (!collections && !bills) return null
  return (
    <Card aria-label="Financial exposure">
      <div className="flex flex-col gap-8 [&>section+section]:border-t [&>section+section]:border-line/50 [&>section+section]:pt-8">
        {collections ? <DueMoneySection title="Collections" kind="Invoice" due={collections} today={today} empty="Nothing to collect." /> : null}
        {bills ? <DueMoneySection title="Bills" kind="Bill" due={bills} today={today} empty="No bills due." /> : null}
      </div>
    </Card>
  )
}

/** Focus and follow-ups on one surface. Approvals join this list with HR (Phase 5). */
function ActionRail({ children, followUps, today, others }: { children: ReactNode; followUps?: OverviewData['followUps']; today: string; others: boolean }) {
  const any = Boolean(followUps || others)
  return (
    <Card>
      {children}
      <div className="rule mt-6 border-t pt-6">
        <PanelHeader title="Follow-ups" meta={followUps ? `${followUps.total} open` : undefined} />
        {followUps ? <PriorityQueue followUps={followUps} today={today} /> : null}
        {any ? null : <p className="text-[13px] text-muted">Your role has no follow-ups, collections or bills, so there is no due work for you yet.</p>}
        <p className="pt-3 text-xs text-faint">{any ? 'Approvals join this list with HR (Phase 5).' : 'Approvals will join with HR (Phase 5).'}</p>
      </div>
    </Card>
  )
}

/**
 * Open deals per stage: the page's centerpiece. Stages are an ordered process, so they read left to
 * right as columns on one scale; the largest is lit. "All" is the server's own stage totals. A
 * quarter regroups open deals by expected close date from the deals themselves, and says how many
 * have no date and so belong to no quarter. Won is kept apart because it is not pipeline.
 */
function Pipeline({ pipeline, won, generatedAt }: { pipeline: NonNullable<OverviewData['pipeline']>; won?: OverviewData['won']; generatedAt: string }) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [quarter, setQuarter] = useState<Quarter>('all')
  const thisYear = Number(generatedAt.slice(0, 4))
  const [year, setYear] = useState(thisYear)
  // Deals are read only once a quarter is chosen, and again when Overview is refreshed.
  const deals = useLoad(() => (quarter === 'all' ? Promise.resolve(null) : fetchOpenDeals()), quarter === 'all' ? 'quarter:none' : `quarter:deals:${generatedAt}`)
  const loaded = deals.state === 'ready' ? deals.data : null
  const years = [...new Set([thisYear, ...(loaded?.deals.map((d) => yearOf(d.expectedCloseOn)).filter((y): y is number => y !== null) ?? [])])].sort((x, y) => x - y)

  const picked = quarter !== 'all' && loaded ? byQuarter(loaded.deals, pipeline, year, quarter) : null
  const rows: StageRow[] = picked ? picked.rows : pipeline
  const all = rows.reduce(
    (s, p) => ({ deals: s.deals + p.deals, totalMinor: s.totalMinor + p.totalMinor, withAmount: s.withAmount + p.withAmount }),
    { deals: 0, totalMinor: 0, withAmount: 0 },
  )
  const waiting = quarter !== 'all' && !picked
  const columns: Column[] = rows.map((p) => ({
    id: p.stageId,
    label: p.name,
    caption: p.deals === 1 ? '1 deal' : `${p.deals} deals`,
    value: p.totalMinor,
    valueLabel: p.withAmount ? formatPeso(p.totalMinor) : p.deals ? 'No amount' : 'No deals',
    shortLabel: p.withAmount ? compactPeso(p.totalMinor) : p.deals ? 'No amount' : 'No deals',
    detail: [
      all.totalMinor > 0 && p.withAmount ? `${Math.round((p.totalMinor / all.totalMinor) * 100)}% of ${picked ? 'this quarter' : 'open value'}` : 'Share of open value: not available',
      `${p.withAmount} of ${p.deals} ${p.deals === 1 ? 'deal has' : 'deals have'} an amount`,
    ],
  }))
  const period = quarter === 'all' ? null : `${quarter.toUpperCase()} ${year}`
  return (
    <Card aria-label="Pipeline by stage">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-medium tracking-[-0.01em]">Pipeline by stage{period ? <span className="font-normal text-faint"> · {period}</span> : null}</h2>
          <p className="mt-1 text-xs text-faint">
            {waiting ? (
              deals.state === 'error' ? 'Could not read the deals.' : 'Reading open deals…'
            ) : (
              <>
                {period ? `Expected to close in ${period}. ` : ''}
                Potential value across {all.withAmount === 1 ? '1 open deal' : `${all.withAmount} open deals`}
                {all.deals > all.withAmount ? ` (${all.deals - all.withAmount} more with no amount)` : ''}. Not invoiced.
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedTabs label="Period" value={quarter} onChange={setQuarter} options={QUARTERS} />
          {quarter !== 'all' ? (
            <Select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-8 w-auto text-[13px]">
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          ) : null}
          {pipeline.length > 1 ? (
            <SegmentedTabs
              label="Pipeline view"
              value={view}
              onChange={setView}
              options={[
                { value: 'chart', label: 'Chart' },
                { value: 'table', label: 'Table' },
              ]}
            />
          ) : null}
          <a href={routeHref({ page: 'deals' })} className="text-xs text-accent hover:underline">
            Open board
          </a>
        </div>
      </div>
      {deals.state === 'error' && quarter !== 'all' ? (
        <ErrorState message={deals.error} onRetry={deals.reload} />
      ) : waiting ? (
        <Loading label="Reading open deals" />
      ) : view === 'chart' ? (
        <ColumnChart columns={columns} label={period ? `Open pipeline value by stage, ${period}` : 'Open pipeline value by stage'} formatTick={compactPeso} height={264} className="pt-4" />
      ) : (
        <div className="overflow-x-auto">
          <table className="dt min-w-[360px]">
            <caption className="sr-only">Open deals and potential value by stage{period ? `, expected to close in ${period}` : ''}</caption>
            <thead>
              <tr>
                <th scope="col">Stage</th>
                <th scope="col" className="r">
                  Deals
                </th>
                <th scope="col" className="r">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.stageId}>
                  <td>{p.name}</td>
                  <td className="r tabular-nums">{p.deals}</td>
                  <td className="r">
                    <Total totalMinor={p.totalMinor} deals={p.deals} withAmount={p.withAmount} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {picked && loaded ? (
        <p className="mt-3 text-xs text-faint tabular-nums" aria-label="What the quarter view covers">
          {picked.inQuarter === 1 ? '1 open deal' : `${picked.inQuarter} open deals`} expected in {period}.{' '}
          {picked.noDate ? `${picked.noDate} open ${picked.noDate === 1 ? 'deal has' : 'deals have'} no expected close date, so ${picked.noDate === 1 ? 'it is' : 'they are'} in no quarter. ` : ''}
          {picked.elsewhere ? `${picked.elsewhere} more ${picked.elsewhere === 1 ? 'is' : 'are'} expected in other periods. ` : ''}
          {loaded.truncated ? `Only the first ${loaded.deals.length.toLocaleString()} of ${loaded.total.toLocaleString()} open deals were read.` : ''}
        </p>
      ) : null}
      {won ? (
        <dl className="well m-0 mt-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3 text-[13px]">
          <dt className="text-xs text-muted">Won this month (not invoiced)</dt>
          <dd className="m-0">
            <Total {...won} />
          </dd>
        </dl>
      ) : null}
      <p className="pt-3 text-xs text-faint">Invoiced and collected are on each account and under Collections.</p>
    </Card>
  )
}

/** Open accounts per owner. A ring for the share of the whole, the names and counts as a list, and a table view. */
function AccountsByOwner({ rows, total }: { rows: NonNullable<OverviewData['accountsByOwner']>; total: number }) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const ring = rows.length >= 2 && rows.length <= 6
  return (
    <Card className="@container">
      <PanelHeader
        title="Open accounts by owner"
        meta={`${total} accounts`}
        actions={
          rows.length > 1 ? (
            <SegmentedTabs
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: 'chart', label: 'Chart' },
                { value: 'table', label: 'Table' },
              ]}
            />
          ) : null
        }
      />
      {rows.length === 0 ? (
        <EmptyState title="No open accounts in your scope" />
      ) : rows.length === 1 ? (
        // One owner: a sentence says it all. The chart earns its space when there is something to compare.
        <p className="text-[13.5px]">
          <span className="font-medium">{rows[0]!.ownerName}</span>
          {rows[0]!.ownerActive ? null : <span className="text-warn"> (no access)</span>}
          <span className="text-muted"> · {rows[0]!.count === 1 ? '1 account' : `${rows[0]!.count} accounts`}</span>
        </p>
      ) : view === 'chart' ? (
        <div className="flex items-center gap-5">
          {ring ? (
            <div className="size-[132px] shrink-0">
              <Donut label="Share of open accounts by owner" segments={rows.map((r) => ({ id: r.ownerId, label: r.ownerName, value: r.count }))} centerValue={String(total)} centerLabel="open accounts" />
            </div>
          ) : null}
          {ring ? (
            <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-2 p-0" aria-label="Open accounts by owner">
              {rows.map((r, i) => (
                <li key={r.ownerId} className="flex items-center gap-2.5 text-[13px]">
                  <i aria-hidden="true" className="size-2 shrink-0 rounded-[3px]" style={{ background: `color-mix(in srgb, var(--color-chart) ${DONUT_STEPS[Math.min(i, DONUT_STEPS.length - 1)]}%, var(--bg-surface))` }} />
                  <span className="min-w-0 flex-1 truncate">
                    {r.ownerName}
                    {r.ownerActive ? '' : ' (no access)'}
                  </span>
                  <span className="num text-muted">{r.count}</span>
                </li>
              ))}
            </ul>
          ) : (
            <BarList
              className="w-full"
              label="Open accounts by owner"
              rows={rows.map((r) => ({ id: r.ownerId, label: r.ownerActive ? r.ownerName : `${r.ownerName} (no access)`, value: r.count, valueLabel: String(r.count) }))}
            />
          )}
        </div>
      ) : (
        <table className="dt">
          <thead>
            <tr>
              <th scope="col">Owner</th>
              <th scope="col">Access</th>
              <th scope="col" className="r">
                Open accounts
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ownerId}>
                <td>{r.ownerName}</td>
                <td>{r.ownerActive ? 'Active' : 'No access'}</td>
                <td className="r tabular-nums">{r.count}</td>
              </tr>
            ))}
            <tr>
              <td className="font-medium" colSpan={2}>
                Total
              </td>
              <td className="r font-medium tabular-nums">{total}</td>
            </tr>
          </tbody>
        </table>
      )}
    </Card>
  )
}

const EMP_SCOPE = { self: 'Your own record', tree: 'You and your reporting tree', all: 'Everyone in the company' }

/**
 * Commercial position first, as one metric strip. Then the centerpiece chart beside what needs
 * doing, then exposure beside who owns what. Supporting counts close the page as quiet rows.
 */
export default function OverviewPage() {
  const data = useLoad(() => get<OverviewData>('/overview'), 'overview')
  const ready = data.state === 'ready' ? data.data : null
  const c = ready?.counts
  // Today, for short dates: the day the numbers were counted, in this browser.
  const today = ready ? new Date(ready.generatedAt).toLocaleDateString('en-CA') : ''
  const open = ready?.pipeline?.reduce((s, p) => ({ minor: s.minor + p.totalMinor, deals: s.deals + p.deals, withAmount: s.withAmount + p.withAmount }), { minor: 0, deals: 0, withAmount: 0 })
  const fu = ready?.followUps
  const col = ready?.collections
  const hasStrip = Boolean(open || col || ready?.won || fu)
  const hasCounts = Boolean(c && (c.accounts || c.contacts || c.employees || c.users))

  return (
    <>
      <PageHeader
        title="Overview"
        actions={
          <>
            {ready ? <span className="text-xs text-faint">Counted {new Date(ready.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> : null}
            <Button size="sm" onClick={data.reload}>
              <RotateCw className="size-3.5" aria-hidden="true" />
              Refresh
            </Button>
          </>
        }
      />

      {data.state === 'loading' ? <Loading label="Loading Overview" /> : null}
      {data.state === 'error' ? (
        <div className="mb-4">
          <ErrorState message={data.error} onRetry={data.reload} />
        </div>
      ) : null}

      <div className="flex flex-col gap-4">
        {/* One surface for the business layer. Each figure appears only when the server sent its section. */}
        {hasStrip ? (
          <section aria-label="Key figures" className="panel strip">
            {open ? (
              <Metric
                label="Open pipeline"
                value={open.withAmount ? <BigMoney minor={open.minor} /> : 'No amounts yet'}
                note={`Potential, not invoiced · ${open.withAmount} of ${open.deals} open deals have an amount`}
                href={routeHref({ page: 'deals' })}
              />
            ) : null}
            {col ? (
              <Metric
                label="Outstanding receivables"
                value={<BigMoney minor={col.totalMinor} />}
                note={
                  <>
                    {col.total} unpaid {col.total === 1 ? 'invoice' : 'invoices'}
                    {col.counts.overdue ? <span className="text-bad"> · {col.counts.overdue} overdue</span> : null}
                  </>
                }
              />
            ) : null}
            {ready?.won ? (
              <Metric
                label="Won this month"
                value={ready.won.withAmount ? <BigMoney minor={ready.won.totalMinor} /> : ready.won.deals ? 'No amounts' : 'None yet'}
                note={`${ready.won.deals === 1 ? '1 deal' : `${ready.won.deals} deals`} · not invoiced${ready.won.withAmount < ready.won.deals ? ` · ${ready.won.withAmount} of ${ready.won.deals} have an amount` : ''}`}
              />
            ) : null}
            {fu ? (
              <Metric
                label="Your open follow-ups"
                value={fu.total}
                note={
                  <>
                    {fu.counts.overdue ? <span className="text-bad">{fu.counts.overdue} overdue</span> : '0 overdue'} · {fu.counts.today} due today
                  </>
                }
              />
            ) : null}
          </section>
        ) : null}

        {/* Two columns that read independently: the centerpiece and exposure, then action, ownership and counts. */}
        <div className="grid items-start gap-4 xl:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-4 xl:col-span-8">
            {ready?.pipeline ? <Pipeline pipeline={ready.pipeline} won={ready.won} generatedAt={ready.generatedAt} /> : null}
            {ready ? <Obligations collections={ready.collections} bills={ready.bills} today={today} /> : null}
          </div>
          <div className={cn('flex min-w-0 flex-col gap-4', ready ? 'xl:col-span-4' : 'xl:col-span-12')}>
            {/* Shown even when Overview fails, so it can say it could not check. */}
            {data.state !== 'loading' ? (
              <ActionRail followUps={ready?.followUps} today={today} others={Boolean(ready?.collections || ready?.bills)}>
                <NeedsAction data={ready} error={data.state === 'error' ? data.error : null} />
              </ActionRail>
            ) : null}
            {ready?.accountsByOwner && c?.accounts ? <AccountsByOwner rows={ready.accountsByOwner} total={c.accounts.open} /> : null}
            {hasCounts && c ? (
              <Card aria-label="Workspace counts">
                <div className="rule flex flex-col divide-y divide-line/50">
                  {c.accounts ? (
                    <Stat label="Open accounts" value={c.accounts.open} note={`${c.accounts.customers} customers · ${c.accounts.suppliers} suppliers · ${c.accounts.archived} archived`} href={routeHref({ page: 'accounts' })} />
                  ) : null}
                  {c.contacts ? <Stat label="Contacts" value={c.contacts.open} note="On open accounts you can see" /> : null}
                  {c.employees ? <Stat label="Active employees" value={c.employees.active} note={`${EMP_SCOPE[c.employees.scope]} · ${c.employees.inactive} inactive`} href={routeHref({ page: 'employees' })} /> : null}
                  {c.users ? <Stat label="Users with access" value={c.users.active} note={`${c.users.off} with access off`} href={routeHref({ page: 'admin' })} /> : null}
                </div>
              </Card>
            ) : null}
          </div>
        </div>
      </div>
    </>
  )
}
