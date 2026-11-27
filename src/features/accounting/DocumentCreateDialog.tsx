import { formatMinorText, parsePeso } from '@shared/money'
import { useEffect, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select } from '@/components/ui/Field'
import { ApiError, get } from '@/lib/api'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { useLoad } from '@/lib/useLoad'
import { documentsApi, openBalance, partyKind, todayIn, type NewDocument, type Party } from './documentsApi'
import { KIND_LABELS, type DocumentKind } from './kinds'

interface RateRow { code: string; roundingMode: string | null }
interface Item { description: string; amount: string }

const settlementOf = (kind: DocumentKind): 'invoice' | 'bill' | null => (kind === 'receipt' ? 'invoice' : kind === 'payment' ? 'bill' : null)

/** Make a draft document. The server works out tax and the journal, so only items and a tax code go up. */
export function DocumentCreateDialog({ path, onClose, onCreated }: { path: string; onClose: () => void; onCreated: () => void }) {
  const tz = useCompanyTimeZone()
  // One request ID for this dialog, kept when a save is retried.
  const [requestId] = useState(() => crypto.randomUUID())
  const [kind, setKind] = useState<DocumentKind>('invoice')
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [party, setParty] = useState<Party | null>(null)
  const [dealId, setDealId] = useState('')
  const [target, setTarget] = useState('')
  const [date, setDate] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [memo, setMemo] = useState('')
  const [taxCode, setTaxCode] = useState('')
  const [items, setItems] = useState<Item[]>([{ description: '', amount: '' }])
  const [problem, setProblem] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  const side = partyKind(kind)
  const sideLabel = side === 'customer' ? 'Customer' : 'Supplier'
  const settles = settlementOf(kind)
  const entryOn = date || todayIn(tz)

  useEffect(() => {
    const id = setTimeout(() => setDebounced(search.trim()), 250)
    return () => clearTimeout(id)
  }, [search])

  const parties = useLoad(() => documentsApi.parties(side, debounced), `parties:${side}:${debounced}`)
  const deals = useLoad(
    () => (kind === 'invoice' && party ? documentsApi.deals(party.id) : Promise.resolve({ deals: [] })),
    `deals:${kind === 'invoice' ? party?.id : 'none'}`,
  )
  const targets = useLoad(
    () => (settles && party ? documentsApi.list(path, { kind: settles, open: true, account: party.id }, 200) : Promise.resolve({ documents: [], total: 0 })),
    `targets:${settles}:${party?.id}`,
  )
  const rates = useLoad(() => get<{ rows: RateRow[] }>(path + '/tax-rates'), `${path}:rates`)
  const codes = [...new Set((rates.data?.rows ?? []).filter((r) => r.roundingMode).map((r) => r.code))]
  const open = (targets.data?.documents ?? []).filter((d) => BigInt(openBalance(d)) > 0n)

  const pickKind = (next: DocumentKind) => {
    if (partyKind(next) !== side) {
      setParty(null)
      setSearch('')
    }
    setKind(next)
    setDealId('')
    setTarget('')
    setTaxCode('')
  }
  const pickParty = (id: string) => {
    setParty(parties.data?.accounts.find((a) => a.id === id) ?? null)
    setDealId('')
    setTarget('')
  }
  const setItem = (i: number, patch: Partial<Item>) => setItems((all) => all.map((it, n) => (n === i ? { ...it, ...patch } : it)))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setProblem('')
    setError(null)
    const net: { description: string; netMinor: string }[] = []
    for (const [i, it] of items.entries()) {
      const money = parsePeso(it.amount)
      if (!money.ok) return setProblem(`Item ${i + 1}: ${money.error}`)
      if (money.minor === null || money.minor <= 0) return setProblem(`Item ${i + 1}: enter an amount above zero.`)
      net.push({ description: it.description.trim(), netMinor: String(money.minor) })
    }
    if (!party) return setProblem(`Pick a ${side}.`)
    const body: NewDocument = {
      requestId, kind, accountId: party.id, entryOn, memo: memo.trim(), items: net,
      ...(dealId ? { dealId } : {}), ...(target ? { appliesTo: target } : {}), ...(dueOn ? { dueOn } : {}), ...(taxCode && !settles ? { taxCode } : {}),
    }
    setBusy(true)
    try {
      await documentsApi.create(path, body)
      onCreated()
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Could not save.'))
    } finally {
      setBusy(false)
    }
  }

  const ready = Boolean(party && entryOn && memo.trim() && items.every((it) => it.description.trim() && it.amount.trim()) && (!settles || target))
  const message = problem || error?.message || ''
  return (
    <Dialog title="New document" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <p className="text-[13px] text-muted">Test data only. The server works out tax and the journal. You enter items and a tax code.</p>
        {message ? <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">{message}</p> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Type">
            <Select value={kind} onChange={(e) => pickKind(e.target.value as DocumentKind)}>
              {(Object.keys(KIND_LABELS) as DocumentKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </Select>
          </Label>
          <Label label="Document date">
            <Input type="date" value={entryOn} onChange={(e) => setDate(e.target.value)} />
          </Label>
          <Label label={`Search ${side}s`}>
            <Input value={search} placeholder="Type part of a name" onChange={(e) => setSearch(e.target.value)} />
          </Label>
          <Label label={sideLabel}>
            <Select value={party?.id ?? ''} onChange={(e) => pickParty(e.target.value)} disabled={parties.state !== 'ready'}>
              <option value="">{parties.state === 'error' ? 'Could not load' : `Pick a ${side}`}</option>
              {party && !parties.data?.accounts.some((a) => a.id === party.id) ? <option value={party.id}>{party.name}</option> : null}
              {(parties.data?.accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Label>
          {kind === 'invoice' ? (
            <Label label="Deal (optional)">
              <Select value={dealId} onChange={(e) => setDealId(e.target.value)} disabled={!party || deals.state !== 'ready'}>
                <option value="">No deal</option>
                {(deals.data?.deals ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Label>
          ) : null}
          {settles ? (
            <Label label={`Apply to ${KIND_LABELS[settles].toLowerCase()}`}>
              <Select value={target} onChange={(e) => setTarget(e.target.value)} disabled={!party || targets.state !== 'ready'}>
                <option value="">{party ? `Pick a posted ${KIND_LABELS[settles].toLowerCase()}` : `Pick a ${side} first`}</option>
                {open.map((d) => <option key={d.id} value={d.id}>{`${d.number} · ${d.memo} · open ${formatMinorText(openBalance(d))}`}</option>)}
              </Select>
            </Label>
          ) : null}
          {kind === 'invoice' || kind === 'bill' ? (
            <Label label="Due date (optional)">
              <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
            </Label>
          ) : null}
          {!settles ? (
            <Label label="Tax code">
              <Select value={taxCode} onChange={(e) => setTaxCode(e.target.value)} disabled={rates.state !== 'ready'}>
                <option value="">Untaxed</option>
                {codes.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Label>
          ) : null}
        </div>
        <Label label="Memo">
          <Input value={memo} maxLength={500} onChange={(e) => setMemo(e.target.value)} />
        </Label>
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 p-0 text-[12.5px] font-medium text-muted">Items (net amount in pesos, before tax)</legend>
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-[1fr_9rem_auto] items-end gap-2">
              <Label label={`Description ${i + 1}`}>
                <Input value={it.description} maxLength={200} onChange={(e) => setItem(i, { description: e.target.value })} />
              </Label>
              <Label label={`Amount in pesos ${i + 1}`}>
                <Input inputMode="decimal" placeholder="e.g. 1,250.00" value={it.amount} onChange={(e) => setItem(i, { amount: e.target.value })} />
              </Label>
              <IconButton label={`Remove item ${i + 1}`} disabled={items.length === 1} onClick={() => setItems((all) => all.filter((_, n) => n !== i))}>
                <X className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
          ))}
          <div>
            <Button size="sm" disabled={items.length >= 100} onClick={() => setItems((all) => [...all, { description: '', amount: '' }])}>
              <Plus className="size-3.5" aria-hidden="true" />
              Add item
            </Button>
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !ready}>{busy ? 'Saving…' : 'Create draft'}</Button>
        </div>
      </form>
    </Dialog>
  )
}
