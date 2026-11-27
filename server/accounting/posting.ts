import { HttpError } from '../http.ts'

/**
 * Pure posting rules. Money is bigint centavos only. Nothing here reads the database or the clock.
 * The accounting treatment itself (which accounts, which rates, how tax rounds) is always an
 * editable setting passed in, never chosen here.
 */

export type DocumentKind = 'invoice' | 'bill' | 'expense' | 'receipt' | 'payment'
export type RoundingScope = 'line' | 'document'
export type RoundingMode = 'half_up' | 'half_even'
export type TaxSide = 'debit' | 'credit'

export interface PostingMapping {
  debitAccountId: string
  creditAccountId: string
  taxAccountId: string | null
  taxSide: TaxSide | null
}

export interface JournalLine { accountId: string; debitMinor: string; creditMinor: string }

/** The largest amount a bigint column holds. */
export const MAX_MINOR = 9223372036854775807n
const tooLarge = () => new HttpError(400, 'These amounts are too large to work out tax on.')

/** The dated row in effect on a day: the latest one that starts on or before it, or null. */
export function effective<T extends { startsOn: string }>(rows: readonly T[], onDate: string): T | null {
  let best: T | null = null
  for (const row of rows) {
    if (row.startsOn <= onDate && (!best || row.startsOn > best.startsOn)) best = row
  }
  return best
}

/** Tax on one non-negative amount, rounded to whole centavos. */
export function roundTax(net: bigint, basisPoints: bigint, mode: RoundingMode): bigint {
  if (net < 0n || basisPoints < 0n) throw new HttpError(400, 'Amounts and rates cannot be negative.')
  const product = net * basisPoints
  if (product > MAX_MINOR) throw tooLarge()
  if (mode === 'half_up') return (product + 5000n) / 10000n
  const quotient = product / 10000n
  const remainder = product % 10000n
  if (remainder > 5000n || (remainder === 5000n && quotient % 2n === 1n)) return quotient + 1n
  return quotient
}

/** Tax on a document's lines: rounded per line and added, or rounded once on the sum. */
export function taxFor(nets: readonly bigint[], basisPoints: number, scope: RoundingScope, mode: RoundingMode): bigint {
  const bp = BigInt(basisPoints)
  let total = 0n
  if (scope === 'line') {
    for (const net of nets) total += roundTax(net, bp, mode)
  } else {
    let sum = 0n
    for (const net of nets) sum += net
    if (sum > MAX_MINOR) throw tooLarge()
    total = roundTax(sum, bp, mode)
  }
  if (total > MAX_MINOR) throw tooLarge()
  return total
}

/**
 * The journal a document posts, from its pinned mapping. With tax on the credit side:
 * debit account takes the gross, credit account the net, tax account the tax. The debit side
 * mirrors it. No tax line when tax is zero.
 */
export function buildJournal(mapping: PostingMapping, net: bigint, tax: bigint): JournalLine[] {
  if (net <= 0n || tax < 0n) throw new HttpError(400, 'A document needs a positive net amount.')
  const gross = net + tax
  if (gross > MAX_MINOR) throw tooLarge()
  const dr = (accountId: string, amount: bigint): JournalLine => ({ accountId, debitMinor: String(amount), creditMinor: '0' })
  const cr = (accountId: string, amount: bigint): JournalLine => ({ accountId, debitMinor: '0', creditMinor: String(amount) })
  if (tax === 0n) return [dr(mapping.debitAccountId, net), cr(mapping.creditAccountId, net)]
  if (!mapping.taxAccountId || !mapping.taxSide) {
    throw new HttpError(409, 'This posting mapping has no tax account, so a taxed document cannot use it. A finance approver adds a dated mapping with a tax account.')
  }
  return mapping.taxSide === 'credit'
    ? [dr(mapping.debitAccountId, gross), cr(mapping.creditAccountId, net), cr(mapping.taxAccountId, tax)]
    : [dr(mapping.debitAccountId, net), dr(mapping.taxAccountId, tax), cr(mapping.creditAccountId, gross)]
}

/** Which kind of CRM account a document kind needs. */
export const partySide = (kind: DocumentKind): 'customer' | 'supplier' =>
  kind === 'invoice' || kind === 'receipt' ? 'customer' : 'supplier'
