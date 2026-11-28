import { formatMinorText } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select } from '@/components/ui/Field'
import { todayIn } from '@/features/accounting/documentsApi'
import { get } from '@/lib/api'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { ordersApi, type InvoiceBody, type SalesOrder } from './api'

interface EntityOption {
  id: string
  name: string
  isSample: boolean
}
interface RateRow {
  code: string
  roundingMode: string | null
}

/**
 * Turn a confirmed order into one draft invoice. Finance picks the entity (sample entities only),
 * the date, an optional due date, a tax code and a memo. The invoice still needs approval rules and
 * posting in Accounting. One request ID per dialog, kept when a retry is needed.
 */
export function InvoiceOrderDialog({ order, onClose, onDone }: { order: SalesOrder; onClose: () => void; onDone: (o: SalesOrder) => void }) {
  const tz = useCompanyTimeZone()
  const [requestId] = useState(() => crypto.randomUUID())
  const [entityId, setEntityId] = useState('')
  const [entryOn, setEntryOn] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [taxCode, setTaxCode] = useState('')
  const [memo, setMemo] = useState('')
  const save = useVersionedSave<SalesOrder>(`order-invoice:${order.id}`, `Invoice for order ${order.number ?? ''}`.trim())

  const entities = useLoad(() => get<{ entities: EntityOption[] }>('/accounting/entities'), 'order-invoice-entities')
  const rates = useLoad(() => (entityId ? get<{ rows: RateRow[] }>(`/accounting/entities/${entityId}/tax-rates`) : Promise.resolve({ rows: [] })), `order-invoice-rates:${entityId}`)
  const sample = (entities.data?.entities ?? []).filter((e) => e.isSample)
  const codes = [...new Set((rates.data?.rows ?? []).filter((r) => r.roundingMode).map((r) => r.code))]
  const date = entryOn || todayIn(tz)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!entityId || !date) return
    const body: InvoiceBody = {
      requestId,
      entityId,
      entryOn: date,
      ...(dueOn ? { dueOn } : {}),
      ...(taxCode ? { taxCode } : {}),
      ...(memo.trim() ? { memo: memo.trim() } : {}),
    }
    const result = await save.run(async () => (await ordersApi.invoice(order.id, body)).order)
    if (result) onDone(result)
  }

  const theirs = save.conflict?.theirs
  const err = (field: string) => fieldError(save.error, field)

  return (
    <Dialog title={`Invoice order ${order.number ?? ''}`.trim()} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">
          This makes one draft invoice for {order.account.name ?? 'the customer'} from the order lines, total before tax {formatMinorText(order.totalMinor)}. There is no partial
          invoicing. The invoice is a draft and still needs approval and posting in Accounting. Sample entities only.
        </p>
        {theirs ? (
          <ConflictNote
            message={save.conflict!.message}
            fields={[{ label: 'Invoice', theirs: theirs.invoice ? 'Already invoiced' : 'None', mine: 'None' }]}
          />
        ) : null}
        {save.error && !theirs ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.status === 409 ? `${save.error.message} Nothing was created.` : save.error.message}
          </p>
        ) : null}
        <Label label="Legal entity">
          <Select value={entityId} onChange={(e) => { setEntityId(e.target.value); setTaxCode('') }} disabled={entities.state !== 'ready'} aria-invalid={err('entityId') ? true : undefined}>
            <option value="">{entities.state === 'error' ? 'Could not load entities' : sample.length || entities.state === 'loading' ? 'Pick an entity' : 'No sample entity'}</option>
            {sample.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </Label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Invoice date">
            <Input type="date" value={date} onChange={(e) => setEntryOn(e.target.value)} />
          </Label>
          <Label label="Due date (optional)">
            <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Label>
        </div>
        <Label label="Tax code (optional)">
          <Select value={taxCode} onChange={(e) => setTaxCode(e.target.value)} disabled={!entityId || rates.state !== 'ready'}>
            <option value="">No tax</option>
            {codes.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Label>
        <Label label="Memo (optional)">
          <Input value={memo} maxLength={500} placeholder={`Sales order ${order.number ?? ''}`.trim()} onChange={(e) => setMemo(e.target.value)} />
        </Label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy || !entityId || !date}>
            {save.busy ? 'Creating…' : 'Create draft invoice'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
