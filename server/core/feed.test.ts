// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { todayIn } from '../../shared/dates.ts'
import { person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Synthetic names only.
let h: Harness
let director: Person, manager: Person, rep: Person, rep2: Person, hr: Person
let stages: Record<string, { id: string }>
const TODAY = todayIn('Asia/Manila', new Date())
const day = (n: number) => new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1, Number(TODAY.slice(8, 10)) + n)).toISOString().slice(0, 10)
const uid = () => crypto.randomUUID()
const feed = async (p: Person, id: string) => (await p.as.get(`/pursuits/${id}/feed`)).json.feed as any[]
const open = async (p: Person, name: string) => {
  const acct = (await p.as.post('/accounts', { name: `${name} Co`, isCustomer: true, isSupplier: false })).json.account
  const deal = (await p.as.post('/deals', { accountId: acct.id, name, stageId: stages.Qualify!.id })).json.deal
  return { acct, deal }
}

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  hr = await person(h, ['hr'])
  const found = (await rep.as.get('/stages')).json.stages as { id: string; name: string }[]
  stages = Object.fromEntries(found.map((s) => [s.name, s]))
})
afterAll(() => h.close())

describe('the pursuit feed', () => {
  it('is chronological, with type, actor and time on every item, mixing thread entries with logged activity', async () => {
    const { deal } = await open(rep, 'Mixed feed')
    await rep.as.post(`/pursuits/${deal.id}/thread`, { body: 'Site visit booked.' })
    await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'call', subject: 'Intro call', notes: 'Went well.' })
    await rep.as.post(`/pursuits/${deal.id}/move`, { toStageId: stages.Proposal!.id, version: deal.version })
    await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'meeting', subject: 'Plant meeting' })
    const items = await feed(rep, deal.id)
    expect(items.map((i) => i.type)).toEqual(['message', 'call', 'stage_change', 'meeting'])
    for (const i of items) {
      expect(i.actor.id).toBe(rep.userId)
      expect(new Date(i.at).getTime()).toBeGreaterThan(0)
    }
    const times = items.map((i) => i.at)
    expect([...times].sort()).toEqual(times)
    expect(items[2]).toMatchObject({ fromStage: { id: stages.Qualify!.id }, toStage: { id: stages.Proposal!.id } })
    expect(items[1]).toMatchObject({ subject: 'Intro call', body: 'Went well.', task: null })
  })

  it('shows the lead’s earlier activity, the conversion event and who converted, in order', async () => {
    const lead = (await rep.as.post('/leads', { fullName: 'Lena Lead', companyName: 'Lena Ltd' })).json.lead
    await rep.as.post('/activities', { kind: 'call', subject: 'Lead call', leadId: lead.id, dueOn: day(1) })
    const res = await manager.as.post(`/leads/${lead.id}/convert`, {
      version: lead.version,
      requestId: uid(),
      account: { mode: 'new', name: 'Lena Account', isCustomer: true, isSupplier: false },
      createContact: true,
      deal: { name: 'Lena job', stageId: stages.Qualify!.id, amountMinor: 100 },
    })
    expect(res.status).toBe(200)
    const items = await feed(rep, res.json.dealId)
    expect(items.map((i) => [i.type, i.origin])).toEqual([['call', 'lead'], ['system', 'pursuit']])
    expect(items[1]).toMatchObject({ body: 'Converted from a lead.', actor: { id: manager.userId } })
    expect(items[0].actor.id).toBe(rep.userId)
    // A follow-up on the lead is history here, not a task the dashboard would count.
    expect(items[0].task).toBeNull()
  })

  it('hides the pursuit from people who cannot read the account', async () => {
    const { deal } = await open(rep, 'Private feed')
    expect((await rep2.as.get(`/pursuits/${deal.id}/feed`)).status).toBe(404)
    expect([403, 404]).toContain((await hr.as.get(`/pursuits/${deal.id}/feed`)).status)
    expect((await director.as.get(`/pursuits/${deal.id}/feed`)).status).toBe(200)
    expect((await rep2.as.post(`/pursuits/${deal.id}/activities`, { kind: 'note', subject: 'Sneaky' })).status).toBe(404)
    expect(await feed(rep, deal.id)).toEqual([])
  })

  it('refuses a task with no due date, an unknown kind, an extra field, and logging on an archived pursuit', async () => {
    const { deal } = await open(rep, 'Rules')
    expect((await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'task', subject: 'No date' })).status).toBe(400)
    expect((await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'gossip', subject: 'x' })).status).toBe(400)
    expect((await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'note', subject: 'x', accountId: uid() })).status).toBe(400)
    await rep.as.post(`/deals/${deal.id}/archive`, { version: deal.version })
    expect((await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'note', subject: 'Late' })).status).toBe(400)
  })
})

describe('follow-up tasks', () => {
  it('carry owner, due date and done state, and drive the same overdue and upcoming counts as the territory dashboard', async () => {
    const { deal } = await open(rep, 'Tasks')
    const count = async () => (await director.as.get('/territory/overview?year=2031&period=Q1')).json.company.followUps
    const base = await count()
    const mk = async (dueOn: string) => (await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'task', subject: `Due ${dueOn}`, dueOn, assignedTo: rep.userId })).json.activity
    const overdue = await mk(day(-2))
    await mk(day(3))
    const items = await feed(rep, deal.id)
    const t = items.find((i) => i.subject === `Due ${day(-2)}`)
    expect(t.task).toMatchObject({ owner: { id: rep.userId }, dueOn: day(-2), doneAt: null, canComplete: true })
    expect(t.type).toBe('task')
    const mid = await count()
    expect(mid.overdue - base.overdue).toBe(1)
    expect(mid.upcoming - base.upcoming).toBe(1)
    // Completing it takes it out of the dashboard's overdue count and marks it done in the feed.
    expect((await rep.as.post(`/activities/${overdue.id}/done`, { version: overdue.version })).status).toBe(200)
    expect((await count()).overdue - base.overdue).toBe(0)
    expect((await feed(rep, deal.id)).find((i) => i.id === overdue.id).task.doneAt).not.toBeNull()
  })

  it('stay with the pursuit when it moves stage', async () => {
    const { deal } = await open(rep, 'Stage tasks')
    const task = (await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'task', subject: 'Keep me', dueOn: day(5) })).json.activity
    await rep.as.post(`/pursuits/${deal.id}/move`, { toStageId: stages.Proposal!.id, version: deal.version })
    const items = await feed(rep, deal.id)
    expect(items.map((i) => i.type)).toEqual(['task', 'stage_change'])
    expect(items[0].id).toBe(task.id)
  })
})

describe('the customer view', () => {
  it('lists pursuit activity for a customer only to people who can read it', async () => {
    const { acct, deal } = await open(rep, 'Customer view')
    await rep.as.post(`/pursuits/${deal.id}/activities`, { kind: 'call', subject: 'Call about customer view' })
    await rep.as.post(`/pursuits/${deal.id}/thread`, { body: 'Internal note' })
    const mine = (await rep.as.get(`/pursuits/feed?account=${acct.id}`)).json.feed as any[]
    expect(mine.map((i) => i.type).sort()).toEqual(['call', 'message'])
    expect(mine.every((i) => i.pursuit.id === deal.id)).toBe(true)
    expect(mine[0].at >= mine[1].at).toBe(true)
    expect((await rep2.as.get(`/pursuits/feed?account=${acct.id}`)).json.feed).toEqual([])
    expect((await director.as.get(`/pursuits/feed?account=${acct.id}`)).json.feed).toHaveLength(2)
    expect((await rep.as.get('/pursuits/feed')).status).toBe(400)
  })

  it('leaves out other customers’ pursuits', async () => {
    const a = await open(rep, 'Customer A')
    const b = await open(rep, 'Customer B')
    await rep.as.post(`/pursuits/${b.deal.id}/activities`, { kind: 'note', subject: 'Only on B' })
    expect(((await rep.as.get(`/pursuits/feed?account=${a.acct.id}`)).json.feed as any[]).some((i) => i.subject === 'Only on B')).toBe(false)
  })
})
