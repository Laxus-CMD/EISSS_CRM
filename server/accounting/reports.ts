import { accountNames } from '../core/accounts/service.ts'
import type { Queryable } from '../db.ts'
import type { Actor } from '../sessions.ts'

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
/** What aging needs from one open document. */
export interface AgingInput { id: string; dueOn: string; outstandingMinor: string; accountId: string; accountName: string | null }
/** An open document as the query returns it. */
export interface OpenItem extends AgingInput {
  kind: 'invoice' | 'bill'; number: string; entryOn: string; totalMinor: string
}
type Bucket = 'current' | 'days1to30' | 'days31to60' | 'days61to90' | 'over90'
const BUCKETS: Bucket[] = ['current', 'days1to30', 'days31to60', 'days61to90', 'over90']

/** Query placeholders (like "$2") already added to the caller's parameter list. */
export interface LiveSqlParams {
  /** The date the documents are read as of, a date or text cast to date. */
  through: string
  /** The kind of settlement that pays down the document (receipt or payment). */
  settleKind: string
  /** Only this legal entity. Leave out to read every entity. */
  entity?: string
  /** Only documents of these accounts (an array of uuid). Leave out for every account. */
  accounts?: string
}

/**
 * The common table expressions behind aging, Customer 360 and Overview, so they can never
 * disagree. "docs" is every posted document dated on or before the date. "gone" is true when its
 * void journal is dated on or before the date. "live" is docs that are not gone. "settled" is
 * what live settlements have applied to each document. A receipt or bill payment always belongs
 * to the same account as the document it applies to, so an account filter is safe here.
 * Use as: WITH ${liveSql(...)} SELECT ...
 */
export function liveSql(f: LiveSqlParams): string {
  return `docs AS (
       SELECT d.id, d.entity_id, d.kind, d.account_id, d.entry_on, d.due_on, d.number, d.total_minor, d.payload->>'appliesTo' AS applies_to,
              (d.voided_at IS NOT NULL AND v.entry_on <= ${f.through}::date) AS gone
         FROM accounting_documents d
         LEFT JOIN journal_entries v ON (v.entity_id, v.id) = (d.entity_id, d.void_journal_id)
        WHERE d.journal_id IS NOT NULL AND d.entry_on <= ${f.through}::date${f.entity ? ` AND d.entity_id = ${f.entity}` : ''}${f.accounts ? ` AND d.account_id = ANY(${f.accounts}::uuid[])` : ''}
     ), live AS (
       SELECT * FROM docs WHERE NOT gone
     ), settled AS (
       SELECT applies_to, sum(total_minor) AS amount FROM live WHERE kind = ${f.settleKind} AND applies_to IS NOT NULL GROUP BY applies_to
     )`
}

/**
 * Open invoices (receivables) or bills (payables) as of a date. A document counts when it was
 * posted on or before the date and not voided by then. A void dated after the date does not
 * change the report. Settlements (receipts for invoices, payments for bills) follow the same
 * rule. Amounts are bigint in SQL and come back as text. Only documents still owing appear.
 */
export async function openItems(t: Queryable, actor: Actor, entityId: string, kind: AgingKind, through: string): Promise<OpenItem[]> {
  const [docKind, settleKind] = kind === 'receivables-aging' ? ['invoice', 'receipt'] : ['bill', 'payment']
  const { rows } = await t.query<Omit<OpenItem, 'accountName'>>(
    `WITH ${liveSql({ through: '$2', settleKind: '$4', entity: '$1' })}
     SELECT * FROM (
       SELECT i.id, i.kind, i.number::text AS number, i.account_id AS "accountId",
              to_char(i.entry_on, 'YYYY-MM-DD') AS "entryOn", to_char(coalesce(i.due_on, i.entry_on), 'YYYY-MM-DD') AS "dueOn",
              i.total_minor::text AS "totalMinor",
              (i.total_minor - coalesce(s.amount, 0))::text AS "outstandingMinor"
         FROM live i LEFT JOIN settled s ON s.applies_to = i.id::text
        WHERE i.kind = $3
     ) open_items WHERE "outstandingMinor"::numeric > 0
     ORDER BY "dueOn", "entryOn", number::bigint, id`,
    [entityId, through, docKind, settleKind])
  const names = await accountNames(t, actor, rows.map((r) => r.accountId))
  return rows.map((r) => ({ ...r, accountName: names.get(r.accountId) ?? null }))
}

/** A fixed order that does not depend on the server's locale. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Buckets by days past due on date strings only, so no time zone can move a document. */
export function agingReport<T extends AgingInput>(items: T[], through: string) {
  const totals: Record<Bucket, bigint> = { current: 0n, days1to30: 0n, days31to60: 0n, days61to90: 0n, over90: 0n }
  const groups = new Map<string, { accountId: string; accountName: string | null; documentCount: number; totals: Record<Bucket, bigint>; total: bigint }>()
  let grand = 0n
  const rows = items.filter((item) => BigInt(item.outstandingMinor) > 0n).map((item) => {
    const days = (Date.parse(through) - Date.parse(item.dueOn)) / 86400000
    const bucket: Bucket = days <= 0 ? 'current' : days <= 30 ? 'days1to30' : days <= 60 ? 'days31to60' : days <= 90 ? 'days61to90' : 'over90'
    const amount = BigInt(item.outstandingMinor)
    totals[bucket] += amount
    grand += amount
    const g = groups.get(item.accountId) ?? { accountId: item.accountId, accountName: item.accountName, documentCount: 0, totals: { current: 0n, days1to30: 0n, days31to60: 0n, days61to90: 0n, over90: 0n }, total: 0n }
    g.documentCount++
    g.totals[bucket] += amount
    g.total += amount
    groups.set(item.accountId, g)
    return { ...item, bucket }
  })
  const text = (b: Record<Bucket, bigint>) => Object.fromEntries(BUCKETS.map((k) => [k, String(b[k])]))
  const byAccount = [...groups.values()]
    .sort((a, b) => (a.accountName === null ? 1 : 0) - (b.accountName === null ? 1 : 0) || compare((a.accountName ?? '').toLowerCase(), (b.accountName ?? '').toLowerCase()) || compare(a.accountId, b.accountId))
    .map((g) => ({ accountId: g.accountId, accountName: g.accountName, documentCount: g.documentCount, totals: text(g.totals), totalMinor: String(g.total) }))
  return {
    state: rows.length ? 'ready' : 'empty', asOf: through, rows, documentCount: rows.length,
    totals: rows.length ? text(totals) : null, grandTotalMinor: rows.length ? String(grand) : null, byAccount,
  }
}
