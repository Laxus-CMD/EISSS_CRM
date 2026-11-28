import { formatMinorText, formatPeso } from '@shared/money'
import { formatMilli } from '@shared/quantity'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { SampleBadge } from '@/components/ui/Chip'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { ErrorState, Loading } from '@/components/ui/States'
import { useLoad } from '@/lib/useLoad'
import { useVersionedSave } from '@/lib/useVersionedSave'
import { useCaps } from '@/store/useAuthStore'
import { ordersApi, type OrderMove, type SalesOrder } from './api'
import { InvoiceOrderDialog } from './InvoiceOrderDialog'
import { InvoiceStatusPill, OrderStatusPill } from './OrderPills'
import { OrderDialog } from './OrderDialog'

const PAST: Record<OrderMove, string> = { confirm: 'Confirmed', cancel: 'Cancelled' }

/** One order with its lines, the invoice state and the actions its status and the viewer's roles allow. */
export function OrderDetailDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (message?: string) => void }) {
  const caps = useCaps()
  const load = useLoad(async () => (await ordersApi.get(id)).order, `order:${id}`)
  const [shown, setShown] = useState<SalesOrder | null>(null)
  const [opened, setOpened] = useState<SalesOrder | null>(null)
  const [editing, setEditing] = useState(false)
  const [invoicing, setInvoicing] = useState(false)
  const [confirm, setConfirm] = useState<OrderMove | null>(null)
  const [stale, setStale] = useState(false)
  const save = useVersionedSave<SalesOrder>(`order-move:${id}`, 'Order')

  const order = shown ?? load.data
  if (order && !opened) setOpened(order)

  const move = async (m: OrderMove) => {
    if (!order) return
    const result = await save.run(async () => (await ordersApi.move(order.id, order.version, m)).order, setShown)
    if (result) {
      setShown(result)
      onChanged(`${PAST[m]} ${result.number ? `order ${result.number}` : 'the order'}.`)
    }
  }

  const theirs = save.conflict?.theirs
  const title = order ? (order.number ? `Order ${order.number}` : 'Draft order') : 'Order'

  if (confirm && order) {
    const confirming = confirm === 'confirm'
    return (
      <Dialog title={confirming ? 'Confirm this order?' : 'Cancel this order?'} onClose={() => setConfirm(null)}>
        <div className="flex flex-col gap-4">
          <p className="text-[13px]">
            {confirming
              ? `This gives the order its internal reference and freezes its lines. Total ${formatMinorText(order.totalMinor)} for ${order.account.name ?? 'the customer'}.`
              : order.number
                ? `Order ${order.number} keeps its reference and can no longer be invoiced.`
                : 'This draft will not get a reference and cannot be confirmed afterwards.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Back</Button>
            <Button
              variant={confirming ? 'primary' : 'destructive'}
              onClick={() => {
                setConfirm(null)
                void move(confirm)
              }}
            >
              {confirming ? 'Yes, confirm order' : 'Yes, cancel order'}
            </Button>
          </div>
        </div>
      </Dialog>
    )
  }

  if (editing && order) {
    return (
      <OrderDialog
        order={order}
        onClose={() => setEditing(false)}
        onStale={(current) => {
          setShown(current)
          setEditing(false)
          setStale(true)
        }}
        onSaved={(o) => {
          setShown(o)
          setEditing(false)
          onChanged('Saved the draft.')
        }}
      />
    )
  }

  if (invoicing && order) {
    return (
      <InvoiceOrderDialog
        order={order}
        onClose={() => setInvoicing(false)}
        onDone={(o) => {
          setShown(o)
          setInvoicing(false)
          onChanged('Created a draft invoice. It still needs posting in Accounting.')
        }}
      />
    )
  }

  const invoice = order?.invoice
  return (
    <Dialog title={title} onClose={onClose} wide>
      {load.state === 'loading' && !order ? <Loading label="Loading order" /> : null}
      {load.state === 'error' && !order ? <ErrorState message={load.error} onRetry={load.reload} /> : null}
      {order ? (
        <div className="flex flex-col gap-4">
          {theirs && opened ? (
            <ConflictNote
              message={save.conflict!.message}
              fields={[
                { label: 'Status', theirs: theirs.status, mine: opened.status },
                { label: 'Total', theirs: formatMinorText(theirs.totalMinor), mine: formatMinorText(opened.totalMinor) },
                { label: 'Invoice', theirs: theirs.invoice ? 'Invoiced' : 'None', mine: opened.invoice ? 'Invoiced' : 'None' },
              ]}
            />
          ) : null}
          {stale ? (
            <p role="alert" className="rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-[13px] text-muted">
              Someone else changed this order while you were editing, so it can no longer be edited. This is how it stands now.
            </p>
          ) : null}
          {save.error ? (
            <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
              {save.error.message}
            </p>
          ) : null}
          <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Status</dt>
              <dd className="flex items-center gap-1.5">
                <OrderStatusPill status={order.status} />
                {order.isSample ? <SampleBadge /> : null}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Internal reference</dt>
              <dd>{order.number ?? <span className="text-faint">Given when confirmed</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Customer</dt>
              <dd>{order.account.name ?? 'Customer'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Deal</dt>
              <dd>{order.deal ? (order.deal.name ?? 'A deal') : <span className="text-faint">None</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Order date</dt>
              <dd>{order.orderedOn}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">From quote</dt>
              <dd>{order.quote ? `Quote ${order.quote.number ?? ''}`.trim() : <span className="text-faint">None</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Invoice</dt>
              <dd className="flex flex-wrap items-center gap-1.5">
                <InvoiceStatusPill invoice={invoice ?? null} />
                {invoice?.number ? <span className="num">{invoice.number}</span> : null}
                {invoice?.totalMinor ? <span className="num text-muted">{formatMinorText(invoice.totalMinor)}</span> : null}
                {invoice && caps?.accountingRead ? (
                  <a className="text-accent underline" href={`#/accounting/${invoice.entityId}/documents`}>
                    Open documents
                  </a>
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Memo</dt>
              <dd className="whitespace-pre-wrap">{order.memo ?? <span className="text-faint">None</span>}</dd>
            </div>
          </dl>
          {invoice?.status === 'voided' ? (
            <p role="status" className="rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-[13px] text-muted">
              The invoice was voided. A new invoice for this order needs an owner decision.
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <table className="dt min-w-[560px]">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Description</th>
                  <th scope="col" className="r">
                    Quantity
                  </th>
                  <th scope="col" className="r">
                    Unit price
                  </th>
                  <th scope="col" className="r">
                    Line total
                  </th>
                </tr>
              </thead>
              <tbody>
                {(order.lines ?? []).map((l) => (
                  <tr key={l.lineNo}>
                    <td className="num">{l.lineNo}</td>
                    <td>
                      {l.description}
                      {l.itemSku ? <span className="ml-1.5 text-xs text-muted">{l.itemSku}</span> : null}
                    </td>
                    <td className="r tabular-nums">{formatMilli(l.quantityMilli)}</td>
                    <td className="r num">{formatPeso(l.unitPriceMinor)}</td>
                    <td className="r num">{formatMinorText(l.lineTotalMinor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={4} className="r">
                    Total, no tax
                  </th>
                  <td className="r num font-semibold">{formatMinorText(order.totalMinor)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {order.canEdit && order.status === 'draft' ? (
              <>
                <Button onClick={() => setEditing(true)}>Edit draft</Button>
                <Button variant="danger" disabled={save.busy} onClick={() => setConfirm('cancel')}>
                  Cancel order
                </Button>
                <Button variant="primary" disabled={save.busy || order.lineCount === 0} onClick={() => setConfirm('confirm')}>
                  Confirm order
                </Button>
              </>
            ) : null}
            {order.canEdit && order.status === 'confirmed' && !order.invoice ? (
              <Button variant="danger" disabled={save.busy} onClick={() => setConfirm('cancel')}>
                Cancel order
              </Button>
            ) : null}
            {order.canInvoice ? (
              <Button variant="primary" disabled={save.busy} onClick={() => setInvoicing(true)}>
                Invoice order
              </Button>
            ) : null}
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
