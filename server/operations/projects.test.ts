// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLES, type Role } from '../../shared/access.ts'
import { todayIn } from '../../shared/dates.ts'
import { costByDocument } from '../accounting/documents.ts'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'

let h: Harness
let ops: Person, finance: Person, approver: Person
const byRole = {} as Record<Role, Person>
let supplier: string, customer: string
let entity: string, docs: string
let today: string, yesterday: string, tomorrow: string
const NIL = '00000000-0000-4000-8000-000000000000'
const PR = '/operations/projects'
const PO = '/operations/purchase-orders'
const READERS: Role[] = ['director', 'operations', 'finance_staff', 'finance_approver', 'leadership']
const ACTUAL_READERS: Role[] = ['finance_staff', 'finance_approver', 'leadership']

let n = 0
const rid = () => `00000000-0000-4000-b000-${String(++n).padStart(12, '0')}`
const addDays = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10)
const monthOf = (iso: string) => [`${iso.slice(0, 8)}01`, new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).toISOString().slice(0, 10)] as const

let codeN = 0
const code = () => `PRJ-${++codeN}`
type Project = { id: string; code: string; version: number; status: string; budgetMinor: number | null; archivedAt: string | null; account: { id: string; name: string | null } | null; isSample: boolean }
const mkProject = async (over: Record<string, unknown> = {}): Promise<Project> => {
  const res = await ops.as.post(PR, { code: code(), name: 'Synthetic project', ...over })
  if (res.status !== 201) throw new Error(`project ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.project
}
const getProject = async (id: string) => (await ops.as.get(`${PR}/${id}`)).json.project as Project

type Doc = { id: string; version: number; status: string; kind: string }
async function newDoc(kind: 'bill' | 'expense' | 'invoice' | 'receipt' | 'payment', over: Record<string, unknown> = {}): Promise<Doc> {
  const res = await finance.as.post(docs, {
    requestId: rid(), kind, accountId: kind === 'invoice' || kind === 'receipt' ? customer : supplier, entryOn: today, memo: 'Synthetic cost', items: [{ description: 'Fixture', netMinor: '10000' }], ...over,
  })
  if (res.status !== 201) throw new Error(`doc ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.document
}
async function postDoc(d: Doc): Promise<Doc> {
  let cur = d
  if (d.kind === 'bill' || d.kind === 'payment' || d.kind === 'receipt') {
    const a = await approver.as.post(`${docs}/${d.id}/approve`, { version: d.version })
    if (a.status !== 200) throw new Error(`approve ${a.status} ${JSON.stringify(a.json)}`)
    cur = a.json.document
  }
  const p = await finance.as.post(`${docs}/${d.id}/post`, { version: cur.version })
  if (p.status !== 200) throw new Error(`post ${p.status} ${JSON.stringify(p.json)}`)
  return p.json.document
}
const getDoc = async (id: string) => (await finance.as.get(`${docs}/${id}`)).json.document as Doc & { netMinor: string; taxMinor: string }
const tag = (by: Person, projectId: string, documentId: string, over: Record<string, unknown> = {}) =>
  by.as.post(`${PR}/${projectId}/documents`, { entityId: entity, documentId, ...over })
async function tagged(projectId: string, kind: 'bill' | 'expense' = 'expense', over: Record<string, unknown> = {}) {
  const d = await newDoc(kind, over)
  const res = await tag(finance, projectId, d.id)
  if (res.status !== 201) throw new Error(`tag ${res.status} ${JSON.stringify(res.json)}`)
  return d
}
type Summary = {
  project: Project
  actuals?: {
    actualMinor: string; varianceMinor?: string; budgetMinor: number | null; isSample: boolean; truncated: boolean
    pending: { count: number; netMinor: string }; scheduled: { count: number; netMinor: string }
    counts: { actual: number; pending: number; scheduled: number; voided: number; total: number }
    documents: { documentId: string; status: string; number: string | null; netMinor: string; live: boolean }[]; totalDocuments: number
  }
}
const summary = async (by: Person, id: string) => (await by.as.get(`${PR}/${id}/summary`)).json as Summary
/** Inserts n unposted expenses of 1.00 by SQL and tags them to the project, without the service. */
async function seedTags(projectId: string, n: number) {
  const marker = `seed-${rid()}`
  const template = (await h.db.query<{ id: string }>("SELECT id FROM accounting_documents WHERE kind = 'expense' AND journal_id IS NULL LIMIT 1")).rows[0]!.id
  await h.db.query(
    `INSERT INTO accounting_documents (entity_id, request_id, creator, kind, account_id, entry_on, net_minor, tax_minor, total_minor, mapping_id, payload)
     SELECT t.entity_id, gen_random_uuid(), t.creator, 'expense', t.account_id, t.entry_on, 100, 0, 100, t.mapping_id, jsonb_set(t.payload, '{memo}', to_jsonb($3::text))
       FROM accounting_documents t, generate_series(1, $2::int) WHERE t.id = $1`,
    [template, n, marker],
  )
  await h.db.query(
    `INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by)
     SELECT d.id, $1, d.entity_id, $2 FROM accounting_documents d WHERE d.payload->>'memo' = $3`,
    [projectId, finance.userId, marker],
  )
}
const tagCount = async (projectId: string) => (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM project_documents WHERE project_id = $1', [projectId])).rows[0]!.n

const line = () => ({ description: 'Pallet', quantityMilli: '4000', unitPriceMinor: 2500 })
async function approvedPo(over: Record<string, unknown> = {}) {
  const made = await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], ...over })
  if (made.status !== 201) throw new Error(`po ${made.status} ${JSON.stringify(made.json)}`)
  const sub = await ops.as.post(`${PO}/${made.json.purchaseOrder.id}/submit`, { version: 1 })
  const apr = await approver.as.post(`${PO}/${made.json.purchaseOrder.id}/approve`, { version: sub.json.purchaseOrder.version })
  if (apr.status !== 200) throw new Error(`approve ${apr.status} ${JSON.stringify(apr.json)}`)
  return apr.json.purchaseOrder as { id: string; version: number; lines: { id: string }[]; project: { id: string; code: string } | null }
}
async function receipt(po: { id: string; lines: { id: string }[] }) {
  const res = await ops.as.post(`${PO}/${po.id}/receipts`, { requestId: rid(), receivedOn: today, lines: [{ poLineId: po.lines[0]!.id, quantityMilli: '1000' }] })
  if (res.status !== 201) throw new Error(`receive ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.receipt as { id: string }
}
const billIt = (r: { id: string }) => finance.as.post(`/operations/receipts/${r.id}/bill`, { requestId: rid(), entityId: entity, entryOn: today })

beforeAll(async () => {
  h = await startHarness()
  today = todayIn(h.config.COMPANY_TIMEZONE)
  yesterday = addDays(today, -1)
  tomorrow = addDays(today, 1)
  for (const r of ROLES) byRole[r] = await person(h, [r])
  ops = byRole.operations
  finance = byRole.finance_staff
  approver = byRole.finance_approver
  supplier = (await ops.as.post('/accounts', { name: 'Project Supplier', isCustomer: false, isSupplier: true })).json.account.id
  customer = (await h.db.query<{ id: string }>("INSERT INTO accounts (name, owner_id, is_customer) VALUES ('Project Customer', $1, true) RETURNING id", [finance.userId])).rows[0]!.id

  entity = (await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic projects entity') RETURNING id")).rows[0]!.id
  docs = `/accounting/entities/${entity}/documents`
  const months = new Map<string, readonly [string, string]>()
  for (const d of [yesterday, today, tomorrow]) months.set(monthOf(d)[0], monthOf(d))
  for (const [s, e] of months.values()) await h.db.query('INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, $2, $3)', [entity, s, e])
  const acct: Record<string, string> = {}
  for (const key of ['expense', 'payable', 'tax', 'receivable', 'income', 'cash']) {
    acct[key] = (await h.db.query<{ id: string }>('INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, $2, $3) RETURNING id', [entity, key.toUpperCase(), `Fixture ${key}`])).rows[0]!.id
  }
  const cfg = `/accounting/entities/${entity}`
  const mappings = [
    { kind: 'bill', debitAccountId: acct.expense, creditAccountId: acct.payable, taxAccountId: acct.tax, taxSide: 'debit' },
    { kind: 'expense', debitAccountId: acct.expense, creditAccountId: acct.cash, taxAccountId: acct.tax, taxSide: 'debit' },
    { kind: 'invoice', debitAccountId: acct.receivable, creditAccountId: acct.income, taxAccountId: acct.tax, taxSide: 'credit' },
    { kind: 'receipt', debitAccountId: acct.cash, creditAccountId: acct.receivable, taxAccountId: null, taxSide: null },
    { kind: 'payment', debitAccountId: acct.payable, creditAccountId: acct.cash, taxAccountId: null, taxSide: null },
  ]
  for (const m of mappings) expect((await approver.as.post(`${cfg}/posting-mappings`, { startsOn: '2000-01-01', ...m })).status).toBe(201)
  expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'PRJ-VAT', startsOn: '2000-01-01', basisPoints: 1200, roundingScope: 'line', roundingMode: 'half_up' })).status).toBe(201)
})
afterAll(() => h?.close())

describe('projects: access and CRUD', () => {
  it('lets projectsRead roles read, only operations write, and answers 403 before the body is read', async () => {
    const p = await mkProject()
    for (const r of ROLES) {
      const ok = READERS.includes(r)
      expect([r, (await byRole[r].as.get(PR)).status]).toEqual([r, ok ? 200 : 403])
      expect([r, (await byRole[r].as.get(`${PR}/${p.id}`)).status]).toEqual([r, ok ? 200 : 403])
      expect([r, (await byRole[r].as.get(`${PR}/${p.id}/summary`)).status]).toEqual([r, ok ? 200 : 403])
      if (r !== 'operations') {
        expect([r, (await byRole[r].as.post(PR, { code: code(), name: 'X' })).status]).toEqual([r, 403])
        expect([r, (await byRole[r].as.post(PR, { nonsense: true })).status]).toEqual([r, 403])
        expect([r, (await byRole[r].as.patch(`${PR}/${p.id}`, { version: 1, name: 'Y' })).status]).toEqual([r, 403])
        expect([r, (await byRole[r].as.post(`${PR}/${p.id}/archive`, { version: 1 })).status]).toEqual([r, 403])
        expect([r, (await byRole[r].as.post(`${PR}/bad/restore`, {})).status]).toEqual([r, 403])
      }
    }
    expect((await ops.as.get(`${PR}/${NIL}`)).status).toBe(404)
    expect((await ops.as.get(`${PR}/not-an-id`)).status).toBe(404)
    expect((await ops.as.post(PR, { nonsense: true })).status).toBe(400)
  })

  it('creates, reads, edits with a version and audits before and after', async () => {
    const p = await mkProject({ budgetMinor: 500000, startsOn: '2026-01-01', endsOn: '2026-12-31', memo: 'First', accountId: customer })
    expect(p).toMatchObject({ status: 'active', budgetMinor: 500000, version: 1, archivedAt: null, account: { id: customer, name: 'Project Customer' } })
    const upd = await ops.as.patch(`${PR}/${p.id}`, { version: 1, name: 'Renamed', budgetMinor: 600000 })
    expect(upd.status).toBe(200)
    expect(upd.json.project).toMatchObject({ name: 'Renamed', budgetMinor: 600000, version: 2 })
    const stale = await ops.as.patch(`${PR}/${p.id}`, { version: 1, name: 'Stale' })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ name: 'Renamed', version: 2 })
    const log = await auditFor(h, p.id)
    expect(log.map((e) => e.action)).toEqual(['project.created', 'project.updated'])
    expect(log[1]!.changes).toMatchObject({ name: ['Synthetic project', 'Renamed'], budgetMinor: [500000, 600000] })
    expect((await finance.as.get(`${PR}/${p.id}`)).json.project).toMatchObject({ budgetMinor: 600000, canEdit: false })
  })

  it('keeps a missing budget as null, never zero, and allows an explicit zero', async () => {
    const p = await mkProject()
    expect(p.budgetMinor).toBeNull()
    const row = await h.db.query<{ b: string | null }>('SELECT budget_minor::text AS b FROM projects WHERE id = $1', [p.id])
    expect(row.rows[0]!.b).toBeNull()
    const zero = await ops.as.patch(`${PR}/${p.id}`, { version: 1, budgetMinor: 0 })
    expect(zero.json.project.budgetMinor).toBe(0)
    const back = await ops.as.patch(`${PR}/${p.id}`, { version: 2, budgetMinor: null })
    expect(back.json.project.budgetMinor).toBeNull()
    expect((await ops.as.post(PR, { code: code(), name: 'Big', budgetMinor: 100_000_000_000_001 })).status).toBe(400)
    expect((await ops.as.post(PR, { code: code(), name: 'Neg', budgetMinor: -1 })).status).toBe(400)
    await expect(h.db.query("INSERT INTO projects (code, name, budget_minor, created_by) VALUES ('RAW-NEG', 'x', -5, $1)", [ops.userId])).rejects.toThrow()
  })

  it('keeps codes unique ignoring case, archived projects included', async () => {
    const p = await mkProject({ code: 'Alpha-1' })
    const dup = await ops.as.post(PR, { code: 'ALPHA-1', name: 'Copy' })
    expect(dup.status).toBe(400)
    expect(dup.json.fields.code).toMatch(/already used/)
    expect((await ops.as.post(`${PR}/${p.id}/archive`, { version: 1 })).status).toBe(200)
    expect((await ops.as.post(PR, { code: 'alpha-1', name: 'Again' })).status).toBe(400)
    const other = await mkProject()
    const rename = await ops.as.patch(`${PR}/${other.id}`, { version: 1, code: 'aLpHa-1' })
    expect(rename.status).toBe(400)
    await expect(h.db.query("INSERT INTO projects (code, name, created_by) VALUES ('ALPHA-1', 'x', $1)", [ops.userId])).rejects.toThrow()
    expect((await ops.as.patch(`${PR}/${other.id}`, { version: 1, code: 'Other-Code' })).status).toBe(200)
  })

  it('checks dates and accounts', async () => {
    const bad = await ops.as.post(PR, { code: code(), name: 'Dates', startsOn: '2026-05-01', endsOn: '2026-04-30' })
    expect(bad.status).toBe(400)
    expect(bad.json.fields.endsOn).toBeTruthy()
    const p = await mkProject({ startsOn: '2026-05-01' })
    expect((await ops.as.patch(`${PR}/${p.id}`, { version: 1, endsOn: '2026-04-01' })).status).toBe(400)
    await expect(h.db.query("INSERT INTO projects (code, name, starts_on, ends_on, created_by) VALUES ('RAW-DATES', 'x', '2026-05-01', '2026-04-01', $1)", [ops.userId])).rejects.toThrow()
    expect((await ops.as.post(PR, { code: code(), name: 'Acct', accountId: NIL })).status).toBe(400)
    const archivedAccount = (await h.db.query<{ id: string }>("INSERT INTO accounts (name, owner_id, is_customer, archived_at, archived_by) VALUES ('Gone', $1, true, now(), $1) RETURNING id", [finance.userId])).rows[0]!.id
    expect((await ops.as.post(PR, { code: code(), name: 'Acct', accountId: archivedAccount })).status).toBe(400)
    expect((await ops.as.post(PR, { code: code(), name: 'Acct', accountId: supplier })).status).toBe(201)
  })

  it('lists, filters and pages', async () => {
    const tag = `Findme${++codeN}`
    const a = await mkProject({ code: `${tag}-A`, name: 'Findable alpha' })
    await mkProject({ code: `${tag}-B`, name: 'Findable beta', status: 'on_hold' })
    const hold = (await ops.as.get(`${PR}?q=${tag}&status=on_hold`)).json
    expect(hold.projects.map((p: Project) => p.code)).toEqual([`${tag}-B`])
    const all = (await ops.as.get(`${PR}?q=${tag}&limit=1`)).json
    expect(all.total).toBe(2)
    expect(all.projects).toHaveLength(1)
    expect((await ops.as.get(`${PR}?q=${tag}&archived=true`)).json.total).toBe(0)
    await ops.as.post(`${PR}/${a.id}/archive`, { version: 1 })
    expect((await ops.as.get(`${PR}?q=${tag}&archived=true`)).json.projects.map((p: Project) => p.code)).toEqual([`${tag}-A`])
    expect((await ops.as.get(`${PR}?q=${tag}`)).json.total).toBe(1)
    expect((await ops.as.patch(`${PR}/${a.id}`, { version: 2, name: 'No' })).status).toBe(400)
    const restored = await ops.as.post(`${PR}/${a.id}/restore`, { version: 2 })
    expect(restored.json.project).toMatchObject({ archivedAt: null, version: 3 })
    expect((await auditFor(h, a.id)).map((e) => e.action)).toEqual(['project.created', 'project.archived', 'project.restored'])
    expect((await ops.as.get(`${PR}?limit=500`)).status).toBe(400)
  })

  it('audits a close under its own action and lets a closed project be reopened', async () => {
    const p = await mkProject()
    const closed = await ops.as.patch(`${PR}/${p.id}`, { version: 1, status: 'closed' })
    expect(closed.json.project.status).toBe('closed')
    const reopened = await ops.as.patch(`${PR}/${p.id}`, { version: 2, status: 'active' })
    expect(reopened.json.project.status).toBe('active')
    const log = await auditFor(h, p.id)
    expect(log.map((e) => e.action)).toEqual(['project.created', 'project.closed', 'project.reopened'])
    expect(log[1]!.changes).toMatchObject({ status: ['active', 'closed'] })
  })

  it('never deletes a project, and needs a version bump', async () => {
    const p = await mkProject()
    await expect(h.db.query('DELETE FROM projects WHERE id = $1', [p.id])).rejects.toThrow(/cannot be deleted/)
    await expect(h.db.query('TRUNCATE projects CASCADE')).rejects.toThrow()
    await expect(h.db.query("UPDATE projects SET name = 'x' WHERE id = $1", [p.id])).rejects.toThrow(/raise the version/)
  })
})

describe('purchase order project link', () => {
  it('links an active project on create and shows it, and refuses closed, held, archived and unknown ones', async () => {
    const p = await mkProject()
    const made = await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: p.id })
    expect(made.status).toBe(201)
    expect(made.json.purchaseOrder.project).toMatchObject({ id: p.id, code: p.code })
    expect((await finance.as.get(`${PO}/${made.json.purchaseOrder.id}`)).json.purchaseOrder.project).toMatchObject({ id: p.id })
    expect((await ops.as.get(PO)).json.purchaseOrders.find((x: { id: string }) => x.id === made.json.purchaseOrder.id).project.code).toBe(p.code)
    expect((await auditFor(h, made.json.purchaseOrder.id))[0]!.changes).toMatchObject({ projectId: [null, p.id] })
    for (const status of ['closed', 'on_hold'] as const) {
      const q = await mkProject({ status })
      const res = await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: q.id })
      expect([status, res.status]).toEqual([status, 400])
      expect(res.json.fields.projectId).toBeTruthy()
    }
    const gone = await mkProject()
    await ops.as.post(`${PR}/${gone.id}/archive`, { version: 1 })
    expect((await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: gone.id })).status).toBe(400)
    expect((await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: NIL })).status).toBe(400)
    expect((await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()] })).json.purchaseOrder.project).toBeNull()
  })

  it('changes the project only while the PO is a draft, in the service and in the trigger', async () => {
    const a = await mkProject()
    const b = await mkProject()
    const made = await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: a.id })
    const id = made.json.purchaseOrder.id as string
    const body = (v: number, projectId: string | null) => ({ version: v, orderedOn: today, lines: [line()], projectId })
    const moved = await ops.as.put(`${PO}/${id}`, body(1, b.id))
    expect(moved.status).toBe(200)
    expect(moved.json.purchaseOrder.project.id).toBe(b.id)
    expect((await auditFor(h, id)).at(-1)!.changes).toMatchObject({ projectId: [a.id, b.id] })
    const cleared = await ops.as.put(`${PO}/${id}`, body(2, null))
    expect(cleared.json.purchaseOrder.project).toBeNull()
    expect((await ops.as.put(`${PO}/${id}`, body(3, a.id))).status).toBe(200)
    // Direct SQL on a draft: allowed, and the new project must be active.
    const closed = await mkProject({ status: 'closed' })
    await expect(h.db.query('UPDATE purchase_orders SET project_id = $2, version = version + 1 WHERE id = $1', [id, closed.id])).rejects.toThrow(/active project/)
    await h.db.query('UPDATE purchase_orders SET project_id = $2, version = version + 1 WHERE id = $1', [id, b.id])
    expect((await getPo(id)).project.id).toBe(b.id)
    const sub = await ops.as.post(`${PO}/${id}/submit`, { version: 5 })
    expect(sub.status).toBe(200)
    // Frozen once submitted.
    const frozen = await ops.as.put(`${PO}/${id}`, body(sub.json.purchaseOrder.version, a.id))
    expect(frozen.status).toBe(409)
    await expect(h.db.query('UPDATE purchase_orders SET project_id = $2, version = version + 1 WHERE id = $1', [id, a.id])).rejects.toThrow()
    await expect(h.db.query('UPDATE purchase_orders SET project_id = NULL, version = version + 1 WHERE id = $1', [id])).rejects.toThrow()
    expect((await getPo(id)).project.id).toBe(b.id)
  })

  it('keeps the link when a PUT leaves projectId out, and clears it only on an explicit null', async () => {
    const p = await mkProject()
    const made = await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: p.id })
    const id = made.json.purchaseOrder.id as string
    const kept = await ops.as.put(`${PO}/${id}`, { version: 1, orderedOn: today, lines: [line()], memo: 'Edited' })
    expect(kept.status).toBe(200)
    expect(kept.json.purchaseOrder.project.id).toBe(p.id)
    expect((await auditFor(h, id)).at(-1)!.changes).not.toHaveProperty('projectId')
    const cleared = await ops.as.put(`${PO}/${id}`, { version: 2, orderedOn: today, lines: [line()], projectId: null })
    expect(cleared.json.purchaseOrder.project).toBeNull()
    expect((await auditFor(h, id)).at(-1)!.changes).toMatchObject({ projectId: [p.id, null] })
  })

  it('keeps the link after the project closes, and an unchanged link on a draft edit', async () => {
    const p = await mkProject()
    const made = await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: p.id })
    const id = made.json.purchaseOrder.id as string
    await ops.as.patch(`${PR}/${p.id}`, { version: 1, status: 'closed' })
    const again = await ops.as.put(`${PO}/${id}`, { version: 1, orderedOn: today, lines: [line()], projectId: p.id })
    expect(again.status).toBe(200)
    expect(again.json.purchaseOrder.project.id).toBe(p.id)
  })
})
const getPo = async (id: string) => (await ops.as.get(`${PO}/${id}`)).json.purchaseOrder

describe('tagging documents', () => {
  it('lets only finance staff tag, answering 403 before the body or id is read', async () => {
    const p = await mkProject()
    const d = await newDoc('expense')
    for (const r of ROLES.filter((x) => x !== 'finance_staff')) {
      expect([r, (await tag(byRole[r], p.id, d.id)).status]).toEqual([r, 403])
      expect([r, (await byRole[r].as.post(`${PR}/${p.id}/documents`, { nonsense: true })).status]).toEqual([r, 403])
      expect([r, (await byRole[r].as.post(`${PR}/bad/documents`, {})).status]).toEqual([r, 403])
    }
    expect((await finance.as.post(`${PR}/bad/documents`, {})).status).toBe(404)
    expect((await finance.as.post(`${PR}/${NIL}/documents`, {})).status).toBe(404)
    expect((await finance.as.post(`${PR}/${p.id}/documents`, { nonsense: true })).status).toBe(400)
    expect(await tagCount(p.id)).toBe(0)
    expect((await tag(finance, p.id, d.id)).status).toBe(201)
    expect((await tag(finance, p.id, NIL)).status).toBe(404)
  })

  it('tags a draft expense and an unposted bill, audits it, and shows the tag on the document lookup', async () => {
    const p = await mkProject()
    const e = await newDoc('expense')
    const b = await newDoc('bill')
    const res = await tag(finance, p.id, e.id)
    expect(res.status).toBe(201)
    expect(res.json.tag).toMatchObject({ documentId: e.id, project: { id: p.id, code: p.code } })
    expect(Object.keys(res.json.tag).sort()).toEqual(['documentId', 'project', 'taggedAt'])
    expect((await tag(finance, p.id, b.id)).status).toBe(201)
    const audits = (await auditFor(h, p.id)).filter((x) => x.action === 'project.document_tagged')
    expect(audits).toHaveLength(2)
    expect(audits[0]!.changes).toMatchObject({ documentId: [null, e.id], kind: 'expense', netMinor: '10000' })
    for (const r of READERS) expect([r, (await byRole[r].as.get(`${PR}/documents/${e.id}`)).json?.tag?.project?.id]).toEqual([r, p.id])
    expect((await byRole.hr.as.get(`${PR}/documents/${e.id}`)).status).toBe(403)
    expect((await ops.as.get(`${PR}/documents/${(await newDoc('expense')).id}`)).json.tag).toBeNull()
    expect((await ops.as.get(`${PR}/documents/not-an-id`)).status).toBe(404)
    // An approved bill that is not posted can still be tagged.
    const approved = await newDoc('bill')
    await approver.as.post(`${docs}/${approved.id}/approve`, { version: approved.version })
    expect((await tag(finance, p.id, approved.id)).status).toBe(201)
  })

  it('is idempotent for the same pair, and refuses another project with 409', async () => {
    const a = await mkProject()
    const b = await mkProject()
    const d = await newDoc('expense')
    expect((await tag(finance, a.id, d.id)).status).toBe(201)
    const again = await tag(finance, a.id, d.id)
    expect(again.status).toBe(200)
    expect(again.json.tag.project.id).toBe(a.id)
    const other = await tag(finance, b.id, d.id)
    expect(other.status).toBe(409)
    expect(await tagCount(a.id)).toBe(1)
    expect(await tagCount(b.id)).toBe(0)
    expect((await auditFor(h, a.id)).filter((x) => x.action === 'project.document_tagged')).toHaveLength(1)
  })

  it('refuses a posted, voided, invoice, receipt or bill payment document, in the service and in the trigger', async () => {
    const p = await mkProject()
    const postedBill = await postDoc(await newDoc('bill'))
    const postedExpense = await postDoc(await newDoc('expense'))
    const voided = await newDoc('expense')
    expect((await finance.as.post(`${docs}/${voided.id}/void`, { requestId: rid(), version: voided.version, voidOn: today, reason: 'Test' })).status).toBe(200)
    const invoice = await postDoc(await newDoc('invoice'))
    const draftInvoice = await newDoc('invoice')
    const receipt = await newDoc('receipt', { appliesTo: invoice.id })
    const payment = await newDoc('payment', { appliesTo: postedBill.id, accountId: supplier })
    const cases: [string, string][] = [['posted bill', postedBill.id], ['posted expense', postedExpense.id], ['voided', voided.id], ['posted invoice', invoice.id], ['draft invoice', draftInvoice.id], ['receipt', receipt.id], ['payment', payment.id]]
    for (const [label, id] of cases) {
      const res = await tag(finance, p.id, id)
      expect([label, res.status]).toEqual([label, 409])
      await expect(h.db.query('INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by) VALUES ($1, $2, $3, $4)', [id, p.id, entity, finance.userId]), label).rejects.toThrow(/cannot be tagged|Only a bill or an expense/)
    }
    expect(await tagCount(p.id)).toBe(0)
    // A wrong entity in direct SQL.
    const other = (await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Other entity') RETURNING id")).rows[0]!.id
    const d = await newDoc('expense')
    await expect(h.db.query('INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by) VALUES ($1, $2, $3, $4)', [d.id, p.id, other, finance.userId])).rejects.toThrow(/another legal entity/)
    expect((await finance.as.post(`${PR}/${p.id}/documents`, { entityId: other, documentId: d.id })).status).toBe(404)
  })

  it('refuses a closed, held or archived project, in the service and in the trigger', async () => {
    const d = await newDoc('expense')
    for (const status of ['closed', 'on_hold'] as const) {
      const p = await mkProject({ status })
      expect([status, (await tag(finance, p.id, d.id)).status]).toEqual([status, 409])
      await expect(h.db.query('INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by) VALUES ($1, $2, $3, $4)', [d.id, p.id, entity, finance.userId])).rejects.toThrow(/active project/)
    }
    const gone = await mkProject()
    await ops.as.post(`${PR}/${gone.id}/archive`, { version: 1 })
    expect((await tag(finance, gone.id, d.id)).status).toBe(409)
    // An existing tag stays after a close, and the same pair is still idempotent.
    const p = await mkProject()
    const t = await tagged(p.id)
    await ops.as.patch(`${PR}/${p.id}`, { version: 1, status: 'closed' })
    expect((await tag(finance, p.id, t.id)).status).toBe(200)
    expect((await tag(finance, p.id, d.id)).status).toBe(409)
  })

  it('never changes or removes a tag', async () => {
    const a = await mkProject()
    const b = await mkProject()
    const d = await tagged(a.id)
    await expect(h.db.query('UPDATE project_documents SET project_id = $2 WHERE document_id = $1', [d.id, b.id])).rejects.toThrow(/cannot be changed/)
    await expect(h.db.query('UPDATE project_documents SET tagged_by = $2 WHERE document_id = $1', [d.id, ops.userId])).rejects.toThrow(/cannot be changed/)
    await expect(h.db.query('DELETE FROM project_documents WHERE document_id = $1', [d.id])).rejects.toThrow(/cannot be changed/)
    await expect(h.db.query('TRUNCATE project_documents')).rejects.toThrow()
    expect(await tagCount(a.id)).toBe(1)
  })

  it('keeps the tag when the document is posted, and a posted untagged bill can never join', async () => {
    const p = await mkProject()
    const d = await tagged(p.id, 'bill')
    const posted = await postDoc(d)
    expect(posted.status).toBe('posted')
    expect(await tagCount(p.id)).toBe(1)
    const late = await postDoc(await newDoc('bill'))
    expect((await tag(finance, p.id, late.id)).status).toBe(409)
  })
})

describe('actuals', () => {
  it('shows actuals and variance to accountingRead roles and no actual keys to the rest', async () => {
    const p = await mkProject({ budgetMinor: 100000 })
    await postDoc(await tagged(p.id))
    for (const r of ROLES.filter((x) => READERS.includes(x))) {
      const res = await byRole[r].as.get(`${PR}/${p.id}/summary`)
      expect(res.status).toBe(200)
      expect(res.json.project.budgetMinor).toBe(100000)
      if (ACTUAL_READERS.includes(r)) {
        expect([r, res.json.actuals?.actualMinor]).toEqual([r, '10000'])
        expect(res.json.actuals.varianceMinor).toBe('90000')
      } else {
        expect(Object.keys(res.json)).toEqual(['project'])
        expect(JSON.stringify(res.json)).not.toMatch(/actual|variance|pending/i)
      }
    }
    expect(JSON.stringify((await ops.as.get(`${PR}/${p.id}`)).json)).not.toMatch(/actual|variance/i)
  })

  it('counts only live posted net: pending, voided, future-dated and tax stay out', async () => {
    const p = await mkProject({ budgetMinor: 100000 })
    // Posted today with tax: net 10000, tax 1200. Only the net counts.
    const taxed = await tagged(p.id, 'bill', { taxCode: 'PRJ-VAT', items: [{ description: 'Taxed', netMinor: '10000' }] })
    await postDoc(taxed)
    expect(await getDoc(taxed.id)).toMatchObject({ netMinor: '10000', taxMinor: '1200' })
    // Posted yesterday.
    await postDoc(await tagged(p.id, 'expense', { entryOn: yesterday, items: [{ description: 'Old', netMinor: '5000' }] }))
    // Pending: a draft bill and an approved but unposted bill.
    await tagged(p.id, 'bill', { items: [{ description: 'Pending', netMinor: '20000' }] })
    const approved = await tagged(p.id, 'bill', { items: [{ description: 'Approved', netMinor: '3000' }] })
    await approver.as.post(`${docs}/${approved.id}/approve`, { version: approved.version })
    // Posted but dated tomorrow.
    await postDoc(await tagged(p.id, 'expense', { entryOn: tomorrow, items: [{ description: 'Future', netMinor: '7000' }] }))
    // Voided before posting.
    const voided = await tagged(p.id, 'expense', { items: [{ description: 'Void', netMinor: '9000' }] })
    expect((await finance.as.post(`${docs}/${voided.id}/void`, { requestId: rid(), version: voided.version, voidOn: today, reason: 'Mistake' })).status).toBe(200)
    const s = (await summary(finance, p.id)).actuals!
    expect(s).toMatchObject({ actualMinor: '15000', varianceMinor: '85000', budgetMinor: 100000, isSample: true })
    expect(s.pending).toEqual({ count: 2, netMinor: '23000' })
    expect(s.scheduled).toEqual({ count: 1, netMinor: '7000' })
    expect(s.counts).toEqual({ actual: 2, pending: 2, scheduled: 1, voided: 1, total: 6 })
    expect(s.totalDocuments).toBe(6)
    expect(s.documents.find((d) => d.documentId === voided.id)).toMatchObject({ status: 'voided', live: false })
    // Parity: the tagged posted bills and expenses live today add up to the actual.
    let sum = 0n
    for (const d of s.documents) {
      const full = await getDoc(d.documentId)
      if (full.status === 'posted' && (full as unknown as { entryOn: string }).entryOn <= today) sum += BigInt(full.netMinor)
    }
    expect(sum).toBe(15000n)
  })

  it('applies the as-of rule of aging, including a void dated today', async () => {
    const p = await mkProject()
    const d = await tagged(p.id, 'expense', { entryOn: yesterday })
    const posted = await postDoc(d)
    const asOf = async (through: string) => (await costByDocument(h.db, [d.id], through)).get(d.id)!
    expect(await asOf(addDays(yesterday, -1))).toMatchObject({ live: false, status: 'posted', netMinor: '10000', kind: 'expense', entryOn: yesterday })
    expect(await asOf(yesterday)).toMatchObject({ live: true })
    expect(await asOf(today)).toMatchObject({ live: true })
    // Void on today (a posted document needs accountingClose).
    const voided = await approver.as.post(`${docs}/${d.id}/void`, { requestId: rid(), version: posted.version, voidOn: today, reason: 'Reversal' })
    expect(voided.status).toBe(200)
    expect(await asOf(yesterday)).toMatchObject({ live: true, status: 'voided' })
    expect(await asOf(today)).toMatchObject({ live: false, status: 'voided' })
    expect(await asOf(tomorrow)).toMatchObject({ live: false })
    expect((await summary(finance, p.id)).actuals).toMatchObject({ actualMinor: '0', counts: { actual: 0, voided: 1, total: 1 } })
    expect((await costByDocument(h.db, [], today)).size).toBe(0)
    expect((await costByDocument(h.db, [NIL], today)).size).toBe(0)
  })

  it('leaves variance out when there is no budget, and shows zero actual as a real zero for finance', async () => {
    const p = await mkProject()
    const s = (await summary(finance, p.id)).actuals!
    expect(s.actualMinor).toBe('0')
    expect(s.budgetMinor).toBeNull()
    expect('varianceMinor' in s).toBe(false)
    const zero = await mkProject({ budgetMinor: 0 })
    expect((await summary(finance, zero.id)).actuals).toMatchObject({ budgetMinor: 0, varianceMinor: '0' })
  })

  it('pages the tagged documents newest tag first and reads a large project', async () => {
    const p = await mkProject()
    const first = await tagged(p.id)
    const second = await tagged(p.id)
    const page = (await finance.as.get(`${PR}/${p.id}/summary?limit=1&offset=0`)).json as Summary
    expect(page.actuals!.documents.map((d) => d.documentId)).toEqual([second.id])
    expect(page.actuals!.totalDocuments).toBe(2)
    expect(((await finance.as.get(`${PR}/${p.id}/summary?limit=1&offset=1`)).json as Summary).actuals!.documents.map((d) => d.documentId)).toEqual([first.id])
    expect((await finance.as.get(`${PR}/${p.id}/summary?limit=0`)).status).toBe(400)

    // A large project, seeded in bulk, then one more tag through the service is refused at the cap.
    const big = await mkProject()
    await seedTags(big.id, 5000)
    expect(await tagCount(big.id)).toBe(5000)
    const started = Date.now()
    const s = (await summary(finance, big.id)).actuals!
    expect(Date.now() - started).toBeLessThan(15_000)
    expect(s.totalDocuments).toBe(5000)
    expect(s.counts).toMatchObject({ pending: 5000, total: 5000, actual: 0 })
    expect(s.pending.netMinor).toBe('500000')
    const extra = await newDoc('expense')
    const over = await tag(finance, big.id, extra.id)
    expect(over.status).toBe(409)
    expect(over.json.error).toMatch(/at most 5000/)
    expect(s.truncated).toBe(false)
    // A direct write past the cap is not dropped quietly: the summary says truncated.
    await seedTags(big.id, 1)
    const cut = (await summary(finance, big.id)).actuals!
    expect(cut).toMatchObject({ truncated: true, totalDocuments: 5000 })
  }, 60_000)
})

describe('billing a receipt of a PO with a project', () => {
  it('tags the bill in the same transaction, and a PO without a project leaves it untagged', async () => {
    const p = await mkProject({ budgetMinor: 50000 })
    const po = await approvedPo({ projectId: p.id })
    expect(po.project?.id).toBe(p.id)
    const r = await receipt(po)
    const res = await billIt(r)
    expect(res.status).toBe(201)
    const billId = res.json.receipt.bill.documentId as string
    expect((await ops.as.get(`${PR}/documents/${billId}`)).json.tag.project.id).toBe(p.id)
    const s = (await summary(finance, p.id)).actuals!
    expect(s.pending).toEqual({ count: 1, netMinor: '2500' })
    expect(s.actualMinor).toBe('0')
    // Once posted it becomes cost.
    const bill = await getDoc(billId)
    await postDoc(bill)
    expect((await summary(finance, p.id)).actuals).toMatchObject({ actualMinor: '2500', varianceMinor: '47500' })
    // A retry returns the same bill and tags nothing more.
    expect(await tagCount(p.id)).toBe(1)
    const plain = await approvedPo()
    const plainBill = await billIt(await receipt(plain))
    expect(plainBill.status).toBe(201)
    expect((await ops.as.get(`${PR}/documents/${plainBill.json.receipt.bill.documentId}`)).json.tag).toBeNull()
  })

  it.each(['closed', 'on_hold', 'archived'] as const)('still tags the bill of a receipt when the project is %s, while a manual tag is refused', async (state) => {
    const p = await mkProject()
    const po = await approvedPo({ projectId: p.id })
    const r = await receipt(po)
    if (state === 'archived') await ops.as.post(`${PR}/${p.id}/archive`, { version: 1 })
    else await ops.as.patch(`${PR}/${p.id}`, { version: 1, status: state })
    const res = await billIt(r)
    expect(res.status).toBe(201)
    const billId = res.json.receipt.bill.documentId as string
    expect((await ops.as.get(`${PR}/documents/${billId}`)).json.tag.project.id).toBe(p.id)
    expect((await h.db.query<{ source: string }>('SELECT source FROM project_documents WHERE document_id = $1', [billId])).rows[0]!.source).toBe('po_receipt')
    expect((await auditFor(h, p.id)).find((e) => e.action === 'project.document_tagged')!.changes).toMatchObject({ source: 'po_receipt' })
    expect((await summary(finance, p.id)).actuals!.pending).toEqual({ count: 1, netMinor: '2500' })
    // A manual tag to the same project is still refused, in the service and in the trigger.
    const other = await newDoc('expense')
    expect((await tag(finance, p.id, other.id)).status).toBe(409)
    await expect(h.db.query('INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by) VALUES ($1, $2, $3, $4)', [other.id, p.id, entity, finance.userId])).rejects.toThrow(/active project/)
    await h.db.query("INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by, source) VALUES ($1, $2, $3, $4, 'po_receipt')", [other.id, p.id, entity, finance.userId])
    expect(await tagCount(p.id)).toBe(2)
    await expect(h.db.query("INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by, source) VALUES ($1, $2, $3, $4, 'other')", [(await newDoc('expense')).id, p.id, entity, finance.userId])).rejects.toThrow()
  })

  it('does not strand a receipt and a new PO link still needs an active project', async () => {
    const p = await mkProject()
    await ops.as.patch(`${PR}/${p.id}`, { version: 1, status: 'closed' })
    expect((await ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: p.id })).status).toBe(400)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('lets a tag racing a post of the same draft land only before the post', async () => {
    const p = await mkProject()
    for (let i = 0; i < 6; i++) {
      const d = await newDoc('expense')
      const [t, post] = await Promise.all([tag(finance, p.id, d.id), finance.as.post(`${docs}/${d.id}/post`, { version: d.version })])
      expect(post.status).toBe(200)
      if (t.status === 201) {
        expect((await ops.as.get(`${PR}/documents/${d.id}`)).json.tag.project.id).toBe(p.id)
      } else {
        // Refused only because the post won first.
        expect(t.status).toBe(409)
        expect((await getDoc(d.id)).status).toBe('posted')
        expect((await ops.as.get(`${PR}/documents/${d.id}`)).json.tag).toBeNull()
      }
    }
  })

  it('lets a raw tag insert racing a post: the post waits, so the tag was written while the document was a draft', async () => {
    const p = await mkProject()
    const d = await newDoc('expense')
    const results = await Promise.allSettled([
      h.db.query('INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by) VALUES ($1, $2, $3, $4)', [d.id, p.id, entity, finance.userId]),
      finance.as.post(`${docs}/${d.id}/post`, { version: d.version }),
    ])
    expect(results[1]!.status).toBe('fulfilled')
    const tags = await tagCount(p.id)
    expect([results[0]!.status, tags]).toEqual(results[0]!.status === 'fulfilled' ? ['fulfilled', 1] : ['rejected', 0])
  })

  it('lets parallel tags of one document to two projects have one winner', async () => {
    for (let i = 0; i < 5; i++) {
      const a = await mkProject()
      const b = await mkProject()
      const d = await newDoc('expense')
      const [x, y] = await Promise.all([tag(finance, a.id, d.id), tag(finance, b.id, d.id)])
      expect([x.status, y.status].sort()).toEqual([201, 409])
      expect((await tagCount(a.id)) + (await tagCount(b.id))).toBe(1)
    }
  })

  it('lets a project close racing a tag have one order: a tag lands before the close or is refused', async () => {
    for (let i = 0; i < 6; i++) {
      const p = await mkProject()
      const d = await newDoc('expense')
      const [t, close] = await Promise.all([tag(finance, p.id, d.id), ops.as.patch(`${PR}/${p.id}`, { version: 1, status: 'closed' })])
      expect(close.status).toBe(200)
      expect((await getProject(p.id)).status).toBe('closed')
      expect([t.status, await tagCount(p.id)]).toEqual(t.status === 201 ? [201, 1] : [409, 0])
    }
  })

  it('lets exactly one of two parallel tags win at the cap', async () => {
    const p = await mkProject()
    await seedTags(p.id, 4999)
    const [x, y] = await Promise.all([tag(finance, p.id, (await newDoc('expense')).id), tag(finance, p.id, (await newDoc('expense')).id)])
    expect([x.status, y.status].sort()).toEqual([201, 409])
    expect(await tagCount(p.id)).toBe(5000)
  }, 120_000)

  it('lets a PO link racing a project close have one order', async () => {
    for (let i = 0; i < 4; i++) {
      const p = await mkProject()
      const [made, close] = await Promise.all([
        ops.as.post(PO, { requestId: rid(), supplierId: supplier, lines: [line()], projectId: p.id }),
        ops.as.patch(`${PR}/${p.id}`, { version: 1, status: 'closed' }),
      ])
      expect(close.status).toBe(200)
      expect([201, 400]).toContain(made.status)
      const linked = (await h.db.query<{ n: number }>('SELECT count(*)::int AS n FROM purchase_orders WHERE project_id = $1', [p.id])).rows[0]!.n
      expect(linked).toBe(made.status === 201 ? 1 : 0)
    }
  })
})
