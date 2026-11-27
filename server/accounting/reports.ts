import type { Queryable } from '../db.ts'

export type LedgerReport = 'general-ledger' | 'trial-balance' | 'profit-and-loss' | 'balance-sheet'
type LedgerRow = { classification: string | null; debitMinor: string; creditMinor: string; lineCount: number }

export async function ledgerReport(db: Queryable, entity: string, kind: LedgerReport, through: string, from?: string) {
  const detail = kind === 'general-ledger'
  const columns = detail
    ? 'j.id, j.entry_on::text AS "entryOn", j.memo, l.line_no AS "lineNo", l.debit_minor::text AS "debitMinor", l.credit_minor::text AS "creditMinor", 1 AS "lineCount"'
    : 'sum(l.debit_minor)::text AS "debitMinor", sum(l.credit_minor)::text AS "creditMinor", count(*)::int AS "lineCount"'
  const { rows } = await db.query<LedgerRow>(`SELECT a.id AS "accountId", a.code, a.name, a.classification, ${columns}
    FROM journal_entries j JOIN journal_lines l ON (l.entity_id,l.entry_id)=(j.entity_id,j.id)
    JOIN accounting_accounts a ON (a.entity_id,a.id)=(l.entity_id,l.account_id)
    WHERE j.entity_id=$1 AND j.sealed AND j.entry_on <= $2 AND ($3::date IS NULL OR j.entry_on >= $3)
    ${detail ? 'ORDER BY a.code,j.entry_on,j.id,l.line_no' : 'GROUP BY a.id ORDER BY a.code'}`, [entity, through, from ?? null])
  const lineCount = rows.reduce((count, r) => count + r.lineCount, 0)
  if (!rows.length) return { state: 'empty', lineCount, rows, totals: null }
  const statements = kind === 'balance-sheet' || kind === 'profit-and-loss'
  if (statements && rows.some(r => !r.classification)) return { state: 'classification-required', lineCount, rows: rows.filter(r => !r.classification), totals: null }
  const balances = { asset: 0n, liability: 0n, equity: 0n, income: 0n, expense: 0n }
  let debit = 0n
  let credit = 0n
  for (const row of rows) {
    debit += BigInt(row.debitMinor)
    credit += BigInt(row.creditMinor)
    const c = row.classification as keyof typeof balances | null
    if (c) balances[c] += (BigInt(row.debitMinor) - BigInt(row.creditMinor)) * (c === 'asset' || c === 'expense' ? 1n : -1n)
  }
  const earnings = balances.income - balances.expense
  const incomeRows = rows.filter(r => r.classification === 'income' || r.classification === 'expense')
  if (kind === 'profit-and-loss') return { state: incomeRows.length ? 'ready' : 'empty', rows: incomeRows, lineCount: incomeRows.reduce((n,r) => n+r.lineCount,0), totals: incomeRows.length ? { income: String(balances.income), expenses: String(balances.expense), netIncome: String(earnings) } : null }
  if (kind === 'balance-sheet') return { state: 'ready', rows: rows.filter(r => r.classification !== 'income' && r.classification !== 'expense'), lineCount, totals: { assets: String(balances.asset), liabilities: String(balances.liability), postedEquity: String(balances.equity), unclosedEarnings: String(earnings), equity: String(balances.equity + earnings) } }
  return { state: 'ready', rows, lineCount, totals: { debitMinor: String(debit), creditMinor: String(credit) } }
}

export type AgingKind = 'receivables-aging' | 'payables-aging'
export type OpenItem = { id: string; dueOn: string; outstandingMinor: string }
export type AgingSource = (entity: string, kind: AgingKind, through: string) => Promise<OpenItem[]>

export function agingReport(items: OpenItem[], through: string) {
  const totals = { current: 0n, days1to30: 0n, days31to60: 0n, days61to90: 0n, over90: 0n }
  const rows = items.filter(item => BigInt(item.outstandingMinor) !== 0n).map(item => {
    const days = (Date.parse(through) - Date.parse(item.dueOn)) / 86400000
    const bucket = days <= 0 ? 'current' : days <= 30 ? 'days1to30' : days <= 60 ? 'days31to60' : days <= 90 ? 'days61to90' : 'over90'
    totals[bucket] += BigInt(item.outstandingMinor)
    return { ...item, bucket }
  })
  return { state: rows.length ? 'ready' : 'empty', rows, documentCount: rows.length, totals: rows.length ? Object.fromEntries(Object.entries(totals).map(([k,v]) => [k,String(v)])) : null }
}
