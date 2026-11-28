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
import { QUOTE_PAGE_SIZE, quotesApi, type QuoteFilterStatus } from './api'
import { QuoteDetailDialog } from './QuoteDetailDialog'
import { QuoteDialog } from './QuoteDialog'
import { QuoteStatusPill } from './QuoteStatusPill'

type Filter = 'all' | QuoteFilterStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'expired', label: 'Expired' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'cancelled', label: 'Cancelled' },
]

export function QuotesTab() {
  const caps = useCaps()
  const canWrite = Boolean(caps?.salesWrite)
  const showToast = useUiStore((s) => s.showToast)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const search = useDebounced(q)
  const list = useLoad(() => quotesApi.list({ q: search, status: filter === 'all' ? undefined : filter, offset }), `quotes:${search}:${filter}:${offset}`)
  // After a reload the last page may be gone (quotes cannot be deleted, but a filter can shrink the list).
  const total = list.state === 'ready' ? list.data.total : null
  if (total !== null && total > 0 && offset >= total) setOffset(Math.floor((total - 1) / QUOTE_PAGE_SIZE) * QUOTE_PAGE_SIZE)

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input
            aria-label="Filter quotes by customer or number"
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
          label="Show quotes"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setOffset(0)
          }}
          options={FILTERS}
        />
        {canWrite ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden="true" />
            New quote
          </Button>
        ) : null}
      </div>
      {list.state === 'loading' ? <Loading label="Loading quotes" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.quotes.length === 0 && list.data.total === 0 ? (
          <EmptyState title={q || filter !== 'all' ? 'No quotes match' : 'No quotes yet'}>
            {canWrite && !q && filter === 'all' ? 'Start one with New quote.' : null}
          </EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {offset + 1} to {offset + list.data.quotes.length} of {list.data.total} quotes
            </p>
            <div className="overflow-x-auto">
              <table className="dt min-w-[720px]">
                <thead>
                  <tr>
                    <th scope="col">Internal reference</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Valid until</th>
                    <th scope="col" className="r">
                      Total
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col" className="r">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.quotes.map((x) => (
                    <tr key={x.id}>
                      <td className="num font-medium">{x.number ?? <span className="text-faint">Draft</span>}</td>
                      <td className="max-w-[18rem] truncate">{x.account.name ?? 'Customer'}</td>
                      <td className="num">{x.validUntil ?? <span className="text-faint">No date</span>}</td>
                      <td className="r">
                        <Money minor={x.totalMinor} />
                      </td>
                      <td>
                        <span className="inline-flex gap-1">
                          <QuoteStatusPill quote={x} />
                          {x.isSample ? <SampleBadge /> : null}
                        </span>
                      </td>
                      <td className="r">
                        <Button size="sm" aria-label={`Open quote ${x.number ?? `draft for ${x.account.name ?? 'customer'}`}`} onClick={() => setOpenId(x.id)}>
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
        <QuoteDialog
          onClose={() => setCreating(false)}
          onSaved={(created) => {
            setCreating(false)
            showToast({ message: 'Saved the draft quote.' })
            list.reload()
            setOpenId(created.id)
          }}
        />
      ) : null}
      {openId ? (
        <QuoteDetailDialog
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
