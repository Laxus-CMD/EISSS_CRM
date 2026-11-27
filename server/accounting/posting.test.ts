import { describe, expect, it } from 'vitest'
import { buildJournal, effective, MAX_MINOR, partySide, roundTax, taxFor } from './posting.ts'

describe('effective', () => {
  const rows = [{ startsOn: '2026-01-01', id: 'a' }, { startsOn: '2026-03-01', id: 'c' }, { startsOn: '2026-02-01', id: 'b' }]
  it('picks the latest row starting on or before the day, whatever the order', () => {
    expect(effective(rows, '2026-02-28')?.id).toBe('b')
    expect(effective(rows, '2026-03-01')?.id).toBe('c')
    expect(effective(rows, '2026-01-31')?.id).toBe('a')
  })
  it('ignores a row that starts the next day and answers null before the first', () => {
    expect(effective(rows, '2026-02-28')?.id).not.toBe('c')
    expect(effective(rows, '2025-12-31')).toBeNull()
    expect(effective([], '2026-01-01')).toBeNull()
  })
})

describe('roundTax', () => {
  it('rounds exact halves up or to even', () => {
    // 5 centavos at 10% is 0.5 centavo.
    expect(roundTax(5n, 1000n, 'half_up')).toBe(1n)
    expect(roundTax(5n, 1000n, 'half_even')).toBe(0n)
    // 15 centavos at 10% is 1.5 centavos.
    expect(roundTax(15n, 1000n, 'half_up')).toBe(2n)
    expect(roundTax(15n, 1000n, 'half_even')).toBe(2n)
    // 25 centavos at 10% is 2.5 centavos.
    expect(roundTax(25n, 1000n, 'half_even')).toBe(2n)
  })
  it('rounds just below and above a half the same way in both modes', () => {
    // 4999 / 10000 and 5001 / 10000 of a centavo.
    expect(roundTax(4999n, 1n, 'half_up')).toBe(0n)
    expect(roundTax(4999n, 1n, 'half_even')).toBe(0n)
    expect(roundTax(5001n, 1n, 'half_up')).toBe(1n)
    expect(roundTax(5001n, 1n, 'half_even')).toBe(1n)
  })
  it('keeps exact centavos past 2^53 and refuses an overflowing product', () => {
    expect(roundTax(900719925474099n, 10000n, 'half_up')).toBe(900719925474099n)
    expect(roundTax(9007199254740993n, 1n, 'half_up')).toBe(900719925474n)
    expect(() => roundTax(MAX_MINOR, 2n, 'half_up')).toThrow(/too large/)
  })
})

describe('taxFor', () => {
  it('differs by one centavo between per line and per document rounding', () => {
    expect(taxFor([5n, 5n], 1000, 'line', 'half_up')).toBe(2n)
    expect(taxFor([5n, 5n], 1000, 'document', 'half_up')).toBe(1n)
    expect(taxFor([5n, 5n], 1000, 'line', 'half_even')).toBe(0n)
  })
  it('gives zero at a zero rate and refuses a sum that overflows', () => {
    expect(taxFor([100n, 200n], 0, 'document', 'half_up')).toBe(0n)
    expect(() => taxFor([MAX_MINOR, 1n], 0, 'document', 'half_up')).toThrow(/too large/)
  })
})

describe('buildJournal', () => {
  const mapping = { debitAccountId: 'dr', creditAccountId: 'cr', taxAccountId: 'tax', taxSide: 'credit' as const }
  it('debits the gross and credits net and tax when tax is on the credit side', () => {
    expect(buildJournal(mapping, 1000n, 120n)).toEqual([
      { accountId: 'dr', debitMinor: '1120', creditMinor: '0' },
      { accountId: 'cr', debitMinor: '0', creditMinor: '1000' },
      { accountId: 'tax', debitMinor: '0', creditMinor: '120' },
    ])
  })
  it('mirrors it when tax is on the debit side', () => {
    expect(buildJournal({ ...mapping, taxSide: 'debit' }, 1000n, 120n)).toEqual([
      { accountId: 'dr', debitMinor: '1000', creditMinor: '0' },
      { accountId: 'tax', debitMinor: '120', creditMinor: '0' },
      { accountId: 'cr', debitMinor: '0', creditMinor: '1120' },
    ])
  })
  it('has no tax line when tax is zero, even without a tax account', () => {
    const plain = { debitAccountId: 'dr', creditAccountId: 'cr', taxAccountId: null, taxSide: null }
    expect(buildJournal(plain, 50n, 0n)).toEqual([
      { accountId: 'dr', debitMinor: '50', creditMinor: '0' },
      { accountId: 'cr', debitMinor: '0', creditMinor: '50' },
    ])
    expect(() => buildJournal(plain, 50n, 1n)).toThrow(/no tax account/)
    expect(() => buildJournal(plain, 0n, 0n)).toThrow(/positive net/)
  })
  it('names the party side each kind needs', () => {
    expect(['invoice', 'receipt', 'bill', 'expense', 'payment'].map((k) => partySide(k as never)))
      .toEqual(['customer', 'customer', 'supplier', 'supplier', 'supplier'])
  })
})
