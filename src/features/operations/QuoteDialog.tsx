import { formatMinorText, parsePeso, pesoInput } from '@shared/money'
import { milliInput, parseMilli } from '@shared/quantity'
import { Plus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { itemsApi, quotesApi, type Quote, type QuoteBody } from './api'
import { lineTotal } from './quoteMath'

interface Row {
  key: number
  itemId: string | null
  description: string
  quantity: string
  price: string
}

const MAX_LINES = 50

/** What one row comes to, or why it cannot be saved. */
function calc(r: Row): { total?: bigint; error?: string; body?: QuoteBody['lines'][number] } {
  if (!r.description.trim()) return { error: 'Describe the line.' }
  const q = parseMilli(r.quantity)
  if (!q.ok) return { error: q.error }
  if (q.milli === null) return { error: 'Enter a quantity.' }
  const p = parsePeso(r.price)
  if (!p.ok) return { error: p.error }
  if (p.minor === null) return { error: 'Enter a unit price. Use 0 for no charge.' }
  const t = lineTotal(q.milli, p.minor)
  if (!t.ok) return { error: t.error }
  return { total: t.minor, body: { itemId: r.itemId, description: r.description.trim(), quantityMilli: q.milli.toString(), unitPriceMinor: p.minor } }
}

/** Make a draft quote, or edit one. A new dialog gets one request ID, kept when a save is retried. */
export function QuoteDialog({ quote, onClose, onSaved, onStale }: { quote?: Quote; onClose: () => void; onSaved: (q: Quote) => void; onStale?: (current: Quote) => void }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [base, setBase] = useState<Quote | undefined>(quote)
  const [search, setSearch] = useState('')
  const [account, setAccount] = useState<{ id: string; name: string } | null>(quote ? { id: quote.account.id, name: quote.account.name ?? 'Customer' } : null)
  const [dealId, setDealId] = useState(quote?.deal?.id ?? '')
  const [validUntil, setValidUntil] = useState(quote?.validUntil ?? '')
  const [memo, setMemo] = useState(quote?.memo ?? '')
  const [itemSearch, setItemSearch] = useState('')
  const [nextKey, setNextKey] = useState(quote?.lines?.length ?? 0)
  const [rows, setRows] = useState<Row[]>(
    (quote?.lines ?? []).map((l, i) => ({ key: i, itemId: l.itemId, description: l.description, quantity: milliInput(l.quantityMilli), price: pesoInput(l.unitPriceMinor) })),
  )
  const save = useVersionedSave<Quote>(`quote:${quote?.id ?? requestId}`, quote ? `Quote ${quote.number ?? 'draft'}` : 'New quote')

  const debounced = useDebounced(search)
  const itemQuery = useDebounced(itemSearch)
  const customers = useLoad(() => (quote ? Promise.resolve({ accounts: [] }) : quotesApi.customers(debounced)), `quote-customers:${quote?.id ?? ''}:${debounced}`)
  const deals = useLoad(() => (account ? quotesApi.deals(account.id) : Promise.resolve({ deals: [] })), `quote-deals:${account?.id ?? 'none'}`)
  const items = useLoad(() => itemsApi.list({ q: itemQuery }), `quote-items:${itemQuery}`)

  // The last loaded customers stay in the list while a new search loads, so the Select never blinks off.
  const [customerOptions, setCustomerOptions] = useState<{ id: string; name: string }[]>([])
  if (customers.data && customers.data.accounts !== customerOptions && customers.state === 'ready') setCustomerOptions(customers.data.accounts)
  const formRef = useRef<HTMLFormElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusAfterRemove = useRef<number | null>(null)
  useEffect(() => {
    if (focusAfterRemove.current === null) return
    const fields = formRef.current?.querySelectorAll<HTMLInputElement>('input[data-line-description]')
    const target = fields && fields.length ? fields[Math.min(focusAfterRemove.current, fields.length - 1)] : addButton.current
    target?.focus()
    focusAfterRemove.current = null
  }, [rows.length])

  const calcs = useMemo(() => rows.map(calc), [rows])
  const grand = calcs.reduce((a, c) => a + (c.total ?? 0n), 0n)
  const allGood = rows.length > 0 && calcs.every((c) => c.body)
  const setRow = (key: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const addRow = (row: Omit<Row, 'key'>) => {
    setRows((all) => [...all, { key: nextKey, ...row }])
    setNextKey((k) => k + 1)
  }

  const addItem = (id: string) => {
    const item = items.data?.items.find((i) => i.id === id)
    if (!item) return
    // The item only prefills. What is in the fields is what the server stores.
    addRow({ itemId: item.id, description: item.name, quantity: '1', price: pesoInput(item.salePriceMinor) })
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!allGood || (!quote && !account)) return
    const body: QuoteBody = {
      dealId: dealId || null,
      validUntil: validUntil || null,
      memo: memo.trim() === '' ? null : memo,
      lines: calcs.map((c) => c.body!),
    }
    const result = base
      ? await save.run(async () => (await quotesApi.replace(base.id, base.version, body)).quote, (theirs) => {
          setBase(theirs)
          // Someone sent or cancelled it: there is nothing left to edit, so show the record as it is.
          if (theirs.status !== 'draft') onStale?.(theirs)
        })
      : await save.run(async () => (await quotesApi.create({ ...body, requestId, accountId: account!.id })).quote)
    if (result) onSaved(result)
  }

  const theirs = save.conflict?.theirs
  const err = (field: string) => fieldError(save.error, field)
  const lineErr = (i: number) => err(`lines.${i}.unitPriceMinor`) ?? err(`lines.${i}.quantityMilli`) ?? err(`lines.${i}.itemId`) ?? err(`lines.${i}.description`)
  const pickedMissing = account && !customerOptions.some((a) => a.id === account.id)

  return (
    <Dialog title={quote ? `Edit draft quote for ${quote.account.name ?? 'customer'}` : 'New quote'} onClose={onClose} wide>
      <form ref={formRef} onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">The reference is an internal number given when the quote is sent. Amounts have no tax. Finance picks tax later.</p>
        {theirs ? (
          <ConflictNote
            message={save.conflict!.message}
            fields={[
              { label: 'Valid until', theirs: theirs.validUntil ?? '', mine: validUntil },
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
          {quote ? (
            <Label label="Customer">
              <Input value={quote.account.name ?? ''} disabled readOnly />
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
                  disabled={customers.state === 'error' && customerOptions.length === 0}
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
              {quote?.deal && !(deals.data?.deals ?? []).some((d) => d.id === quote.deal!.id) ? <option value={quote.deal.id}>{quote.deal.name ?? 'Current deal'}</option> : null}
              {(deals.data?.deals ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Label>
          <Label label="Valid until (optional)">
            <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
            {err('validUntil') ? <span className="text-xs font-normal text-bad">{err('validUntil')}</span> : null}
          </Label>
        </div>
        <Label label="Memo">
          <Textarea value={memo} maxLength={2000} onChange={(e) => setMemo(e.target.value)} />
        </Label>
        <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
          <legend className="mb-1 p-0 text-[12.5px] font-medium text-muted">Lines (unit price in pesos, before tax)</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Label label="Search items">
              <Input value={itemSearch} placeholder="SKU or name" onChange={(e) => setItemSearch(e.target.value)} />
            </Label>
            <Label label="Item to add">
              <Select value="" onChange={(e) => addItem(e.target.value)} disabled={items.state !== 'ready' || rows.length >= MAX_LINES}>
                <option value="">{items.state === 'error' ? 'Could not load items' : 'Pick an item to add a line'}</option>
                {(items.data?.items ?? []).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} {i.name}
                  </option>
                ))}
              </Select>
            </Label>
          </div>
          {rows.map((r, i) => {
            const c = calcs[i]!
            const problem = lineErr(i) ?? (r.quantity.trim() || r.price.trim() ? c.error : undefined)
            return (
              <div key={r.key} className="rounded-xl border border-line p-2.5">
                <div className="grid grid-cols-[1fr_6rem_8rem_8rem_auto] items-end gap-2 max-sm:grid-cols-2">
                  <Label label={`Description ${i + 1}`}>
                    <Input data-line-description value={r.description} maxLength={200} onChange={(e) => setRow(r.key, { description: e.target.value })} />
                  </Label>
                  <Label label={`Quantity ${i + 1}`}>
                    <Input inputMode="decimal" placeholder="1" value={r.quantity} onChange={(e) => setRow(r.key, { quantity: e.target.value })} />
                  </Label>
                  <Label label={`Unit price in pesos ${i + 1}`}>
                    <Input inputMode="decimal" placeholder="1,250.00" value={r.price} onChange={(e) => setRow(r.key, { price: e.target.value })} />
                  </Label>
                  <div className="flex flex-col gap-1 text-[12.5px] font-medium text-muted">
                    <span>Line total</span>
                    <output aria-label={`Line total ${i + 1}`} className="num flex h-8 items-center text-[13px] text-ink">
                      {c.total === undefined ? '' : formatMinorText(c.total.toString())}
                    </output>
                  </div>
                  <span className="flex gap-1">
                    {r.itemId ? (
                      <Button size="sm" aria-label={`Detach item from line ${i + 1}`} onClick={() => setRow(r.key, { itemId: null })}>
                        Detach item
                      </Button>
                    ) : null}
                    <IconButton
                      label={`Remove line ${i + 1}`}
                      onClick={() => {
                        setRows((all) => all.filter((x) => x.key !== r.key))
                        focusAfterRemove.current = i
                      }}
                    >
                      <X className="size-4" aria-hidden="true" />
                    </IconButton>
                  </span>
                </div>
                {problem ? (
                  <p role="alert" className="mt-1 text-xs text-bad">
                    {problem}
                  </p>
                ) : null}
              </div>
            )
          })}
          {err('lines') ? <span className="text-xs text-bad">{err('lines')}</span> : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button ref={addButton} size="sm" disabled={rows.length >= MAX_LINES} onClick={() => addRow({ itemId: null, description: '', quantity: '1', price: '' })}>
              <Plus className="size-3.5" aria-hidden="true" />
              Add custom line
            </Button>
            <p className="text-[13px]" role="status" aria-live="polite">
              Total <strong className="num" data-testid="quote-total">{formatMinorText(grand.toString())}</strong>
              <span className="text-xs text-muted"> ({rows.length} of {MAX_LINES} lines)</span>
            </p>
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy || !allGood || (!quote && !account)}>
            {save.busy ? 'Saving…' : quote ? 'Save changes' : 'Create draft'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
