// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLES, type Role } from '../../shared/access.ts'
import { auditFor, person, startHarness, type Harness, type Person } from '../test/harness.ts'

let h: Harness
let ops: Person
const byRole = {} as Record<Role, Person>
const READERS: Role[] = ['sales_rep', 'sales_manager', 'director', 'operations', 'finance_staff', 'finance_approver', 'leadership']
const NIL = '00000000-0000-4000-8000-000000000000'

beforeAll(async () => {
  h = await startHarness()
  for (const r of ROLES) byRole[r] = await person(h, [r])
  ops = byRole.operations
})
afterAll(() => h.close())

const body = (sku: string, over: Record<string, unknown> = {}) => ({ sku, name: `Item ${sku}`, kind: 'goods', ...over })
async function make(sku: string, over: Record<string, unknown> = {}) {
  const res = await ops.as.post('/operations/items', body(sku, over))
  if (res.status !== 201) throw new Error(`${sku}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json.item as { id: string; version: number; sku: string }
}

describe('access matrix', () => {
  it('lets readers list and read, and refuses everyone else with 403', async () => {
    const item = await make('MATRIX-1')
    for (const r of ROLES) {
      const list = await byRole[r].as.get('/operations/items')
      const one = await byRole[r].as.get(`/operations/items/${item.id}`)
      expect([r, list.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
      expect([r, one.status]).toEqual([r, READERS.includes(r) ? 200 : 403])
    }
  })

  it('lets only operations write, and answers 403 before looking at the body or id', async () => {
    const item = await make('MATRIX-2')
    for (const r of ROLES.filter((x) => x !== 'operations')) {
      const p = byRole[r].as
      expect([r, (await p.post('/operations/items', body(`W-${r}`))).status]).toEqual([r, 403])
      expect([r, (await p.post('/operations/items', { nonsense: true })).status]).toEqual([r, 403])
      expect([r, (await p.patch(`/operations/items/${item.id}`, { version: 1, name: 'x' })).status]).toEqual([r, 403])
      expect([r, (await p.patch(`/operations/items/not-an-id`, {})).status]).toEqual([r, 403])
      expect([r, (await p.post(`/operations/items/${item.id}/archive`, { version: 1 })).status]).toEqual([r, 403])
      expect([r, (await p.post(`/operations/items/${item.id}/restore`, { version: 1 })).status]).toEqual([r, 403])
    }
    expect((await ops.as.post('/operations/items', body('W-ok'))).status).toBe(201)
  })

  it('answers 404 for a missing or malformed id when allowed', async () => {
    expect((await ops.as.get(`/operations/items/${NIL}`)).status).toBe(404)
    expect((await ops.as.get('/operations/items/not-an-id')).status).toBe(404)
    expect((await byRole.sales_rep.as.get(`/operations/items/${NIL}`)).status).toBe(404)
  })
})

describe('create and update', () => {
  it('creates with defaults and audits values', async () => {
    const res = await ops.as.post('/operations/items', body('CRE-1', { salePriceMinor: 125050, reorderLevelMilli: '2500', uom: 'kg', tracksStock: true }))
    expect(res.status).toBe(201)
    expect(res.json.item).toMatchObject({ sku: 'CRE-1', kind: 'goods', uom: 'kg', tracksStock: true, salePriceMinor: 125050, reorderLevelMilli: '2500', currency: 'PHP', version: 1, archivedAt: null, canEdit: true })
    const log = await auditFor(h, res.json.item.id)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'item.created', actor_id: ops.userId })
    expect(log[0]!.changes).toMatchObject({ sku: [null, 'CRE-1'], salePriceMinor: [null, 125050] })
    const plain = (await ops.as.post('/operations/items', body('CRE-2'))).json.item
    expect(plain).toMatchObject({ uom: 'pc', tracksStock: false, salePriceMinor: null, reorderLevelMilli: null })
    expect((await byRole.sales_rep.as.get(`/operations/items/${plain.id}`)).json.item.canEdit).toBe(false)
  })

  it('rejects unknown keys and bad input with field messages', async () => {
    for (const bad of [
      { ...body('BAD-1'), cost: 5 },
      body('has space'),
      body('BAD-2', { kind: 'thing' }),
      body('BAD-3', { name: '' }),
      body('BAD-4', { reorderLevelMilli: '-1' }),
      body('BAD-5', { reorderLevelMilli: 5 }),
      body('BAD-6', { reorderLevelMilli: '1000000000001' }),
      body('BAD-7', { salePriceMinor: 1.5 }),
      body('BAD-8', { salePriceMinor: -1 }),
    ]) {
      const res = await ops.as.post('/operations/items', bad)
      expect([JSON.stringify(bad), res.status]).toEqual([JSON.stringify(bad), 400])
    }
  })

  it('caps the price and accepts the cap and zero', async () => {
    expect((await ops.as.post('/operations/items', body('PRICE-BIG', { salePriceMinor: 100_000_000_000_001 }))).status).toBe(400)
    expect((await ops.as.post('/operations/items', body('PRICE-MAX', { salePriceMinor: 100_000_000_000_000 }))).json.item.salePriceMinor).toBe(100_000_000_000_000)
    expect((await ops.as.post('/operations/items', body('PRICE-0', { salePriceMinor: 0 }))).json.item.salePriceMinor).toBe(0)
    expect((await ops.as.post('/operations/items', body('MILLI-MAX', { reorderLevelMilli: '1000000000000' }))).status).toBe(201)
  })

  it('tracks stock only for goods', async () => {
    const res = await ops.as.post('/operations/items', body('SVC-1', { kind: 'service', tracksStock: true }))
    expect(res.status).toBe(400)
    expect(res.json.fields.tracksStock).toBeTruthy()
    const svc = await make('SVC-2', { kind: 'service' })
    const flip = await ops.as.patch(`/operations/items/${svc.id}`, { version: svc.version, tracksStock: true })
    expect(flip.status).toBe(400)
    const goods = await make('GDS-1', { tracksStock: true })
    const toService = await ops.as.patch(`/operations/items/${goods.id}`, { version: goods.version, kind: 'service' })
    expect(toService.status).toBe(400)
    const both = await ops.as.patch(`/operations/items/${goods.id}`, { version: goods.version, kind: 'service', tracksStock: false })
    expect(both.status).toBe(200)
    expect(both.json.item).toMatchObject({ kind: 'service', tracksStock: false })
  })

  it('keeps SKUs unique ignoring case, archived items included', async () => {
    const a = await make('Sku-Dup')
    const dup = await ops.as.post('/operations/items', body('SKU-DUP'))
    expect(dup.status).toBe(400)
    expect(dup.json.fields.sku).toMatch(/already used/)
    await ops.as.post(`/operations/items/${a.id}/archive`, { version: a.version })
    expect((await ops.as.post('/operations/items', body('sku-dup'))).status).toBe(400)
    const other = await make('SKU-OTHER')
    const rename = await ops.as.patch(`/operations/items/${other.id}`, { version: other.version, sku: 'sku-DUP' })
    expect(rename.status).toBe(400)
    // Changing only the case of its own SKU is fine.
    const own = await ops.as.patch(`/operations/items/${other.id}`, { version: other.version, sku: 'sku-other' })
    expect(own.status).toBe(200)
    expect(own.json.item.sku).toBe('sku-other')
  })

  it('updates with a version, audits before and after, and answers 409 with the current record', async () => {
    const it0 = await make('UPD-1', { salePriceMinor: 1000 })
    const ok = await ops.as.patch(`/operations/items/${it0.id}`, { version: 1, name: 'Renamed', salePriceMinor: 2000, description: 'Plain text' })
    expect(ok.status).toBe(200)
    expect(ok.json.item).toMatchObject({ name: 'Renamed', salePriceMinor: 2000, version: 2 })
    const stale = await ops.as.patch(`/operations/items/${it0.id}`, { version: 1, name: 'Mine' })
    expect(stale.status).toBe(409)
    expect(stale.json.current).toMatchObject({ id: it0.id, name: 'Renamed', version: 2 })
    expect((await ops.as.get(`/operations/items/${it0.id}`)).json.item.name).toBe('Renamed')
    const cleared = await ops.as.patch(`/operations/items/${it0.id}`, { version: 2, salePriceMinor: null })
    expect(cleared.json.item.salePriceMinor).toBeNull()
    const log = await auditFor(h, it0.id)
    expect(log.map((e) => e.action)).toEqual(['item.created', 'item.updated', 'item.updated'])
    expect(log[1]!.changes).toMatchObject({ name: ['Item UPD-1', 'Renamed'], salePriceMinor: [1000, 2000] })
    expect(log[2]!.changes).toEqual({ salePriceMinor: [2000, null] })
    expect((await ops.as.patch(`/operations/items/${it0.id}`, { version: 3 })).status).toBe(400)
  })
})

describe('archive and restore', () => {
  it('hides archived items, blocks edits until restored, and audits both', async () => {
    const it0 = await make('ARC-1')
    const arch = await ops.as.post(`/operations/items/${it0.id}/archive`, { version: 1 })
    expect(arch.status).toBe(200)
    expect(arch.json.item.archivedAt).toBeTruthy()
    const open = (await ops.as.get('/operations/items?q=ARC-1')).json.items
    expect(open).toHaveLength(0)
    const archived = (await ops.as.get('/operations/items?q=ARC-1&archived=true')).json.items
    expect(archived.map((i: { id: string }) => i.id)).toEqual([it0.id])
    expect((await ops.as.patch(`/operations/items/${it0.id}`, { version: 2, name: 'x' })).status).toBe(400)
    expect((await ops.as.post(`/operations/items/${it0.id}/archive`, { version: 1 })).status).toBe(409)
    const rest = await ops.as.post(`/operations/items/${it0.id}/restore`, { version: 2 })
    expect(rest.status).toBe(200)
    expect(rest.json.item).toMatchObject({ archivedAt: null, version: 3 })
    expect((await auditFor(h, it0.id)).map((e) => e.action)).toEqual(['item.created', 'item.archived', 'item.restored'])
    expect((await ops.as.post(`/operations/items/${it0.id}/restore`, { version: 1 })).status).toBe(409)
  })
})

describe('list, filters and paging', () => {
  it('filters by kind, escaped search on SKU and name, and pages with a total', async () => {
    for (let i = 1; i <= 5; i++) await make(`PG-${i}`, { name: `Paged widget ${i}` })
    await make('PG-S', { kind: 'service', name: 'Paged service' })
    await make('PG_PCT', { name: '100% real' })
    const all = await ops.as.get('/operations/items?q=PG&limit=2')
    expect(all.json.items).toHaveLength(2)
    expect(all.json.total).toBe(7)
    const page3 = await ops.as.get('/operations/items?q=PG&limit=2&offset=4')
    expect(page3.json.items).toHaveLength(2)
    const first = all.json.items.map((i: { id: string }) => i.id)
    const second = (await ops.as.get('/operations/items?q=PG&limit=2&offset=2')).json.items.map((i: { id: string }) => i.id)
    expect(new Set([...first, ...second, ...page3.json.items.map((i: { id: string }) => i.id)]).size).toBe(6)
    expect((await ops.as.get('/operations/items?q=PG&kind=service')).json.items.map((i: { sku: string }) => i.sku)).toEqual(['PG-S'])
    expect((await ops.as.get('/operations/items?q=widget%203')).json.items.map((i: { sku: string }) => i.sku)).toEqual(['PG-3'])
    // A wildcard is literal.
    expect((await ops.as.get('/operations/items?q=%25')).json.items.map((i: { sku: string }) => i.sku)).toEqual(['PG_PCT'])
    expect((await ops.as.get('/operations/items?q=_')).json.items.map((i: { sku: string }) => i.sku)).toEqual(['PG_PCT'])
    expect((await ops.as.get('/operations/items?limit=0')).status).toBe(400)
    expect((await ops.as.get('/operations/items?kind=thing')).status).toBe(400)
  })
})
