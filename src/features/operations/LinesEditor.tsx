import { formatMinorText, pesoInput } from '@shared/money'
import { Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Field'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { itemsApi } from './api'
import { MAX_LINES, type Lines } from './useLines'

/** The line fieldset: item search, one row per line, add and remove, and the total. `error` looks up a server field error. */
export function LinesEditor({ lines, error, testId = 'quote-total' }: { lines: Lines; error: (field: string) => string | undefined; testId?: string }) {
  const { rows, setRows, calcs, grand, setRow, addRow } = lines
  const [itemSearch, setItemSearch] = useState('')
  const itemQuery = useDebounced(itemSearch)
  const items = useLoad(() => itemsApi.list({ q: itemQuery }), `quote-items:${itemQuery}`)
  const box = useRef<HTMLFieldSetElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusAfterRemove = useRef<number | null>(null)
  useEffect(() => {
    if (focusAfterRemove.current === null) return
    const fields = box.current?.querySelectorAll<HTMLInputElement>('input[data-line-description]')
    const target = fields && fields.length ? fields[Math.min(focusAfterRemove.current, fields.length - 1)] : addButton.current
    target?.focus()
    focusAfterRemove.current = null
  }, [rows.length])

  const addItem = (id: string) => {
    const item = items.data?.items.find((i) => i.id === id)
    if (!item) return
    // The item only prefills. What is in the fields is what the server stores.
    addRow({ itemId: item.id, description: item.name, quantity: '1', price: pesoInput(item.salePriceMinor) })
  }
  const lineErr = (i: number) => error(`lines.${i}.unitPriceMinor`) ?? error(`lines.${i}.quantityMilli`) ?? error(`lines.${i}.itemId`) ?? error(`lines.${i}.description`)

  return (
    <fieldset ref={box} className="m-0 flex flex-col gap-3 border-0 p-0">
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
      {error('lines') ? <span className="text-xs text-bad">{error('lines')}</span> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button ref={addButton} size="sm" disabled={rows.length >= MAX_LINES} onClick={() => addRow({ itemId: null, description: '', quantity: '1', price: '' })}>
          <Plus className="size-3.5" aria-hidden="true" />
          Add custom line
        </Button>
        <p className="text-[13px]" role="status" aria-live="polite">
          Total <strong className="num" data-testid={testId}>{formatMinorText(grand.toString())}</strong>
          <span className="text-xs text-muted"> ({rows.length} of {MAX_LINES} lines)</span>
        </p>
      </div>
    </fieldset>
  )
}
