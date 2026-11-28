import { formatMinorText } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { todayIn } from '@/features/accounting/documentsApi'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { posApi, type PurchaseOrder } from './api'
import { LinesEditor } from './LinesEditor'
import { useLines } from './useLines'

/** Make a draft purchase order, or edit one. A new dialog gets one request ID, kept when a save is retried. */
export function PurchaseOrderDialog({ order, onClose, onSaved, onStale }: { order?: PurchaseOrder; onClose: () => void; onSaved: (o: PurchaseOrder) => void; onStale?: (current: PurchaseOrder) => void }) {
  const tz = useCompanyTimeZone()
  const [requestId] = useState(() => crypto.randomUUID())
  const [base, setBase] = useState<PurchaseOrder | undefined>(order)
  const [search, setSearch] = useState('')
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(order ? { id: order.supplier.id, name: order.supplier.name ?? 'Supplier' } : null)
  const [orderedOn, setOrderedOn] = useState(order?.orderedOn ?? '')
  const [expectedOn, setExpectedOn] = useState(order?.expectedOn ?? '')
  const [memo, setMemo] = useState(order?.memo ?? '')
  const lines = useLines(order?.lines)
  const save = useVersionedSave<PurchaseOrder>(`po:${order?.id ?? requestId}`, order ? `Purchase order ${order.number ?? 'draft'}` : 'New purchase order')

  const debounced = useDebounced(search)
  const suppliers = useLoad(() => (order ? Promise.resolve({ accounts: [] }) : posApi.suppliers(debounced)), `po-suppliers:${order?.id ?? ''}:${debounced}`)
  // The last loaded suppliers stay in the list while a new search loads, so the Select never blinks off.
  const [options, setOptions] = useState<{ id: string; name: string }[]>([])
  if (suppliers.data && suppliers.data.accounts !== options && suppliers.state === 'ready') setOptions(suppliers.data.accounts)
  const { rows, grand, allGood } = lines

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!allGood || (!order && !supplier)) return
    const common = { expectedOn: expectedOn || null, memo: memo.trim() === '' ? null : memo, lines: lines.bodies() }
    const result = base
      ? await save.run(
          async () => (await posApi.replace(base.id, base.version, { ...common, orderedOn: orderedOn || base.orderedOn })).purchaseOrder,
          (theirs) => {
            setBase(theirs)
            // Someone submitted or cancelled it: there is nothing left to edit, so show the record as it is.
            if (theirs.status !== 'draft') onStale?.(theirs)
          },
        )
      : await save.run(async () => (await posApi.create({ ...common, orderedOn: orderedOn || todayIn(tz) || undefined, requestId, supplierId: supplier!.id })).purchaseOrder)
    if (result) onSaved(result)
  }

  const theirs = save.conflict?.theirs
  const err = (field: string) => fieldError(save.error, field)
  const pickedMissing = supplier && !options.some((a) => a.id === supplier.id)

  return (
    <Dialog title={order ? `Edit draft purchase order for ${order.supplier.name ?? 'supplier'}` : 'New purchase order'} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">The reference is an internal number given when the order is submitted. Prices are the prices agreed with the supplier, before tax. Another person approves it.</p>
        {theirs ? (
          <ConflictNote
            message={save.conflict!.message}
            fields={[
              { label: 'Expected on', theirs: theirs.expectedOn ?? '', mine: expectedOn },
              { label: 'Memo', theirs: theirs.memo ?? '', mine: memo.trim() },
              { label: 'Total', theirs: formatMinorText(theirs.totalMinor), mine: formatMinorText(grand.toString()) },
              { label: 'Lines', theirs: String(theirs.lineCount), mine: String(rows.length) },
              { label: 'Status', theirs: theirs.status, mine: 'draft' },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          {order ? (
            <Label label="Supplier">
              <Input value={order.supplier.name ?? ''} disabled readOnly />
            </Label>
          ) : (
            <>
              <Label label="Search suppliers">
                <Input value={search} placeholder="Type part of a name" onChange={(e) => setSearch(e.target.value)} />
              </Label>
              <Label label="Supplier">
                <Select
                  value={supplier?.id ?? ''}
                  onChange={(e) => setSupplier(suppliers.data?.accounts.find((a) => a.id === e.target.value) ?? null)}
                  disabled={suppliers.state === 'error' && options.length === 0}
                  aria-invalid={err('accountId') ? true : undefined}
                >
                  <option value="">{suppliers.state === 'error' ? 'Could not load' : 'Pick a supplier'}</option>
                  {pickedMissing ? <option value={supplier.id}>{supplier.name}</option> : null}
                  {options.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
                {err('accountId') ? <span className="text-xs font-normal text-bad">{err('accountId')}</span> : null}
              </Label>
            </>
          )}
          <Label label="Order date">
            <Input type="date" value={orderedOn} onChange={(e) => setOrderedOn(e.target.value)} />
            {err('orderedOn') ? <span className="text-xs font-normal text-bad">{err('orderedOn')}</span> : null}
          </Label>
          <Label label="Expected on (optional)">
            <Input type="date" value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} />
            {err('expectedOn') ? <span className="text-xs font-normal text-bad">{err('expectedOn')}</span> : null}
          </Label>
        </div>
        <Label label="Memo">
          <Textarea value={memo} maxLength={2000} onChange={(e) => setMemo(e.target.value)} />
        </Label>
        <LinesEditor lines={lines} error={err} testId="po-total" />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy || !allGood || (!order && !supplier)}>
            {save.busy ? 'Saving…' : order ? 'Save changes' : 'Create draft'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
