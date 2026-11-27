// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, onPostgres, person, startHarness, type Harness, type Person } from '../test/harness.ts'

/**
 *   director
 *   ├── manager ── rep
 *   └── rep2
 */
let h: Harness
let director: Person, manager: Person, rep: Person, rep2: Person, leadership: Person, finance: Person, hr: Person, admin: Person
let stages: Record<string, { id: string; version: number; kind: string }>
let acct: { id: string }

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  leadership = await person(h, ['leadership'])
  finance = await person(h, ['finance_staff'])
  hr = await person(h, ['hr'])
  admin = await person(h, ['admin'])
  const list = (await rep.as.get('/stages')).json.stages as { id: string; name: string; version: number; kind: string }[]
  stages = Object.fromEntries(list.map((s) => [s.name, s]))
  acct = (await rep.as.post('/accounts', { name: 'Deal Co', isCustomer: true, isSupplier: false })).json.account
})
afterAll(() => h.close())

const newLead = async (p: Person, fullName: string, extra: Record<string, unknown> = {}) => {
  const res = await p.as.post('/leads', { fullName, companyName: `${fullName} Ltd`, email: `${fullName.split(' ')[0]!.toLowerCase()}@lead.test`, ...extra })
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.lead as { id: string; version: number }
}
const newDeal = async (p: Person, accountId: string, name: string, extra: Record<string, unknown> = {}) => {
  const res = await p.as.post('/deals', { accountId, name, stageId: stages.Qualify!.id, ...extra })
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.deal as { id: string; version: number; amountMinor: number | null }
}

describe('leads follow the account rules', () => {
  it('scope by owner: own, team, all, and 403 for roles without sales rights', async () => {
    const mine = await newLead(rep, 'Lara Mine')
    const theirs = await newLead(rep2, 'Otto Theirs')
    const ids = async (p: Person) => ((await p.as.get('/leads')).json.leads as { id: string }[]).map((l) => l.id)
    expect(await ids(rep)).toContain(mine.id)
    expect(await ids(rep)).not.toContain(theirs.id)
    expect(await ids(manager)).toContain(mine.id)
    expect(await ids(manager)).not.toContain(theirs.id)
    expect(await ids(director)).toEqual(expect.arrayContaining([mine.id, theirs.id]))
    expect((await rep.as.get(`/leads/${theirs.id}`)).status).toBe(404)
    for (const p of [hr, admin]) expect((await p.as.get('/leads')).status).toBe(403)
    expect((await leadership.as.post('/leads', { fullName: 'No Way' })).status).toBe(403)
  })

  it('log which lead fields changed, never the values', async () => {
    const l = await newLead(rep, 'Priya Private')
    await rep.as.patch(`/leads/${l.id}`, { version: l.version, phone: '+63 917 555 0100' })
    const log = JSON.stringify(await auditFor(h, l.id))
    expect(log).not.toContain('Priya')
    expect(log).not.toContain('555 0100')
    expect(log).not.toContain('priya@lead.test')
  })
})

describe('converting a lead', () => {
  it('requires an archived lead to be restored before conversion', async () => {
    const lead = await newLead(rep, 'Archived prospect')
    const archived = await rep.as.post(`/leads/${lead.id}/archive`, { version: lead.version })
    expect(archived.status).toBe(200)
    const reply = await rep.as.post(`/leads/${lead.id}/convert`, {
      version: archived.json.lead.version,
      account: { mode: 'new', name: 'Archived prospect company', isCustomer: true, isSupplier: false },
      createContact: false,
      deal: null,
    })
    expect(reply.status).toBe(400)
    expect((await rep.as.get(`/leads/${lead.id}`)).json.lead).toMatchObject({ status: archived.json.lead.status, archivedAt: archived.json.lead.archivedAt })
  })

  it('creates the account, contact and deal together, owned by the lead owner', async () => {
    const l = await newLead(rep, 'Cara Convert')
    const res = await manager.as.post(`/leads/${l.id}/convert`, {
      version: l.version,
      account: { mode: 'new', name: 'Convert Co', isCustomer: true, isSupplier: false },
      createContact: true,
      deal: { name: 'First order', stageId: stages.Proposal!.id, amountMinor: 1_500_000 },
    })
    expect(res.status).toBe(200)
    expect(res.json.lead.status).toBe('converted')
    const account = (await rep.as.get(`/accounts/${res.json.accountId}`)).json.account
    expect(account.owner.id).toBe(rep.userId)
    const deal = (await rep.as.get(`/deals/${res.json.dealId}`)).json.deal
    expect(deal).toMatchObject({ amountMinor: 1_500_000, currency: 'PHP', sourceLeadId: l.id })
    expect((await rep.as.get(`/contacts?account=${res.json.accountId}`)).json.contacts[0].fullName).toBe('Cara Convert')
    // Converted leads stop changing.
    expect((await rep.as.patch(`/leads/${l.id}`, { version: res.json.lead.version, phone: '1' })).status).toBe(400)
  })

  it('happens once, even after a double click or a retry', async () => {
    const l = await newLead(rep, 'Dina Double')
    const body = { version: l.version, account: { mode: 'new', name: 'Double Co', isCustomer: true, isSupplier: false }, createContact: true, deal: null }
    const [a, b] = await Promise.all([rep.as.post(`/leads/${l.id}/convert`, body), rep.as.post(`/leads/${l.id}/convert`, body)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const again = await rep.as.post(`/leads/${l.id}/convert`, body)
    expect(again.status).toBe(409)
    const { rows } = await h.db.query<{ n: number }>("SELECT count(*)::int AS n FROM accounts WHERE name = 'Double Co'")
    expect(rows[0]!.n).toBe(1)
  })

  it('leaves nothing behind when any part fails', async () => {
    const l = await newLead(rep, 'Fay Fail')
    const before = await h.db.query<{ n: number }>('SELECT (SELECT count(*) FROM accounts)::int + (SELECT count(*) FROM contacts)::int + (SELECT count(*) FROM audit_log)::int AS n')
    const res = await rep.as.post(`/leads/${l.id}/convert`, {
      version: l.version,
      account: { mode: 'new', name: 'Fail Co', isCustomer: true, isSupplier: false },
      createContact: true,
      // An unknown stage fails after the account and contact were already inserted.
      deal: { name: 'Doomed', stageId: '00000000-0000-4000-8000-000000000000' },
    })
    expect(res.status).toBe(400)
    const after = await h.db.query<{ n: number }>('SELECT (SELECT count(*) FROM accounts)::int + (SELECT count(*) FROM contacts)::int + (SELECT count(*) FROM audit_log)::int AS n')
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n)
    expect((await rep.as.get(`/leads/${l.id}`)).json.lead).toMatchObject({ status: 'new', version: l.version })
  })

  it('into an existing account only if you can edit it', async () => {
    const other = (await rep2.as.post('/accounts', { name: 'Rep2 Co', isCustomer: true, isSupplier: false })).json.account
    const l = await newLead(rep, 'Gil Gate')
    const res = await rep.as.post(`/leads/${l.id}/convert`, { version: l.version, account: { mode: 'existing', accountId: other.id }, createContact: true, deal: null })
    expect(res.status).toBe(404)
  })
})

describe('deals', () => {
  it('follow their account, like contacts', async () => {
    const d = await newDeal(rep, acct.id, 'Team deal')
    const theirAccount = (await rep2.as.post('/accounts', { name: 'Elsewhere Co', isCustomer: true, isSupplier: false })).json.account
    const other = await newDeal(rep2, theirAccount.id, 'Other deal')
    expect((await manager.as.get(`/deals/${d.id}`)).status).toBe(200)
    expect((await rep.as.get(`/deals/${other.id}`)).status).toBe(404)
    expect((await rep.as.post('/deals', { accountId: theirAccount.id, name: 'Sneak', stageId: stages.Qualify!.id })).status).toBe(404)
    expect((await finance.as.get(`/deals/${d.id}`)).status).toBe(200)
    expect((await finance.as.patch(`/deals/${d.id}`, { version: d.version, name: 'x' })).status).toBe(403)
    expect((await hr.as.get('/deals')).status).toBe(403)
  })

  it('keep a missing amount apart from zero, and refuse fractions', async () => {
    expect((await newDeal(rep, acct.id, 'No amount')).amountMinor).toBeNull()
    expect((await newDeal(rep, acct.id, 'Zero amount', { amountMinor: 0 })).amountMinor).toBe(0)
    expect((await rep.as.post('/deals', { accountId: acct.id, name: 'Float', stageId: stages.Qualify!.id, amountMinor: 10.5 })).status).toBe(400)
    expect((await rep.as.post('/deals', { accountId: acct.id, name: 'Neg', stageId: stages.Qualify!.id, amountMinor: -1 })).status).toBe(400)
  })

  it('close when moved to Won or Lost and reopen when moved back', async () => {
    const d = await newDeal(rep, acct.id, 'Mover', { amountMinor: 50_000 })
    const lost = await rep.as.patch(`/deals/${d.id}`, { version: d.version, stageId: stages.Lost!.id, lostReason: 'Budget cut' })
    expect(lost.json.deal).toMatchObject({ stage: { kind: 'lost' }, lostReason: 'Budget cut' })
    expect(lost.json.deal.closedAt).toBeTruthy()
    const back = await rep.as.patch(`/deals/${d.id}`, { version: lost.json.deal.version, stageId: stages.Negotiation!.id })
    expect(back.json.deal).toMatchObject({ closedAt: null, lostReason: null })
    const won = await rep.as.patch(`/deals/${d.id}`, { version: back.json.deal.version, stageId: stages.Won!.id })
    expect(won.json.deal.closedAt).toBeTruthy()
    expect((await auditFor(h, d.id)).map((e) => e.action)).toEqual(['deal.created', 'deal.lost', 'deal.moved', 'deal.won'])
    // A stale drag from another tab is refused.
    expect((await rep.as.patch(`/deals/${d.id}`, { version: d.version, stageId: stages.Qualify!.id })).status).toBe(409)
  })

  it('clears the loss reason when moving directly from Lost to Won', async () => {
    const deal = await newDeal(rep, acct.id, 'Recovered opportunity', { stageId: stages.Lost!.id, lostReason: 'Budget cut' })
    const won = await rep.as.patch(`/deals/${deal.id}`, { version: deal.version, stageId: stages.Won!.id })
    expect(won.status).toBe(200)
    expect(won.json.deal).toMatchObject({ stage: { kind: 'won' }, lostReason: null })
  })
})

describe('deal KPIs', () => {
  it('say how many deals each total covers, and match the deal list', async () => {
    const fresh = await person(h, ['sales_rep'])
    const a = (await fresh.as.post('/accounts', { name: 'KPI Co', isCustomer: true, isSupplier: false })).json.account
    await newDeal(fresh, a.id, 'K1', { amountMinor: 100_00 })
    await newDeal(fresh, a.id, 'K2', { amountMinor: 250_50 })
    await newDeal(fresh, a.id, 'K3')
    const w = await newDeal(fresh, a.id, 'K4', { amountMinor: 999_99 })
    await fresh.as.patch(`/deals/${w.id}`, { version: w.version, stageId: stages.Won!.id })
    const s = (await fresh.as.get('/deals/summary')).json
    const qualify = s.pipeline.find((x: { name: string }) => x.name === 'Qualify')
    expect(qualify).toMatchObject({ deals: 3, totalMinor: 35050, withAmount: 2 })
    expect(s.won).toMatchObject({ deals: 1, totalMinor: 99999, withAmount: 1 })
    const listed = (await fresh.as.get(`/deals?stage=${stages.Qualify!.id}`)).json.total
    expect(listed).toBe(3)
    const page = (await fresh.as.get(`/deals?account=${a.id}&limit=1&offset=1`)).json
    expect(page.deals).toHaveLength(1)
    expect(page.total).toBe(4)
    expect(page.totals).toMatchObject({ open: { deals: 3, totalMinor: 35050 }, won: { deals: 1, totalMinor: 99999 } })
    expect(s.stages.find((x: { kind: string }) => x.kind === 'won')).toMatchObject({ deals: 1, totalMinor: 99999 })
  })
})

describe('stages', () => {
  it('are managed by sales managers, the director and admins, and Won and Lost stay', async () => {
    expect((await rep.as.post('/stages', { name: 'Demo' })).status).toBe(403)
    expect((await leadership.as.post('/stages', { name: 'Demo' })).status).toBe(403)
    const demo = (await manager.as.post('/stages', { name: 'Demo' })).json.stage
    expect(demo.kind).toBe('open')
    const renamed = await admin.as.patch(`/stages/${demo.id}`, { version: demo.version, name: 'Product demo' })
    expect(renamed.status).toBe(200)
    expect((await director.as.post(`/stages/${stages.Won!.id}/archive`, { version: stages.Won!.version })).status).toBe(400)
    expect((await director.as.post(`/stages/${demo.id}/archive`, { version: renamed.json.stage.version })).status).toBe(200)
  })

  it('cannot be archived while deals sit in them', async () => {
    const s = (await manager.as.post('/stages', { name: 'Busy' })).json.stage
    await newDeal(rep, acct.id, 'In busy', { stageId: s.id })
    expect((await manager.as.post(`/stages/${s.id}/archive`, { version: s.version })).status).toBe(400)
  })

  it('requires an archived stage to be restored before restoring its deal', async () => {
    const stage = (await manager.as.post('/stages', { name: 'Paused outreach' })).json.stage
    const deal = await newDeal(rep, acct.id, 'Paused opportunity', { stageId: stage.id })
    const archivedDeal = await rep.as.post(`/deals/${deal.id}/archive`, { version: deal.version })
    const archivedStage = await manager.as.post(`/stages/${stage.id}/archive`, { version: stage.version })
    expect(archivedStage.status).toBe(200)

    const restoreBody = { version: archivedDeal.json.deal.version }
    expect((await rep.as.post(`/deals/${deal.id}/restore`, restoreBody)).status).toBe(400)
    expect((await manager.as.post(`/stages/${stage.id}/restore`, { version: archivedStage.json.stage.version })).status).toBe(200)
    const restored = await rep.as.post(`/deals/${deal.id}/restore`, restoreBody)
    expect(restored.status).toBe(200)
    expect(restored.json.deal.archivedAt).toBeNull()
  })
})

describe('activities and follow-ups', () => {
  it('follow the parent record and stay with the assignee', async () => {
    const res = await rep.as.post('/activities', { kind: 'call', subject: 'Call back', accountId: acct.id, dueOn: '2026-12-01' })
    expect(res.status).toBe(201)
    const id = res.json.activity.id
    expect((await manager.as.get(`/activities/${id}`)).status).toBe(200)
    expect((await rep2.as.get(`/activities/${id}`)).status).toBe(404)
    const mine = (await rep.as.get('/activities?mine=true&open=true')).json.activities.map((a: { id: string }) => a.id)
    expect(mine).toContain(id)
  })

  it('can be assigned only to someone who can see the record', async () => {
    const ok = await manager.as.post('/activities', { kind: 'task', subject: 'For rep', accountId: acct.id, dueOn: '2026-12-02', assignedTo: rep.userId })
    expect(ok.status).toBe(201)
    const bad = await manager.as.post('/activities', { kind: 'task', subject: 'For rep2', accountId: acct.id, assignedTo: rep2.userId })
    expect(bad.status).toBe(400)
    expect(bad.json.fields.assignedTo).toMatch(/cannot see/)
  })

  it('lets a read-only assignee complete a follow-up without editing or archiving it', async () => {
    const result = await rep.as.post('/activities', { kind: 'task', subject: 'For finance', accountId: acct.id, dueOn: '2026-12-02', assignedTo: finance.userId })
    expect(result.status).toBe(201)
    const { id, version } = result.json.activity
    expect((await finance.as.get(`/activities/${id}`)).json.activity).toMatchObject({ canEdit: false, canComplete: true })
    expect((await finance.as.patch(`/activities/${id}`, { version, subject: 'Changed' })).status).toBe(403)
    expect((await finance.as.post(`/activities/${id}/archive`, { version })).status).toBe(403)
    expect((await finance.as.post(`/activities/${id}/done`, { version })).status).toBe(200)
  })

  it('preserves account history and detaches links when a contact and deal move', async () => {
    const other = (await rep.as.post('/accounts', { name: 'Moved records company', isCustomer: true, isSupplier: false })).json.account
    const contact = (await rep.as.post('/contacts', { accountId: acct.id, fullName: 'Moving contact' })).json.contact
    const deal = await newDeal(rep, acct.id, 'Moving deal')
    const result = await rep.as.post('/activities', { kind: 'note', subject: 'History', accountId: acct.id, contactId: contact.id, dealId: deal.id })
    expect(result.status).toBe(201)
    expect((await rep.as.patch(`/contacts/${contact.id}`, { version: contact.version, accountId: other.id })).status).toBe(200)
    expect((await rep.as.patch(`/deals/${deal.id}`, { version: deal.version, accountId: other.id })).status).toBe(200)
    const activity = (await rep.as.get(`/activities/${result.json.activity.id}`)).json.activity
    expect(activity).toMatchObject({ account: { id: acct.id }, contact: null, deal: null, version: result.json.activity.version + 2 })
    expect((await auditFor(h, activity.id)).map((e) => e.action)).toEqual(['activity.created', 'activity.unlinked', 'activity.unlinked'])
  })

  it('refuse a contact or deal from another account', async () => {
    const other = (await rep.as.post('/accounts', { name: 'Other Rep Co', isCustomer: true, isSupplier: false })).json.account
    const d = await newDeal(rep, other.id, 'Other deal')
    const res = await rep.as.post('/activities', { kind: 'note', subject: 'Mixed', accountId: acct.id, dealId: d.id })
    expect(res.status).toBe(400)
  })

  it('mark done once per version, so a stale Undo cannot reopen it', async () => {
    const a = (await rep.as.post('/activities', { kind: 'task', subject: 'Close me', accountId: acct.id, dueOn: '2026-12-03' })).json.activity
    const done = await rep.as.post(`/activities/${a.id}/done`, { version: a.version })
    expect(done.json.activity.doneAt).toBeTruthy()
    expect((await rep.as.post(`/activities/${a.id}/reopen`, { version: a.version })).status).toBe(409)
    expect((await rep.as.post(`/activities/${a.id}/reopen`, { version: done.json.activity.version })).json.activity.doneAt).toBeNull()
  })
})

describe('search across CRM', () => {
  it('finds leads and deals only inside scope', async () => {
    await newLead(rep, 'Wally Wombat')
    const theirAccount = (await rep2.as.post('/accounts', { name: 'Wombat Two Co', isCustomer: true, isSupplier: false })).json.account
    await newDeal(rep2, theirAccount.id, 'Wombat deal')
    const hits = async (p: Person) => ((await p.as.get('/search?q=wombat')).json.hits as { kind: string; title: string }[]).map((x) => `${x.kind}:${x.title}`).sort()
    expect(await hits(rep)).toEqual(['lead:Wally Wombat'])
    expect(await hits(rep2)).toEqual(['account:Wombat Two Co', 'deal:Wombat deal'])
    expect((await hits(director)).length).toBe(3)
  })
})

describe.runIf(onPostgres)('on PostgreSQL', () => {
  it('keeps an active deal out of an archived stage under parallel writes', async () => {
    const stage = (await manager.as.post('/stages', { name: 'Concurrent stage' })).json.stage
    const [create, archive] = await Promise.all([
      rep.as.post('/deals', { accountId: acct.id, name: 'Concurrent deal', stageId: stage.id }),
      manager.as.post(`/stages/${stage.id}/archive`, { version: stage.version }),
    ])
    expect([create.status, archive.status]).toEqual(create.status === 201 ? [201, 400] : [400, 200])
  })

  it('converts once under truly parallel requests', async () => {
    const l = await newLead(rep, 'Rita Race')
    const body = { version: l.version, account: { mode: 'new', name: 'Race Convert Co', isCustomer: true, isSupplier: false }, createContact: true, deal: null }
    const results = await Promise.all([1, 2, 3, 4].map(() => rep.as.post(`/leads/${l.id}/convert`, body)))
    expect(results.filter((r) => r.status === 200)).toHaveLength(1)
    const { rows } = await h.db.query<{ n: number }>("SELECT count(*)::int AS n FROM accounts WHERE name = 'Race Convert Co'")
    expect(rows[0]!.n).toBe(1)
  })
})

describe('Overview with CRM', () => {
  it('counts all scoped follow-ups while keeping the preview bounded', async () => {
    const me = await person(h, ['sales_rep'])
    const account = (await me.as.post('/accounts', { name: 'Follow-up volume', isCustomer: true, isSupplier: false })).json.account
    await h.db.query(
      `INSERT INTO activities (kind, subject, account_id, due_on, assigned_to, created_by)
       SELECT 'task', 'Follow-up ' || n, $1, DATE '2000-01-01', $2, $2 FROM generate_series(1, 205) n`,
      [account.id, me.userId],
    )
    const data = (await me.as.get('/overview')).json
    expect(data.followUps).toMatchObject({ total: 205, counts: { overdue: 205 } })
    expect(data.followUps.items).toHaveLength(12)
  })

  it('groups my follow-ups by due date and raises overdue ones first', async () => {
    const me = await person(h, ['sales_rep'])
    const a = (await me.as.post('/accounts', { name: 'Due Co', isCustomer: true, isSupplier: false })).json.account
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
    for (const [subject, offset] of [['Late one', -3], ['Today one', 0], ['Soon one', 3], ['Far one', 30]] as const) {
      await me.as.post('/activities', { kind: 'task', subject, accountId: a.id, dueOn: day(offset) })
    }
    const o = (await me.as.get('/overview')).json
    expect(o.followUps.counts).toEqual({ overdue: 1, today: 1, 'this-week': 1, later: 1 })
    expect(o.followUps.total).toBe(4)
    expect(o.actions[0]).toMatchObject({ id: 'overdue-follow-ups', urgent: true, count: 1 })
    // Someone else's follow-ups are not my due work.
    expect((await rep2.as.get('/overview')).json.followUps.counts.overdue).toBe(0)
  })

  it('uses the same Won and pipeline numbers as the deal summary', async () => {
    const o = (await manager.as.get('/overview')).json
    const s = (await manager.as.get('/deals/summary')).json
    expect(o.won).toEqual(s.won)
    expect(o.pipeline).toEqual(s.pipeline)
    expect((await hr.as.get('/overview')).json.won).toBeUndefined()
  })
})
