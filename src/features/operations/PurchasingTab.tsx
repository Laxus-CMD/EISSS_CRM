import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { SampleBadge } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useUiStore } from '@/store/useUiStore'
import { QUOTE_PAGE_SIZE, posApi, type PoStatus, type ReceivingState } from './api'
import { PO_LABELS, RECEIVING_LABELS } from './poLabels'
import { PoStatusPill, ReceivingPill } from './PoStatusPill'
import { PurchaseOrderDetailDialog } from './PurchaseOrderDetailDialog'
import { PurchaseOrderDialog } from './PurchaseOrderDialog'

type Filter = 'all' | 'mine' | PoStatus | `receiving:${ReceivingState}`

const STATUS_FILTERS: PoStatus[] = ['draft', 'submitted', 'approved', 'rejected', 'cancelled']
const RECEIVING_FILTERS: ReceivingState[] = ['open', 'partial', 'received']

export function PurchasingTab() {
  const caps = useCaps()
  const canWrite = Boolean(caps?.purchasingWrite)
  const canApprove = Boolean(caps?.purchasingApprove)
  const showToast = useUiStore((s) => s.showToast)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const search = useDebounced(q)
  const options: { value: Filter; label: string }[] = [
    { value: 'all', label: 'All' },
    ...(canApprove ? [{ value: 'mine' as const, label: 'Awaiting my approval' }] : []),
    ...STATUS_FILTERS.map((s) => ({ value: s, label: PO_LABELS[s] })),
    ...RECEIVING_FILTERS.map((s) => ({ value: `receiving:${s}` as const, label: RECEIVING_LABELS[s] })),
  ]
  const list = useLoad(
    () =>
      posApi.list({
        q: search,
        status: filter === 'all' || filter === 'mine' || filter.startsWith('receiving:') ? undefined : (filter as PoStatus),
        receiving: filter.startsWith('receiving:') ? (filter.slice('receiving:'.length) as ReceivingState) : undefined,
        decidable: filter === 'mine' ? 'yes' : undefined,
        offset,
      }),
    `pos:${search}:${filter}:${offset}`,
  )
  const total = list.state === 'ready' ? list.data.total : null
  if (total !== null && total > 0 && offset >= total) setOffset(Math.floor((total - 1) / QUOTE_PAGE_SIZE) * QUOTE_PAGE_SIZE)

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input
            aria-label="Filter purchase orders by supplier or number"
            placeholder="Filter by supplier or number"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setOffset(0)
            }}
            className="pl-9"
          />
        </div>
        <SegmentedTabs
          label="Show purchase orders"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setOffset(0)
          }}
          options={options}
        />
        {canWrite ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden="true" />
            New purchase order
          </Button>
        ) : null}
      </div>
      {list.state === 'loading' ? <Loading label="Loading purchase orders" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.purchaseOrders.length === 0 && list.data.total === 0 ? (
          <EmptyState title={q || filter !== 'all' ? 'No purchase orders match' : 'No purchase orders yet'}>
            {canWrite && !q && filter === 'all' ? 'Start one with New purchase order.' : null}
          </EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {offset + 1} to {offset + list.data.purchaseOrders.length} of {list.data.total} purchase orders
            </p>
            <div className="overflow-x-auto">
              <table className="dt min-w-[820px]">
                <thead>
                  <tr>
                    <th scope="col">Internal reference</th>
                    <th scope="col">Supplier</th>
                    <th scope="col">Expected on</th>
                    <th scope="col" className="r">
                      Total
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Receiving</th>
                    <th scope="col" className="r">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.purchaseOrders.map((x) => (
                    <tr key={x.id}>
                      <td className="num font-medium">{x.number ?? <span className="text-faint">Draft</span>}</td>
                      <td className="max-w-[18rem] truncate">{x.supplier.name ?? 'Supplier'}</td>
                      <td className="num">{x.expectedOn ?? <span className="text-faint">No date</span>}</td>
                      <td className="r">
                        <Money minor={x.totalMinor} />
                      </td>
                      <td>
                        <span className="inline-flex gap-1">
                          <PoStatusPill status={x.status} />
                          {x.isSample ? <SampleBadge /> : null}
                        </span>
                      </td>
                      <td>{x.receiving ? <ReceivingPill state={x.receiving} /> : <span className="text-faint">Not yet</span>}</td>
                      <td className="r">
                        <Button size="sm" aria-label={`Open purchase order ${x.number ?? `draft for ${x.supplier.name ?? 'supplier'}`}`} onClick={() => setOpenId(x.id)}>
                          Open
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.data.total > 0 ? (
              <div className="mt-3 flex justify-between">
                <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - QUOTE_PAGE_SIZE))}>
                  Previous
                </Button>
                <Button size="sm" disabled={offset + QUOTE_PAGE_SIZE >= list.data.total} onClick={() => setOffset((o) => o + QUOTE_PAGE_SIZE)}>
                  Next
                </Button>
              </div>
            ) : null}
          </>
        )
      ) : null}
      {creating ? (
        <PurchaseOrderDialog
          onClose={() => setCreating(false)}
          onSaved={(created) => {
            setCreating(false)
            showToast({ message: 'Saved the draft purchase order.' })
            list.reload()
            setOpenId(created.id)
          }}
        />
      ) : null}
      {openId ? (
        <PurchaseOrderDetailDialog
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={(message) => {
            if (message) showToast({ message })
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
