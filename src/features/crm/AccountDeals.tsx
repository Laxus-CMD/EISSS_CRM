import { sumAmounts } from '@shared/money'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Money, Total } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { useLoad } from '@/lib/useLoad'
import { useUiStore } from '@/store/useUiStore'
import { crmApi, type Deal } from './api'
import { DealDialog } from './DealDialog'

const TONE = { open: 'accent', won: 'good', lost: 'neutral' } as const

/** Customer 360: this account's deals, open first, with open and won totals that say what they cover. */
export function AccountDeals({ accountId, canAdd }: { accountId: string; canAdd: boolean }) {
  const deals = useLoad(() => crmApi.deals({ account: accountId }), `account-deals:${accountId}`)
  const stages = useLoad(() => crmApi.stages(), 'stages')
  const [open, setOpen] = useState<Deal | 'new' | null>(null)
  const showToast = useUiStore((s) => s.showToast)

  const list = deals.data?.deals ?? []
  const totals = (kind: 'open' | 'won') => {
    const ds = list.filter((d) => d.stage.kind === kind)
    const s = sumAmounts(ds.map((d) => d.amountMinor))
    return { totalMinor: s.totalMinor, deals: ds.length, withAmount: s.counted }
  }

  return (
    <Card>
      <CardHeader
        title="Deals"
        meta={deals.state === 'ready' ? `${deals.data.total} deals` : undefined}
        actions={
          canAdd ? (
            <Button size="sm" onClick={() => setOpen('new')}>
              <Plus className="size-3.5" aria-hidden="true" />
              Add deal
            </Button>
          ) : null
        }
      />
      {deals.state === 'loading' ? <Loading label="Loading deals" /> : null}
      {deals.state === 'error' ? <ErrorState message={deals.error} onRetry={deals.reload} /> : null}
      {deals.state === 'ready' ? (
        list.length === 0 ? (
          <EmptyState title="No deals yet" />
        ) : (
          <>
            <dl className="m-0 mb-3 grid gap-2 text-[13px] sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Open</dt>
                <dd className="m-0">
                  <Total {...totals('open')} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Won (not the same as invoiced)</dt>
                <dd className="m-0">
                  <Total {...totals('won')} />
                </dd>
              </div>
            </dl>
            <ul className="m-0 grid list-none gap-px p-0">
              {list.map((d) => (
                <li key={d.id}>
                  <button type="button" onClick={() => setOpen(d)} className="flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-2 py-2 text-left hover:bg-fill">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{d.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {d.owner.name}
                        {d.expectedCloseOn ? ` · Close ${d.expectedCloseOn}` : ''}
                      </span>
                    </span>
                    <Money minor={d.amountMinor} className="text-[13px]" />
                    <Pill tone={TONE[d.stage.kind]}>{d.stage.name}</Pill>
                    {d.isSample ? <SampleBadge /> : null}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )
      ) : null}
      {open && stages.state === 'ready' ? (
        <DealDialog
          deal={open === 'new' ? undefined : open}
          accountId={accountId}
          stages={stages.data.stages}
          onClose={() => setOpen(null)}
          onSaved={(d) => {
            setOpen(null)
            showToast({ message: `Saved ${d.name}.` })
            deals.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
