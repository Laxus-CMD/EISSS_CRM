import { describe, it, expect } from 'vitest'
import { agingReport, ledgerReport, type LedgerReport } from './reports.ts'
import { startHarness } from '../test/harness.ts'

describe('accounting reports', () => {
  it('keeps empty reports distinct from zero totals on a clean migrated database', async () => {
    const h = await startHarness()
    try {
      const { rows: [entity] } = await h.db.query<{id:string}>("INSERT INTO legal_entities(name) VALUES ('Synthetic') RETURNING id")
      for (const kind of ['general-ledger','trial-balance','profit-and-loss','balance-sheet'] as LedgerReport[]) {
        expect(await ledgerReport(h.db,entity!.id,kind,'2026-01-01')).toMatchObject({ state:'empty', totals:null, rows:[] })
      }
    } finally { await h.close() }
  })
  it('ages only outstanding amounts and retains exact minor units', () => {
    const result = agingReport([{id:'A',dueOn:'2026-01-01',outstandingMinor:'9007199254740993',accountId:'x',accountName:'X'},{id:'B',dueOn:'2026-02-01',outstandingMinor:'42',accountId:'x',accountName:'X'}],'2026-02-01')
    expect(result.totals).toMatchObject({days31to60:'9007199254740993',current:'42'})
    expect(agingReport([], '2026-02-01')).toMatchObject({state:'empty', totals:null})
  })
})
