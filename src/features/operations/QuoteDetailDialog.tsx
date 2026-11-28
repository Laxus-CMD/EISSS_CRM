import { formatMinorText, formatPeso } from '@shared/money'
import { formatMilli } from '@shared/quantity'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { SampleBadge } from '@/components/ui/Chip'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { ErrorState, Loading } from '@/components/ui/States'
import { navigate } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useVersionedSave } from '@/lib/useVersionedSave'
import { useCaps } from '@/store/useAuthStore'
import { quotesApi, type Quote, type QuoteMove } from './api'
import { OrderDialog } from './OrderDialog'
import { QuoteDialog } from './QuoteDialog'
import { quoteStatusLabel } from './quoteMath'
import { QuoteStatusPill } from './QuoteStatusPill'

const PAST: Record<QuoteMove, string> = { send: 'Sent', accept: 'Accepted', reject: 'Rejected', cancel: 'Cancelled' }

/** One quote with its lines and the moves its status allows. Actions show only with the right to edit the row. */
export function QuoteDetailDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (message?: string) => void }) {
  const load = useLoad(async () => (await quotesApi.get(id)).quote, `quote:${id}`)
  const [shown, setShown] = useState<Quote | null>(null)
  const [opened, setOpened] = useState<Quote | null>(null)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<'send' | 'cancel' | null>(null)
  const [stale, setStale] = useState(false)
  const [ordering, setOrdering] = useState(false)
  const caps = useCaps()
  const save = useVersionedSave<Quote>(`quote-move:${id}`, 'Quote')

  const quote = shown ?? load.data
  if (quote && !opened) setOpened(quote)

  const move = async (m: QuoteMove) => {
    if (!quote) return
    const result = await save.run(async () => (await quotesApi.move(quote.id, quote.version, m)).quote, setShown)
    if (result) {
      setShown(result)
      onChanged(`${PAST[m]} ${result.number ? `quote ${result.number}` : 'the quote'}.`)
    }
  }

  const theirs = save.conflict?.theirs
  const title = quote ? (quote.number ? `Quote ${quote.number}` : 'Draft quote') : 'Quote'

  if (confirm && quote) {
    const sending = confirm === 'send'
    return (
      <Dialog title={sending ? 'Send this quote?' : 'Cancel this quote?'} onClose={() => setConfirm(null)}>
        <div className="flex flex-col gap-4">
          <p className="text-[13px]">
            {sending
              ? `This gives the quote its internal reference and freezes its lines. Total ${formatMinorText(quote.totalMinor)} for ${quote.account.name ?? 'the customer'}.`
              : quote.number
                ? `Quote ${quote.number} keeps its reference and can no longer be accepted or rejected.`
                : 'This draft will not get a reference and cannot be sent afterwards.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Back</Button>
            <Button
              variant={sending ? 'primary' : 'destructive'}
              onClick={() => {
                setConfirm(null)
                void move(confirm)
              }}
            >
              {sending ? 'Yes, send quote' : 'Yes, cancel quote'}
            </Button>
          </div>
        </div>
      </Dialog>
    )
  }

  if (ordering && quote) {
    return (
      <OrderDialog
        quoteId={quote.id}
        onClose={() => setOrdering(false)}
        onSaved={(o) => {
          setOrdering(false)
          onChanged('Saved the draft order.')
          onClose()
          navigate({ page: 'operations', tab: 'orders', id: o.id })
        }}
      />
    )
  }

  if (editing && quote) {
    return (
      <QuoteDialog
        quote={quote}
        onClose={() => setEditing(false)}
        onStale={(current) => {
          setShown(current)
          setEditing(false)
          setStale(true)
        }}
        onSaved={(q) => {
          setShown(q)
          setEditing(false)
          onChanged('Saved the draft.')
        }}
      />
    )
  }

  return (
    <Dialog title={title} onClose={onClose} wide>
      {load.state === 'loading' && !quote ? <Loading label="Loading quote" /> : null}
      {load.state === 'error' && !quote ? <ErrorState message={load.error} onRetry={load.reload} /> : null}
      {quote ? (
        <div className="flex flex-col gap-4">
          {theirs && opened ? (
            <ConflictNote
              message={save.conflict!.message}
              fields={[
                { label: 'Status', theirs: quoteStatusLabel(theirs), mine: quoteStatusLabel(opened) },
                { label: 'Total', theirs: formatMinorText(theirs.totalMinor), mine: formatMinorText(opened.totalMinor) },
                { label: 'Valid until', theirs: theirs.validUntil ?? '', mine: opened.validUntil ?? '' },
              ]}
            />
          ) : null}
          {stale ? (
            <p role="alert" className="rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-[13px] text-muted">
              Someone else changed this quote while you were editing, so it can no longer be edited. This is how it stands now.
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
                <QuoteStatusPill quote={quote} />
                {quote.isSample ? <SampleBadge /> : null}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Internal reference</dt>
              <dd>{quote.number ?? <span className="text-faint">Given when sent</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Customer</dt>
              <dd>{quote.account.name ?? 'Customer'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Deal</dt>
              <dd>{quote.deal ? (quote.deal.name ?? 'A deal') : <span className="text-faint">None</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Valid until</dt>
              <dd>{quote.validUntil ?? <span className="text-faint">No date</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Memo</dt>
              <dd className="whitespace-pre-wrap">{quote.memo ?? <span className="text-faint">None</span>}</dd>
            </div>
          </dl>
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
                {(quote.lines ?? []).map((l) => (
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
                  <td className="r num font-semibold">{formatMinorText(quote.totalMinor)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {quote.canEdit && quote.status === 'draft' ? (
              <>
                <Button onClick={() => setEditing(true)}>Edit draft</Button>
                <Button variant="danger" disabled={save.busy} onClick={() => setConfirm('cancel')}>
                  Cancel quote
                </Button>
                <Button variant="primary" disabled={save.busy || quote.lineCount === 0} onClick={() => setConfirm('send')}>
                  Send quote
                </Button>
              </>
            ) : null}
            {quote.canEdit && quote.status === 'sent' ? (
              <>
                <Button variant="danger" disabled={save.busy} onClick={() => setConfirm('cancel')}>
                  Cancel quote
                </Button>
                <Button disabled={save.busy} onClick={() => void move('reject')}>
                  Mark rejected
                </Button>
                {quote.expired ? null : (
                  <Button variant="primary" disabled={save.busy} onClick={() => void move('accept')}>
                    Mark accepted
                  </Button>
                )}
              </>
            ) : null}
            {quote.status === 'accepted' && quote.orderId ? (
              <Button onClick={() => { onClose(); navigate({ page: 'operations', tab: 'orders', id: quote.orderId! }) }}>
                Open its order
              </Button>
            ) : null}
            {quote.canEdit && quote.status === 'accepted' && !quote.orderId && caps?.salesWrite ? (
              <Button variant="primary" onClick={() => setOrdering(true)}>
                Create order
              </Button>
            ) : null}
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
