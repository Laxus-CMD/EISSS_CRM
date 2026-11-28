import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { AccountDialog } from '@/features/accounts/AccountDialog'
import { accountsApi, type Account } from '@/features/accounts/api'
import { routeHref } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useUiStore } from '@/store/useUiStore'

type Filter = 'open' | 'archived'
const PAGE = 50

/** Supplier accounts, from the same API as Accounts. Operations adds and edits supplier-only ones. */
export function SuppliersTab() {
  const caps = useCaps()
  const canWrite = Boolean(caps?.suppliersWrite)
  const showToast = useUiStore((s) => s.showToast)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('open')
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState<Account | 'new' | null>(null)
  const list = useLoad(() => accountsApi.list({ q, kind: 'supplier', archived: filter === 'archived', offset }), `suppliers:${q}:${filter}:${offset}`)

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input
            aria-label="Filter suppliers by name or email"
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
          label="Show suppliers"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setOffset(0)
          }}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'archived', label: 'Archived' },
          ]}
        />
        {canWrite ? (
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden="true" />
            Add supplier
          </Button>
        ) : null}
      </div>
      {list.state === 'loading' ? <Loading label="Loading suppliers" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.accounts.length === 0 ? (
          <EmptyState title={q ? 'No suppliers match' : filter === 'archived' ? 'No archived suppliers' : 'No suppliers yet'}>
            {canWrite && !q && filter === 'open' ? 'Add the first one with Add supplier.' : null}
          </EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {offset + 1} to {offset + list.data.accounts.length} of {list.data.total} suppliers
            </p>
            <div className="overflow-x-auto">
              <table className="dt min-w-[640px]">
                <thead>
                  <tr>
                    <th scope="col">Supplier</th>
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
                      <td className="text-muted">{a.isCustomer ? 'Customer and supplier' : 'Supplier'}</td>
                      <td>{a.owner.name}</td>
                      <td className="r tabular-nums">{a.contactCount}</td>
                      <td className="r">
                        <span className="inline-flex items-center gap-1">
                          {a.archivedAt ? <Pill tone="neutral">Archived</Pill> : <Pill tone="good">Open</Pill>}
                          {a.isSample ? <SampleBadge /> : null}
                          {a.canManage && !a.archivedAt ? (
                            <Button size="sm" aria-label={`Edit supplier ${a.name}`} onClick={() => setEditing(a)}>
                              Edit
                            </Button>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.data.total > PAGE ? (
              <div className="mt-3 flex justify-between">
                <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - PAGE))}>
                  Previous
                </Button>
                <Button size="sm" disabled={offset + PAGE >= list.data.total} onClick={() => setOffset((o) => o + PAGE)}>
                  Next
                </Button>
              </div>
            ) : null}
          </>
        )
      ) : null}
      {editing ? (
        <AccountDialog
          forceKind="supplier"
          account={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(a) => {
            const created = editing === 'new'
            setEditing(null)
            showToast({ message: `${created ? 'Added' : 'Saved'} ${a.name}.` })
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
