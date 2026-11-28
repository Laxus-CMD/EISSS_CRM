import { parsePeso, pesoInput } from '@shared/money'
import { milliInput, parseMilli } from '@shared/quantity'
import { useMemo, useState } from 'react'
import type { QuoteLine, QuoteLineBody } from './api'
import { lineTotal } from './quoteMath'

interface Row {
  key: number
  itemId: string | null
  description: string
  quantity: string
  price: string
}

export const MAX_LINES = 50

/** What one row comes to, or why it cannot be saved. */
function calc(r: Row): { total?: bigint; error?: string; body?: QuoteLineBody } {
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

/** The lines of a quote or an order being edited: rows, live exact totals and the bodies to send. Shared by both dialogs. */
export function useLines(initial: QuoteLine[] | undefined) {
  const [nextKey, setNextKey] = useState(initial?.length ?? 0)
  const [rows, setRows] = useState<Row[]>(
    (initial ?? []).map((l, i) => ({ key: i, itemId: l.itemId, description: l.description, quantity: milliInput(l.quantityMilli), price: pesoInput(l.unitPriceMinor) })),
  )
  const calcs = useMemo(() => rows.map(calc), [rows])
  const grand = calcs.reduce((a, c) => a + (c.total ?? 0n), 0n)
  const allGood = rows.length > 0 && calcs.every((c) => c.body)
  const setRow = (key: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const addRow = (row: Omit<Row, 'key'>) => {
    setRows((all) => [...all, { key: nextKey, ...row }])
    setNextKey((k) => k + 1)
  }
  return { rows, setRows, calcs, grand, allGood, setRow, addRow, bodies: () => calcs.map((c) => c.body!) }
}
export type Lines = ReturnType<typeof useLines>
