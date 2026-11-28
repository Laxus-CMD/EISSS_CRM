import { formatMinorText } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { quotesApi, type Quote, type QuoteBody } from './api'
import { LinesEditor } from './LinesEditor'
import { useLines } from './useLines'

/** Make a draft quote, or edit one. A new dialog gets one request ID, kept when a save is retried. */
export function QuoteDialog({ quote, onClose, onSaved, onStale }: { quote?: Quote; onClose: () => void; onSaved: (q: Quote) => void; onStale?: (current: Quote) => void }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [base, setBase] = useState<Quote | undefined>(quote)
  const [search, setSearch] = useState('')
  const [account, setAccount] = useState<{ id: string; name: string } | null>(quote ? { id: quote.account.id, name: quote.account.name ?? 'Customer' } : null)
  const [dealId, setDealId] = useState(quote?.deal?.id ?? '')
  const [validUntil, setValidUntil] = useState(quote?.validUntil ?? '')
  const [memo, setMemo] = useState(quote?.memo ?? '')
  const lines = useLines(quote?.lines)
  const save = useVersionedSave<Quote>(`quote:${quote?.id ?? requestId}`, quote ? `Quote ${quote.number ?? 'draft'}` : 'New quote')

  const debounced = useDebounced(search)
  const customers = useLoad(() => (quote ? Promise.resolve({ accounts: [] }) : quotesApi.customers(debounced)), `quote-customers:${quote?.id ?? ''}:${debounced}`)
  const deals = useLoad(() => (account ? quotesApi.deals(account.id) : Promise.resolve({ deals: [] })), `quote-deals:${account?.id ?? 'none'}`)

  // The last loaded customers stay in the list while a new search loads, so the Select never blinks off.
  const [customerOptions, setCustomerOptions] = useState<{ id: string; name: string }[]>([])
  if (customers.data && customers.data.accounts !== customerOptions && customers.state === 'ready') setCustomerOptions(customers.data.accounts)
  const { rows, grand, allGood } = lines

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!allGood || (!quote && !account)) return
    const body: QuoteBody = {
      dealId: dealId || null,
      validUntil: validUntil || null,
      memo: memo.trim() === '' ? null : memo,
      lines: lines.bodies(),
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
  const pickedMissing = account && !customerOptions.some((a) => a.id === account.id)

  return (
    <Dialog title={quote ? `Edit draft quote for ${quote.account.name ?? 'customer'}` : 'New quote'} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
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
        <LinesEditor lines={lines} error={err} />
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
