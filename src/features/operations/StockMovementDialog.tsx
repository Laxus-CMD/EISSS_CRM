import { formatMilli, parseMilli } from '@shared/quantity'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select } from '@/components/ui/Field'
import { todayIn } from '@/features/accounting/documentsApi'
import { ApiError } from '@/lib/api'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { stockApi, type StockRow } from './api'

type Choice = 'issue' | 'in' | 'out'

function Err({ id, text }: { id: string; text?: string }) {
  return text ? (
    <span id={id} className="text-xs font-normal text-bad">
      {text}
    </span>
  ) : null
}

/**
 * Issue stock or adjust it, for one item. The quantity is typed as a decimal and read exactly. A reason is
 * required. One request ID per dialog, kept for a retry, so a double click never records twice.
 * A mistake is fixed with an opposite movement, never an edit.
 */
export function StockMovementDialog({ row, onClose, onDone }: { row: StockRow; onClose: () => void; onDone: (onHandMilli: string) => void }) {
  const tz = useCompanyTimeZone()
  // A failed attempt keeps its id for an exact retry. Any change to the form after a failure takes a new one.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [onHand, setOnHand] = useState(row.onHandMilli)
  const [choice, setChoice] = useState<Choice>('issue')
  const [qty, setQty] = useState('')
  const [on, setOn] = useState('')
  const [reason, setReason] = useState('')
  const [local, setLocal] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const date = on || todayIn(tz)
  const changed = <T,>(set: (v: T) => void) => (v: T) => {
    if (error) {
      setRequestId(crypto.randomUUID())
      setError(null)
    }
    set(v)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const q = parseMilli(qty)
    const problems: Record<string, string> = {}
    if (!q.ok) problems.qty = q.error
    else if (q.milli === null || q.milli <= 0n) problems.qty = 'Enter a quantity above zero.'
    if (!reason.trim()) problems.reason = 'Give a reason.'
    if (!date) problems.date = 'Pick a date.'
    setLocal(problems)
    if (Object.keys(problems).length || !q.ok || q.milli === null) return
    setBusy(true)
    setError(null)
    try {
      const out = await stockApi.post({
        requestId,
        itemId: row.itemId,
        kind: choice === 'issue' ? 'issue' : 'adjustment',
        ...(choice === 'issue' ? {} : { direction: choice }),
        qtyMilli: q.milli.toString(),
        occurredOn: date,
        reason: reason.trim(),
      })
      onDone(out.onHandMilli)
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, 'Could not save.')
      setError(e)
      // The stock moved under us: show what is on hand now.
      if (e.status === 409) await stockApi.movements(row.itemId, 0).then((r) => setOnHand(r.item.onHandMilli), () => {})
    } finally {
      setBusy(false)
    }
  }

  const err = (field: string) => error?.fields[field]

  return (
    <Dialog title={`Issue or adjust ${row.sku}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">
          {row.name}. On hand now: <span className="num font-medium text-ink">{formatMilli(onHand)} {row.uom}</span>. Stock cannot go below zero. To correct a mistake, record an
          opposite movement.
        </p>
        {error && !error.fields.itemId ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error.message}
          </p>
        ) : null}
        {err('itemId') ? <Err id="stock-item-err" text={err('itemId')} /> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Movement">
            <Select value={choice} onChange={(e) => changed(setChoice)(e.target.value as Choice)}>
              <option value="issue">Issue (take out)</option>
              <option value="in">Adjustment: add</option>
              <option value="out">Adjustment: remove</option>
            </Select>
            <Err id="stock-kind-err" text={err('direction') ?? err('kind')} />
          </Label>
          <Label label={`Quantity (${row.uom})`}>
            <Input inputMode="decimal" placeholder="12.5" value={qty} onChange={(e) => changed(setQty)(e.target.value)} aria-invalid={local.qty || err('qtyMilli') ? true : undefined} aria-describedby={local.qty || err('qtyMilli') ? 'stock-qty-err' : undefined} />
            <Err id="stock-qty-err" text={local.qty ?? err('qtyMilli')} />
          </Label>
          <Label label="Date">
            <Input type="date" value={date} max={todayIn(tz) || undefined} onChange={(e) => changed(setOn)(e.target.value)} aria-invalid={local.date || err('occurredOn') ? true : undefined} aria-describedby={local.date || err('occurredOn') ? 'stock-date-err' : undefined} />
            <Err id="stock-date-err" text={local.date ?? err('occurredOn')} />
          </Label>
          <Label label="Reason">
            <Input value={reason} maxLength={200} placeholder="Cycle count, damaged, job 4" onChange={(e) => changed(setReason)(e.target.value)} aria-invalid={local.reason || err('reason') ? true : undefined} aria-describedby={local.reason || err('reason') ? 'stock-reason-err' : undefined} />
            <Err id="stock-reason-err" text={local.reason ?? err('reason')} />
          </Label>
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Record movement'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
