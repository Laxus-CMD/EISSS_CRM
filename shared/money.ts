/**
 * Money is whole minor units (centavos) with a currency code. Never floating point.
 * One base currency for now: PHP.
 */

export const BASE_CURRENCY = 'PHP' as const
export type Currency = typeof BASE_CURRENCY

/** The largest amount the database accepts: one trillion pesos, in centavos. */
export const MAX_MINOR = 100_000_000_000_000

export type ParsedMoney = { ok: true; minor: number | null } | { ok: false; error: string }

/**
 * Reads what someone typed, like "1,250.50" or "₱ 1250", into centavos. Empty means "no amount",
 * which is not the same as zero. Never goes through floating point: the digits are joined as text.
 */
export function parsePeso(input: string): ParsedMoney {
  const s = input.trim().replace(/^₱|^PHP/i, '').trim().replace(/,/g, '')
  if (s === '') return { ok: true, minor: null }
  const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return { ok: false, error: 'Enter an amount like 1,250.50, with at most 2 decimals.' }
  const minor = Number(m[1]!) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(minor) || minor > MAX_MINOR) return { ok: false, error: 'That amount is too large.' }
  return { ok: true, minor }
}

/** "₱1,250.50". Integer maths only, so 0.1 + 0.2 problems cannot happen. */
export function formatPeso(minor: number): string {
  if (!Number.isSafeInteger(minor)) throw new Error('Money must be a whole number of centavos.')
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  const whole = Math.floor(abs / 100).toLocaleString('en-PH')
  const cents = String(abs % 100).padStart(2, '0')
  return `${sign}₱${whole}.${cents}`
}

/** For a form field: centavos back to "1250.50", or "" for no amount. */
export const pesoInput = (minor: number | null) => (minor === null ? '' : `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`)

/** Adds amounts and says how many records the total covers and how many had no amount. */
export function sumAmounts(amounts: (number | null)[]): { totalMinor: number; counted: number; missing: number } {
  let totalMinor = 0
  let counted = 0
  let missing = 0
  for (const a of amounts) {
    if (a === null) missing++
    else {
      totalMinor += a
      counted++
    }
  }
  if (!Number.isSafeInteger(totalMinor)) throw new Error('Total is too large to add safely.')
  return { totalMinor, counted, missing }
}

/**
 * "₱1,250.50" from centavos sent as text, like ledger totals that can pass 2^53. BigInt and string
 * work only, never floating point.
 */
export function formatMinorText(minor: string): string {
  if (!/^-?\d+$/.test(minor)) throw new Error('Money must be a whole number of centavos.')
  const value = BigInt(minor)
  const abs = value < 0n ? -value : value
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const cents = (abs % 100n).toString().padStart(2, '0')
  return `${value < 0n ? '-' : ''}₱${whole}.${cents}`
}

/** A rate in basis points as "12.34%". Integer maths only. */
export function percentFromBasisPoints(basisPoints: number): string {
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) throw new Error('Basis points must be a whole number.')
  const cents = basisPoints % 100
  return `${Math.floor(basisPoints / 100)}${cents ? `.${String(cents).padStart(2, '0').replace(/0$/, '')}` : ''}%`
}
