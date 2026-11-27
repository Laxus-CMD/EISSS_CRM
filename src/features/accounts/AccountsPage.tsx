import { Plus, Search, Upload } from 'lucide-react'
import { ImportDialog } from '@/features/crm/ImportDialog'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { navigate, routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useUiStore } from '@/store/useUiStore'
import { AccountDialog } from './AccountDialog'
import { accountsApi, kindLabel } from './api'
import AccountPage from './AccountPage'

type Filter = 'all' | 'customer' | 'supplier' | 'archived'

const SCOPE_LABEL = { own: 'Accounts you own', team: 'Accounts owned by you and your team', all: 'All accounts', none: '' } as const

function AccountList() {
  const caps = useCaps()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [offset, setOffset] = useState(0)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const showToast = useUiStore((s) => s.showToast)
  const list = useLoad(
    () => accountsApi.list({ q, kind: filter === 'customer' || filter === 'supplier' ? filter : undefined, archived: filter === 'archived', offset }),
    `accounts:${q}:${filter}:${offset}`,
  )
  const canAdd = caps?.accountsWrite !== 'none'

  return (
    <>
      <PageHeader
        title="Accounts"
        subtitle={caps ? SCOPE_LABEL[caps.accountsRead] : undefined}
        actions={
          <>
            {caps?.importScope && caps.importScope !== 'none' ? (
              <Button onClick={() => setImporting(true)}>
                <Upload className="size-4" aria-hidden="true" />
                Import CSV
              </Button>
            ) : null}
            {canAdd ? (
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Plus className="size-4" aria-hidden="true" />
                Add account
              </Button>
            ) : null}
          </>
        }
      />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
            <Input
              aria-label="Filter accounts by name or email"
              placeholder="Filter by name or email"
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setOffset(0)
              }}
              className="pl-9"
            />
          </div>
          <SegmentedTabs
            label="Show"
            value={filter}
            onChange={(f) => {
              setFilter(f)
              setOffset(0)
            }}
            options={[
              { value: 'all', label: 'Open' },
              { value: 'customer', label: 'Customers' },
              { value: 'supplier', label: 'Suppliers' },
              { value: 'archived', label: 'Archived' },
            ]}
          />
        </div>
        {list.state === 'loading' ? <Loading label="Loading accounts" /> : null}
        {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
        {list.state === 'ready' ? (
          list.data.accounts.length === 0 ? (
            <EmptyState title={q ? 'No accounts match' : filter === 'archived' ? 'No archived accounts' : 'No accounts yet'}>
              {canAdd && !q && filter !== 'archived' ? 'Add the first one with Add account.' : null}
            </EmptyState>
          ) : (
            <>
              <p className="mb-2 text-xs text-muted num">
                Showing {offset + 1} to {offset + list.data.accounts.length} of {list.data.total} accounts
              </p>
              <div className="overflow-x-auto">
                <table className="dt min-w-[640px]">
                  <thead>
                    <tr>
                      <th scope="col">Account</th>
                      <th scope="col">Type</th>
                      <th scope="col">Owner</th>
                      <th scope="col" className="r">
                        Contacts
                      </th>
                      <th scope="col" className="r">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.accounts.map((a) => (
                      <tr key={a.id}>
                        <td className="max-w-[20rem] truncate">
                          <a href={routeHref({ page: 'accounts', id: a.id })} className="font-medium text-ink hover:text-accent hover:underline">
                            {a.name}
                          </a>
                        </td>
                        <td className="text-muted">{kindLabel(a)}</td>
                        <td>
                          {a.owner.name}
                          {a.owner.isActive ? null : <span className="ml-1.5 text-xs text-warn">no access</span>}
                        </td>
                        <td className="r tabular-nums">{a.contactCount}</td>
                        <td className="r">
                          <span className="inline-flex gap-1">
                            {a.archivedAt ? <Pill tone="neutral">Archived</Pill> : <Pill tone="good">Open</Pill>}
                            {a.isSample ? <SampleBadge /> : null}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {list.data.total > 50 ? (
                <div className="mt-3 flex justify-between">
                  <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - 50))}>
                    Previous
                  </Button>
                  <Button size="sm" disabled={offset + 50 >= list.data.total} onClick={() => setOffset((o) => o + 50)}>
                    Next
                  </Button>
                </div>
              ) : null}
            </>
          )
        ) : null}
      </Card>
      {importing ? <ImportDialog onClose={() => setImporting(false)} onImported={list.reload} /> : null}
      {adding ? (
        <AccountDialog
          onClose={() => setAdding(false)}
          onSaved={(a) => {
            setAdding(false)
            showToast({ message: `Added ${a.name}.` })
            navigate({ page: 'accounts', id: a.id })
          }}
        />
      ) : null}
    </>
  )
}

export default function AccountsPage({ route }: { route: Route }) {
  return route.id ? <AccountPage id={route.id} /> : <AccountList />
}
