import { describe, expect, it } from 'vitest'
import { formatMilli, MAX_MILLI, milliInput, parseMilli } from './quantity.ts'

describe('parseMilli', () => {
  it('reads whole and decimal quantities exactly', () => {
    expect(parseMilli('12')).toEqual({ ok: true, milli: 12000n })
    expect(parseMilli('12.5')).toEqual({ ok: true, milli: 12500n })
    expect(parseMilli('0.001')).toEqual({ ok: true, milli: 1n })
    expect(parseMilli(' 1,250.125 ')).toEqual({ ok: true, milli: 1250125n })
    expect(parseMilli('0')).toEqual({ ok: true, milli: 0n })
  })
  it('accepts commas only as thousands groups before the point', () => {
    expect(parseMilli('1,234')).toEqual({ ok: true, milli: 1234000n })
    expect(parseMilli('12,345,678.9')).toEqual({ ok: true, milli: 12345678900n })
    for (const bad of ['12,5', '1,2345', '1,23', ',123', '1,,234', '1,234,5', '12.5,5', '1.234,5', '1234,567']) expect([bad, parseMilli(bad).ok]).toEqual([bad, false])
  })
  it('treats empty as no quantity, not zero', () => {
    expect(parseMilli('')).toEqual({ ok: true, milli: null })
    expect(parseMilli('  ')).toEqual({ ok: true, milli: null })
  })
  it('refuses too many decimals, signs, exponents and text', () => {
    for (const bad of ['1.2345', '-1', '1e3', 'abc', '1.', '.5', '1..2']) expect(parseMilli(bad).ok).toBe(false)
  })
  it('stays exact past 2^53 and refuses above the cap', () => {
    expect(parseMilli('1000000000')).toEqual({ ok: true, milli: MAX_MILLI })
    expect(parseMilli('1000000000.001').ok).toBe(false)
    expect(parseMilli('9007199254740993').ok).toBe(false)
  })
})

describe('formatMilli', () => {
  it('writes thousandths as a decimal and drops trailing zeros', () => {
    expect(formatMilli(12000n)).toBe('12')
    expect(formatMilli(12500n)).toBe('12.5')
    expect(formatMilli('1')).toBe('0.001')
    expect(formatMilli('-2500')).toBe('-2.5')
    expect(formatMilli(0n)).toBe('0')
  })
  it('is exact for huge values', () => {
    expect(formatMilli('9007199254740993')).toBe('9007199254740.993')
  })
  it('rejects non-integers and round-trips', () => {
    expect(() => formatMilli('1.5')).toThrow()
    for (const q of ['0', '1', '0.5', '999.999', '1234567.891']) {
      const p = parseMilli(q)
      expect(p.ok && p.milli !== null && formatMilli(p.milli)).toBe(q)
    }
    expect(milliInput(null)).toBe('')
    expect(milliInput('1500')).toBe('1.5')
  })
})
