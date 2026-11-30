// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { todayIn } from '../../shared/dates.ts'
import { person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Synthetic names only. Region VII is in TL2 (Visayas); region III is in TL1 (Luzon).
let h: Harness
let director: Person, leadership: Person, manager: Person, rep: Person, rep2: Person, hr: Person, admin: Person
const TODAY = todayIn('Asia/Manila', new Date())
const day = (n: number) => new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1, Number(TODAY.slice(8, 10)) + n)).toISOString().slice(0, 10)
const q = <T = any>(sql: string, params: unknown[] = []) => h.db.query<T>(sql, params).then((r) => r.rows)
let stage: string
let dealB: { id: string; name: string }
let regionBy: Record<string, string>

const account = async (p: Person, name: string, region?: string) => {
  const a = (await p.as.post('/accounts', { name, isCustomer: true, isSupplier: false })).json.account
  if (region) await p.as.put(`/accounts/${a.id}/region`, { version: a.version, regionId: regionBy[region] })
  return a as { id: string }
}
const task = (p: Person, accountId: string, subject: string, dueOn: string, dealId?: string) =>
  q(`INSERT INTO activities (kind, subject, account_id, deal_id, due_on, assigned_to, created_by) VALUES ('task', $1, $2, $3, $4, $5, $5)`, [subject, accountId, dealId ?? null, dueOn, p.userId])

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  leadership = await person(h, ['leadership'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  hr = await person(h, ['hr'])
  admin = await person(h, ['admin'])
  stage = (await rep.as.get('/stages')).json.stages[0].id
  regionBy = Object.fromEntries((await rep.as.get('/regions')).json.territories.flatMap((t: { regions: { id: string; code: string }[] }) => t.regions).map((r: { id: string; code: string }) => [r.code, r.id]))
  const visayas = await account(rep, 'Alder Works', 'VII')
  const luzon = await account(rep2, 'Birch Supply', 'III')
  dealB = (await rep.as.post('/deals', { accountId: visayas.id, name: 'Alpha job', stageId: stage })).json.deal
  await task(rep, visayas.id, 'Overdue call', day(-3), dealB.id)
  await task(rep, visayas.id, 'Today visit', day(0))
  await task(rep, visayas.id, 'Soon quote', day(6), dealB.id)
  await task(rep, visayas.id, 'Later', day(7))
  await task(rep2, luzon.id, 'Luzon call', day(-1))
  await q(`INSERT INTO activities (kind, subject, account_id, due_on, assigned_to, created_by, done_at, done_by) VALUES ('task', 'Done one', $1, $2, $3, $3, now(), $3)`, [visayas.id, day(-2), rep.userId])
  await q(`INSERT INTO activities (kind, subject, account_id, due_on, assigned_to, created_by, is_sample) VALUES ('task', 'Sample one', $1, $2, $3, $3, true)`, [visayas.id, day(-2), rep.userId])
})
afterAll(() => h.close())

describe('which territories a person may open', () => {
  it('gives company-wide readers all three, and others only where they can read a customer', async () => {
    for (const p of [director, leadership]) expect((await p.as.get('/territory/access')).json.territories.map((t: { id: string }) => t.id)).toEqual(['TL1', 'TL2', 'TL3'])
    expect((await rep.as.get('/territory/access')).json.territories.map((t: { id: string }) => t.id)).toEqual(['TL2'])
    expect((await rep2.as.get('/territory/access')).json.territories.map((t: { id: string }) => t.id)).toEqual(['TL1'])
    expect((await manager.as.get('/territory/access')).json.territories.map((t: { id: string }) => t.id)).toEqual(['TL2'])
  })

  it('gives nothing to someone who reads no accounts', async () => {
    for (const p of [hr, admin]) expect((await p.as.get('/territory/access')).status).toBe(403)
  })

  it('refuses a direct request for a territory the person cannot open, with no figures', async () => {
    const own = await rep.as.get('/territory/overview?year=2031&period=Q1&territory=TL2')
    expect(own.status).toBe(200)
    const other = await rep.as.get('/territory/overview?year=2031&period=Q1&territory=TL1')
    expect(other.status).toBe(403)
    expect(JSON.stringify(other.json)).not.toMatch(/booked|pipeline|Birch/)
    expect((await rep.as.get('/territory/follow-ups?territory=TL1')).status).toBe(403)
    expect((await rep.as.get('/territory/overview?year=2031&territory=TL3')).status).toBe(403)
    expect((await director.as.get('/territory/overview?year=2031&territory=TL3')).status).toBe(200)
    expect((await rep.as.get('/territory/overview?year=2031&territory=TL9')).status).toBe(400)
  })
})

describe('access follows the customers a person can read', () => {
  it('gives nothing for a customer with no region, and takes access away when the customer moves out', async () => {
    const solo = await person(h, ['sales_rep'], { manager })
    const bare = await account(solo, 'Cedar Works')
    expect((await solo.as.get('/territory/access')).json.territories).toEqual([])
    expect((await solo.as.get('/territory/overview?year=2031&territory=TL1')).status).toBe(403)
    await solo.as.put(`/accounts/${bare.id}/region`, { version: (await solo.as.get(`/accounts/${bare.id}`)).json.account.version, regionId: regionBy.III })
    expect((await solo.as.get('/territory/access')).json.territories.map((t: { id: string }) => t.id)).toEqual(['TL1'])
    await solo.as.put(`/accounts/${bare.id}/region`, { version: (await solo.as.get(`/accounts/${bare.id}`)).json.account.version, regionId: regionBy.VII })
    expect((await solo.as.get('/territory/access')).json.territories.map((t: { id: string }) => t.id)).toEqual(['TL2'])
    expect((await solo.as.get('/territory/follow-ups?territory=TL1')).status).toBe(403)
  })

  it('gives nothing for a territory whose only customer is archived', async () => {
    const solo = await person(h, ['sales_rep'], { manager })
    const gone = await account(solo, 'Dune Works', 'III')
    expect((await solo.as.get('/territory/access')).json.territories).toHaveLength(1)
    await solo.as.post(`/accounts/${gone.id}/archive`, { version: (await solo.as.get(`/accounts/${gone.id}`)).json.account.version })
    expect((await solo.as.get('/territory/access')).json.territories).toEqual([])
  })

  it('keeps one rep out of another rep’s follow-ups in the same territory', async () => {
    const other = await account(rep2, 'Elm Works', 'VII')
    await task(rep2, other.id, 'Elm follow-up', day(1))
    expect((await rep.as.get('/territory/follow-ups?territory=TL2')).json.items.map((i: { subject: string }) => i.subject)).not.toContain('Elm follow-up')
    expect((await rep2.as.get('/territory/follow-ups?territory=TL2')).json.items.map((i: { subject: string }) => i.subject)).toEqual(['Elm follow-up'])
    expect((await director.as.get('/territory/follow-ups?territory=TL2')).json.items.map((i: { subject: string }) => i.subject)).toContain('Elm follow-up')
    await q("DELETE FROM activities WHERE subject = 'Elm follow-up'")
  })
})

describe('the follow-up list', () => {
  it('lists overdue, due today and the next six days with their pursuit, and leaves out later, done and sample ones', async () => {
    const res = await director.as.get('/territory/follow-ups?territory=TL2')
    expect(res.status).toBe(200)
    expect(res.json.items.map((i: { subject: string; group: string }) => [i.subject, i.group])).toEqual([
      ['Overdue call', 'overdue'],
      ['Today visit', 'today'],
      ['Soon quote', 'upcoming'],
    ])
    expect(res.json.total).toBe(3)
    expect(res.json.items[0]).toMatchObject({ pursuit: { id: dealB.id, name: 'Alpha job' }, owner: { id: rep.userId }, dueOn: day(-3) })
    expect(res.json.items[1].pursuit).toBeNull()
  })

  it('counts exactly what the dashboard counts', async () => {
    const list = (await director.as.get('/territory/follow-ups?territory=TL2')).json.items as { group: string }[]
    const counts = by((await director.as.get('/territory/overview?year=2031&period=Q1')).json, 'TL2').followUps
    expect(list.filter((i) => i.group === 'overdue')).toHaveLength(counts.overdue)
    expect(list.filter((i) => i.group === 'today')).toHaveLength(counts.today)
    expect(list.filter((i) => i.group === 'upcoming')).toHaveLength(counts.upcoming)
  })

  it('shows a rep only the follow-ups on customers they can read', async () => {
    expect((await rep.as.get('/territory/follow-ups?territory=TL2')).json.total).toBe(3)
    expect((await rep2.as.get('/territory/follow-ups?territory=TL1')).json.items.map((i: { subject: string }) => i.subject)).toEqual(['Luzon call'])
    expect((await director.as.get('/territory/follow-ups?territory=TL1')).json.items).toHaveLength(1)
  })

  it('needs a valid territory', async () => {
    expect((await director.as.get('/territory/follow-ups')).status).toBe(400)
    expect((await director.as.get('/territory/follow-ups?territory=TL7')).status).toBe(400)
  })
})

const by = (res: { territories: { id: string }[] }, id: string) => res.territories.find((t) => t.id === id) as any
