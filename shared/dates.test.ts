import { describe, expect, it } from 'vitest'
import { shortDate } from './dates.ts'

describe('short dates', () => {
  it('drops the year when it is this year', () => {
    expect(shortDate('2026-11-25', '2026-11-27')).toBe('Nov 25')
    expect(shortDate('2026-01-01', '2026-11-27')).toBe('Jan 1')
  })

  it('keeps the year otherwise, and never shifts the day', () => {
    expect(shortDate('2027-01-03', '2026-11-27')).toBe('Jan 3, 2027')
    expect(shortDate('2025-12-31', '2026-01-01')).toBe('Dec 31, 2025')
  })
})
