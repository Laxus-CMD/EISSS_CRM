import { formatMilli, parseMilli } from '@shared/quantity'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Textarea } from '@/components/ui/Field'
import { todayIn } from '@/features/accounting/documentsApi'
import { ApiError } from '@/lib/api'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { receivingApi, type PurchaseOrder, type Receipt } from './api'

function Err({ id, text }: { id: string; text?: string }) {
  return text ? (
    <span id={id} role="alert" className="text-xs font-normal text-bad">
      {text}
    </span>
  ) : null
}

/**
 * Receive goods against an approved purchase order. Each line shows what is left. A quantity above that is
 * refused, and so is a date in the future or before the order date. Items that track stock add to stock. One
 * request ID per dialog, kept for a retry, so a double click never records twice.
 */
export function ReceiveGoodsDialog({ po, onClose, onDone, onStale }: { po: PurchaseOrder; onClose: () => void; onDone: (r: Receipt) => void; onStale: () => void }) {
  const tz = useCompanyTimeZone()
  // A failed attempt keeps its id for an exact retry. Any change to the form after a failure takes a new one.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [on, setOn] = useState('')
  const [qty, setQty] = useState<Record<string, string>>({})
  const [ref, setRef] = useState('')
  const [memo, setMemo] = useState('')
  const [local, setLocal] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const date = on || todayIn(tz)
  const lines = (po.lines ?? []).filter((l) => BigInt(l.remainingMilli) > 0n)
  const changed = <T,>(set: (v: T) => void) => (v: T) => {
    if (error) {
      setRequestId(crypto.randomUUID())
      setError(null)
    }
    set(v)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problems: Record<string, string> = {}
    const body: { poLineId: string; quantityMilli: string }[] = []
    for (const l of lines) {
      const text = qty[l.id] ?? ''
      if (text.trim() === '') continue
      const q = parseMilli(text)
      if (!q.ok) problems[l.id] = q.error
      else if (q.milli === null || q.milli <= 0n) problems[l.id] = 'Enter a quantity above zero.'
      else if (q.milli > BigInt(l.remainingMilli)) problems[l.id] = `Only ${formatMilli(l.remainingMilli)} left to receive.`
      else body.push({ poLineId: l.id, quantityMilli: q.milli.toString() })
    }
    if (!body.length && !Object.keys(problems).length) problems.lines = 'Enter a received quantity on at least one line.'
    if (!date) problems.date = 'Pick a date.'
    else if (date > todayIn(tz)) problems.date = 'The date cannot be in the future.'
    else if (date < po.orderedOn) problems.date = 'The date cannot be before the order date.'
    setLocal(problems)
    if (Object.keys(problems).length) return
    setBusy(true)
    setError(null)
    try {
      const out = await receivingApi.receive(po.id, {
        requestId,
        receivedOn: date,
        ...(ref.trim() ? { supplierInvoiceRef: ref.trim() } : {}),
        ...(memo.trim() ? { memo: memo.trim() } : {}),
        lines: body,
      })
      onDone(out.receipt)
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, 'Could not save.')
      setError(e)
      // Someone received or changed the order meanwhile: reload it so the remaining quantities are right.
      if (e.status === 409) onStale()
    } finally {
      setBusy(false)
    }
  }

  const err = (field: string) => error?.fields[field]
  const lineError = (id: string) => {
    const asked = lines.filter((x) => qty[x.id]?.trim()).findIndex((x) => x.id === id)
    return local[id] ?? err(`lines.${asked}.quantityMilli`)
  }

  return (
    <Dialog title={`Receive goods for purchase order ${po.number ?? ''}`.trim()} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">
          Record what arrived from {po.supplier.name ?? 'the supplier'}. A receipt cannot be changed afterwards, and it cannot pass the quantity ordered. Items that track stock add to
          stock on hand.
        </p>
        {error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error.status === 409 ? `${error.message} Nothing was recorded.` : error.message}
          </p>
        ) : null}
        <Err id="receive-lines-err" text={local.lines ?? err('lines')} />
        <div className="overflow-x-auto">
          <table className="dt min-w-[560px]">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Description</th>
                <th scope="col" className="r">
                  Remaining
                </th>
                <th scope="col">Received now</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const text = lineError(l.id)
                return (
                  <tr key={l.id}>
                    <td className="num">{l.lineNo}</td>
                    <td>
                      {l.description}
                      {l.itemSku ? <span className="ml-1.5 text-xs text-muted">{l.itemSku}</span> : null}
                      {l.tracksStock ? <span className="ml-1.5 text-xs text-muted">adds to stock</span> : null}
                    </td>
                    <td className="r tabular-nums">{formatMilli(l.remainingMilli)}</td>
                    <td>
                      <Input
                        inputMode="decimal"
                        aria-label={`Received now for line ${l.lineNo}`}
                        placeholder="0"
                        value={qty[l.id] ?? ''}
                        onChange={(e) => changed(setQty)({ ...qty, [l.id]: e.target.value })}
                        aria-invalid={text ? true : undefined}
                        aria-describedby={text ? `receive-err-${l.id}` : undefined}
                      />
                      <Err id={`receive-err-${l.id}`} text={text} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Date received">
            <Input
              type="date"
              value={date}
              min={po.orderedOn}
              max={todayIn(tz) || undefined}
              onChange={(e) => changed(setOn)(e.target.value)}
              aria-invalid={local.date || err('receivedOn') ? true : undefined}
              aria-describedby={local.date || err('receivedOn') ? 'receive-date-err' : undefined}
            />
            <Err id="receive-date-err" text={local.date ?? err('receivedOn')} />
          </Label>
          <Label label="Supplier invoice reference (optional)">
            <Input value={ref} maxLength={100} placeholder="Their invoice number" onChange={(e) => changed(setRef)(e.target.value)} />
            <Err id="receive-ref-err" text={err('supplierInvoiceRef')} />
          </Label>
        </div>
        <Label label="Memo (optional)">
          <Textarea value={memo} maxLength={2000} onChange={(e) => changed(setMemo)(e.target.value)} />
        </Label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Record receipt'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
