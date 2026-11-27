import { describe, expect, it } from 'vitest'
import { dueGroup } from './due.ts'

const MANILA = 'Asia/Manila'

describe('due groups', () => {
  // 2026-11-27 09:00 in Manila (UTC+8).
  const now = new Date('2026-11-27T01:00:00Z')

  it('groups bare dates by calendar day', () => {
    expect(dueGroup('2026-11-26', now, MANILA)).toBe('overdue')
    expect(dueGroup('2026-11-27', now, MANILA)).toBe('today')
    expect(dueGroup('2026-11-28', now, MANILA)).toBe('this-week')
    expect(dueGroup('2026-12-03', now, MANILA)).toBe('this-week')
    expect(dueGroup('2026-12-04', now, MANILA)).toBe('later')
  })

  it('treats a passed instant as overdue, even earlier today', () => {
    expect(dueGroup(new Date('2026-11-27T00:30:00Z'), now, MANILA)).toBe('overdue')
    expect(dueGroup(new Date('2026-11-27T08:00:00Z'), now, MANILA)).toBe('today')
  })

  it('uses the company time zone, not the server clock', () => {
    // 23:30 UTC on the 26th is already the 27th in Manila, but still the 26th in UTC.
    const late = new Date('2026-11-26T23:30:00Z')
    expect(dueGroup('2026-11-26', late, MANILA)).toBe('overdue')
    expect(dueGroup('2026-11-26', late, 'UTC')).toBe('today')
  })
})
