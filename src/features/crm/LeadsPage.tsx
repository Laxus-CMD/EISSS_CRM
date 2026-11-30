import { Archive, ArrowLeft, ArrowRightLeft, Pencil, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { ApiError } from '@/lib/api'
import { navigate, routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { useUiStore } from '@/store/useUiStore'
import { ActivityPanel } from './ActivityPanel'
import { crmApi, LEAD_STATUS, type Lead } from './api'
import { ConvertDialog, LeadDialog } from './LeadDialog'

type Filter = 'open' | 'converted' | 'disqualified' | 'archived'

function LeadList() {
  const caps = useCaps()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('open')
  const [adding, setAdding] = useState(false)
  const list = useLoad(() => crmApi.leads({ q, status: filter === 'archived' ? undefined : filter, archived: filter === 'archived' }), `leads:${q}:${filter}`)
  const canAdd = caps?.accountsWrite !== 'none'

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle="People who might buy, before they become an account."
        actions={
          canAdd ? (
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden="true" />
              Add lead
            </Button>
          ) : null
        }
      />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
            <Input aria-label="Filter leads" placeholder="Filter by name, company or email" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <SegmentedTabs
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'open', label: 'Open' },
              { value: 'converted', label: 'Converted' },
              { value: 'disqualified', label: 'Disqualified' },
              { value: 'archived', label: 'Archived' },
            ]}
          />
        </div>
        {list.state === 'loading' ? <Loading label="Loading leads" /> : null}
        {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
        {list.state === 'ready' ? (
          list.data.leads.length === 0 ? (
            <EmptyState title={q ? 'No leads match' : 'No leads here'} />
          ) : (
            <>
              <p className="mb-2 text-xs text-muted num">
                Showing {list.data.leads.length} of {list.data.total} leads
              </p>
              <ul className="m-0 grid list-none gap-px p-0">
                {list.data.leads.map((l) => (
                  <li key={l.id}>
                    <a href={routeHref({ page: 'leads', id: l.id })} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2.5 hover:bg-fill">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{l.fullName}</span>
                        <span className="block truncate text-xs text-muted">{[l.companyName, l.source, `Owner ${l.owner.name}`].filter(Boolean).join(' · ')}</span>
                      </span>
                      <Pill tone={LEAD_STATUS[l.status].tone}>{LEAD_STATUS[l.status].label}</Pill>
                      {l.isSample ? <SampleBadge /> : null}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )
        ) : null}
      </Card>
      {adding ? (
        <LeadDialog
          onClose={() => setAdding(false)}
          onSaved={(l) => {
            setAdding(false)
            navigate({ page: 'leads', id: l.id })
          }}
        />
      ) : null}
    </>
  )
}

function LeadPage({ id }: { id: string }) {
  const res = useLoad(() => crmApi.lead(id), `lead:${id}`)
  const [editing, setEditing] = useState(false)
  const [converting, setConverting] = useState(false)
  const track = useSaveStore((s) => s.track)
  const showToast = useUiStore((s) => s.showToast)
  const back = (
    <a href={routeHref({ page: 'leads' })} className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline">
      <ArrowLeft className="size-4" aria-hidden="true" />
      Leads
    </a>
  )
  if (res.state === 'loading') return <>{back}<Loading /></>
  if (res.state === 'error') return <>{back}<ErrorState message={res.error} onRetry={res.reload} /></>
  const l: Lead = res.data.lead

  const archive = async () => {
    try {
      const { lead } = await track(`lead:${l.id}`, `Archive ${l.fullName}`, () => crmApi.archiveLead(l.id, l.version))
      res.set({ lead })
      showToast({
        message: `Archived ${l.fullName}.`,
        undo: () => void track(`lead:${l.id}`, `Restore ${l.fullName}`, () => crmApi.restoreLead(lead.id, lead.version)).then((r) => res.set(r), () => res.reload()),
      })
    } catch (err) {
      showToast({ message: `Nothing changed: ${err instanceof ApiError ? err.message : 'unknown error'}` })
      res.reload()
    }
  }

  return (
    <>
      {back}
      <PageHeader
        title={l.fullName}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {l.companyName ? <span>{l.companyName}</span> : null}
            <Pill tone={LEAD_STATUS[l.status].tone}>{LEAD_STATUS[l.status].label}</Pill>
            {l.archivedAt ? <Pill tone="neutral">Archived</Pill> : null}
            {l.isSample ? <SampleBadge /> : null}
          </span>
        }
        actions={
          <>
            {l.canEdit && !l.archivedAt ? (
              <Button variant="primary" onClick={() => setConverting(true)}>
                <ArrowRightLeft className="size-4" aria-hidden="true" />
                Convert
              </Button>
            ) : null}
            {l.canEdit ? (
              <Button onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden="true" />
                Edit
              </Button>
            ) : null}
            {l.canEdit && !l.archivedAt ? (
              <Button variant="danger" onClick={() => void archive()}>
                <Archive className="size-4" aria-hidden="true" />
                Archive
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Details" meta={`Version ${l.version}`} />
          <dl className="m-0 grid gap-3 sm:grid-cols-2">
            {(
              [
                ['Owner', l.owner.name],
                ['Job title', l.jobTitle],
                ['Email', l.email],
                ['Phone', l.phone],
                ['Source', l.source],
                ['Disqualified because', l.status === 'disqualified' ? l.disqualifyReason : undefined],
              ] as const
            )
              .filter(([, v]) => v !== undefined)
              .map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-muted">{k}</dt>
                  <dd className="m-0">{v ?? <span className="text-faint">Not set</span>}</dd>
                </div>
              ))}
          </dl>
          {l.notes ? <p className="mt-3 whitespace-pre-wrap text-[13.5px] text-muted">{l.notes}</p> : null}
          {l.converted ? (
            <p className="mt-4 rounded-xl bg-good/10 px-3.5 py-2.5 text-[13px]">
              Converted on {new Date(l.converted.at).toLocaleDateString()}.{' '}
              <a className="font-medium text-accent hover:underline" href={routeHref({ page: 'accounts', id: l.converted.accountId })}>
                Open the account
              </a>
            </p>
          ) : null}
        </Card>
        <ActivityPanel parent={{ leadId: l.id }} canAdd={l.canEdit && !l.archivedAt} />
      </div>
      {editing ? (
        <LeadDialog
          lead={l}
          onClose={() => setEditing(false)}
          onSaved={(lead) => {
            setEditing(false)
            res.set({ lead })
          }}
        />
      ) : null}
      {converting ? (
        <ConvertDialog
          lead={l}
          onClose={() => setConverting(false)}
          onDone={(accountId, dealId) => {
            setConverting(false)
            showToast({ message: `Converted ${l.fullName}.` })
            navigate(dealId ? { page: 'pursuits', id: dealId } : { page: 'accounts', id: accountId })
          }}
        />
      ) : null}
    </>
  )
}

export default function LeadsPage({ route }: { route: Route }) {
  return route.id ? <LeadPage id={route.id} /> : <LeadList />
}
