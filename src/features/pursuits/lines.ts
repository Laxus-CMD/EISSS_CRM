import { parsePeso, pesoInput } from '@shared/money'
import type { Discipline, LineInput, PursuitDetail, Rating } from '@/features/pursuits/api'

/** A line as typed into the editor: text, until it is checked. */
export interface Draft {
  key: number
  description: string
  discipline: Discipline | ''
  estimate: string
  margin: string
  itemId: string | null
  /** The saved line's profitability, and the margin it was worked out from. Null for a line not saved yet. */
  rating: Rating | null
  savedMargin: string
}

export const toDraft = (l: PursuitDetail['lines'][number], key: number): Draft => ({
  key,
  description: l.description,
  discipline: l.discipline ?? '',
  estimate: l.estimateMinor === null ? '' : pesoInput(l.estimateMinor),
  margin: l.expectedMarginBp === null ? '' : String(l.expectedMarginBp / 100),
  itemId: l.itemId,
  rating: l.profitability,
  savedMargin: l.expectedMarginBp === null ? '' : String(l.expectedMarginBp / 100),
})

/** The rating to show beside a line: the saved one while its margin is untouched, otherwise none until it is saved. */
export const ratingToShow = (d: Draft): Rating | null => (d.rating !== null && d.margin.trim() === d.savedMargin ? d.rating : null)

/** The sum of the estimates that are filled in and valid, or null when none is. Blank is not zero. */
export function linesTotal(drafts: Draft[]): number | null {
  let sum = 0
  let any = false
  for (const d of drafts) {
    if (!d.estimate.trim()) continue
    const p = parsePeso(d.estimate)
    if (p.ok && p.minor !== null) {
      sum += p.minor
      any = true
    }
  }
  return any ? sum : null
}

/** A draft line into what the server takes, or the first thing wrong with it. */
export function lineFromDraft(d: Draft): { ok: true; line: LineInput } | { ok: false; error: string } {
  if (!d.description.trim()) return { ok: false, error: 'Describe every line.' }
  let estimateMinor: number | null = null
  if (d.estimate.trim()) {
    const p = parsePeso(d.estimate)
    if (!p.ok) return { ok: false, error: `Estimate for “${d.description.trim()}”: ${p.error}` }
    estimateMinor = p.minor
  }
  let expectedMarginBp: number | null = null
  if (d.margin.trim()) {
    if (!/^-?\d+(\.\d{1,2})?$/.test(d.margin.trim())) return { ok: false, error: `Margin for “${d.description.trim()}” is a percentage, like 12.5.` }
    expectedMarginBp = Math.round(Number(d.margin) * 100)
    if (expectedMarginBp > 10_000 || expectedMarginBp < -1_000_000) return { ok: false, error: `Margin for “${d.description.trim()}” is out of range.` }
  }
  return { ok: true, line: { itemId: d.itemId, description: d.description.trim(), discipline: d.discipline || null, estimateMinor, expectedMarginBp } }
}

