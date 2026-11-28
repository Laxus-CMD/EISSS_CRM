import { milliInput } from '@shared/quantity'
import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { ApiError } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useUiStore } from '@/store/useUiStore'
import { itemsApi, type Item } from './api'
import { ItemDialog } from './ItemDialog'

type Filter = 'open' | 'goods' | 'service' | 'archived'
const PAGE = 50

export function ItemsTab() {
  const caps = useCaps()
  const canWrite = Boolean(caps?.itemsWrite)
  const showToast = useUiStore((s) => s.showToast)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('open')
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const list = useLoad(
    () => itemsApi.list({ q, kind: filter === 'goods' || filter === 'service' ? filter : undefined, archived: filter === 'archived', offset }),
    `items:${q}:${filter}:${offset}`,
  )

  const toggleArchive = async (i: Item) => {
    setBusyId(i.id)
    try {
      await (i.archivedAt ? itemsApi.restore(i.id, i.version) : itemsApi.archive(i.id, i.version))
      showToast({ message: `${i.archivedAt ? 'Restored' : 'Archived'} ${i.sku}.` })
    } catch (e) {
      showToast({ message: e instanceof ApiError ? e.message : 'Could not save.' })
    } finally {
      setBusyId(null)
      list.reload()
    }
  }

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input
            aria-label="Filter items by SKU or name"
            placeholder="Filter by SKU or name"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setOffset(0)
            }}
            className="pl-9"
          />
        </div>
        <SegmentedTabs
          label="Show items"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setOffset(0)
          }}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'goods', label: 'Goods' },
            { value: 'service', label: 'Services' },
            { value: 'archived', label: 'Archived' },
          ]}
        />
        {canWrite ? (
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden="true" />
            Add item
          </Button>
        ) : null}
      </div>
      <p className="mb-3 text-xs text-muted">Once an item has stock movements, its unit and Track stock setting are locked.</p>
      {list.state === 'loading' ? <Loading label="Loading items" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.items.length === 0 ? (
          <EmptyState title={q ? 'No items match' : filter === 'archived' ? 'No archived items' : 'No items yet'}>
            {canWrite && !q && filter !== 'archived' ? 'Add the first one with Add item.' : null}
          </EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {offset + 1} to {offset + list.data.items.length} of {list.data.total} items
            </p>
            <div className="overflow-x-auto">
              <table className="dt min-w-[720px]">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Name</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Unit</th>
                    <th scope="col" className="r">
                      Sale price
                    </th>
                    <th scope="col" className="r">
                      Reorder level
                    </th>
                    <th scope="col">Status</th>
                    {canWrite ? (
                      <th scope="col" className="r">
                        Actions
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((i) => (
                    <tr key={i.id}>
                      <td className="num font-medium">{i.sku}</td>
                      <td className="max-w-[18rem] truncate">{i.name}</td>
                      <td className="text-muted">{i.kind === 'goods' ? 'Goods' : 'Service'}</td>
                      <td>{i.uom}</td>
                      <td className="r">
                        <Money minor={i.salePriceMinor} />
                      </td>
                      <td className="r tabular-nums">
                        {i.reorderLevelMilli === null ? <span className="text-faint">None</span> : `${milliInput(i.reorderLevelMilli)} ${i.uom}`}
                      </td>
                      <td>
                        <span className="inline-flex gap-1">
                          {i.archivedAt ? <Pill tone="neutral">Archived</Pill> : <Pill tone="good">Open</Pill>}
                          {i.tracksStock ? <Pill tone="accent">Stock</Pill> : null}
                          {i.isSample ? <SampleBadge /> : null}
                        </span>
                      </td>
                      {canWrite ? (
                        <td className="r">
                          <span className="inline-flex gap-1">
                            {i.archivedAt ? null : (
                              <Button size="sm" aria-label={`Edit item ${i.sku}`} onClick={() => setEditing(i)}>
                                Edit
                              </Button>
                            )}
                            <Button size="sm" aria-label={`${i.archivedAt ? 'Restore' : 'Archive'} item ${i.sku}`} disabled={busyId === i.id} onClick={() => void toggleArchive(i)}>
                              {i.archivedAt ? 'Restore' : 'Archive'}
                            </Button>
                          </span>
                        </td>
                      ) : null}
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
        <ItemDialog
          item={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(i) => {
            const created = editing === 'new'
            setEditing(null)
            showToast({ message: `${created ? 'Added' : 'Saved'} ${i.sku}.` })
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
