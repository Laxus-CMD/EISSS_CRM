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
import { receivingApi, type BillReceiptBody, type Receipt } from './api'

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
 * Turn a receipt into one draft bill. Finance picks the entity (sample entities only), the date, an optional due
 * date, a tax code and a memo. Each item is the received quantity times the agreed price. The bill is a draft: it
 * still needs approval by someone other than its creator, then posting in Accounting. One request ID per dialog,
 * kept when a retry is needed.
 */
export function BillReceiptDialog({ receipt, onClose, onDone }: { receipt: Receipt; onClose: () => void; onDone: (r: Receipt) => void }) {
  const tz = useCompanyTimeZone()
  const [requestId] = useState(() => crypto.randomUUID())
  const [entityId, setEntityId] = useState('')
  const [entryOn, setEntryOn] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [taxCode, setTaxCode] = useState('')
  const [memo, setMemo] = useState('')
  const save = useVersionedSave<Receipt>(`receipt-bill:${receipt.id}`, `Bill for receipt ${receipt.number}`)

  const entities = useLoad(() => get<{ entities: EntityOption[] }>('/accounting/entities'), 'receipt-bill-entities')
  const rates = useLoad(() => (entityId ? get<{ rows: RateRow[] }>(`/accounting/entities/${entityId}/tax-rates`) : Promise.resolve({ rows: [] })), `receipt-bill-rates:${entityId}`)
  const sample = (entities.data?.entities ?? []).filter((e) => e.isSample)
  const codes = [...new Set((rates.data?.rows ?? []).filter((r) => r.roundingMode).map((r) => r.code))]
  const date = entryOn || todayIn(tz)
  // The supplier invoice reference is added to the memo, and the whole memo may have 500 characters.
  const memoRoom = 500 - (receipt.supplierInvoiceRef ? ` Supplier invoice ${receipt.supplierInvoiceRef}.`.length : 0)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!entityId || !date) return
    const body: BillReceiptBody = {
      requestId,
      entityId,
      entryOn: date,
      ...(dueOn ? { dueOn } : {}),
      ...(taxCode ? { taxCode } : {}),
      ...(memo.trim() ? { memo: memo.trim() } : {}),
    }
    const result = await save.run(async () => (await receivingApi.bill(receipt.id, body)).receipt)
    if (result) onDone(result)
  }

  const theirs = save.conflict?.theirs
  const err = (field: string) => fieldError(save.error, field)

  return (
    <Dialog title={`Create bill for receipt ${receipt.number}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">
          This makes one draft bill from {receipt.po.supplier.name ?? 'the supplier'} for the goods received, total before tax {formatMinorText(receipt.totalMinor)}. Each item is the
          quantity received times the agreed price. The bill needs approval by someone other than you, then posting in Accounting. Sample entities only.
        </p>
        {receipt.supplierInvoiceRef ? <p className="text-[13px] text-muted">The supplier invoice reference {receipt.supplierInvoiceRef} goes into the bill memo.</p> : null}
        {theirs ? <ConflictNote message={save.conflict!.message} fields={[{ label: 'Bill', theirs: theirs.bill ? 'Already billed' : 'None', mine: 'None' }]} /> : null}
        {err('accountId') ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {err('accountId')} Restore or fix the supplier account {receipt.po.supplier.name ? `(${receipt.po.supplier.name}) ` : ''}in Accounts, then try again. Nothing was created.
          </p>
        ) : null}
        {save.error && !theirs && !err('accountId') && !err('memo') ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.status === 409 ? `${save.error.message} Nothing was created.` : save.error.message}
          </p>
        ) : null}
        <Label label="Legal entity">
          <Select
            value={entityId}
            onChange={(e) => {
              setEntityId(e.target.value)
              setTaxCode('')
            }}
            disabled={entities.state !== 'ready'}
            aria-invalid={err('entityId') ? true : undefined}
          >
            <option value="">{entities.state === 'error' ? 'Could not load entities' : sample.length || entities.state === 'loading' ? 'Pick an entity' : 'No sample entity'}</option>
            {sample.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </Label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Bill date">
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
          <Input value={memo} maxLength={memoRoom} aria-invalid={err('memo') ? true : undefined} placeholder={`Goods receipt ${receipt.number} for PO ${receipt.po.number ?? ''}`.trim()} onChange={(e) => setMemo(e.target.value)} />
        </Label>
        {err('memo') ? (
          <span role="alert" className="text-xs font-normal text-bad">
            {err('memo')}
          </span>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy || !entityId || !date}>
            {save.busy ? 'Creating…' : 'Create draft bill'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
