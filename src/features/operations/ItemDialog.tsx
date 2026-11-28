import { formatPeso, parsePeso, pesoInput } from '@shared/money'
import { milliInput, parseMilli } from '@shared/quantity'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { itemsApi, type Item, type ItemFields, type ItemKind } from './api'

function Err({ text, id }: { text?: string; id?: string }) {
  return text ? (
    <span id={id} className="text-xs font-normal text-bad">
      {text}
    </span>
  ) : null
}

/** Add or edit an item. Edits send the version they started from. */
export function ItemDialog({ item, onClose, onSaved }: { item?: Item; onClose: () => void; onSaved: (i: Item) => void }) {
  const [base, setBase] = useState<Item | undefined>(item)
  const [sku, setSku] = useState(item?.sku ?? '')
  const [name, setName] = useState(item?.name ?? '')
  const [kind, setKind] = useState<ItemKind>(item?.kind ?? 'goods')
  const [uom, setUom] = useState(item?.uom ?? 'pc')
  const [tracksStock, setTracksStock] = useState(item?.tracksStock ?? false)
  const [price, setPrice] = useState(pesoInput(item?.salePriceMinor ?? null))
  const [reorder, setReorder] = useState(milliInput(item?.reorderLevelMilli ?? null))
  const [description, setDescription] = useState(item?.description ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const save = useVersionedSave<Item>(`item:${item?.id ?? 'new'}`, item ? `Item ${item.sku}` : 'New item')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const p = parsePeso(price)
    const q = parseMilli(reorder)
    const problems: Record<string, string> = {}
    if (!p.ok) problems.salePrice = p.error
    if (!q.ok) problems.reorder = q.error
    setLocal(problems)
    if (!p.ok || !q.ok) return
    const fields: ItemFields = {
      sku,
      name,
      kind,
      uom,
      tracksStock: kind === 'goods' && tracksStock,
      salePriceMinor: p.minor,
      reorderLevelMilli: q.milli === null ? null : q.milli.toString(),
      description: description.trim() === '' ? null : description,
    }
    // After a conflict the base moves to the newer version, so saving again goes over it on purpose.
    const result = base
      ? await save.run(async () => (await itemsApi.update(base.id, base.version, fields)).item, setBase)
      : await save.run(async () => (await itemsApi.create(fields)).item)
    if (result) onSaved(result)
  }

  const locked = Boolean(base?.hasMovements)
  const theirs = save.conflict?.theirs
  const err = (field: string) => fieldError(save.error, field)

  return (
    <Dialog title={item ? `Edit ${item.sku}` : 'Add item'} onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {theirs ? (
          <ConflictNote
            message={save.conflict!.message}
            fields={[
              { label: 'SKU', theirs: theirs.sku, mine: sku },
              { label: 'Name', theirs: theirs.name, mine: name },
              { label: 'Kind', theirs: theirs.kind, mine: kind },
              { label: 'Unit', theirs: theirs.uom, mine: uom },
              { label: 'Tracks stock', theirs: theirs.tracksStock ? 'Yes' : 'No', mine: kind === 'goods' && tracksStock ? 'Yes' : 'No' },
              { label: 'Sale price', theirs: theirs.salePriceMinor === null ? '' : formatPeso(theirs.salePriceMinor), mine: price },
              { label: 'Reorder level', theirs: milliInput(theirs.reorderLevelMilli), mine: reorder },
              { label: 'Description', theirs: theirs.description ?? '', mine: description },
              { label: 'Archived', theirs: theirs.archivedAt ? 'Yes' : 'No', mine: base?.archivedAt ? 'Yes' : 'No' },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="SKU">
            <Input value={sku} onChange={(e) => setSku(e.target.value)} required maxLength={40} aria-invalid={err('sku') ? true : undefined} />
            <Err text={err('sku')} />
          </Label>
          <Label label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} aria-invalid={err('name') ? true : undefined} />
            <Err text={err('name')} />
          </Label>
          <Label label="Kind">
            <Select
              value={kind}
              onChange={(e) => {
                const k = e.target.value as ItemKind
                setKind(k)
                if (k === 'service') setTracksStock(false)
              }}
            >
              <option value="goods">Goods</option>
              <option value="service">Service</option>
            </Select>
            <Err text={err('kind')} />
          </Label>
          <Label label="Unit">
            <Input value={uom} onChange={(e) => setUom(e.target.value)} required maxLength={20} disabled={locked} aria-invalid={err('uom') ? true : undefined} aria-describedby={[locked ? 'item-locked-note' : '', err('uom') ? 'item-uom-err' : ''].filter(Boolean).join(' ') || undefined} />
            <Err id="item-uom-err" text={err('uom')} />
          </Label>
          <Label label="Sale price (PHP)">
            <Input inputMode="decimal" placeholder="1,250.50" value={price} onChange={(e) => setPrice(e.target.value)} aria-invalid={local.salePrice || err('salePriceMinor') ? true : undefined} />
            <Err text={local.salePrice ?? err('salePriceMinor')} />
          </Label>
          <Label label="Reorder level">
            <Input inputMode="decimal" placeholder="12.5" value={reorder} onChange={(e) => setReorder(e.target.value)} aria-invalid={local.reorder || err('reorderLevelMilli') ? true : undefined} />
            <Err text={local.reorder ?? err('reorderLevelMilli')} />
          </Label>
        </div>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={kind === 'goods' && tracksStock} disabled={kind !== 'goods' || locked} aria-describedby={locked ? 'item-locked-note' : undefined} onChange={(e) => setTracksStock(e.target.checked)} />
          Track stock for this item
        </label>
        {kind !== 'goods' ? <p className="-mt-2 text-xs text-muted">Only goods track stock.</p> : null}
        {locked ? <p id="item-locked-note" className="-mt-2 text-xs text-muted">This item has stock movements, so its unit and stock tracking can no longer change.</p> : null}
        <Err id="item-tracks-err" text={err('tracksStock')} />
        <Label label="Description">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
          <Err text={err('description')} />
        </Label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy}>
            {save.busy ? 'Saving…' : item ? 'Save changes' : 'Add item'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
