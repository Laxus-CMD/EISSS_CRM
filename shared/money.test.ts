import { describe, expect, it } from 'vitest'
import { formatPeso, parsePeso, pesoInput, sumAmounts } from './money.ts'

describe('money', () => {
  it('reads typed amounts into whole centavos without floating point', () => {
    expect(parsePeso('1,250.50')).toEqual({ ok: true, minor: 125050 })
    expect(parsePeso('₱ 0.1')).toEqual({ ok: true, minor: 10 })
    expect(parsePeso('0.29')).toEqual({ ok: true, minor: 29 })
    expect(parsePeso('100')).toEqual({ ok: true, minor: 10000 })
  })

  it('keeps an empty amount apart from zero', () => {
    expect(parsePeso('')).toEqual({ ok: true, minor: null })
    expect(parsePeso('0')).toEqual({ ok: true, minor: 0 })
  })

  it('refuses fractions of a centavo, negatives and junk', () => {
    for (const bad of ['1.005', '-5', '1e3', 'abc', '1.2.3']) expect(parsePeso(bad).ok).toBe(false)
  })

  it('formats and round-trips', () => {
    expect(formatPeso(125050)).toBe('₱1,250.50')
    expect(formatPeso(5)).toBe('₱0.05')
    expect(pesoInput(125050)).toBe('1250.50')
    expect(pesoInput(null)).toBe('')
    expect(parsePeso(pesoInput(987654321))).toEqual({ ok: true, minor: 987654321 })
  })

  it('sums and says how many records the total covers', () => {
    expect(sumAmounts([10, null, 20, null])).toEqual({ totalMinor: 30, counted: 2, missing: 2 })
    expect(sumAmounts([])).toEqual({ totalMinor: 0, counted: 0, missing: 0 })
  })
})
