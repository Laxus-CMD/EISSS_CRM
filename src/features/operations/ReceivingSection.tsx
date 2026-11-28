import { formatMinorText } from '@shared/money'
import { formatMilli } from '@shared/quantity'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ErrorState, Loading } from '@/components/ui/States'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { receivingApi, type PurchaseOrder, type Receipt } from './api'
import { BillReceiptDialog } from './BillReceiptDialog'
import { BillStatusPill, ReceivingPill } from './PoStatusPill'
import { ReceiveGoodsDialog } from './ReceiveGoodsDialog'

/**
 * Receiving for an approved purchase order: the receipts so far with the live state of their bills, and the
 * actions the viewer's rights allow. Receiving needs purchasingWrite. Making a bill needs journalPost.
 */
export function ReceivingSection({ po, onChanged, onStale }: { po: PurchaseOrder; onChanged: (message: string) => void; onStale: () => void }) {
  const caps = useCaps()
  const [receiving, setReceiving] = useState(false)
  const [billing, setBilling] = useState<Receipt | null>(null)
  const list = useLoad(async () => (await receivingApi.list(po.id)).receipts, `po-receipts:${po.id}:${po.version}:${po.receiving}`)
  const open = (po.lines ?? []).some((l) => BigInt(l.remainingMilli) > 0n)

  return (
    <section aria-label="Receiving" className="flex flex-col gap-3 rounded-xl border border-line p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          Receiving
          {po.receiving ? <ReceivingPill state={po.receiving} /> : null}
        </h3>
        {caps?.purchasingWrite && open ? (
          <Button size="sm" variant="primary" onClick={() => setReceiving(true)}>
            Receive goods
          </Button>
        ) : null}
      </div>
      {list.state === 'loading' ? <Loading label="Loading receipts" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.length === 0 ? (
          <p className="text-[13px] text-muted">Nothing received yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="dt min-w-[560px]">
              <thead>
                <tr>
                  <th scope="col">Receipt</th>
                  <th scope="col">Date</th>
                  <th scope="col">Lines</th>
                  <th scope="col" className="r">
                    Value
                  </th>
                  <th scope="col">Bill</th>
                  <th scope="col" className="r">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.id}>
                    <td className="num font-medium">{r.number}</td>
                    <td className="num">{r.receivedOn}</td>
                    <td>
                      {r.lines.map((l) => (
                        <div key={l.id} className="text-[13px]">
                          {formatMilli(l.quantityMilli)} of {l.description}
                          {l.stockIn ? <span className="ml-1 text-xs text-muted">to stock</span> : null}
                        </div>
                      ))}
                      {r.supplierInvoiceRef ? <div className="text-xs text-muted">Supplier invoice {r.supplierInvoiceRef}</div> : null}
                    </td>
                    <td className="r num">{formatMinorText(r.totalMinor)}</td>
                    <td>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <BillStatusPill bill={r.bill} />
                        {r.bill?.number ? <span className="num">{r.bill.number}</span> : null}
                        {r.bill && caps?.accountingRead ? (
                          <a className="text-accent underline" href={`#/accounting/${r.bill.entityId}/documents`}>
                            Open in Accounting
                          </a>
                        ) : null}
                      </span>
                    </td>
                    <td className="r">
                      {r.canBill ? (
                        <Button size="sm" aria-label={`Create bill for receipt ${r.number}`} onClick={() => setBilling(r)}>
                          Create bill
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      {receiving ? (
        <ReceiveGoodsDialog
          po={po}
          onClose={() => setReceiving(false)}
          onStale={() => {
            list.reload()
            onStale()
          }}
          onDone={(r) => {
            setReceiving(false)
            list.reload()
            onChanged(`Recorded receipt ${r.number}.`)
          }}
        />
      ) : null}
      {billing ? (
        <BillReceiptDialog
          receipt={billing}
          onClose={() => setBilling(null)}
          onDone={() => {
            setBilling(null)
            list.reload()
            onChanged('Created a draft bill. It still needs approval and posting in Accounting.')
          }}
        />
      ) : null}
    </section>
  )
}
