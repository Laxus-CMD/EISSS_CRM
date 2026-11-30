import { describe, expect, it } from 'vitest'
import { parseProfitability, parseTier, rateMargin, rateTier } from './pursuitRatings.ts'

// Synthetic thresholds only.
const P = { highMinBp: 2000, mediumMinBp: 1000 }
const T = { basis: 'pursuit_amount' as const, highMinMinor: 1_000_000, mediumMinMinor: 100_000 }

describe('rating rules', () => {
  it('rates a margin against configured thresholds, at the boundaries', () => {
    expect(rateMargin(2000, P)).toBe('high')
    expect(rateMargin(1999, P)).toBe('medium')
    expect(rateMargin(1000, P)).toBe('medium')
    expect(rateMargin(999, P)).toBe('low')
    expect(rateMargin(-500, P)).toBe('low')
  })

  it('never calls a missing margin low, and never rates without a rule', () => {
    expect(rateMargin(null, P)).toBe('unclassified')
    expect(rateMargin(5000, null)).toBe('unclassified')
    expect(rateTier(null, T)).toBe('unclassified')
    expect(rateTier(5_000_000, null)).toBe('unclassified')
  })

  it('rates a customer amount tier at the boundaries, and zero is a real low amount', () => {
    expect(rateTier(1_000_000, T)).toBe('high')
    expect(rateTier(999_999, T)).toBe('medium')
    expect(rateTier(100_000, T)).toBe('medium')
    expect(rateTier(99_999, T)).toBe('low')
    expect(rateTier(0, T)).toBe('low')
  })

  it('accepts only a complete, ordered rule, and treats anything else as no rule', () => {
    expect(parseProfitability(P)).toEqual(P)
    expect(parseProfitability(null)).toBeNull()
    expect(parseProfitability({ highMinBp: 1000, mediumMinBp: 2000 })).toBeNull()
    expect(parseProfitability({ highMinBp: '2000', mediumMinBp: 1000 })).toBeNull()
    expect(parseTier(T)).toEqual(T)
    expect(parseTier({ ...T, highMinMinor: 5 })).toBeNull()
    expect(parseTier({})).toBeNull()
  })

  it('leaves cumulative customer sales unclassified until the owner chooses a period', () => {
    expect(parseTier({ basis: 'cumulative_sales', highMinMinor: 10, mediumMinMinor: 5 })).toBeNull()
  })

  it('treats a fractional or text threshold as no rule, so a bad configuration cannot break a query', () => {
    expect(parseProfitability({ highMinBp: 2000.5, mediumMinBp: 1000 })).toBeNull()
    expect(parseProfitability({ highMinBp: '2000', mediumMinBp: 1000 })).toBeNull()
    expect(parseTier({ basis: 'pursuit_amount', highMinMinor: 1_000_000.25, mediumMinMinor: 100_000 })).toBeNull()
    expect(parseTier({ basis: 'pursuit_amount', highMinMinor: Number.MAX_VALUE, mediumMinMinor: 1 })).toBeNull()
  })
})
