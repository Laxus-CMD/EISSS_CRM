/**
 * Quantities are whole thousandths of a unit ("milli"), kept as bigint and sent as strings. Nothing
 * here goes through floating point: the digits are read and written as text.
 */

/** The largest quantity the database accepts: 1e12 thousandths, a billion units. */
export const MAX_MILLI = 1_000_000_000_000n

export type ParsedMilli = { ok: true; milli: bigint | null } | { ok: false; error: string }

/**
 * Reads what someone typed, like "12", "12.5" or "1,250.125", into thousandths. Empty means "no
 * quantity", which is not zero. At most 3 decimals.
 */
export function parseMilli(input: string): ParsedMilli {
  const s = input.trim()
  if (s === '') return { ok: true, milli: null }
  // A comma is only a thousands separator, in groups of three before the decimal point. There is no decimal comma.
  const m = /^(\d{1,3}(?:,\d{3})+|\d{1,13})(?:\.(\d{1,3}))?$/.exec(s)
  if (!m) return { ok: false, error: 'Enter a quantity like 12 or 12.5, with at most 3 decimals. Use a point for decimals.' }
  const milli = BigInt(m[1]!.replace(/,/g, '')) * 1000n + BigInt((m[2] ?? '').padEnd(3, '0'))
  if (milli > MAX_MILLI) return { ok: false, error: 'That quantity is too large.' }
  return { ok: true, milli }
}

/** "12.5" from thousandths. Trailing zeros are dropped, so 12000 is "12". */
export function formatMilli(milli: bigint | string): string {
  const text = typeof milli === 'bigint' ? milli.toString() : milli
  if (!/^-?\d+$/.test(text)) throw new Error('A quantity must be a whole number of thousandths.')
  const value = BigInt(text)
  const abs = value < 0n ? -value : value
  const whole = (abs / 1000n).toString()
  const frac = (abs % 1000n).toString().padStart(3, '0').replace(/0+$/, '')
  return `${value < 0n ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`
}

/** For a form field: thousandths back to "12.5", or "" for no quantity. */
export const milliInput = (milli: string | null) => (milli === null ? '' : formatMilli(milli))
