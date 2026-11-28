import { formatMilli } from '@shared/quantity'
import { Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Pill } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useUiStore } from '@/store/useUiStore'
import { STOCK_PAGE_SIZE, stockApi, type StockRow } from './api'
import { StockMovementDialog } from './StockMovementDialog'
import { StockMovementsDialog } from './StockMovementsDialog'

type Filter = 'all' | 'below'

/** Stock on hand in quantities only. Value and cost wait for the costing decision. */
export function StockTab() {
  const caps = useCaps()
  const canWrite = Boolean(caps?.stockWrite)
  const showToast = useUiStore((s) => s.showToast)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [includeZero, setIncludeZero] = useState(true)
  const [offset, setOffset] = useState(0)
  const [moving, setMoving] = useState<StockRow | null>(null)
  const [viewing, setViewing] = useState<StockRow | null>(null)
  const search = useDebounced(q)
  const list = useLoad(
    () => stockApi.list({ q: search, belowReorder: filter === 'below' ? 'yes' : undefined, includeZero: includeZero ? 'yes' : 'no', offset }),
    `stock:${search}:${filter}:${includeZero}:${offset}`,
  )
  const total = list.state === 'ready' ? list.data.total : null
  if (total !== null && total > 0 && offset >= total) setOffset(Math.floor((total - 1) / STOCK_PAGE_SIZE) * STOCK_PAGE_SIZE)

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input
            aria-label="Filter stock by SKU or name"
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
          label="Show stock"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setOffset(0)
          }}
          options={[
            { value: 'all', label: 'All' },
            { value: 'below', label: 'Below reorder' },
          ]}
        />
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={includeZero}
            onChange={(e) => {
              setIncludeZero(e.target.checked)
              setOffset(0)
            }}
          />
          Show items with none on hand
        </label>
      </div>
      <p className="mb-3 text-xs text-muted">Quantities only. Stock value waits for the costing decision.</p>
      {list.state === 'loading' ? <Loading label="Loading stock" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.stock.length === 0 ? (
          <EmptyState title={q || filter === 'below' ? 'No stock matches' : 'No stock items yet'}>
            {q || filter === 'below' ? null : 'Turn on Track stock for a goods item in Items. It appears here.'}
          </EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {offset + 1} to {offset + list.data.stock.length} of {list.data.total} items
            </p>
            <div className="overflow-x-auto">
              <table className="dt min-w-[680px]">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Name</th>
                    <th scope="col">Unit</th>
                    <th scope="col" className="r">
                      On hand
                    </th>
                    <th scope="col" className="r">
                      Reorder level
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col" className="r">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.stock.map((r) => (
                    <tr key={r.itemId}>
                      <td className="num font-medium">{r.sku}</td>
                      <td className="max-w-[18rem] truncate">{r.name}</td>
                      <td>{r.uom}</td>
                      <td className="r tabular-nums">{formatMilli(r.onHandMilli)}</td>
                      <td className="r tabular-nums">{r.reorderLevelMilli === null ? <span className="text-faint">None</span> : formatMilli(r.reorderLevelMilli)}</td>
                      <td>
                        <span className="inline-flex gap-1">
                          {r.belowReorder ? <Pill tone="warn">Below reorder</Pill> : null}
                          {r.archived ? <Pill tone="neutral">Archived</Pill> : null}
                        </span>
                      </td>
                      <td className="r">
                        <span className="inline-flex gap-1">
                          <Button size="sm" aria-label={`Movements for ${r.sku}`} onClick={() => setViewing(r)}>
                            Movements
                          </Button>
                          {canWrite ? (
                            <Button size="sm" aria-label={`Issue or adjust ${r.sku}`} onClick={() => setMoving(r)}>
                              Issue or adjust
                            </Button>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.data.total > STOCK_PAGE_SIZE ? (
              <div className="mt-3 flex justify-between">
                <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - STOCK_PAGE_SIZE))}>
                  Previous
                </Button>
                <Button size="sm" disabled={offset + STOCK_PAGE_SIZE >= list.data.total} onClick={() => setOffset((o) => o + STOCK_PAGE_SIZE)}>
                  Next
                </Button>
              </div>
            ) : null}
          </>
        )
      ) : null}
      {viewing ? <StockMovementsDialog row={viewing} onClose={() => setViewing(null)} /> : null}
      {moving ? (
        <StockMovementDialog
          row={moving}
          onClose={() => setMoving(null)}
          onDone={(onHand) => {
            showToast({ message: `Recorded. ${moving.sku} now has ${formatMilli(onHand)} ${moving.uom} on hand.` })
            setMoving(null)
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
