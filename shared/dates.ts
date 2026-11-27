/**
 * A calendar date (YYYY-MM-DD) as "Nov 25", adding the year only when it is not this year.
 * Read as a calendar day, never shifted by a time zone. `today` is passed in.
 */
export function shortDate(isoDate: string, today: string): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number]
  const sameYear = today.slice(0, 4) === isoDate.slice(0, 4)
  const month = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
  return sameYear ? `${month} ${d}` : `${month} ${d}, ${y}`
}
