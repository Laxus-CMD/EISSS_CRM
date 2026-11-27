/**
 * Groups due work (follow-ups, collections, bills, approvals) into overdue, today, this week and
 * later, in the company's time zone. Pure: the current time is always passed in.
 *
 * "This week" is the six days after today, so the window never resets on a Monday.
 */

export type DueGroup = 'overdue' | 'today' | 'this-week' | 'later'
export const DAYS_AFTER_TODAY_IN_WEEK = 6

export const DUE_GROUPS: { id: DueGroup; label: string }[] = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'today', label: 'Today' },
  { id: 'this-week', label: 'This week' },
  { id: 'later', label: 'Later' },
]

/** The calendar day of an instant in a time zone, as days since 1970-01-01. */
export function dayNumber(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value)
  return Math.floor(Date.UTC(get('year'), get('month') - 1, get('day')) / 86_400_000)
}

/**
 * `due` is either an instant or a bare date (YYYY-MM-DD). A bare date is due by the end of that day,
 * so it is never overdue during the day itself.
 */
export function dueGroup(due: Date | string, now: Date, timeZone: string): DueGroup {
  const today = dayNumber(now, timeZone)
  if (typeof due === 'string') {
    const [y, m, d] = due.split('-').map(Number) as [number, number, number]
    const day = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000)
    return groupFor(day - today)
  }
  if (due.getTime() < now.getTime()) return 'overdue'
  return groupFor(dayNumber(due, timeZone) - today)
}

function groupFor(daysAway: number): DueGroup {
  if (daysAway < 0) return 'overdue'
  if (daysAway === 0) return 'today'
  if (daysAway <= DAYS_AFTER_TODAY_IN_WEEK) return 'this-week'
  return 'later'
}
