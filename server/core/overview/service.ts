import { dueGroup, type DueGroup } from '../../../shared/due.ts'
import { formatMinorText } from '../../../shared/money.ts'
import { dueDocuments, type DueMoney } from '../../accounting/receivables.ts'
import { ownerIn, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import type { Actor } from '../../sessions.ts'
import { accountIdsInScope, accountWhere, countAccounts } from '../accounts/service.ts'
import { countContacts } from '../contacts/service.ts'
import { myFollowUps } from '../activities/service.ts'
import { pipelineByStage, wonThisMonth, type AmountTotal } from '../deals/service.ts'
import { countEmployees, employeeWhere } from '../employees/service.ts'
import { countLeads } from '../leads/service.ts'

/**
 * What Overview shows, worked out on the server with the same scope as the lists. Every number
 * is a count of records the person can open, and says what it counts. Nothing is estimated.
 */

export interface ActionItem {
  id: 'overdue-follow-ups' | 'overdue-collections' | 'overdue-bills' | 'inactive-login' | 'ownerless-accounts' | 'no-department'
  /** Urgent items come first in the focus banner. */
  urgent: boolean
  title: string
  detail: string
  count: number
  /** Accounts beyond the items shown. Set only where items are distinct accounts. */
  more?: number
  items: { kind: 'employee' | 'account' | 'lead'; id: string; label: string }[]
}

export interface FollowUpItem {
  id: string
  subject: string
  dueOn: string
  group: DueGroup
  on: { kind: 'lead' | 'account'; id: string; name: string }
}

export interface Overview {
  generatedAt: string
  counts: {
    accounts?: { open: number; customers: number; suppliers: number; archived: number }
    contacts?: { open: number }
    employees?: { active: number; inactive: number; scope: Actor['caps']['employeesRead'] }
    users?: { active: number; off: number }
    leads?: { open: number }
  }
  /** Open follow-ups assigned to the person, by due group. Only for people who work sales records. */
  followUps?: { counts: Record<DueGroup, number>; items: FollowUpItem[]; total: number }
  /** Unpaid invoices of accounts the person may see. Absent means no access, never zero. */
  collections?: DueMoney
  /** Unpaid bills, for people who read accounting. Absent means no access, never zero. */
  bills?: DueMoney
  pipeline?: { stageId: string; name: string; deals: number; totalMinor: number; withAmount: number }[]
  won?: AmountTotal & { since: string }
  actions: ActionItem[]
  /** Open accounts per owner, inside the person's scope. For the chart and its table. */
  accountsByOwner?: { ownerId: string; ownerName: string; ownerActive: boolean; count: number }[]
}

const SHOW = 5
const DUE_ITEMS = 12

/** An urgent action for overdue money, one link per account, oldest first. */
function overdueAction(id: 'overdue-collections' | 'overdue-bills', due: DueMoney, one: string, many: string): ActionItem | null {
  const n = due.counts.overdue
  if (!n) return null
  const overdue = due.items.filter((i) => i.group === 'overdue')
  const peso = (minor: string) => `PHP ${formatMinorText(minor).replace('₱', '')}`
  const accounts = new Map<string, string>()
  for (const i of overdue) if (!accounts.has(i.account.id)) accounts.set(i.account.id, i.account.name)
  return {
    id,
    urgent: true,
    title: n === 1 ? `1 ${one} is overdue` : `${n} ${many} are overdue`,
    detail: overdue[0] ? `Oldest due ${overdue[0].dueOn}, ${peso(overdue[0].outstandingMinor)}.` : `${peso(due.amountMinor.overdue)} is overdue.`,
    count: n,
    items: [...accounts].slice(0, SHOW).map(([accountId, label]) => ({ kind: 'account' as const, id: accountId, label })),
    more: Math.max(0, accounts.size - SHOW),
  }
}

export async function overview(t: Queryable, actor: Actor, now: Date, timeZone: string): Promise<Overview> {
  const out: Overview = { generatedAt: now.toISOString(), counts: {}, actions: [] }
  const c = actor.caps

  if (c.accountsRead !== 'none') {
    const [open, customers, suppliers, archived, contacts] = await Promise.all([
      countAccounts(t, actor, { pattern: null, archived: false }),
      countAccounts(t, actor, { pattern: null, archived: false, kind: 'customer' }),
      countAccounts(t, actor, { pattern: null, archived: false, kind: 'supplier' }),
      countAccounts(t, actor, { pattern: null, archived: true }),
      countContacts(t, actor, { pattern: null, archived: false }),
    ])
    out.counts.accounts = { open, customers, suppliers, archived }
    out.counts.contacts = { open: contacts }
    out.counts.leads = { open: await countLeads(t, actor, { pattern: null, archived: false, status: 'open' }) }
    out.pipeline = await pipelineByStage(t, actor)
    out.won = await wonThisMonth(t, actor, now, timeZone)

    // Due work: this person's open follow-ups, grouped by the same rule everywhere.
    const { activities, counts, total } = await myFollowUps(t, actor, now, timeZone, 12)
    const items: FollowUpItem[] = activities.map((a) => {
      const group = dueGroup(a.dueOn!, now, timeZone)
      const on = a.lead ? { kind: 'lead' as const, ...a.lead } : { kind: 'account' as const, ...a.account! }
      return { id: a.id, subject: a.subject, dueOn: a.dueOn!, group, on }
    })
    out.followUps = { counts, items, total }
    if (counts.overdue) {
      const overdue = items.filter((i) => i.group === 'overdue')
      out.actions.push({
        id: 'overdue-follow-ups',
        urgent: true,
        title: counts.overdue === 1 ? '1 follow-up is overdue' : `${counts.overdue} follow-ups are overdue`,
        detail: `Oldest: ${overdue[0]!.subject} (due ${overdue[0]!.dueOn}).`,
        count: counts.overdue,
        items: overdue.slice(0, SHOW).map((i) => ({ kind: i.on.kind, id: i.on.id, label: i.on.name })),
      })
    }

    const p = new Params()
    const where = accountWhere(actor, p, { pattern: null, archived: false })
    const { rows } = await t.query<{ owner_id: string; owner_name: string; owner_active: boolean; n: number }>(
      `SELECT a.owner_id, o.name AS owner_name, o.is_active AS owner_active, count(*)::int AS n
         FROM accounts a JOIN users o ON o.id = a.owner_id
        WHERE ${where}
        GROUP BY a.owner_id, o.name, o.is_active
        ORDER BY n DESC, lower(o.name)`,
      p.values,
    )
    out.accountsByOwner = rows.map((r) => ({ ownerId: r.owner_id, ownerName: r.owner_name, ownerActive: r.owner_active, count: r.n }))
  }

  // Money due. Independent of the follow-ups block above: it has its own rights.
  if (c.receivablesRead && c.accountsRead !== 'none') {
    out.collections = await dueDocuments(t, actor, 'invoice', await accountIdsInScope(t, actor), now, timeZone, DUE_ITEMS)
    const action = overdueAction('overdue-collections', out.collections, 'invoice', 'invoices')
    if (action) out.actions.push(action)
  }
  if (c.accountingRead) {
    out.bills = await dueDocuments(t, actor, 'bill', null, now, timeZone, DUE_ITEMS)
    const action = overdueAction('overdue-bills', out.bills, 'bill', 'bills')
    if (action) out.actions.push(action)
  }

  const [active, inactive] = await Promise.all([
    countEmployees(t, actor, { pattern: null, status: 'active' }),
    countEmployees(t, actor, { pattern: null, status: 'inactive' }),
  ])
  out.counts.employees = { active, inactive, scope: c.employeesRead }

  if (c.usersAdmin) {
    const { rows } = await t.query<{ active: number; off: number }>(
      'SELECT count(*) FILTER (WHERE is_active)::int AS active, count(*) FILTER (WHERE NOT is_active)::int AS off FROM users',
    )
    out.counts.users = rows[0]!

    // Someone left (HR set them inactive) but can still sign in.
    const { rows: left } = await t.query<{ id: string; full_name: string; total: number }>(
      `SELECT e.id, e.full_name, count(*) OVER ()::int AS total
         FROM employees e JOIN users u ON u.id = e.user_id
        WHERE e.status = 'inactive' AND u.is_active
        ORDER BY lower(e.full_name) LIMIT ${SHOW}`,
    )
    if (left.length) {
      out.actions.push({
        id: 'inactive-login',
        urgent: true,
        title: left[0]!.total === 1 ? '1 person who left can still sign in' : `${left[0]!.total} people who left can still sign in`,
        detail: 'HR marked them inactive, but their login is on. Turn off their access in Admin.',
        count: left[0]!.total,
        items: left.map((r) => ({ kind: 'employee', id: r.id, label: r.full_name })),
      })
    }
  }

  if (c.accountsReassign !== 'none') {
    // Open accounts in reach whose owner can no longer sign in. Someone must take them over.
    const p = new Params()
    const where = `${accountWhere(actor, p, { pattern: null, archived: false })} AND ${ownerIn(c.accountsReassign, actor, p, 'a.owner_id')} AND NOT o.is_active`
    const { rows } = await t.query<{ id: string; name: string; total: number }>(
      `SELECT a.id, a.name, count(*) OVER ()::int AS total FROM accounts a JOIN users o ON o.id = a.owner_id
        WHERE ${where} ORDER BY lower(a.name) LIMIT ${SHOW}`,
      p.values,
    )
    if (rows.length) {
      out.actions.push({
        id: 'ownerless-accounts',
        urgent: true,
        title: rows[0]!.total === 1 ? '1 account belongs to someone without access' : `${rows[0]!.total} accounts belong to someone without access`,
        detail: 'Give each one to an active owner.',
        count: rows[0]!.total,
        items: rows.map((r) => ({ kind: 'account', id: r.id, label: r.name })),
      })
    }
  }

  if (c.employeesWrite) {
    const p = new Params()
    const where = `${employeeWhere(actor, p, { pattern: null, status: 'active' })} AND e.department_id IS NULL`
    const { rows } = await t.query<{ id: string; full_name: string; total: number }>(
      `SELECT e.id, e.full_name, count(*) OVER ()::int AS total FROM employees e WHERE ${where} ORDER BY lower(e.full_name) LIMIT ${SHOW}`,
      p.values,
    )
    if (rows.length) {
      out.actions.push({
        id: 'no-department',
        urgent: false,
        title: rows[0]!.total === 1 ? '1 active employee has no department' : `${rows[0]!.total} active employees have no department`,
        detail: 'Departments decide teams and, later, approvals.',
        count: rows[0]!.total,
        items: rows.map((r) => ({ kind: 'employee', id: r.id, label: r.full_name })),
      })
    }
  }

  return out
}
