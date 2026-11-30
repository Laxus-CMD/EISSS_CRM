import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ApiError, get, post } from '@/lib/api'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { DemoShell } from './DemoShell'
import { NOT_IN_DEMO, PERSONAS, READ_ONLY_MESSAGE, session } from './handler'
import { installDemo } from './install'

const missed: string[] = []
const errors: string[] = []
const onError = (e: ErrorEvent) => errors.push(e.message)

beforeAll(() => {
  installDemo()
  const demoFetch = window.fetch
  window.fetch = async (input, init) => {
    const res = await demoFetch(input, init)
    if (res.status === 404 && ((await res.clone().json()) as { error?: string }).error === NOT_IN_DEMO) missed.push(String(input))
    return res
  }
})
beforeEach(() => {
  window.location.hash = ''
  session.persona = 'all'
  session.signedIn = true
  missed.length = 0
  errors.length = 0
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
  window.addEventListener('error', onError)
})
afterEach(() => window.removeEventListener('error', onError))

async function walk(hash: string) {
  window.location.hash = hash
  render(<DemoShell />)
  await screen.findByRole('navigation', { name: 'Main menu' })
  await waitFor(() => {
    for (const s of document.querySelectorAll('[role="status"]')) expect(s.textContent).not.toMatch(/…$/)
  })
  expect(screen.getByRole('region', { name: 'Demo notice' })).toHaveTextContent('Demo with synthetic data. Nothing is saved. Read only.')
  expect(document.querySelector('[data-state="error"]'), `${hash} shows an error`).toBeNull()
  expect(errors).toEqual([])
  expect(missed).toEqual([])
}

describe('every page, for every role', () => {
  const pages = ['overview', 'leads', 'deals', 'accounts', 'employees', 'accounting', 'operations', 'territory', 'pursuits', 'admin']
  for (const persona of PERSONAS) {
    it.each(pages)(`${persona.label}: #/%s`, async (page) => {
      session.persona = persona.id
      await walk(`#/${page}`)
    })
  }
})

describe('every tab and detail screen', () => {
  const ID = (kind: number, n: number) => `${kind.toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
  const hashes = [
    ...['periods', 'journals', 'documents', 'chart', 'tax-rates', 'mappings', 'reports'].flatMap((t) => [`#/accounting/${ID(12, 1)}/${t}`, `#/accounting/${ID(12, 2)}/${t}`]),
    '#/operations/items', '#/operations/stock', '#/operations/quotes', '#/operations/orders', '#/operations/purchasing', '#/operations/suppliers', '#/operations/projects', `#/operations/projects/${ID(25, 1)}`,
    '#/pursuits?view=table', '#/pursuits?view=table&group=customer&sort=amount', '#/pursuits?territory=TL2&year=2026', `#/pursuits/${ID(8, 1)}`, `#/pursuits/${ID(8, 3)}?view=table`,
    '#/territory/luzon', '#/territory/visayas?year=2026&period=Q2', '#/territory/mindanao',
    '#/admin/audit', '#/admin/import', '#/admin/stages', '#/employees/departments',
    `#/accounts/${ID(4, 1)}`, `#/accounts/${ID(4, 7)}`, `#/leads/${ID(6, 1)}`, `#/employees/${ID(2, 2)}`,
  ]
  it.each(hashes)('%s', async (hash) => {
    await walk(hash)
  })
})

describe('the demo', () => {
  it('profiles each territory so its regions add up to the booked sales and pipeline of the overview', async () => {
    for (const period of ['Q1', 'Q4', 'FY']) {
      const overview = await get<{ territories: { id: string; booked: { totalMinor: number; orders: number }; pipeline: { totalMinor: number; pursuits: number } }[] }>(`/territory/overview?year=2026&period=${period}`)
      for (const id of ['TL1', 'TL2', 'TL3']) {
        const p = await get<{ regions: { bookedMinor: number; bookedOrders: number; pipelineMinor: number; openPursuits: number; customers: number }[]; customers: { total: number }; conversion: { created: number; withPo: number; lost: number; inProgress: number } }>(`/territory/profile?territory=${id}&year=2026&period=${period}`)
        const o = overview.territories.find((t) => t.id === id)!
        const sum = (f: (r: (typeof p.regions)[number]) => number) => p.regions.reduce((a, r) => a + f(r), 0)
        expect(sum((r) => r.bookedMinor), `${id} ${period} booked`).toBe(o.booked.totalMinor)
        expect(sum((r) => r.bookedOrders), `${id} ${period} orders`).toBe(o.booked.orders)
        expect(sum((r) => r.pipelineMinor), `${id} ${period} pipeline`).toBe(o.pipeline.totalMinor)
        expect(sum((r) => r.openPursuits), `${id} ${period} pursuits`).toBe(o.pipeline.pursuits)
        expect(sum((r) => r.customers), `${id} customers`).toBe(p.customers.total)
        expect(p.conversion.withPo + p.conversion.lost + p.conversion.inProgress).toBe(p.conversion.created)
      }
    }
  })

  it('opens the territory profile only for a territory the person may open', async () => {
    session.persona = 'sales_rep'
    await expect(get('/territory/profile?territory=TL1&year=2026&period=Q4')).rejects.toMatchObject({ status: 403 })
    await expect(get('/territory/profile?territory=TL2&year=2026&period=Q4')).resolves.toBeTruthy()
    session.persona = 'hr'
    await expect(get('/territory/profile?territory=TL2&year=2026&period=Q4')).rejects.toMatchObject({ status: 403 })
  })

  it('refuses every write with a clear message, and shows it where a save fails', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await fetch('/api/accounts', { method })
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error: string }).error).toBe(READ_ONLY_MESSAGE)
    }
    await expect(post('/accounts', { name: 'x' })).rejects.toMatchObject({ status: 403, message: READ_ONLY_MESSAGE })
    await expect(post('/accounts', {})).rejects.toBeInstanceOf(ApiError)
  })

  it('serves purchase orders in every state, and says who may decide', async () => {
    const list = await get<{ purchaseOrders: { id: string; status: string; canDecide: boolean; canEdit: boolean }[]; total: number }>('/operations/purchase-orders')
    expect(list.total).toBe(6)
    expect(new Set(list.purchaseOrders.map((p) => p.status))).toEqual(new Set(['draft', 'submitted', 'approved', 'rejected', 'cancelled']))
    // The demo person is neither creator nor submitter and holds the approve right.
    expect(list.purchaseOrders.filter((p) => p.canDecide)).toHaveLength(2)
    const one = await get<{ purchaseOrder: { lines: unknown[]; rejectReason: string | null } }>(`/operations/purchase-orders/${list.purchaseOrders[0]!.id}`)
    expect(one.purchaseOrder.lines.length).toBeGreaterThan(0)
    const awaiting = await get<{ total: number }>('/operations/purchase-orders?decidable=yes')
    expect(awaiting.total).toBe(2)
    session.persona = 'sales_rep'
    await expect(get('/operations/purchase-orders')).rejects.toMatchObject({ status: 403 })
  })

  it('serves receipts with their bill state, and filters purchase orders by receiving state', async () => {
    session.persona = 'finance_staff'
    const approved = await get<{ purchaseOrders: { id: string; receiving: string | null; status: string }[] }>('/operations/purchase-orders?status=approved')
    expect(approved.purchaseOrders).toHaveLength(1)
    expect(approved.purchaseOrders[0]!.receiving).toBe('partial')
    expect((await get<{ total: number }>('/operations/purchase-orders?receiving=partial')).total).toBe(1)
    expect((await get<{ total: number }>('/operations/purchase-orders?receiving=open')).total).toBe(0)
    expect((await get<{ total: number }>('/operations/purchase-orders?receiving=received')).total).toBe(0)
    const { receipts } = await get<{ receipts: { id: string; number: string; canBill: boolean; bill: { status: string } | null; lines: { quantityMilli: string }[] }[] }>(
      `/operations/purchase-orders/${approved.purchaseOrders[0]!.id}/receipts`,
    )
    expect(receipts.map((r) => r.number)).toEqual(['1', '2'])
    expect(receipts[0]!.bill).toMatchObject({ status: 'approved' })
    expect(receipts[1]).toMatchObject({ bill: null, canBill: true })
    expect((await get<{ receipt: { id: string } }>(`/operations/receipts/${receipts[0]!.id}`)).receipt.id).toBe(receipts[0]!.id)
    session.persona = 'sales_rep'
    await expect(get(`/operations/receipts/${receipts[0]!.id}`)).rejects.toMatchObject({ status: 403 })
  })

  it('shows the receiving section on an approved purchase order, with its receipts and bill state', async () => {
    session.persona = 'finance_staff'
    window.location.hash = '#/operations/purchasing'
    render(<DemoShell />)
    const open = await screen.findByRole('button', { name: /Open purchase order 3/ })
    await userEvent.click(open)
    const dialog = await screen.findByRole('dialog')
    const section = await within(dialog).findByRole('region', { name: 'Receiving' })
    expect(await within(section).findByText('SI-7781', { exact: false })).toBeInTheDocument()
    expect(within(section).getAllByText('Partly received').length).toBeGreaterThan(0)
    expect(within(section).getByText('Approved')).toBeInTheDocument()
    expect(within(section).getByRole('button', { name: 'Create bill for receipt 2' })).toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: 'Create bill for receipt 1' })).toBeNull()
  })

  it('serves stock on hand as exact text with below reorder flags, and movements newest first', async () => {
    type Row = { itemId: string; sku: string; onHandMilli: string; belowReorder: boolean; archived: boolean }
    const all = await get<{ stock: Row[]; total: number }>('/operations/stock?includeZero=yes')
    const bySku = Object.fromEntries(all.stock.map((r) => [r.sku, r]))
    expect(bySku['SKU-1001']).toMatchObject({ onHandMilli: '35000', belowReorder: false })
    expect(bySku['SKU-1002']).toMatchObject({ onHandMilli: '3000', belowReorder: true })
    expect(bySku['SKU-1003']).toMatchObject({ onHandMilli: '40000', belowReorder: true })
    expect(bySku['SKU-1004']).toMatchObject({ onHandMilli: '0', belowReorder: false })
    expect(bySku['SKU-0999']).toBeUndefined()
    expect((await get<{ total: number }>('/operations/stock')).total).toBe(3)
    expect((await get<{ total: number }>('/operations/stock?includeZero=yes&belowReorder=yes')).total).toBe(2)
    const one = await get<{ movements: { occurredOn: string }[]; total: number }>(`/operations/stock/items/${bySku['SKU-1001']!.itemId}/movements`)
    expect(one.total).toBe(3)
    expect(one.movements.map((m) => m.occurredOn)).toEqual([...one.movements.map((m) => m.occurredOn)].sort().reverse())
    expect(JSON.stringify(all)).not.toMatch(/cost|price|value/i)
    await expect(post('/operations/stock/movements', {})).rejects.toMatchObject({ status: 403, message: READ_ONLY_MESSAGE })
    session.persona = 'employee'
    await expect(get('/operations/stock')).rejects.toMatchObject({ status: 403 })
  })

  it('serves projects with actuals for finance and with no actual keys for operations', async () => {
    type Summary = { project: { id: string; code: string; budgetMinor: number | null }; actuals?: { actualMinor: string; varianceMinor?: string; pending: { netMinor: string; count: number }; totalDocuments: number } }
    session.persona = 'finance_staff'
    const list = await get<{ projects: { id: string; code: string; status: string }[]; total: number }>('/operations/projects')
    expect(list.projects.map((p) => p.code)).toEqual(['PRJ-100', 'PRJ-200', 'PRJ-300'])
    const [fit, trial, pilot] = await Promise.all(list.projects.map((p) => get<Summary>(`/operations/projects/${p.id}/summary`)))
    // Posted rack bill 80,000 and courier expense 4,500 are actual. The approved packaging bill is pending, never in the actual.
    expect(fit!.actuals).toMatchObject({ actualMinor: '8450000', varianceMinor: '41550000', pending: { count: 1, netMinor: '2200000' }, totalDocuments: 3 })
    // No budget means no variance key at all.
    expect(trial!.actuals).toMatchObject({ actualMinor: '6000000' })
    expect('varianceMinor' in trial!.actuals!).toBe(false)
    expect(trial!.project.budgetMinor).toBeNull()
    expect(pilot!.actuals).toMatchObject({ actualMinor: '1500000', varianceMinor: '6500000' })
    session.persona = 'operations'
    const ops = await get<Summary>(`/operations/projects/${list.projects[0]!.id}/summary`)
    expect(Object.keys(ops)).toEqual(['project'])
    expect(ops.project.budgetMinor).toBe(50000000)
    expect(JSON.stringify(ops)).not.toMatch(/actual|variance|pending/i)
    session.persona = 'hr'
    await expect(get('/operations/projects')).rejects.toMatchObject({ status: 403 })
    await expect(post('/operations/projects', {})).rejects.toMatchObject({ status: 403, message: READ_ONLY_MESSAGE })
  })

  it('shows the project screen with actuals for finance and without them for operations', async () => {
    session.persona = 'finance_staff'
    window.location.hash = '#/operations/projects'
    const view = render(<DemoShell />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-100' }))
    let dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByTestId('project-actual')).toHaveTextContent('₱84,500.00')
    expect(within(dialog).getByTestId('project-variance')).toHaveTextContent('₱415,500.00')
    expect(within(dialog).getByTestId('project-pending')).toHaveTextContent('₱22,000.00 in 1 document')
    expect(within(dialog).getByRole('button', { name: 'Tag a document' })).toBeInTheDocument()
    expect(within(dialog).getAllByRole('link', { name: /Bill|Expense/ }).length).toBe(3)
    view.unmount()
    session.persona = 'operations'
    window.location.hash = '#/operations/projects'
    render(<DemoShell />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-200' }))
    dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('No budget set')).toBeInTheDocument()
    expect(within(dialog).getByText('Actual costs are shown to people who can read Accounting.')).toBeInTheDocument()
    expect(within(dialog).queryByTestId('project-actual')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Tag a document' })).toBeNull()
  })

  it('answers what it does not know with a 404', async () => {
    await expect(get('/nothing-here')).rejects.toMatchObject({ status: 404, message: NOT_IN_DEMO })
    missed.length = 0
  })

  it('lets people sign out and in again, and switch role from the notice', async () => {
    await walk('#/overview')
    const menu = screen.getByRole('navigation', { name: 'Main menu' })
    expect(within(menu).getAllByText('Admin').length).toBeGreaterThan(0)
    await userEvent.selectOptions(screen.getByLabelText('View as'), 'sales_rep')
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Main menu' })).queryAllByText('Admin')).toHaveLength(0))
    expect(within(screen.getByRole('navigation', { name: 'Main menu' })).queryAllByText('Accounting')).toHaveLength(0)
    await userEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!)
    expect(await screen.findByLabelText('Work email')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Demo notice' })).toBeInTheDocument()
  })

  it('ties receivables aging to each Customer 360 and to Overview', async () => {
    const entities = (await get<{ entities: { id: string }[] }>('/accounting/entities')).entities
    const byAccount = new Map<string, bigint>()
    let grand = 0n
    for (const e of entities) {
      const aging = await get<{ state: string; grandTotalMinor: string; totals: Record<string, string>; byAccount: { accountId: string; totalMinor: string }[] }>(
        `/accounting/entities/${e.id}/reports/receivables-aging?through=${(await get<{ asOf: string }>(`/receivables/accounts/${ID_A1}`)).asOf}`,
      )
      if (aging.state === 'empty') continue
      expect(Object.values(aging.totals).reduce((s, v) => s + BigInt(v), 0n)).toBe(BigInt(aging.grandTotalMinor))
      expect(aging.byAccount.reduce((s, g) => s + BigInt(g.totalMinor), 0n)).toBe(BigInt(aging.grandTotalMinor))
      grand += BigInt(aging.grandTotalMinor)
      for (const g of aging.byAccount) byAccount.set(g.accountId, (byAccount.get(g.accountId) ?? 0n) + BigInt(g.totalMinor))
    }
    for (const [accountId, owing] of byAccount) {
      const money = await get<{ summary: { balanceMinor: string } }>(`/receivables/accounts/${accountId}`)
      expect(BigInt(money.summary.balanceMinor)).toBe(owing)
    }
    const overview = await get<{ collections: { totalMinor: string } }>('/overview')
    expect(BigInt(overview.collections.totalMinor)).toBe(grand)
    expect(grand).toBeGreaterThan(0n)
  })

})

const ID_A1 = '00000004-0000-4000-8000-000000000001'
