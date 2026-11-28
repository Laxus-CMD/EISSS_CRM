import { formatMilli } from '@shared/quantity'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { useLoad } from '@/lib/useLoad'
import { MOVEMENT_PAGE_SIZE, stockApi, type MovementKind, type StockRow } from './api'

const KIND: Record<MovementKind, string> = { receipt: 'Receipt', issue: 'Issue', adjustment: 'Adjustment' }

/** The movements of one item, newest first. Read only: nothing here edits or deletes a movement. */
export function StockMovementsDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const [offset, setOffset] = useState(0)
  const list = useLoad(() => stockApi.movements(row.itemId, offset), `stock-movements:${row.itemId}:${offset}`)
  return (
    <Dialog title={`Movements for ${row.sku}`} onClose={onClose} wide>
      {list.state === 'loading' ? <Loading label="Loading movements" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        <>
          <p className="mb-2 text-[13px] text-muted">
            {row.name}. On hand: <span className="num font-medium text-ink">{formatMilli(list.data.item.onHandMilli)} {row.uom}</span>
          </p>
          {list.data.movements.length === 0 ? (
            <EmptyState title="No movements yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="dt min-w-[520px]">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Kind</th>
                    <th scope="col" className="r">
                      Change
                    </th>
                    <th scope="col">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.movements.map((m) => (
                    <tr key={m.id}>
                      <td className="num">{m.occurredOn}</td>
                      <td>{KIND[m.kind]}</td>
                      <td className="r tabular-nums">
                        {m.qtyDeltaMilli.startsWith('-') ? '' : '+'}
                        {formatMilli(m.qtyDeltaMilli)} {row.uom}
                      </td>
                      <td className="max-w-[16rem] truncate">{m.reason ?? <span className="text-faint">Goods received</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {list.data.total > MOVEMENT_PAGE_SIZE ? (
            <div className="mt-3 flex justify-between">
              <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - MOVEMENT_PAGE_SIZE))}>
                Newer
              </Button>
              <Button size="sm" disabled={offset + MOVEMENT_PAGE_SIZE >= list.data.total} onClick={() => setOffset((o) => o + MOVEMENT_PAGE_SIZE)}>
                Older
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </Dialog>
  )
}
