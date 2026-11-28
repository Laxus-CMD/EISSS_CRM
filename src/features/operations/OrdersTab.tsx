import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { SampleBadge } from '@/components/ui/Chip'
import { Input, Select } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { navigate } from '@/lib/route'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useUiStore } from '@/store/useUiStore'
import { QUOTE_PAGE_SIZE, ordersApi, type InvoicedFilter, type OrderStatus } from './api'
import { InvoiceStatusPill, OrderStatusPill } from './OrderPills'
import { OrderDetailDialog } from './OrderDetailDialog'
import { OrderDialog } from './OrderDialog'

type Filter = 'all' | OrderStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'cancelled', label: 'Cancelled' },
]

/** Sales orders. Rows follow the customer's scope. */
export function OrdersTab({ openId: routeId }: { openId?: string }) {
  const caps = useCaps()
  const canWrite = Boolean(caps?.salesWrite)
  const showToast = useUiStore((s) => s.showToast)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [invoiced, setInvoiced] = useState<'' | InvoicedFilter>('')
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(routeId ?? null)
  // The route can change while this tab stays mounted (a link to another order): follow it.
  const [seenRoute, setSeenRoute] = useState(routeId)
  if (routeId !== seenRoute) {
    setSeenRoute(routeId)
    if (routeId) setOpenId(routeId)
  }
  const search = useDebounced(q)
  const list = useLoad(
    () => ordersApi.list({ q: search, status: filter === 'all' ? undefined : filter, invoiced: invoiced || undefined, offset }),
    `orders:${search}:${filter}:${invoiced}:${offset}`,
  )
  const total = list.state === 'ready' ? list.data.total : null
  if (total !== null && total > 0 && offset >= total) setOffset(Math.floor((total - 1) / QUOTE_PAGE_SIZE) * QUOTE_PAGE_SIZE)
  const filtered = Boolean(q) || filter !== 'all' || Boolean(invoiced)

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input
            aria-label="Filter orders by customer or number"
            placeholder="Filter by customer or number"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setOffset(0)
            }}
            className="pl-9"
          />
        </div>
        <SegmentedTabs
          label="Show orders"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setOffset(0)
          }}
          options={FILTERS}
        />
        <Select
          aria-label="Invoice filter"
          className="w-auto"
          value={invoiced}
          onChange={(e) => {
            setInvoiced(e.target.value as '' | InvoicedFilter)
            setOffset(0)
          }}
        >
          <option value="">Any invoice state</option>
          <option value="yes">Invoiced</option>
          <option value="no">Not invoiced</option>
        </Select>
        {canWrite ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden="true" />
            New order
          </Button>
        ) : null}
      </div>
      {list.state === 'loading' ? <Loading label="Loading orders" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.orders.length === 0 && list.data.total === 0 ? (
          <EmptyState title={filtered ? 'No orders match' : 'No orders yet'}>{canWrite && !filtered ? 'Start one with New order, or from an accepted quote.' : null}</EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {offset + 1} to {offset + list.data.orders.length} of {list.data.total} orders
            </p>
            <div className="overflow-x-auto">
              <table className="dt min-w-[760px]">
                <thead>
                  <tr>
                    <th scope="col">Internal reference</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Order date</th>
                    <th scope="col" className="r">
                      Total
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Invoice</th>
                    <th scope="col" className="r">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.orders.map((x) => (
                    <tr key={x.id}>
                      <td className="num font-medium">{x.number ?? <span className="text-faint">Draft</span>}</td>
                      <td className="max-w-[18rem] truncate">{x.account.name ?? 'Customer'}</td>
                      <td className="num">{x.orderedOn}</td>
                      <td className="r">
                        <Money minor={x.totalMinor} />
                      </td>
                      <td>
                        <span className="inline-flex gap-1">
                          <OrderStatusPill status={x.status} />
                          {x.isSample ? <SampleBadge /> : null}
                        </span>
                      </td>
                      <td>
                        <InvoiceStatusPill invoice={x.invoice} />
                      </td>
                      <td className="r">
                        <Button size="sm" aria-label={`Open order ${x.number ?? `draft for ${x.account.name ?? 'customer'}`}`} onClick={() => setOpenId(x.id)}>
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
        <OrderDialog
          onClose={() => setCreating(false)}
          onSaved={(created) => {
            setCreating(false)
            showToast({ message: 'Saved the draft order.' })
            list.reload()
            setOpenId(created.id)
          }}
        />
      ) : null}
      {openId ? (
        <OrderDetailDialog
          id={openId}
          onClose={() => {
            setOpenId(null)
            if (routeId) navigate({ page: 'operations', tab: 'orders' })
          }}
          onChanged={(message) => {
            if (message) showToast({ message })
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
