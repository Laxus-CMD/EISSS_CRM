import { todayIn } from '../../shared/dates.ts'
import { DUE_GROUPS, dueGroup, type DueGroup } from '../../shared/due.ts'
import { accountNames } from '../core/accounts/service.ts'
import type { Queryable } from '../db.ts'
import type { Actor } from '../sessions.ts'
import { liveSql } from './reports.ts'

/**
 * Money owed to the company and by it, as of today in the company time zone, across every legal
 * entity. Customer 360 and Overview read through here. Both use the same live rule as the aging
 * report (reports.ts liveSql), so their numbers cannot drift apart. Accounting never reads CRM
 * tables: names come from accountNames. Amounts are bigint in SQL and travel as text.
 */

export type InvoiceStatus = 'open' | 'partial' | 'paid' | 'voided'

export interface InvoiceRow {
  id: string
  entityId: string
  isSample: boolean
  number: string
  entryOn: string
  dueOn: string
  totalMinor: string
  outstandingMinor: string
  status: InvoiceStatus
  /** Only while something is still owed. */
  group?: DueGroup
}

export interface ReceiptRow {
  id: string
  entityId: string
  isSample: boolean
  number: string
  entryOn: string
  totalMinor: string
  appliesToId: string | null
  appliesToNumber: string | null
  status: 'received' | 'voided'
}

export interface AccountReceivables {
  asOf: string
  invoices: { items: InvoiceRow[]; total: number }
  receipts: { items: ReceiptRow[]; total: number }
  summary: { invoicedMinor: string; receivedMinor: string; balanceMinor: string; openCount: number; overdueMinor: string; overdueCount: number }
}

export interface Page {
  limit: number
  offset: number
}

const isSampleSql = '(SELECT e.is_sample FROM legal_entities e WHERE e.id = x.entity_id)'

/**
 * Invoices, receipts and balance of one account. The caller has already checked the account is visible.
 * Each statement reads its own snapshot (the db helper has no read-only repeatable-read option), but
 * every statement uses the same date and live rule, and a document posted or voided between two of
 * them can only shift one list by a row. The summary is derived from one statement, so it always adds up.
 * receivedMinor is invoiced minus balance: the void guard in documents.ts stops voiding an invoice while
 * a live receipt applies to it, so this equals the sum of live receipts listed.
 */
export async function accountReceivables(t: Queryable, accountId: string, through: string, now: Date, timeZone: string, page: Page): Promise<AccountReceivables> {
  // $1 accounts, $2 through
  const cte = `WITH ${liveSql({ through: '$2', settleKind: "'receipt'", accounts: '$1' })},
     inv AS (
       SELECT d.id, d.entity_id, d.number, d.entry_on, coalesce(d.due_on, d.entry_on) AS due_on, d.total_minor, d.gone,
              CASE WHEN d.gone THEN 0 ELSE d.total_minor - coalesce(s.amount, 0) END AS outstanding
         FROM docs d LEFT JOIN settled s ON s.applies_to = d.id::text
        WHERE d.kind = 'invoice'
     )`
  const args = [[accountId], through]

  const {
    rows: [sum],
  } = await t.query<{ invoiced: string; outstanding: string; total: number }>(
    `${cte} SELECT coalesce(sum(total_minor) FILTER (WHERE NOT gone), 0)::text AS invoiced,
            coalesce(sum(outstanding) FILTER (WHERE NOT gone), 0)::text AS outstanding, count(*)::int AS total FROM inv`,
    args,
  )
  const { rows: open } = await t.query<{ due_on: string; outstanding: string }>(
    `${cte} SELECT to_char(due_on, 'YYYY-MM-DD') AS due_on, outstanding::text AS outstanding FROM inv WHERE NOT gone AND outstanding > 0`,
    args,
  )
  let overdueMinor = 0n
  let overdueCount = 0
  for (const o of open) {
    if (dueGroup(o.due_on, now, timeZone) === 'overdue') {
      overdueMinor += BigInt(o.outstanding)
      overdueCount++
    }
  }

  const { rows: invoiceRows } = await t.query<Omit<InvoiceRow, 'status' | 'group'> & { gone: boolean }>(
    `${cte} SELECT x.id, x.entity_id AS "entityId", ${isSampleSql} AS "isSample", x.number::text AS number,
            to_char(x.entry_on, 'YYYY-MM-DD') AS "entryOn", to_char(x.due_on, 'YYYY-MM-DD') AS "dueOn",
            x.total_minor::text AS "totalMinor", x.outstanding::text AS "outstandingMinor", x.gone
       FROM inv x ORDER BY x.entry_on DESC, x.number DESC, x.id LIMIT $3 OFFSET $4`,
    [...args, page.limit, page.offset],
  )
  const items: InvoiceRow[] = invoiceRows.map(({ gone, ...r }) => {
    const owed = BigInt(r.outstandingMinor)
    const status: InvoiceStatus = gone ? 'voided' : owed === 0n ? 'paid' : owed < BigInt(r.totalMinor) ? 'partial' : 'open'
    return { ...r, status, ...(owed > 0n ? { group: dueGroup(r.dueOn, now, timeZone) } : {}) }
  })

  const {
    rows: [rc],
  } = await t.query<{ total: number }>(`${cte} SELECT count(*)::int AS total FROM docs WHERE kind = 'receipt'`, args)
  const { rows: receiptRows } = await t.query<Omit<ReceiptRow, 'status'> & { gone: boolean }>(
    `${cte} SELECT x.id, x.entity_id AS "entityId", ${isSampleSql} AS "isSample", x.number::text AS number,
            to_char(x.entry_on, 'YYYY-MM-DD') AS "entryOn", x.total_minor::text AS "totalMinor",
            a.id AS "appliesToId", a.number::text AS "appliesToNumber", x.gone
       FROM docs x LEFT JOIN docs a ON a.id::text = x.applies_to
      WHERE x.kind = 'receipt' ORDER BY x.entry_on DESC, x.number DESC, x.id LIMIT $3 OFFSET $4`,
    [...args, page.limit, page.offset],
  )

  const invoiced = BigInt(sum!.invoiced)
  const balance = BigInt(sum!.outstanding)
  return {
    asOf: through,
    invoices: { items, total: sum!.total },
    receipts: { items: receiptRows.map(({ gone, ...r }) => ({ ...r, status: gone ? ('voided' as const) : ('received' as const) })), total: rc!.total },
    summary: {
      invoicedMinor: String(invoiced),
      receivedMinor: String(invoiced - balance),
      balanceMinor: String(balance),
      openCount: open.length,
      overdueMinor: String(overdueMinor),
      overdueCount,
    },
  }
}

export interface DueMoneyItem {
  id: string
  entityId: string
  isSample: boolean
  number: string
  dueOn: string
  group: DueGroup
  outstandingMinor: string
  account: { id: string; name: string }
}

export interface DueMoney {
  counts: Record<DueGroup, number>
  amountMinor: Record<DueGroup, string>
  total: number
  totalMinor: string
  items: DueMoneyItem[]
}

/**
 * Unpaid invoices (collections) or bills, as of today, grouped by due date with the one rule in
 * shared/due.ts. Counts, amounts and items come from the same rows. `accountIds` null means every
 * account. An account the actor may not see shows as "Account not shown", with its amounts.
 */
export async function dueDocuments(
  t: Queryable,
  actor: Actor,
  kind: 'invoice' | 'bill',
  accountIds: string[] | null,
  now: Date,
  timeZone: string,
  limit: number,
): Promise<DueMoney> {
  const through = todayIn(timeZone, now)
  const args: unknown[] = [through, kind, kind === 'invoice' ? 'receipt' : 'payment']
  if (accountIds) args.push(accountIds)
  const cte = `WITH ${liveSql({ through: '$1', settleKind: '$3::text', ...(accountIds ? { accounts: '$4' } : {}) })}`
  const { rows } = await t.query<{ id: string; entityId: string; isSample: boolean; accountId: string; number: string; dueOn: string; outstandingMinor: string }>(
    `${cte} SELECT id, "entityId", "isSample", "accountId", number, "dueOn", "outstandingMinor" FROM (
       SELECT i.id, i.entity_id AS "entityId", (SELECT e.is_sample FROM legal_entities e WHERE e.id = i.entity_id) AS "isSample", i.account_id AS "accountId", i.number::text AS number, i.number AS number_n, i.entry_on,
              to_char(coalesce(i.due_on, i.entry_on), 'YYYY-MM-DD') AS "dueOn", (i.total_minor - coalesce(s.amount, 0))::text AS "outstandingMinor"
         FROM live i LEFT JOIN settled s ON s.applies_to = i.id::text
        WHERE i.kind = $2::text
     ) o WHERE "outstandingMinor"::numeric > 0 ORDER BY "dueOn", entry_on, number_n, id`,
    args,
  )

  const counts: Record<DueGroup, number> = { overdue: 0, today: 0, 'this-week': 0, later: 0 }
  const amounts: Record<DueGroup, bigint> = { overdue: 0n, today: 0n, 'this-week': 0n, later: 0n }
  let totalMinor = 0n
  const grouped = rows.map((r) => {
    const group = dueGroup(r.dueOn, now, timeZone)
    counts[group]++
    amounts[group] += BigInt(r.outstandingMinor)
    totalMinor += BigInt(r.outstandingMinor)
    return { ...r, group }
  })
  const shown = grouped.slice(0, limit)
  const names = await accountNames(t, actor, shown.map((r) => r.accountId))
  return {
    counts,
    amountMinor: Object.fromEntries(DUE_GROUPS.map((g) => [g.id, String(amounts[g.id])])) as Record<DueGroup, string>,
    total: rows.length,
    totalMinor: String(totalMinor),
    items: shown.map((r) => ({
      id: r.id,
      entityId: r.entityId,
      isSample: r.isSample,
      number: r.number,
      dueOn: r.dueOn,
      group: r.group,
      outstandingMinor: r.outstandingMinor,
      account: { id: r.accountId, name: names.get(r.accountId) ?? 'Account not shown' },
    })),
  }
}
