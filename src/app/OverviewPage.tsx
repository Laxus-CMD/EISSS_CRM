import { DUE_GROUPS, type DueGroup as DueGroupId } from '@shared/due'
import { Total } from '@/components/ui/Money'
import { AlertTriangle, CheckCircle2, CircleHelp, CloudOff, X } from 'lucide-react'
import { useState } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill } from '@/components/ui/Chip'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading, NotBuiltState } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { focusFor, roleNote, type ActionItem, type Focus } from '@/features/overview/focus'
import { get } from '@/lib/api'
import { cn } from '@/lib/cn'
import { routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useNow } from '@/lib/useNow'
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
  followUps?: { counts: Record<DueGroupId, number>; total: number; items: { id: string; subject: string; dueOn: string; group: DueGroupId; on: { kind: 'lead' | 'account'; id: string; name: string } }[] }
  pipeline?: { stageId: string; name: string; deals: number; totalMinor: number; withAmount: number }[]
  won?: { deals: number; totalMinor: number; withAmount: number; since: string }
  accountsByOwner?: { ownerId: string; ownerName: string; ownerActive: boolean; count: number }[]
}

const itemHref = (i: { kind: 'employee' | 'account' | 'lead'; id: string }): string =>
  routeHref((i.kind === 'account' ? { page: 'accounts', id: i.id } : i.kind === 'lead' ? { page: 'leads', id: i.id } : { page: 'employees', id: i.id }) as Route)

const TONE: Record<Focus['kind'], string> = {
  'failed-save': 'border-bad/40 bg-bad/8',
  action: 'border-warn/40 bg-warn/8',
  unknown: 'border-line-strong bg-fill',
  'all-clear': 'border-good/30 bg-good/8',
}
const ICON = { 'failed-save': CloudOff, action: AlertTriangle, unknown: CircleHelp, 'all-clear': CheckCircle2 }
const LABEL = { 'failed-save': 'Not saved', action: 'Needs action', unknown: 'Unknown', 'all-clear': 'All clear' }
const PILL = { 'failed-save': 'bad', action: 'warn', unknown: 'neutral', 'all-clear': 'good' } as const

function FocusBanner({ data, error }: { data: OverviewData | null; error: string | null }) {
  const me = useMe()
  const failed = useSaveStore((s) => s.failed)
  const dismiss = useSaveStore((s) => s.dismiss)
  const focus = focusFor(failed, data ? data.actions : null, error, roleNote(me?.roles ?? []))
  const Icon = ICON[focus.kind]
  return (
    <section aria-label="Focus" className={cn('mb-6 flex flex-wrap items-start gap-3.5 rounded-2xl border px-5 py-4', TONE[focus.kind])} data-focus={focus.kind}>
      <Icon className={cn('mt-0.5 size-5 shrink-0', focus.kind === 'failed-save' ? 'text-bad' : focus.kind === 'action' ? 'text-warn' : focus.kind === 'all-clear' ? 'text-good' : 'text-muted')} aria-hidden="true" />
      <div className="min-w-56 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
          <Pill tone={PILL[focus.kind]}>{LABEL[focus.kind]}</Pill>
          {focus.title}
        </p>
        <p className="mt-1 text-[13.5px] text-muted">{focus.detail}</p>
      </div>
      {focus.kind === 'failed-save' ? (
        <IconButton label="Dismiss this failed save" onClick={() => dismiss(failed[0]!.key)}>
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      ) : focus.kind === 'action' && focus.action.items[0] ? (
        <a href={itemHref(focus.action.items[0])} className="inline-flex h-9 items-center rounded-full bg-accent-fill px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
          Open {focus.action.items[0].label}
        </a>
      ) : null}
    </section>
  )
}

function Actions({ actions }: { actions: ActionItem[] }) {
  return (
    <Card>
      <CardHeader title="Needs action" meta={actions.length === 1 ? '1 item' : `${actions.length} items`} />
      {actions.length === 0 ? (
        <EmptyState title="Nothing to do here">The checks Phase 1 can run found nothing.</EmptyState>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {actions.map((a) => (
            <li key={a.id}>
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <Pill tone={a.urgent ? 'warn' : 'neutral'}>{a.urgent ? 'Urgent' : 'When you can'}</Pill>
                {a.title}
              </p>
              <p className="mt-0.5 text-[13px] text-muted">{a.detail}</p>
              <ul className="mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
                {a.items.map((i) => (
                  <li key={i.id}>
                    <a href={itemHref(i)} className="inline-flex rounded-full border border-line px-3 py-1 text-[13px] hover:bg-fill">
                      {i.label}
                    </a>
                  </li>
                ))}
                {a.count > a.items.length ? <li className="px-1 py-1 text-[13px] text-muted num">and {a.count - a.items.length} more</li> : null}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

const DUE_SOURCES = [
  { label: 'Collections', phase: 3 },
  { label: 'Bills to pay', phase: 3 },
  { label: 'Approvals', phase: 5 },
]

/**
 * Due work. Follow-ups are real (yours, open, grouped by the shared rule). Later sources say when
 * they arrive instead of showing empty zeros. People without sales rights get no follow-up row.
 */
function DueWork({ followUps }: { followUps?: OverviewData['followUps'] }) {
  return (
    <Card>
      <CardHeader title="Due work" meta={followUps ? `${followUps.total} open follow-ups` : undefined} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] text-left text-[13px]">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-medium">Source</th>
              {DUE_GROUPS.map((g) => (
                <th key={g.id} className="py-2 pr-3 font-medium">
                  {g.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {followUps ? (
              <tr className="border-b border-line">
                <td className="py-2 pr-3 font-medium">Your follow-ups</td>
                {DUE_GROUPS.map((g) => (
                  <td key={g.id} className={cn('py-2 pr-3 num', g.id === 'overdue' && followUps.counts.overdue ? 'font-semibold text-bad' : '')}>
                    {followUps.counts[g.id]}
                  </td>
                ))}
              </tr>
            ) : null}
            {DUE_SOURCES.map((s) => (
              <tr key={s.label} className="border-b border-line last:border-0">
                <td className="py-2 pr-3 font-medium">{s.label}</td>
                <td colSpan={4} className="py-2 text-muted">
                  Not built yet (Phase {s.phase})
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {followUps && followUps.items.length ? (
        <ul className="m-0 mt-3 grid list-none gap-px border-t border-line p-0 pt-2">
          {followUps.items.map((f) => (
            <li key={f.id}>
              <a href={itemHref(f.on)} className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-fill">
                <Pill tone={f.group === 'overdue' ? 'bad' : f.group === 'today' ? 'warn' : 'neutral'}>{DUE_GROUPS.find((g) => g.id === f.group)!.label}</Pill>
                <span className="min-w-0 flex-1 truncate">{f.subject}</span>
                <span className="text-xs text-muted">{f.on.name} · {f.dueOn}</span>
              </a>
            </li>
          ))}
          {followUps.total > followUps.items.length ? <li className="px-2 py-1 text-xs text-muted num">and {followUps.total - followUps.items.length} more</li> : null}
        </ul>
      ) : null}
    </Card>
  )
}

function Stat({ label, value, note, href }: { label: string; value: number; note: string; href?: string }) {
  const body = (
    <>
      <span className="block text-xs text-muted">{label}</span>
      <span className="mt-1 block text-[28px] leading-none font-semibold tracking-[-0.02em] num">{value.toLocaleString()}</span>
      <span className="mt-1.5 block text-xs text-muted">{note}</span>
    </>
  )
  return href ? (
    <a href={href} className="block rounded-2xl border border-line bg-surface p-5 shadow-card hover:border-line-strong">
      {body}
    </a>
  ) : (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-card">{body}</div>
  )
}

const EMP_SCOPE = { self: 'Your own record', tree: 'You and your reporting tree', all: 'Everyone in the company' }

/** Open accounts per owner. Bars carry the number and the name in text, and there is a table view. */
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
            <li key={r.ownerId} className="grid grid-cols-1 gap-1 @[30rem]:grid-cols-[12rem_1fr] @[30rem]:items-center @[30rem]:gap-3">
              <span className="truncate text-[13px]">
                {r.ownerName}
                {r.ownerActive ? '' : ' (no access)'}
              </span>
              <span className="flex items-center gap-2">
                <span className="h-2.5 rounded-full bg-accent-fill" style={{ width: `${(r.count / max) * 100}%`, minWidth: '0.5rem' }} aria-hidden="true" />
                <span className="text-xs text-muted num">{r.count}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <table className="w-full text-left text-[13.5px]">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-medium">Owner</th>
              <th className="py-2 pr-3 font-medium">Access</th>
              <th className="py-2 text-right font-medium">Open accounts</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ownerId} className="border-b border-line last:border-0">
                <td className="py-2 pr-3">{r.ownerName}</td>
                <td className="py-2 pr-3">{r.ownerActive ? 'Active' : 'No access'}</td>
                <td className="py-2 text-right num">{r.count}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="pt-2 font-medium" colSpan={2}>
                Total
              </td>
              <td className="pt-2 text-right font-medium num">{total}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </Card>
  )
}

function greeting(now: Date): string {
  const h = now.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/** What needs action first, then the state of things, then trends. */
export default function OverviewPage() {
  const me = useMe()
  const now = useNow(60_000)
  const data = useLoad(() => get<OverviewData>('/overview'), 'overview')
  const ready = data.state === 'ready' ? data.data : null

  return (
    <>
      <PageHeader
        title={`${greeting(now)}${me ? `, ${me.user.name.split(' ')[0]}` : ''}`}
        subtitle={now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        actions={
          data.state === 'error' ? (
            <Button size="sm" onClick={data.reload}>
              Try again
            </Button>
          ) : null
        }
      />
      <FocusBanner data={ready} error={data.state === 'error' ? data.error : null} />

      {data.state === 'loading' ? <Loading label="Loading Overview" /> : null}
      {data.state === 'error' ? <ErrorState message={data.error} onRetry={data.reload} /> : null}

      {ready ? (
        <div className="flex flex-col gap-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <Actions actions={ready.actions} />
            <DueWork followUps={ready.followUps} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {ready.counts.accounts ? (
              <Stat
                label="Open accounts"
                value={ready.counts.accounts.open}
                note={`${ready.counts.accounts.customers} customers, ${ready.counts.accounts.suppliers} suppliers (an account can be both). ${ready.counts.accounts.archived} archived.`}
                href={routeHref({ page: 'accounts' })}
              />
            ) : null}
            {ready.counts.contacts ? <Stat label="Contacts" value={ready.counts.contacts.open} note="On open accounts you can see." /> : null}
            {ready.counts.employees ? (
              <Stat
                label="Active employees"
                value={ready.counts.employees.active}
                note={`${EMP_SCOPE[ready.counts.employees.scope]}. ${ready.counts.employees.inactive} inactive.`}
                href={routeHref({ page: 'employees' })}
              />
            ) : null}
            {ready.counts.users ? (
              <Stat label="Users with access" value={ready.counts.users.active} note={`${ready.counts.users.off} with access off.`} href={routeHref({ page: 'admin' })} />
            ) : null}
          </div>

          <div>
            <h2 className="mb-3 text-[15px] font-semibold">Sales and money</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {ready.pipeline ? (
                <a href={routeHref({ page: 'deals' })} className="block rounded-2xl border border-line bg-surface p-4 shadow-card hover:border-line-strong">
                  <span className="block text-xs text-muted">Pipeline (open deals)</span>
                  <span className="mt-1 block text-[13.5px]">
                    <Total
                      totalMinor={ready.pipeline.reduce((s, p) => s + p.totalMinor, 0)}
                      deals={ready.pipeline.reduce((s, p) => s + p.deals, 0)}
                      withAmount={ready.pipeline.reduce((s, p) => s + p.withAmount, 0)}
                    />
                  </span>
                </a>
              ) : null}
              {ready.won ? (
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
                  <span className="block text-xs text-muted">Won this month. Not the same as invoiced.</span>
                  <span className="mt-1 block text-[13.5px]">
                    <Total {...ready.won} />
                  </span>
                </div>
              ) : null}
              <NotBuiltState title="Invoiced" phase={3}>Invoices issued. Not the same as collected.</NotBuiltState>
              <NotBuiltState title="Collected" phase={3}>Payments received.</NotBuiltState>
            </div>
          </div>

          {ready.accountsByOwner && ready.counts.accounts ? <AccountsByOwner rows={ready.accountsByOwner} total={ready.counts.accounts.open} /> : null}

          <p className="text-xs text-muted">Counted at {new Date(ready.generatedAt).toLocaleTimeString()}. Reload the page for fresh numbers.</p>
        </div>
      ) : null}
    </>
  )
}
