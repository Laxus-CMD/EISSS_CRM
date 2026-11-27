import { DUE_GROUPS, type DueGroup } from '@shared/due'
import { RotateCw, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill } from '@/components/ui/Chip'
import { Total } from '@/components/ui/Money'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { focusFor, roleNote, type ActionItem, type Focus } from '@/features/overview/focus'
import { get } from '@/lib/api'
import { cn } from '@/lib/cn'
import { routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useMe } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'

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
  pipeline?: { stageId: string; name: string; deals: number; totalMinor: number; withAmount: number }[]
  won?: { deals: number; totalMinor: number; withAmount: number; since: string }
  accountsByOwner?: { ownerId: string; ownerName: string; ownerActive: boolean; count: number }[]
}

const itemHref = (i: { kind: 'employee' | 'account' | 'lead'; id: string }): string =>
  routeHref((i.kind === 'account' ? { page: 'accounts', id: i.id } : i.kind === 'lead' ? { page: 'leads', id: i.id } : { page: 'employees', id: i.id }) as Route)

/** A KPI card: short label, a prominent tabular value, and what it covers. */
function Kpi({ label, value, note, href }: { label: string; value: number; note: ReactNode; href?: string }) {
  const body = (
    <>
      <span className="block text-[12.5px] text-muted">{label}</span>
      <span className="mt-2 block text-[26px] leading-none font-semibold tracking-[-0.02em] tabular-nums">{value.toLocaleString()}</span>
      <span className="mt-2 block text-xs text-muted">{note}</span>
    </>
  )
  const cls = 'block rounded-xl border border-line bg-surface p-4 sm:p-5'
  return href ? (
    <a href={href} className={cn(cls, 'transition-colors hover:border-line-strong')}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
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
    <Card aria-label="Focus" data-focus={focus.kind} className="flex h-full flex-col">
      <CardHeader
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
          <li key={a.id} className="border-b border-line pb-2.5 last:border-0 last:pb-0">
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
                <a key={i.id} href={itemHref(i)} className="text-accent hover:underline">
                  {i.label}
                </a>
              ))}
              {a.count > a.items.length ? <span className="text-muted tabular-nums">and {a.count - a.items.length} more</span> : null}
            </p>
          </li>
        ))}
      </ul>
      {focus.kind === 'all-clear' ? <p className="text-[13px] text-muted">{focus.detail}</p> : null}
      {focus.kind === 'unknown' ? <p className="text-[13px] text-muted">Could not check: {focus.detail}</p> : null}
    </Card>
  )
}

const GROUP_TONE = { overdue: 'bad', today: 'warn', 'this-week': 'neutral', later: 'neutral' } as const

/** Due work, table-led. Follow-ups are live; later sources are named once in a muted note. */
function DueWork({ followUps }: { followUps?: OverviewData['followUps'] }) {
  return (
    <Card className="flex h-full flex-col">
      <CardHeader title="Due work" meta={followUps ? `${followUps.total} open follow-ups` : undefined} />
      {followUps ? (
        <div className="overflow-x-auto">
          <table className="dt min-w-[420px]">
            <thead>
              <tr>
                <th scope="col">Source</th>
                {DUE_GROUPS.map((g) => (
                  <th key={g.id} scope="col" className="r">
                    {g.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="font-medium">Your follow-ups</td>
                {DUE_GROUPS.map((g) => (
                  <td key={g.id} className={cn('r tabular-nums', g.id === 'overdue' && followUps.counts.overdue ? 'font-semibold text-bad' : '')}>
                    {followUps.counts[g.id]}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[13px] text-muted">Follow-ups belong to sales roles, so there is no due work for you yet.</p>
      )}
      {followUps && followUps.items.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="dt min-w-[420px]">
            <thead>
              <tr>
                <th scope="col">Follow-up</th>
                <th scope="col">On</th>
                <th scope="col">Due</th>
                <th scope="col" className="r">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {followUps.items.map((f) => (
                <tr key={f.id}>
                  <td className="max-w-[16rem] truncate">{f.subject}</td>
                  <td className="max-w-[12rem] truncate">
                    <a href={itemHref(f.on)} className="text-accent hover:underline">
                      {f.on.name}
                    </a>
                  </td>
                  <td className="text-muted tabular-nums">{f.dueOn}</td>
                  <td className="r">
                    <Pill tone={GROUP_TONE[f.group]}>{DUE_GROUPS.find((g) => g.id === f.group)!.label}</Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {followUps.total > followUps.items.length ? <p className="mt-2 text-xs text-muted tabular-nums">and {followUps.total - followUps.items.length} more</p> : null}
        </div>
      ) : null}
      <p className="mt-auto pt-4 text-xs text-faint">Collections and bills join this table with accounting (Phase 3). Approvals join with HR (Phase 5).</p>
    </Card>
  )
}

/** Open deals per stage, with Won this month. Every total says what it covers. */
function Pipeline({ pipeline, won }: { pipeline: NonNullable<OverviewData['pipeline']>; won?: OverviewData['won'] }) {
  const all = pipeline.reduce(
    (s, p) => ({ deals: s.deals + p.deals, totalMinor: s.totalMinor + p.totalMinor, withAmount: s.withAmount + p.withAmount }),
    { deals: 0, totalMinor: 0, withAmount: 0 },
  )
  return (
    <Card className="flex flex-col">
      <CardHeader
        title="Pipeline"
        actions={
          <a href={routeHref({ page: 'deals' })} className="text-xs text-accent hover:underline">
            Open board
          </a>
        }
      />
      <div className="overflow-x-auto">
        <table className="dt min-w-[360px]">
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
            {pipeline.map((p) => (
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
      <dl className="m-0 mt-4 grid gap-3 border-t border-line pt-3 text-[13px] sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted">All open deals</dt>
          <dd className="m-0">
            <Total {...all} />
          </dd>
        </div>
        {won ? (
          <div>
            <dt className="text-xs text-muted">Won this month (not invoiced)</dt>
            <dd className="m-0">
              <Total {...won} />
            </dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-auto pt-4 text-xs text-faint">Invoiced and collected arrive with accounting (Phase 3).</p>
    </Card>
  )
}

/** Open accounts per owner. Bars carry the number and name in text, and there is a table view. */
function AccountsByOwner({ rows, total }: { rows: NonNullable<OverviewData['accountsByOwner']>; total: number }) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const max = Math.max(1, ...rows.map((r) => r.count))
  return (
    <Card className="@container">
      <CardHeader
        title="Open accounts by owner"
        meta={`${total} accounts`}
        actions={
          <SegmentedTabs
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'chart', label: 'Chart' },
              { value: 'table', label: 'Table' },
            ]}
          />
        }
      />
      {rows.length === 0 ? (
        <EmptyState title="No open accounts in your scope" />
      ) : view === 'chart' ? (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0" aria-label="Open accounts by owner, as bars">
          {rows.map((r) => (
            <li key={r.ownerId} className="grid grid-cols-1 gap-1 @[28rem]:grid-cols-[11rem_1fr] @[28rem]:items-center @[28rem]:gap-3">
              <span className="truncate text-[13px]">
                {r.ownerName}
                {r.ownerActive ? '' : ' (no access)'}
              </span>
              <span className="flex items-center gap-2">
                <span className="h-2 rounded-sm bg-ink/70" style={{ width: `${(r.count / max) * 100}%`, minWidth: '0.5rem' }} aria-hidden="true" />
                <span className="text-xs text-muted tabular-nums">{r.count}</span>
              </span>
            </li>
          ))}
        </ul>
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

/** What needs action first, then the state of things, then trends. */
export default function OverviewPage() {
  const data = useLoad(() => get<OverviewData>('/overview'), 'overview')
  const ready = data.state === 'ready' ? data.data : null
  const c = ready?.counts

  return (
    <>
      <PageHeader
        title="Overview"
        actions={
          <>
            {ready ? <span className="text-xs text-muted">Counted {new Date(ready.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> : null}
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
        {c ? (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-4">
            {c.accounts ? (
              <Kpi
                label="Open accounts"
                value={c.accounts.open}
                note={`${c.accounts.customers} customers · ${c.accounts.suppliers} suppliers · ${c.accounts.archived} archived`}
                href={routeHref({ page: 'accounts' })}
              />
            ) : null}
            {c.contacts ? <Kpi label="Contacts" value={c.contacts.open} note="On open accounts you can see" /> : null}
            {c.employees ? (
              <Kpi
                label="Active employees"
                value={c.employees.active}
                note={`${EMP_SCOPE[c.employees.scope]} · ${c.employees.inactive} inactive`}
                href={routeHref({ page: 'employees' })}
              />
            ) : null}
            {c.users ? <Kpi label="Users with access" value={c.users.active} note={`${c.users.off} with access off`} href={routeHref({ page: 'admin' })} /> : null}
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-3">
          {ready ? (
            <div className="min-w-0 lg:col-span-2">
              <DueWork followUps={ready.followUps} />
            </div>
          ) : null}
          {/* Shown even when Overview fails, so it can say it could not check. */}
          {data.state !== 'loading' ? (
            <div className={cn('min-w-0', !ready && 'lg:col-span-3')}>
              <NeedsAction data={ready} error={data.state === 'error' ? data.error : null} />
            </div>
          ) : null}
        </div>

        {ready && (ready.pipeline || ready.accountsByOwner) ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {ready.pipeline ? <Pipeline pipeline={ready.pipeline} won={ready.won} /> : null}
            {ready.accountsByOwner && c?.accounts ? <AccountsByOwner rows={ready.accountsByOwner} total={c.accounts.open} /> : null}
          </div>
        ) : null}
      </div>
    </>
  )
}
