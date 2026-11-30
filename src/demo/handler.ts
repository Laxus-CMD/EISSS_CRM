/**
 * The demo's stand-in for the API. It answers the GET endpoints the screens call from the data in
 * data.ts, applies the same role rules (through shared/access.ts) and refuses every write.
 */
import { canSeeTerritory, capabilities, ROLES, type Capabilities, type Role, type Scope } from '@shared/access'
import { dueGroup, DUE_GROUPS, type DueGroup } from '@shared/due'
import type { Item } from '@/features/operations/api'
import { filtersFromQuery } from '@/features/pursuits/filters'
import { buildDemoPursuits, DEMO_RULES, demoFeedItem, demoPursuitDetail, demoRegions, demoThread } from './pursuits'
import { queryPursuits } from './pursuitQuery'
import { DEMO_TERRITORY_SNAPSHOTS, demoFollowUps, demoTerritoryAccess, demoTerritoryOverview, demoTerritoryProfile } from './territory'
import { addDays, buildDemo, DEMO_DATA_MARKER, TIME_ZONE, type Demo, type DemoDoc } from './data'
import type { DemoAccount } from './accounts'

export interface Answer { status: number; json: unknown }

export const READ_ONLY_MESSAGE = 'This is a read-only demo.'
export const NOT_IN_DEMO = 'Not in the demo.'

/** Who the viewer pretends to be. The first is the default, so every tab shows. */
export const PERSONAS: { id: string; label: string; roles: Role[] }[] = [
  { id: 'all', label: 'Several roles', roles: ['sales_manager', 'finance_approver', 'operations', 'director', 'hr', 'admin'] },
  ...ROLES.filter((r) => r !== 'employee').map((r) => ({ id: r, label: r.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()), roles: [r] })),
  { id: 'employee', label: 'Employee', roles: ['employee'] },
]

/** Nobody is signed in when the demo opens. `account` is who signed in (null only in tests that set the session directly). */
export const session: { signedIn: boolean; persona: string; account: DemoAccount | null } = { signedIn: false, persona: 'all', account: null }
const rolesNow = (): Role[] => (PERSONAS.find((p) => p.id === session.persona) ?? PERSONAS[0]!).roles

const ok = (json: unknown): Answer => ({ status: 200, json })
const fail = (status: number, error: string): Answer => ({ status, json: { error } })
const denied = fail(403, 'Your roles do not allow this.')
const missing = fail(404, 'Not found.')

const page = <T>(rows: T[], q: URLSearchParams, fallback = 50): T[] => {
  const offset = Math.max(0, Number(q.get('offset') ?? 0) || 0)
  const limit = Math.max(1, Number(q.get('limit') ?? fallback) || fallback)
  return rows.slice(offset, offset + limit)
}
const has = (text: (string | null | undefined)[], q: string | null) => !q || text.join(' ').toLowerCase().includes(q.toLowerCase())
const sum = (values: (string | number | bigint)[]) => values.reduce<bigint>((s, v) => s + BigInt(v), 0n)
const flag = (q: URLSearchParams, name: string) => q.get(name) === 'true'

export function createHandler(demo: Demo = buildDemo()) {
  const { today } = demo
  const now = new Date()
  const meUser = demo.me.userId
  const people = demo.employees
  const reportsOf = (employeeId: string) => people.filter((e) => e.manager?.id === employeeId && e.status === 'active').map((e) => e.id)
  const userOf = (employeeId: string) => people.find((e) => e.id === employeeId)?.user?.id
  const teamUsers = new Set([meUser, ...reportsOf(demo.me.employeeId).map((id) => userOf(id)!)])

  const ownersFor = (scope: Scope): Set<string> | 'all' | null =>
    scope === 'all' ? 'all' : scope === 'team' ? teamUsers : scope === 'own' ? new Set([meUser]) : null
  const sees = (owners: Set<string> | 'all' | null, userId: string) => owners === 'all' || Boolean(owners?.has(userId))

  const meFor = (roles: Role[]) => {
    const hasReports = roles.some((r) => r === 'sales_manager' || r === 'director')
    return {
      user: { id: meUser, email: session.account?.email ?? 'dana.reyes@demo.example', name: session.account?.name ?? 'Dana Reyes' },
      roles, employeeId: demo.me.employeeId, hasReports, caps: capabilities(roles, hasReports),
    }
  }

  const docDue = (d: DemoDoc) => (d.dueOn ? dueGroup(d.dueOn, now, TIME_ZONE) : 'later')
  const outstanding = (d: DemoDoc) => BigInt(d.totalMinor) - BigInt(d.settledMinor ?? '0')
  const liveOpen = (kind: 'invoice' | 'bill') => demo.documents.filter((d) => d.kind === kind && d.status === 'posted' && outstanding(d) > 0n)

  function handle(method: string, url: URL): Answer {
    const path = url.pathname.replace(/^\/api/, '').replace(/\/$/, '') || '/'
    const q = url.searchParams
    if (path === '/auth/logout' && method === 'POST') {
      session.signedIn = false
      session.account = null
      return ok({ ok: true })
    }
    if (path === '/auth/login' && method === 'POST') {
      session.signedIn = true
      return ok(meFor(rolesNow()))
    }
    if (method !== 'GET') return fail(403, READ_ONLY_MESSAGE)
    if (path === '/config') return ok({ timeZone: TIME_ZONE, demo: DEMO_DATA_MARKER })
    if (!session.signedIn) return fail(401, 'Please sign in.')
    const roles = rolesNow()
    const me = meFor(roles)
    const caps: Capabilities = me.caps
    if (path === '/auth/me') return ok(me)

    const read = ownersFor(caps.accountsRead)
    const write = ownersFor(caps.accountsWrite)
    const accountOwner = (accountId: string) => demo.accounts.find((a) => a.id === accountId)?.owner.id ?? ''
    const visibleAccounts = demo.accounts.filter((a) => sees(read, a.owner.id)).map((a) => ({
      ...a, canEdit: sees(write, a.owner.id), canManage: sees(write, a.owner.id), canReassign: caps.accountsReassign !== 'none',
    }))
    const accountVisible = (id: string) => visibleAccounts.some((a) => a.id === id)
    const visibleDeals = demo.deals.filter((d) => accountVisible(d.account.id)).map((d) => ({ ...d, canEdit: sees(write, accountOwner(d.account.id)) }))
    const visibleLeads = demo.leads.filter((l) => sees(read, l.owner.id)).map((l) => ({ ...l, canEdit: sees(write, l.owner.id), canReassign: caps.accountsReassign !== 'none' }))
    const visibleActivities = demo.activities
      .filter((a) => sees(read, a.assignedTo.id))
      .map((a) => ({ ...a, canEdit: sees(write, a.assignedTo.id), canComplete: sees(write, a.assignedTo.id) }))
    const visibleEmployees = people.filter((e) =>
      caps.employeesRead === 'all' || e.id === demo.me.employeeId || (caps.employeesRead === 'tree' && reportsOf(demo.me.employeeId).includes(e.id)))

    let m: RegExpExecArray | null

    // CRM
    if (path === '/accounts') {
      const kind = q.get('kind')
      const rows = visibleAccounts.filter((a) =>
        has([a.name, a.email, a.owner.name], q.get('q')) && (flag(q, 'archived') ? a.archivedAt : !a.archivedAt) &&
        (!kind || (kind === 'customer' ? a.isCustomer : a.isSupplier)) && (!q.get('owner') || a.owner.id === q.get('owner')))
      return ok({ accounts: page(rows, q), total: rows.length })
    }
    if (path === '/accounts/owners') {
      const supplier = q.get('kind') === 'supplier'
      const names = new Set(demo.accounts.filter((a) => (supplier ? true : a.owner.id !== demo.users.find((u) => u.roles.includes('operations'))?.id)).map((a) => a.owner.id))
      return ok({ owners: demo.users.filter((u) => names.has(u.id)).map((u) => ({ id: u.id, name: u.name, email: u.email })) })
    }
    if ((m = /^\/accounts\/([0-9a-f-]{36})$/.exec(path))) {
      const a = visibleAccounts.find((x) => x.id === m![1])
      return a ? ok({ account: a }) : missing
    }
    if (path === '/contacts') {
      const rows = demo.contacts.filter((c) => accountVisible(c.account.id) && has([c.fullName, c.email, c.account.name], q.get('q')) && (!q.get('account') || c.account.id === q.get('account')))
        .filter((c) => (flag(q, 'archived') ? c.archivedAt : !c.archivedAt))
        .map((c) => ({ ...c, canEdit: sees(write, accountOwner(c.account.id)) }))
      return ok({ contacts: page(rows, q, 200), total: rows.length })
    }
    if (path === '/territory/snapshot') {
      if (!canSeeTerritory(caps)) return denied
      return ok(DEMO_TERRITORY_SNAPSHOTS)
    }
    if (path === '/territory/access') {
      if (caps.accountsRead === 'none') return denied
      return ok({ territories: demoTerritoryAccess(canSeeTerritory(caps)) })
    }
    if (path === '/territory/follow-ups') {
      if (caps.accountsRead === 'none') return denied
      const id = q.get('territory') ?? ''
      if (!demoTerritoryAccess(canSeeTerritory(caps)).some((t) => t.id === id)) return fail(403, 'You do not have access to this territory.')
      const first = visibleDeals.find((d) => !d.archivedAt)
      return ok(demoFollowUps(id, today, first ? { id: first.id, name: first.name } : null))
    }
    if (path === '/territory/profile') {
      if (caps.accountsRead === 'none') return denied
      const id = q.get('territory') ?? ''
      if (!demoTerritoryAccess(canSeeTerritory(caps)).some((t) => t.id === id)) return fail(403, 'You do not have access to this territory.')
      const period = ['Q1', 'Q2', 'Q3', 'Q4', 'FY'].includes(q.get('period') ?? '') ? q.get('period')! : 'FY'
      return ok(demoTerritoryProfile(id, Number(q.get('year')) || new Date().getFullYear(), period, canSeeTerritory(caps), demo.accounts))
    }
    if (path === '/territory/overview') {
      if (caps.accountsRead === 'none') return denied
      const want = q.get('territory')
      if (want && !demoTerritoryAccess(canSeeTerritory(caps)).some((t) => t.id === want)) return fail(403, 'You do not have access to this territory.')
      const period = ['Q1', 'Q2', 'Q3', 'Q4', 'FY'].includes(q.get('period') ?? '') ? q.get('period')! : 'FY'
      return ok(demoTerritoryOverview(Number(q.get('year')) || new Date().getFullYear(), period, canSeeTerritory(caps)))
    }
    if (path === '/regions') {
      if (caps.accountsRead === 'none') return denied
      return ok(demoRegions())
    }
    if (path === '/pursuits') {
      if (caps.accountsRead === 'none') return denied
      const { filters } = filtersFromQuery(url.search.slice(1))
      const data = buildDemoPursuits(demo, visibleDeals, TIME_ZONE)
      const limit = Math.min(Math.max(Number(q.get('limit') ?? 200) || 200, 1), 500)
      const offset = Math.max(Number(q.get('offset') ?? 0) || 0, 0)
      return ok(queryPursuits(data.items, filters, DEMO_RULES, demo.stages.filter((s) => !s.archivedAt), limit, offset))
    }
    if (path === '/pursuits/feed') {
      if (caps.accountsRead === 'none') return denied
      // The demo has no logged activity of its own: a customer's feed is its pursuits' thread.
      const account = q.get('account')
      const items = visibleDeals
        .filter((d) => d.account.id === account && !d.archivedAt)
        .flatMap((d) => (demoThread(demo, visibleDeals, d.id) ?? []).map((e) => demoFeedItem(e, { id: d.id, name: d.name })))
      return ok({ feed: items.sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 50) })
    }
    if ((m = /^\/pursuits\/([0-9a-f-]{36})\/feed$/.exec(path))) {
      if (caps.accountsRead === 'none') return denied
      const thread = demoThread(demo, visibleDeals, m[1]!)
      return thread ? ok({ feed: thread.map((e) => demoFeedItem(e, null)) }) : missing
    }
    if ((m = /^\/pursuits\/([0-9a-f-]{36})(\/thread)?$/.exec(path))) {
      if (caps.accountsRead === 'none') return denied
      if (m[2]) {
        const thread = demoThread(demo, visibleDeals, m[1]!)
        return thread ? ok({ thread }) : missing
      }
      const detail = demoPursuitDetail(demo, buildDemoPursuits(demo, visibleDeals, TIME_ZONE), visibleDeals, m[1]!, caps.salesRead)
      return detail ? ok(detail) : missing
    }
    if (path === '/stages') {
      if (caps.accountsRead === 'none') return denied
      return ok({ stages: demo.stages.filter((s) => (flag(q, 'archived') ? s.archivedAt : !s.archivedAt)).map((s) => ({ ...s, openDeals: visibleDeals.filter((d) => d.stage.id === s.id && !d.archivedAt).length })) })
    }
    if (path === '/deals/summary') {
      if (caps.accountsRead === 'none') return denied
      const live = visibleDeals.filter((d) => !d.archivedAt)
      const tot = (rows: typeof live) => ({ deals: rows.length, totalMinor: Number(sum(rows.map((d) => d.amountMinor ?? 0))), withAmount: rows.filter((d) => d.amountMinor !== null).length })
      return ok({
        stages: demo.stages.map((s) => ({ stageId: s.id, ...tot(live.filter((d) => d.stage.id === s.id)) })),
        won: { ...tot(live.filter((d) => d.stage.kind === 'won')), since: addDays(today, -90) },
      })
    }
    if (path === '/deals') {
      if (caps.accountsRead === 'none') return denied
      const rows = visibleDeals.filter((d) => !d.archivedAt && (!q.get('account') || d.account.id === q.get('account')) && (!q.get('stage') || d.stage.id === q.get('stage')))
      const totals: Record<string, { deals: number; totalMinor: number; withAmount: number }> = {}
      for (const d of rows) {
        const t = (totals[d.stage.kind] ??= { deals: 0, totalMinor: 0, withAmount: 0 })
        t.deals += 1
        t.totalMinor += d.amountMinor ?? 0
        t.withAmount += d.amountMinor === null ? 0 : 1
      }
      return ok({ deals: page(rows, q), total: rows.length, totals })
    }
    if ((m = /^\/deals\/([0-9a-f-]{36})$/.exec(path))) {
      const d = visibleDeals.find((x) => x.id === m![1])
      return d ? ok({ deal: d }) : missing
    }
    if (path === '/leads') {
      if (caps.accountsRead === 'none') return denied
      const rows = visibleLeads.filter((l) => has([l.fullName, l.companyName, l.email], q.get('q')) && (!q.get('status') || l.status === q.get('status')) && (flag(q, 'archived') ? l.archivedAt : !l.archivedAt))
      return ok({ leads: page(rows, q), total: rows.length })
    }
    if ((m = /^\/leads\/([0-9a-f-]{36})$/.exec(path))) {
      const l = visibleLeads.find((x) => x.id === m![1])
      return l ? ok({ lead: l }) : missing
    }
    if (path === '/activities') {
      const rows = visibleActivities.filter((a) =>
        (!q.get('lead') || a.lead?.id === q.get('lead')) && (!q.get('account') || a.account?.id === q.get('account')) && (!q.get('deal') || a.deal?.id === q.get('deal')) &&
        (!flag(q, 'mine') || a.assignedTo.id === meUser) && (!flag(q, 'open') || !a.doneAt))
      return ok({ activities: rows, total: rows.length })
    }
    if (path === '/import/accounts/template') {
      if (caps.importScope === 'none') return denied
      const columns = ['account_name', 'is_customer', 'is_supplier', 'phone', 'email', 'contact_name', 'contact_email']
      return ok({ columns, maxRows: 500, template: `${columns.join(',')}\r\n` })
    }
    if (path === '/search') {
      const term = (q.get('q') ?? '').trim()
      if (term.length < 2) return ok({ hits: [] })
      const hits = [
        ...visibleAccounts.filter((a) => has([a.name, a.email], term)).map((a) => ({ kind: 'account', id: a.id, title: a.name, subtitle: a.owner.name, isSample: true })),
        ...demo.contacts.filter((c) => accountVisible(c.account.id) && has([c.fullName, c.email], term)).map((c) => ({ kind: 'contact', id: c.id, title: c.fullName, subtitle: c.account.name, accountId: c.account.id, isSample: true })),
        ...visibleLeads.filter((l) => has([l.fullName, l.companyName], term)).map((l) => ({ kind: 'lead', id: l.id, title: l.fullName, subtitle: l.companyName ?? '', isSample: true })),
        ...visibleDeals.filter((d) => has([d.name, d.account.name], term)).map((d) => ({ kind: 'deal', id: d.id, title: d.name, subtitle: d.account.name, accountId: d.account.id, isSample: true })),
        ...visibleEmployees.filter((e) => has([e.fullName, e.workEmail], term)).map((e) => ({ kind: 'employee', id: e.id, title: e.fullName, subtitle: e.jobTitle ?? '', isSample: true })),
        ...(caps.usersAdmin ? demo.users.filter((u) => has([u.name, u.email], term)).map((u) => ({ kind: 'user', id: u.id, title: u.name, subtitle: u.email })) : []),
      ]
      return ok({ hits: hits.slice(0, 20) })
    }

    // People
    if (path === '/employees') {
      const rows = visibleEmployees.filter((e) => has([e.fullName, e.workEmail, e.jobTitle], q.get('q')) && (!q.get('status') || e.status === q.get('status')) && (!q.get('department') || e.department?.id === q.get('department')))
      return ok({ employees: page(rows, q, 100), total: rows.length })
    }
    if ((m = /^\/employees\/([0-9a-f-]{36})$/.exec(path))) {
      const e = visibleEmployees.find((x) => x.id === m![1])
      return e ? ok({ employee: e }) : missing
    }
    if (path === '/departments') return ok({ departments: demo.departments.filter((d) => (flag(q, 'archived') ? d.archivedAt : !d.archivedAt)) })
    if (path === '/admin/users') {
      if (!caps.usersAdmin) return denied
      const rows = demo.users.filter((u) => has([u.name, u.email], q.get('q')))
      return ok({ users: rows, total: rows.length })
    }
    if (path === '/admin/audit') {
      if (!caps.auditRead) return denied
      const before = Number(q.get('before') ?? Infinity)
      const rows = demo.audit.filter((e) => Number(e.id) < before && (!q.get('action') || e.action === q.get('action')) && (!q.get('targetId') || e.targetId === q.get('targetId')))
      return ok({ events: rows.slice(0, 50), next: null })
    }

    // Money
    if ((m = /^\/receivables\/accounts\/([0-9a-f-]{36})$/.exec(path))) {
      if (!caps.receivablesRead) return denied
      const id = m[1]!
      if (!accountVisible(id)) return missing
      const mine = demo.documents.filter((d) => d.accountId === id)
      const invoices = mine.filter((d) => d.kind === 'invoice' && d.status !== 'draft' && d.status !== 'awaiting_approval' && d.status !== 'approved')
      const receipts = mine.filter((d) => d.kind === 'receipt' && d.status !== 'draft')
      const live = invoices.filter((d) => d.status === 'posted')
      const overdue = live.filter((d) => outstanding(d) > 0n && docDue(d) === 'overdue')
      const rows = invoices.map((d) => {
        const left = outstanding(d)
        const settled = BigInt(d.settledMinor ?? '0')
        const status = d.status === 'voided' ? 'voided' : left === 0n ? 'paid' : settled > 0n ? 'partial' : 'open'
        return {
          id: d.id, entityId: d.entityId, isSample: d.isSample, number: d.number ?? '', entryOn: d.entryOn, dueOn: d.dueOn ?? d.entryOn, totalMinor: d.totalMinor,
          outstandingMinor: d.status === 'voided' ? '0' : String(left), status, ...(status === 'open' || status === 'partial' ? { group: docDue(d) } : {}),
        }
      }).sort((a, b) => b.entryOn.localeCompare(a.entryOn))
      const slip = receipts.map((d) => ({
        id: d.id, entityId: d.entityId, isSample: d.isSample, number: d.number ?? '', entryOn: d.entryOn, totalMinor: d.totalMinor, appliesToId: d.appliesTo,
        appliesToNumber: demo.documents.find((x) => x.id === d.appliesTo)?.number ?? null, status: d.status === 'voided' ? 'voided' : 'received',
      })).sort((a, b) => b.entryOn.localeCompare(a.entryOn))
      const invoiced = sum(live.map((d) => d.totalMinor))
      const received = sum(receipts.filter((d) => d.status === 'posted').map((d) => d.totalMinor))
      return ok({
        asOf: today,
        invoices: { items: page(rows, q), total: rows.length },
        receipts: { items: page(slip, q), total: slip.length },
        summary: {
          invoicedMinor: String(invoiced), receivedMinor: String(received), balanceMinor: String(invoiced - received),
          openCount: live.filter((d) => outstanding(d) > 0n).length, overdueMinor: String(sum(overdue.map((d) => String(outstanding(d))))), overdueCount: overdue.length,
        },
      })
    }

    // Overview
    if (path === '/overview') return ok(overview())

    // Accounting
    if (path === '/accounting/entities') return caps.accountingRead ? ok({ entities: demo.entities }) : denied
    if ((m = /^\/accounting\/entities\/([0-9a-f-]{36})\/(.+)$/.exec(path))) {
      if (!caps.accountingRead) return denied
      const entity = demo.entities.find((e) => e.id === m![1])
      if (!entity) return missing
      return accounting(entity.id, m[2]!, q)
    }

    // Operations
    if (path === '/operations/items') {
      if (!caps.itemsRead) return denied
      const rows = demo.items.filter((i) => has([i.name, i.sku], q.get('q')) && (!q.get('kind') || i.kind === q.get('kind')) && (flag(q, 'archived') ? i.archivedAt : !i.archivedAt))
        .map((i) => ({ ...i, canEdit: caps.itemsWrite }))
      return ok({ items: page(rows, q), total: rows.length })
    }
    if (path === '/operations/stock' || (m = /^\/operations\/stock\/items\/([0-9a-f-]{36})\/movements$/.exec(path))) {
      if (!caps.itemsRead) return denied
      const rowOf = (i: Item) => {
        const onHand = demo.stockMovements.filter((x) => x.itemId === i.id).reduce((sum, x) => sum + BigInt(x.qtyDeltaMilli), 0n)
        return {
          itemId: i.id, sku: i.sku, name: i.name, uom: i.uom, onHandMilli: String(onHand), reorderLevelMilli: i.reorderLevelMilli,
          belowReorder: i.reorderLevelMilli !== null && onHand < BigInt(i.reorderLevelMilli), archived: Boolean(i.archivedAt),
        }
      }
      const tracked = demo.items.filter((i) => i.tracksStock).map(rowOf).filter((r) => !r.archived || r.onHandMilli !== '0')
      if (m) {
        const one = tracked.find((r) => r.itemId === m![1])
        if (!one) return missing
        const moves = demo.stockMovements.filter((x) => x.itemId === one.itemId).sort((a, b) => b.occurredOn.localeCompare(a.occurredOn))
        return ok({ item: one, movements: page(moves, q, 20), total: moves.length })
      }
      const below = q.get('belowReorder')
      const list = tracked.filter((r) => has([r.name, r.sku], q.get('q')) && (q.get('includeZero') === 'yes' || below === 'yes' || r.onHandMilli !== '0') && (!below || (below === 'yes') === r.belowReorder))
      return ok({ stock: page(list, q), total: list.length })
    }
    if (path === '/operations/quotes' || (m = /^\/operations\/quotes\/([0-9a-f-]{36})$/.exec(path))) {
      if (!caps.salesRead || caps.accountsRead === 'none') return denied
      const rows = demo.quotes.filter((x) => accountVisible(x.account.id)).map((x) => ({ ...x, canEdit: caps.salesWrite && x.status === 'draft' }))
      if (m) {
        const one = rows.find((x) => x.id === m![1])
        return one ? ok({ quote: one }) : missing
      }
      const status = q.get('status')
      const ordered = q.get('ordered')
      const list = rows.filter((x) => has([x.account.name, x.memo, x.number], q.get('q')) && (!ordered || (ordered === 'yes') === Boolean(x.orderId)) &&
        (!status || (status === 'expired' ? x.expired : x.status === status && !(status === 'sent' && x.expired))))
        .map(({ lines: _lines, ...row }) => row)
      return ok({ quotes: page(list, q), total: list.length })
    }

    if (path === '/operations/sales-orders' || (m = /^\/operations\/sales-orders\/([0-9a-f-]{36})$/.exec(path))) {
      if (!caps.salesRead || caps.accountsRead === 'none') return denied
      const rows = demo.orders.filter((x) => accountVisible(x.account.id)).map((x) => ({
        ...x, canEdit: caps.salesWrite && x.status === 'draft', canInvoice: caps.journalPost && x.status === 'confirmed' && !x.invoice,
      }))
      if (m) {
        const one = rows.find((x) => x.id === m![1])
        return one ? ok({ order: one }) : missing
      }
      const status = q.get('status')
      const invoiced = q.get('invoiced')
      const list = rows.filter((x) => has([x.account.name, x.memo, x.number], q.get('q')) && (!status || x.status === status) &&
        (!invoiced || (invoiced === 'yes') === Boolean(x.invoice)))
        .map(({ lines: _lines, ...row }) => row)
      return ok({ orders: page(list, q), total: list.length })
    }

    if ((m = /^\/operations\/purchase-orders\/([0-9a-f-]{36})\/receipts$/.exec(path)) || (m = /^\/operations\/receipts\/([0-9a-f-]{36})$/.exec(path))) {
      if (!caps.purchasingRead) return denied
      const billable = (r: (typeof demo.receipts)[number]) => ({ ...r, canBill: caps.journalPost && !r.bill })
      if (path.includes('/purchase-orders/')) {
        if (!demo.purchaseOrders.some((p) => p.id === m![1])) return missing
        return ok({ receipts: demo.receipts.filter((r) => r.po.id === m![1]).map(billable) })
      }
      const one = demo.receipts.find((r) => r.id === m![1])
      return one ? ok({ receipt: billable(one) }) : missing
    }

    if (path === '/operations/projects' || (m = /^\/operations\/projects\/documents\/([0-9a-f-]{36})$/.exec(path)) || (m = /^\/operations\/projects\/([0-9a-f-]{36})(\/summary)?$/.exec(path))) {
      if (!caps.projectsRead) return denied
      if (path.startsWith('/operations/projects/documents/')) {
        const tag = demo.projectTags.find((t) => t.documentId === m![1])
        const project = tag && demo.projects.find((p) => p.id === tag.projectId)
        return ok({ tag: tag && project ? { documentId: tag.documentId, project: { id: project.id, code: project.code, name: project.name, status: project.status } } : null })
      }
      const rows = demo.projects.map((p) => ({ ...p, canEdit: caps.projectsWrite }))
      if (m) {
        const one = rows.find((p) => p.id === m![1])
        if (!one) return missing
        if (!m[2]) return ok({ project: one })
        // Actuals exist only for people who can read Accounting. For anyone else the key is absent, never zero.
        if (!caps.accountingRead) return ok({ project: one })
        const tags = demo.projectTags.filter((t) => t.projectId === one.id)
        let actual = 0n
        let pending = 0n
        let scheduled = 0n
        let sample = one.isSample
        const counts = { actual: 0, pending: 0, scheduled: 0, voided: 0, total: tags.length }
        const documents = tags.map((t) => {
          const d = demo.documents.find((x) => x.id === t.documentId)!
          const live = d.status === 'posted' && d.entryOn <= today
          if (demo.entities.find((e) => e.id === d.entityId)?.isSample) sample = true
          if (live) {
            actual += BigInt(d.netMinor)
            counts.actual++
          } else if (d.status === 'voided') {
            counts.voided++
          } else if (d.status === 'posted') {
            scheduled += BigInt(d.netMinor)
            counts.scheduled++
          } else {
            pending += BigInt(d.netMinor)
            counts.pending++
          }
          return { documentId: d.id, entityId: d.entityId, kind: d.kind, status: d.status, number: d.number, entryOn: d.entryOn, netMinor: d.netMinor, live, taggedAt: t.taggedAt }
        })
        return ok({
          project: one,
          actuals: {
            asOf: today, budgetMinor: one.budgetMinor, actualMinor: String(actual), ...(one.budgetMinor === null ? {} : { varianceMinor: String(BigInt(one.budgetMinor) - actual) }),
            pending: { count: counts.pending, netMinor: String(pending) }, scheduled: { count: counts.scheduled, netMinor: String(scheduled) }, counts, isSample: sample,
            documents: page(documents, q, 20), totalDocuments: documents.length, truncated: false,
          },
        })
      }
      const status = q.get('status')
      const list = rows.filter((p) => has([p.code, p.name], q.get('q')) && (!status || p.status === status) && (flag(q, 'archived') ? p.archivedAt : !p.archivedAt))
      return ok({ projects: page(list, q), total: list.length })
    }

    if (path === '/operations/purchase-orders' || (m = /^\/operations\/purchase-orders\/([0-9a-f-]{36})$/.exec(path))) {
      if (!caps.purchasingRead) return denied
      const me = demo.me.userId
      const rows = demo.purchaseOrders.map((x) => ({
        ...x, canEdit: caps.purchasingWrite, canDecide: caps.purchasingApprove && x.status === 'submitted' && x.createdBy !== me && x.submittedBy !== me,
      }))
      if (m) {
        const one = rows.find((x) => x.id === m![1])
        return one ? ok({ purchaseOrder: one }) : missing
      }
      const status = q.get('status')
      if (q.get('decidable') && !caps.purchasingApprove) return denied
      const list = rows.filter((x) => has([x.supplier.name, x.memo, x.number], q.get('q')) && (!status || x.status === status) && (!q.get('receiving') || (x.status === 'approved' && x.receiving === q.get('receiving'))) && (!q.get('decidable') || x.canDecide))
        .map(({ lines: _lines, ...row }) => row)
      return ok({ purchaseOrders: page(list, q), total: list.length })
    }

    return fail(404, NOT_IN_DEMO)

    function overview() {
      const o: Record<string, unknown> = { generatedAt: now.toISOString() }
      const counts: Record<string, unknown> = {}
      const openAccounts = visibleAccounts.filter((a) => !a.archivedAt)
      if (caps.accountsRead !== 'none') {
        counts.accounts = { open: openAccounts.length, customers: openAccounts.filter((a) => a.isCustomer).length, suppliers: openAccounts.filter((a) => a.isSupplier).length, archived: visibleAccounts.length - openAccounts.length }
        counts.contacts = { open: demo.contacts.filter((c) => openAccounts.some((a) => a.id === c.account.id)).length }
        counts.leads = { open: visibleLeads.filter((l) => l.status === 'new' || l.status === 'working').length }
      }
      counts.employees = { active: visibleEmployees.filter((e) => e.status === 'active').length, inactive: visibleEmployees.filter((e) => e.status === 'inactive').length, scope: caps.employeesRead }
      if (caps.usersAdmin) counts.users = { active: demo.users.filter((u) => u.isActive).length, off: demo.users.filter((u) => !u.isActive).length }
      o.counts = counts

      const actions: unknown[] = []
      const dueMoney = (docs: DemoDoc[], nameOf: (d: DemoDoc) => string) => {
        const groups = Object.fromEntries(DUE_GROUPS.map((g) => [g.id, 0])) as Record<DueGroup, number>
        const amounts = Object.fromEntries(DUE_GROUPS.map((g) => [g.id, 0n])) as Record<DueGroup, bigint>
        for (const d of docs) {
          groups[docDue(d)] += 1
          amounts[docDue(d)] += outstanding(d)
        }
        return {
          counts: groups, amountMinor: Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, String(v)])), total: docs.length, totalMinor: String(sum(docs.map((d) => String(outstanding(d))))),
          items: [...docs].sort((a, b) => (a.dueOn ?? '').localeCompare(b.dueOn ?? '')).slice(0, 8).map((d) => ({
            id: d.id, entityId: d.entityId, isSample: d.isSample, number: d.number ?? '', dueOn: d.dueOn ?? d.entryOn, group: docDue(d), outstandingMinor: String(outstanding(d)),
            account: { id: d.accountId, name: nameOf(d) },
          })),
        }
      }
      if (caps.accountsRead !== 'none') {
        const open = visibleActivities.filter((a) => !a.doneAt && a.dueOn && (a.lead || a.account))
        const groups = Object.fromEntries(DUE_GROUPS.map((g) => [g.id, 0])) as Record<DueGroup, number>
        for (const a of open) groups[dueGroup(a.dueOn!, now, TIME_ZONE)] += 1
        o.followUps = {
          counts: groups, total: open.length,
          items: [...open].sort((a, b) => a.dueOn!.localeCompare(b.dueOn!)).slice(0, 8).map((a) => ({
            id: a.id, subject: a.subject, dueOn: a.dueOn!, group: dueGroup(a.dueOn!, now, TIME_ZONE),
            on: a.lead ? { kind: 'lead', id: a.lead.id, name: a.lead.name } : { kind: 'account', id: a.account!.id, name: a.account!.name },
          })),
        }
        const late = open.filter((a) => dueGroup(a.dueOn!, now, TIME_ZONE) === 'overdue')
        if (late.length) {
          actions.push({
            id: 'overdue-follow-ups', urgent: true, title: `${late.length} follow-ups are overdue`, detail: 'Call, email or close them out.', count: late.length,
            items: late.slice(0, 3).map((a) => ({ kind: a.account ? 'account' : 'lead', id: (a.account ?? a.lead)!.id, label: (a.account ?? a.lead)!.name })),
          })
        }
        const stages = demo.stages.filter((s) => s.kind === 'open')
        const live = visibleDeals.filter((d) => !d.archivedAt)
        o.pipeline = stages.map((s) => {
          const rows = live.filter((d) => d.stage.id === s.id)
          return { stageId: s.id, name: s.name, deals: rows.length, totalMinor: Number(sum(rows.map((d) => d.amountMinor ?? 0))), withAmount: rows.filter((d) => d.amountMinor !== null).length }
        })
        const won = live.filter((d) => d.stage.kind === 'won')
        o.won = { deals: won.length, totalMinor: Number(sum(won.map((d) => d.amountMinor ?? 0))), withAmount: won.filter((d) => d.amountMinor !== null).length, since: addDays(today, -90) }
        const byOwner = new Map<string, { ownerId: string; ownerName: string; ownerActive: boolean; count: number }>()
        for (const a of openAccounts) {
          const row = byOwner.get(a.owner.id) ?? { ownerId: a.owner.id, ownerName: a.owner.name, ownerActive: a.owner.isActive, count: 0 }
          row.count += 1
          byOwner.set(a.owner.id, row)
        }
        o.accountsByOwner = [...byOwner.values()].sort((a, b) => b.count - a.count)
      }
      if (caps.receivablesRead && caps.accountsRead !== 'none') {
        const docs = liveOpen('invoice').filter((d) => accountVisible(d.accountId))
        o.collections = dueMoney(docs, (d) => demo.accounts.find((a) => a.id === d.accountId)?.name ?? '')
        const late = docs.filter((d) => docDue(d) === 'overdue')
        if (late.length) {
          actions.push({
            id: 'overdue-collections', urgent: true, title: `${late.length} invoices are overdue`, detail: `${late.length} unpaid invoices are past their due date.`, count: late.length,
            items: late.slice(0, 3).map((d) => ({ kind: 'account', id: d.accountId, label: d.accountName ?? '' })),
          })
        }
      }
      if (caps.accountingRead) {
        const docs = liveOpen('bill')
        o.bills = dueMoney(docs, (d) => (accountVisible(d.accountId) ? (d.accountName ?? '') : 'Account not shown'))
        const late = docs.filter((d) => docDue(d) === 'overdue')
        if (late.length) {
          actions.push({
            id: 'overdue-bills', urgent: false, title: `${late.length} bills are overdue`, detail: 'Supplier bills past their due date.', count: late.length,
            items: late.slice(0, 3).filter((d) => accountVisible(d.accountId)).map((d) => ({ kind: 'account', id: d.accountId, label: d.accountName ?? '' })),
          })
        }
      }
      o.actions = actions
      return o
    }

    function accounting(entityId: string, rest: string, qq: URLSearchParams): Answer {
      let r: RegExpExecArray | null
      const chart = demo.charts[entityId]!
      const entityJournals = demo.journals.filter((j) => j.entityId === entityId)
      const docs = demo.documents.filter((d) => d.entityId === entityId)
      if (rest === 'setup') {
        const periods = demo.periods[entityId]!
        const last = periods[periods.length - 1]!
        const start = addDays(last.endsOn, 1)
        const [y, mo] = start.split('-').map(Number) as [number, number]
        return ok({
          accounts: chart.map((a) => ({ id: a.id, code: a.code, name: a.name })), periods,
          nextPeriod: { startsOn: start, endsOn: new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) },
        })
      }
      if (rest === 'chart') return ok({ rows: chart })
      if (rest === 'tax-rates') return ok({ rows: demo.taxRates[entityId] })
      if (rest === 'posting-mappings') return ok({ rows: demo.mappings[entityId] })
      if ((r = /^journals\/([0-9a-f-]{36})$/.exec(rest))) {
        const j = entityJournals.find((x) => x.id === r![1])
        return j ? ok({ journal: { id: j.id, memo: j.memo, entryOn: j.entryOn, lines: j.lines } }) : missing
      }
      if (rest === 'documents') {
        const list = docs.filter((d) => (!qq.get('kind') || d.kind === qq.get('kind')) && (!qq.get('status') || d.status === qq.get('status')) && (!qq.get('account') || d.accountId === qq.get('account')) &&
          (!flag(qq, 'open') || ((d.kind === 'invoice' || d.kind === 'bill') && d.status === 'posted' && outstanding(d) > 0n)))
          .sort((a, b) => b.entryOn.localeCompare(a.entryOn) || (b.number ?? '').localeCompare(a.number ?? ''))
        return ok({ documents: page(list, qq).map(({ payload: _p, entityId: _e, ...row }) => row), total: list.length })
      }
      if ((r = /^documents\/([0-9a-f-]{36})$/.exec(rest))) {
        const d = docs.find((x) => x.id === r![1])
        if (!d) return missing
        const { entityId: _e, ...doc } = d
        return ok({ document: doc })
      }
      if ((r = /^reports\/([a-z-]+)$/.exec(rest))) return report(r[1]!, qq, entityJournals, chart, docs)
      return fail(404, NOT_IN_DEMO)
    }

    function report(kind: string, qq: URLSearchParams, js: typeof demo.journals, chart: (typeof demo.charts)[string], docs: DemoDoc[]): Answer {
      const through = qq.get('through') ?? today
      if (kind === 'receivables-aging' || kind === 'payables-aging') {
        const want = kind === 'receivables-aging' ? 'invoice' : 'bill'
        const settle = kind === 'receivables-aging' ? 'receipt' : 'payment'
        const BUCKETS = ['current', 'days1to30', 'days31to60', 'days61to90', 'over90'] as const
        type B = (typeof BUCKETS)[number]
        const rows = docs.filter((d) => (d.kind === want) && (d.status === 'posted' || d.status === 'voided') && d.entryOn <= through && !(d.status === 'voided' && d.voidedAt !== null && d.voidedAt.slice(0, 10) <= through)).map((d) => {
          const paid = sum(docs.filter((s) => s.kind === settle && s.status === 'posted' && s.appliesTo === d.id && s.entryOn <= through).map((s) => s.totalMinor))
          const left = BigInt(d.totalMinor) - paid
          const days = Math.round((Date.parse(through) - Date.parse(d.dueOn!)) / 86_400_000)
          const bucket: B = days <= 0 ? 'current' : days <= 30 ? 'days1to30' : days <= 60 ? 'days31to60' : days <= 90 ? 'days61to90' : 'over90'
          return { id: d.id, kind: d.kind, number: d.number, accountId: d.accountId, accountName: d.accountName, entryOn: d.entryOn, dueOn: d.dueOn!, totalMinor: d.totalMinor, outstandingMinor: String(left), bucket }
        }).filter((r) => BigInt(r.outstandingMinor) > 0n)
        if (rows.length === 0) return ok({ state: 'empty', asOf: through, rows: [], documentCount: 0, byAccount: [], totals: null, grandTotalMinor: null })
        const empty = () => Object.fromEntries(BUCKETS.map((b) => [b, 0n])) as Record<B, bigint>
        const total = empty()
        const groups = new Map<string, { accountId: string; accountName: string | null; documentCount: number; totals: Record<B, bigint> }>()
        for (const r of rows) {
          const g = groups.get(r.accountId) ?? { accountId: r.accountId, accountName: r.accountName, documentCount: 0, totals: empty() }
          g.documentCount += 1
          g.totals[r.bucket] += BigInt(r.outstandingMinor)
          total[r.bucket] += BigInt(r.outstandingMinor)
          groups.set(r.accountId, g)
        }
        const text = (t: Record<B, bigint>) => Object.fromEntries(BUCKETS.map((b) => [b, String(t[b])]))
        return ok({
          state: 'ready', asOf: through, rows, documentCount: rows.length,
          byAccount: [...groups.values()].map((g) => ({ ...g, totals: text(g.totals), totalMinor: String(BUCKETS.reduce((s, b) => s + g.totals[b], 0n)) })),
          totals: text(total), grandTotalMinor: String(BUCKETS.reduce((s, b) => s + total[b], 0n)),
        })
      }
      const from = qq.get('from')
      const lines = js
        .filter((j) => j.entryOn <= through && (!from || j.entryOn >= from))
        .flatMap((j) => j.lines.map((l, i) => ({ j, l, i })))
      const sums = chart.map((a) => {
        const mine = lines.filter((x) => x.l.accountId === a.id)
        return { accountId: a.id, code: a.code, name: a.name, classification: a.classification, debitMinor: String(sum(mine.map((x) => x.l.debitMinor))), creditMinor: String(sum(mine.map((x) => x.l.creditMinor))), lineCount: mine.length }
      }).filter((r) => r.lineCount > 0)
      const empty = { state: 'empty', lineCount: 0, totals: null, rows: [] }
      const net = (r: (typeof sums)[number]) => BigInt(r.debitMinor) - BigInt(r.creditMinor)
      if (kind === 'trial-balance') {
        if (!sums.length) return ok(empty)
        return ok({ state: 'ready', lineCount: lines.length, totals: { debitMinor: String(sum(sums.map((r) => r.debitMinor))), creditMinor: String(sum(sums.map((r) => r.creditMinor))) }, rows: sums })
      }
      if (kind === 'general-ledger') {
        if (!lines.length) return ok(empty)
        const rows = lines.map(({ j, l, i }) => {
          const a = chart.find((x) => x.id === l.accountId)!
          return { accountId: a.id, code: a.code, name: a.name, classification: a.classification, debitMinor: l.debitMinor, creditMinor: l.creditMinor, lineCount: 1, id: j.id, entryOn: j.entryOn, memo: j.memo, lineNo: i + 1 }
        }).sort((a, b) => a.code.localeCompare(b.code) || a.entryOn.localeCompare(b.entryOn))
        return ok({ state: 'ready', lineCount: lines.length, totals: { debitMinor: String(sum(rows.map((r) => r.debitMinor))), creditMinor: String(sum(rows.map((r) => r.creditMinor))) }, rows })
      }
      if (kind === 'profit-and-loss') {
        const rows = sums.filter((r) => r.classification === 'income' || r.classification === 'expense')
        if (!rows.length) return ok(empty)
        const income = -sum(rows.filter((r) => r.classification === 'income').map((r) => String(net(r))))
        const expenses = sum(rows.filter((r) => r.classification === 'expense').map((r) => String(net(r))))
        return ok({ state: 'ready', lineCount: sum(rows.map((r) => r.lineCount)) > 0n ? Number(sum(rows.map((r) => r.lineCount))) : 0, totals: { income: String(income), expenses: String(expenses), netIncome: String(income - expenses) }, rows })
      }
      if (kind === 'balance-sheet') {
        const rows = sums.filter((r) => r.classification === 'asset' || r.classification === 'liability' || r.classification === 'equity')
        if (!rows.length) return ok(empty)
        const assets = sum(rows.filter((r) => r.classification === 'asset').map((r) => String(net(r))))
        const liabilities = -sum(rows.filter((r) => r.classification === 'liability').map((r) => String(net(r))))
        const posted = -sum(rows.filter((r) => r.classification === 'equity').map((r) => String(net(r))))
        const earnings = -sum(sums.filter((r) => r.classification === 'income' || r.classification === 'expense').map((r) => String(net(r))))
        return ok({ state: 'ready', lineCount: Number(sum(rows.map((r) => r.lineCount))), totals: { assets: String(assets), liabilities: String(liabilities), postedEquity: String(posted), unclosedEarnings: String(earnings), equity: String(posted + earnings) }, rows })
      }
      return fail(404, NOT_IN_DEMO)
    }
  }

  return handle
}
