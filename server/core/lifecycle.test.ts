// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { person, startHarness, type Harness, type Person } from '../test/harness.ts'

// Synthetic names only.
let h: Harness
let director: Person, manager: Person, rep: Person, rep2: Person
let stages: Record<string, { id: string }>
let regionId: string

const q = <T = any>(sql: string, params: unknown[] = []) => h.db.query<T>(sql, params).then((r) => r.rows)
const uid = () => crypto.randomUUID()
const newLead = async (p: Person, fullName: string) => {
  const res = await p.as.post('/leads', { fullName, companyName: `${fullName} Ltd`, email: `${fullName.split(' ')[0]!.toLowerCase()}@lead.test` })
  if (res.status !== 201) throw new Error(`${res.status} ${JSON.stringify(res.json)}`)
  return res.json.lead as { id: string; version: number }
}
const body = (l: { version: number }, extra: Record<string, unknown> = {}) => ({
  version: l.version,
  account: { mode: 'new', name: `Acct ${uid().slice(0, 8)}`, isCustomer: true, isSupplier: false },
  createContact: true,
  deal: { name: 'Plant upgrade', stageId: stages.Qualify!.id, amountMinor: 500_000 },
  ...extra,
})
const threadOf = async (p: Person, dealId: string) => (await p.as.get(`/pursuits/${dealId}/thread`)).json.thread as { kind: string; body: string | null; actor: { id: string } }[]

beforeAll(async () => {
  h = await startHarness({ COMPANY_TIMEZONE: 'Asia/Manila' })
  director = await person(h, ['director'])
  manager = await person(h, ['sales_manager'], { manager: director })
  rep = await person(h, ['sales_rep'], { manager })
  rep2 = await person(h, ['sales_rep'], { manager: director })
  const found = (await rep.as.get('/stages')).json.stages as { id: string; name: string }[]
  stages = Object.fromEntries(found.map((s) => [s.name, s]))
  regionId = (await rep.as.get('/regions')).json.territories[1].regions[0].id
})
afterAll(() => h.close())

describe('lead conversion retries', () => {
  it('answers a repeat of the same request with the first result and creates nothing more', async () => {
    const l = await newLead(rep, 'Rita Retry')
    const requestId = uid()
    const b = body(l, { requestId })
    const first = await rep.as.post(`/leads/${l.id}/convert`, b)
    const again = await rep.as.post(`/leads/${l.id}/convert`, b)
    expect([first.status, again.status]).toEqual([200, 200])
    expect(first.json.replayed).toBe(false)
    expect(again.json.replayed).toBe(true)
    expect(again.json.dealId).toBe(first.json.dealId)
    expect(again.json.accountId).toBe(first.json.accountId)
    expect((await q('SELECT count(*)::int AS n FROM deals WHERE source_lead_id = $1', [l.id]))[0].n).toBe(1)
  })

  it('creates one pursuit when the same request arrives in parallel', async () => {
    const l = await newLead(rep, 'Pia Parallel')
    const b = body(l, { requestId: uid() })
    const res = await Promise.all([1, 2, 3].map(() => rep.as.post(`/leads/${l.id}/convert`, b)))
    expect(res.map((r) => r.status)).toEqual([200, 200, 200])
    expect(new Set(res.map((r) => r.json.dealId)).size).toBe(1)
    expect((await q('SELECT count(*)::int AS n FROM deals WHERE source_lead_id = $1', [l.id]))[0].n).toBe(1)
    expect(res.filter((r) => r.json.replayed === false)).toHaveLength(1)
    expect((await q('SELECT count(*)::int AS n FROM contacts WHERE account_id = $1', [res[0]!.json.accountId]))[0].n).toBe(1)
    expect((await q('SELECT count(*)::int AS n FROM accounts WHERE name = $1', [b.account.name]))[0].n).toBe(1)
  })

  it('refuses a different request on a lead that is already converted', async () => {
    const l = await newLead(rep, 'Dev Different')
    expect((await rep.as.post(`/leads/${l.id}/convert`, body(l, { requestId: uid() }))).status).toBe(200)
    expect((await rep.as.post(`/leads/${l.id}/convert`, body(l, { requestId: uid() }))).status).toBe(409)
    expect((await rep.as.post(`/leads/${l.id}/convert`, body(l))).status).toBe(409)
  })

  it('replays only for the person who converted, and refuses a request id reused on another lead', async () => {
    const l = await newLead(rep, 'Ria Replay')
    const requestId = uid()
    expect((await rep.as.post(`/leads/${l.id}/convert`, body(l, { requestId }))).status).toBe(200)
    expect((await manager.as.post(`/leads/${l.id}/convert`, body(l, { requestId }))).status).toBe(409)
    const other = await newLead(rep, 'Otto Other')
    expect((await rep.as.post(`/leads/${other.id}/convert`, body(other, { requestId }))).status).toBe(409)
    expect((await rep.as.get(`/leads/${other.id}`)).json.lead.status).toBe('new')
  })

  it('does not let another person replay a conversion they cannot see', async () => {
    const l = await newLead(rep, 'Sam Secret')
    const b = body(l, { requestId: uid() })
    expect((await rep.as.post(`/leads/${l.id}/convert`, b)).status).toBe(200)
    expect([403, 404]).toContain((await rep2.as.post(`/leads/${l.id}/convert`, b)).status)
  })
})

describe('what a conversion records', () => {
  it('records who converted and when, keeps the owner, and writes a system entry in the thread', async () => {
    const l = await newLead(rep, 'Cora Convert')
    const res = await manager.as.post(`/leads/${l.id}/convert`, body(l, { requestId: uid() }))
    expect(res.status).toBe(200)
    const [row] = await q('SELECT converted_by, converted_at, owner_id FROM leads WHERE id = $1', [l.id])
    expect(row.converted_by).toBe(manager.userId)
    expect(row.converted_at).not.toBeNull()
    expect(row.owner_id).toBe(rep.userId)
    expect((await rep.as.get(`/deals/${res.json.dealId}`)).json.deal.owner.id).toBe(rep.userId)
    const entry = (await threadOf(rep, res.json.dealId)).find((e) => e.kind === 'system')
    expect(entry).toMatchObject({ body: 'Converted from a lead.', actor: { id: manager.userId } })
  })

  it('sets the region of a new account, which gives it a territory', async () => {
    const l = await newLead(rep, 'Rhea Region')
    const res = await rep.as.post(`/leads/${l.id}/convert`, body(l, { regionId }))
    expect(res.status).toBe(200)
    expect((await q('SELECT region_id FROM accounts WHERE id = $1', [res.json.accountId]))[0].region_id).toBe(regionId)
  })

  it('links an existing contact on the chosen account instead of creating one', async () => {
    const acct = (await rep.as.post('/accounts', { name: 'Existing Co', isCustomer: true, isSupplier: false })).json.account
    const contact = (await rep.as.post('/contacts', { accountId: acct.id, fullName: 'Ed Existing' })).json.contact
    const l = await newLead(rep, 'Ned New')
    const res = await rep.as.post(`/leads/${l.id}/convert`, body(l, { account: { mode: 'existing', accountId: acct.id }, createContact: false, contactId: contact.id }))
    expect(res.status).toBe(200)
    expect(res.json.contactId).toBe(contact.id)
    expect((await q('SELECT count(*)::int AS n FROM contacts WHERE account_id = $1', [acct.id]))[0].n).toBe(1)
  })

  it('refuses a contact from another account and leaves nothing behind', async () => {
    const mine = (await rep.as.post('/accounts', { name: 'Mine Co', isCustomer: true, isSupplier: false })).json.account
    const other = (await rep.as.post('/accounts', { name: 'Other Co', isCustomer: true, isSupplier: false })).json.account
    const stray = (await rep.as.post('/contacts', { accountId: other.id, fullName: 'Stray Person' })).json.contact
    const l = await newLead(rep, 'Wes Wrong')
    const before = (await q('SELECT count(*)::int AS n FROM deals'))[0].n
    const res = await rep.as.post(`/leads/${l.id}/convert`, body(l, { account: { mode: 'existing', accountId: mine.id }, createContact: false, contactId: stray.id }))
    expect(res.status).toBe(400)
    expect((await q('SELECT count(*)::int AS n FROM deals'))[0].n).toBe(before)
    expect((await rep.as.get(`/leads/${l.id}`)).json.lead.status).toBe('new')
  })

  it('keeps the lead’s own activity history readable from the converted pursuit’s lead', async () => {
    const l = await newLead(rep, 'Hana History')
    const act = await rep.as.post('/activities', { kind: 'call', subject: 'First call', leadId: l.id })
    expect(act.status).toBe(201)
    const res = await rep.as.post(`/leads/${l.id}/convert`, body(l))
    expect(res.status).toBe(200)
    const [row] = await q('SELECT lead_id, account_id FROM activities WHERE id = $1', [act.json.activity.id])
    expect(row.lead_id).toBe(l.id)
    expect(row.account_id).toBeNull()
  })
})

describe('stage moves', () => {
  const makeDeal = async (p: Person, name: string) => {
    const acct = (await p.as.post('/accounts', { name: `${name} Co`, isCustomer: true, isSupplier: false })).json.account
    const deal = (await p.as.post('/deals', { accountId: acct.id, name, stageId: stages.Qualify!.id })).json.deal
    return { acct, deal }
  }
  const move = (p: Person, id: string, toStageId: string, version: number) => p.as.post(`/pursuits/${id}/move`, { toStageId, version })
  const stageChanges = async (id: string) => (await q("SELECT count(*)::int AS n FROM pursuit_thread WHERE deal_id = $1 AND kind = 'stage_change'", [id]))[0].n

  it('moves a pursuit and logs actor and stages once', async () => {
    const { deal } = await makeDeal(rep, 'Plain move')
    const res = await move(rep, deal.id, stages.Proposal!.id, deal.version)
    expect(res.status).toBe(200)
    expect(res.json.deal.stage.id).toBe(stages.Proposal!.id)
    expect(await stageChanges(deal.id)).toBe(1)
  })

  it('refuses a stale version and leaves the stage as it was', async () => {
    const { deal } = await makeDeal(rep, 'Stale move')
    await move(rep, deal.id, stages.Proposal!.id, deal.version)
    const res = await move(rep, deal.id, stages.Negotiation!.id, deal.version)
    expect(res.status).toBe(409)
    expect((await rep.as.get(`/deals/${deal.id}`)).json.deal.stage.id).toBe(stages.Proposal!.id)
    expect(await stageChanges(deal.id)).toBe(1)
  })

  it('refuses a move by someone who cannot edit the account', async () => {
    const { deal } = await makeDeal(rep, 'Not yours')
    expect([403, 404]).toContain((await move(rep2, deal.id, stages.Proposal!.id, deal.version)).status)
    expect(await stageChanges(deal.id)).toBe(0)
  })

  it('refuses a move of an archived pursuit, or into an unknown stage', async () => {
    const { deal } = await makeDeal(rep, 'Archived move')
    const arch = (await rep.as.post(`/deals/${deal.id}/archive`, { version: deal.version })).json.deal
    const res = await move(rep, deal.id, stages.Proposal!.id, arch.version)
    expect(res.status).toBe(422)
    expect(res.json.fields.stageId).toMatch(/Restore/)
    const { deal: d2 } = await makeDeal(rep, 'Unknown stage')
    expect((await move(rep, d2.id, uid(), d2.version)).status).toBe(400)
    expect(await stageChanges(deal.id)).toBe(0)
    expect(await stageChanges(d2.id)).toBe(0)
  })

  describe('entering PO', () => {
    let poStage: string
    beforeAll(async () => {
      poStage = stages.Negotiation!.id // stands in for the PO stage until the stage names are decided
      await q(`INSERT INTO classification_config (key, value) VALUES ('po_requirements', $1)`, [JSON.stringify({ stageId: poStage, requireCustomerPo: true })])
    })
    afterAll(() => q(`DELETE FROM classification_config WHERE key = 'po_requirements'`))

    const order = async (accountId: string, dealId: string, opts: { po?: { no: string; date: string }; cancel?: boolean }) => {
      const [o] = await q<{ id: string }>(
        `INSERT INTO sales_orders (account_id, request_id, request_hash, ordered_on, created_by, deal_id) VALUES ($1, gen_random_uuid(), repeat('a', 64), '2031-01-05', $2, $3) RETURNING id`,
        [accountId, rep.userId, dealId],
      )
      await q(`INSERT INTO sales_order_lines (order_id, line_no, description, quantity_milli, unit_price_minor, line_total_minor) VALUES ($1, 1, 'L', 1000, 100, 100)`, [o!.id])
      if (opts.po) await q(`INSERT INTO sales_order_customer_pos (order_id, customer_po_no, customer_po_date) VALUES ($1, $2, $3)`, [o!.id, opts.po.no, opts.po.date])
      await q(`INSERT INTO operations_counters (kind, last_number) VALUES ('sales_order', 9000) ON CONFLICT (kind) DO UPDATE SET last_number = operations_counters.last_number + 1`)
      const n = (await q<{ last_number: number }>(`SELECT last_number FROM operations_counters WHERE kind = 'sales_order'`))[0]!.last_number
      await q(`UPDATE sales_orders SET status = 'confirmed', number = $2, version = version + 1 WHERE id = $1`, [o!.id, n])
      if (opts.cancel) await q(`UPDATE sales_orders SET status = 'cancelled', version = version + 1 WHERE id = $1`, [o!.id])
    }

    it('refuses with the reason when no sales order carries a customer PO, and changes nothing', async () => {
      const { deal } = await makeDeal(rep, 'PO missing')
      const res = await move(rep, deal.id, poStage, deal.version)
      expect(res.status).toBe(422)
      expect(res.json.fields.stageId).toMatch(/customer PO/)
      expect((await rep.as.get(`/deals/${deal.id}`)).json.deal).toMatchObject({ stage: { id: stages.Qualify!.id }, version: deal.version })
      expect(await stageChanges(deal.id)).toBe(0)
    })

    it('applies the same rule to a plain deal update, so the board cannot be bypassed', async () => {
      const { deal } = await makeDeal(rep, 'PO bypass')
      const res = await rep.as.patch(`/deals/${deal.id}`, { version: deal.version, stageId: poStage })
      expect(res.status).toBe(422)
      expect(await stageChanges(deal.id)).toBe(0)
    })

    it('refuses an order with no customer PO row, or a cancelled order', async () => {
      const a = await makeDeal(rep, 'PO none')
      await order(a.acct.id, a.deal.id, {})
      expect((await move(rep, a.deal.id, poStage, a.deal.version)).status).toBe(422)
      const b = await makeDeal(rep, 'PO cancelled')
      await order(b.acct.id, b.deal.id, { po: { no: 'PO-2', date: '2031-02-01' }, cancel: true })
      expect((await move(rep, b.deal.id, poStage, b.deal.version)).status).toBe(422)
    })

    it('refuses to create a pursuit directly in PO, by a new deal or by a conversion', async () => {
      const acct = (await rep.as.post('/accounts', { name: 'Direct PO Co', isCustomer: true, isSupplier: false })).json.account
      expect((await rep.as.post('/deals', { accountId: acct.id, name: 'Direct', stageId: poStage })).status).toBe(422)
      const l = await newLead(rep, 'Dan Direct')
      expect((await rep.as.post(`/leads/${l.id}/convert`, body(l, { deal: { name: 'Direct', stageId: poStage, amountMinor: 1 } }))).status).toBe(422)
      expect((await rep.as.get(`/leads/${l.id}`)).json.lead.status).toBe('new')
    })

    it('allows the move once a linked order has a customer PO number and date, and other stages stay free', async () => {
      const { acct, deal } = await makeDeal(rep, 'PO ready')
      expect((await move(rep, deal.id, stages.Proposal!.id, deal.version)).status).toBe(200)
      const now = (await rep.as.get(`/deals/${deal.id}`)).json.deal
      await order(acct.id, deal.id, { po: { no: 'PO-3', date: '2031-02-01' } })
      const res = await move(rep, deal.id, poStage, now.version)
      expect(res.status).toBe(200)
      expect(res.json.deal.stage.id).toBe(poStage)
    })
  })
})
