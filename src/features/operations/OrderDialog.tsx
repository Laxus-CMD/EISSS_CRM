import { formatMinorText } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Choice, ChoiceGroup, Input, Label, Select, Textarea } from '@/components/ui/Field'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { todayIn } from '@/features/accounting/documentsApi'
import { ordersApi, quotesApi, type OrderBody, type SalesOrder } from './api'
import { LinesEditor } from './LinesEditor'
import { useLines } from './useLines'

type Source = 'quote' | 'direct'

/**
 * Make a draft order, from an accepted quote or directly, or edit a draft. A new dialog gets one
 * request ID, kept when a save is retried. `quoteId` starts the dialog on that quote.
 */
export function OrderDialog({
  order,
  quoteId,
  onClose,
  onSaved,
  onStale,
}: {
  order?: SalesOrder
  quoteId?: string
  onClose: () => void
  onSaved: (o: SalesOrder) => void
  onStale?: (current: SalesOrder) => void
}) {
  const tz = useCompanyTimeZone()
  const [requestId] = useState(() => crypto.randomUUID())
  const [base, setBase] = useState<SalesOrder | undefined>(order)
  const [source, setSource] = useState<Source>('quote')
  const [pickedQuote, setPickedQuote] = useState(quoteId ?? '')
  const [search, setSearch] = useState('')
  const [account, setAccount] = useState<{ id: string; name: string } | null>(order ? { id: order.account.id, name: order.account.name ?? 'Customer' } : null)
  const [dealId, setDealId] = useState(order?.deal?.id ?? '')
  const [orderedOn, setOrderedOn] = useState(order?.orderedOn ?? '')
  const [memo, setMemo] = useState(order?.memo ?? '')
  const lines = useLines(order?.lines)
  const save = useVersionedSave<SalesOrder>(`order:${order?.id ?? requestId}`, order ? `Order ${order.number ?? 'draft'}` : 'New order')
  const fromQuote = !order && source === 'quote'

  const debounced = useDebounced(search)
  const quotes = useLoad(() => (fromQuote ? quotesApi.list({ status: 'accepted', ordered: 'no' }) : Promise.resolve({ quotes: [], total: 0 })), `order-quotes:${fromQuote}`)
  const customers = useLoad(() => (order || fromQuote ? Promise.resolve({ accounts: [] }) : quotesApi.customers(debounced)), `order-customers:${order?.id ?? ''}:${fromQuote}:${debounced}`)
  const deals = useLoad(() => (account && !fromQuote ? quotesApi.deals(account.id) : Promise.resolve({ deals: [] })), `order-deals:${account?.id ?? 'none'}:${fromQuote}`)
  const [customerOptions, setCustomerOptions] = useState<{ id: string; name: string }[]>([])
  if (customers.data && customers.data.accounts !== customerOptions && customers.state === 'ready') setCustomerOptions(customers.data.accounts)
  const { rows, grand, allGood } = lines

  const quoteChoices = quotes.data?.quotes ?? []
  const ready = fromQuote ? Boolean(pickedQuote) : allGood && (Boolean(order) || Boolean(account))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    const date = orderedOn || todayIn(tz) || undefined
    if (fromQuote) {
      const result = await save.run(async () => (await ordersApi.fromQuote({ requestId, quoteId: pickedQuote, ...(orderedOn ? { orderedOn } : {}) })).order)
      if (result) onSaved(result)
      return
    }
    const body = { dealId: dealId || null, memo: memo.trim() === '' ? null : memo, lines: lines.bodies() }
    const result = base
      ? await save.run(async () => (await ordersApi.replace(base.id, base.version, { ...body, orderedOn: orderedOn || base.orderedOn } as OrderBody)).order, (theirs) => {
          setBase(theirs)
          if (theirs.status !== 'draft') onStale?.(theirs)
        })
      : await save.run(async () => (await ordersApi.create({ ...body, ...(date ? { orderedOn: date } : {}), requestId, accountId: account!.id })).order)
    if (result) onSaved(result)
  }

  const theirs = save.conflict?.theirs
  const err = (field: string) => fieldError(save.error, field)
  const pickedMissing = account && !customerOptions.some((a) => a.id === account.id)

  return (
    <Dialog title={order ? `Edit draft order for ${order.account.name ?? 'customer'}` : 'New order'} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">The reference is an internal number given when the order is confirmed. Amounts have no tax. Finance picks tax when it invoices the order.</p>
        {theirs ? (
          <ConflictNote
            message={save.conflict!.message}
            fields={[
              { label: 'Order date', theirs: theirs.orderedOn, mine: orderedOn },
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
        {order ? null : (
          <ChoiceGroup legend="Start from">
            <Choice type="radio" name="order-source" value="quote" checked={source === 'quote'} onChange={() => setSource('quote')}>
              An accepted quote
            </Choice>
            <Choice type="radio" name="order-source" value="direct" checked={source === 'direct'} onChange={() => setSource('direct')}>
              Nothing, enter the lines
            </Choice>
          </ChoiceGroup>
        )}
        {fromQuote ? (
          <>
            <Label label="Accepted quote">
              <Select value={pickedQuote} onChange={(e) => setPickedQuote(e.target.value)} disabled={quotes.state !== 'ready'}>
                <option value="">{quotes.state === 'error' ? 'Could not load quotes' : quoteChoices.length || quotes.state === 'loading' ? 'Pick a quote' : 'No accepted quotes'}</option>
                {pickedQuote && !quoteChoices.some((q) => q.id === pickedQuote) ? <option value={pickedQuote}>This quote</option> : null}
                {quoteChoices.map((q) => (
                  <option key={q.id} value={q.id}>
                    {`Quote ${q.number ?? ''} ${q.account.name ?? 'customer'} ${formatMinorText(q.totalMinor)}`}
                  </option>
                ))}
              </Select>
              {err('quoteId') ? <span className="text-xs font-normal text-bad">{err('quoteId')}</span> : null}
            </Label>
            <p className="text-[13px] text-muted">The customer, deal and lines are copied from the quote. They can be changed on the draft order and the quote stays as it was.</p>
            <Label label="Order date (optional)">
              <Input type="date" value={orderedOn} onChange={(e) => setOrderedOn(e.target.value)} />
            </Label>
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              {order ? (
                <Label label="Customer">
                  <Input value={order.account.name ?? ''} disabled readOnly />
                </Label>
              ) : (
                <>
                  <Label label="Search customers">
                    <Input value={search} placeholder="Type part of a name" onChange={(e) => setSearch(e.target.value)} />
                  </Label>
                  <Label label="Customer">
                    <Select
                      value={account?.id ?? ''}
                      onChange={(e) => {
                        setAccount(customers.data?.accounts.find((a) => a.id === e.target.value) ?? null)
                        setDealId('')
                      }}
                      aria-invalid={err('accountId') ? true : undefined}
                    >
                      <option value="">{customers.state === 'error' ? 'Could not load' : 'Pick a customer'}</option>
                      {pickedMissing ? <option value={account.id}>{account.name}</option> : null}
                      {customerOptions.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </Select>
                    {err('accountId') ? <span className="text-xs font-normal text-bad">{err('accountId')}</span> : null}
                  </Label>
                </>
              )}
              <Label label="Deal (optional)">
                <Select value={dealId} onChange={(e) => setDealId(e.target.value)} disabled={!account || deals.state !== 'ready'}>
                  <option value="">No deal</option>
                  {order?.deal && !(deals.data?.deals ?? []).some((d) => d.id === order.deal!.id) ? <option value={order.deal.id}>{order.deal.name ?? 'Current deal'}</option> : null}
                  {(deals.data?.deals ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Label>
              <Label label="Order date">
                <Input type="date" value={orderedOn} onChange={(e) => setOrderedOn(e.target.value)} />
                {err('orderedOn') ? <span className="text-xs font-normal text-bad">{err('orderedOn')}</span> : null}
              </Label>
            </div>
            <Label label="Memo">
              <Textarea value={memo} maxLength={2000} onChange={(e) => setMemo(e.target.value)} />
            </Label>
            <LinesEditor lines={lines} error={err} testId="order-total" />
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy || !ready}>
            {save.busy ? 'Saving…' : order ? 'Save changes' : 'Create draft'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
