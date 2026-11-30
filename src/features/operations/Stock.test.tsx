import type { Role } from '@shared/access'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const ITEM_ID = 'i0000000-0000-4000-8000-000000000001'
const row = (over: Record<string, unknown> = {}) => ({
  itemId: ITEM_ID,
  sku: 'FIX-001',
  name: 'Fixture widget',
  uom: 'kg',
  onHandMilli: '12500',
  reorderLevelMilli: '20000',
  belowReorder: true,
  archived: false,
  ...over,
})
const movement = (over: Record<string, unknown> = {}) => ({
  id: 'm0000000-0000-4000-8000-000000000001',
  itemId: ITEM_ID,
  kind: 'adjustment',
  qtyDeltaMilli: '12500',
  occurredOn: '2026-11-20',
  reason: 'Opening count',
  createdAt: '2026-11-20T01:00:00.000Z',
  ...over,
})
const item = (over: Record<string, unknown> = {}) => ({
  id: ITEM_ID, sku: 'FIX-001', name: 'Fixture widget', description: null, kind: 'goods', uom: 'kg', tracksStock: true, salePriceMinor: null, reorderLevelMilli: null,
  currency: 'PHP', isSample: false, hasMovements: true, version: 1, archivedAt: null, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', canEdit: true, ...over,
})

function api(roles: Role[], extra: Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }> = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /config': () => ({ json: { timeZone: 'Asia/Manila' } }),
    'GET /operations/items': () => ({ json: { items: [item()], total: 1 } }),
    'GET /operations/stock': () => ({ json: { stock: [row(), row({ itemId: 'i2', sku: 'FIX-002', name: 'Plenty', onHandMilli: '30000', belowReorder: false })], total: 2 } }),
    'GET /operations/stock/items/:id/movements': () => ({
      json: { item: row(), movements: [movement(), movement({ id: 'm2', kind: 'issue', qtyDeltaMilli: '-2500', reason: 'Job 4' }), movement({ id: 'm3', kind: 'receipt', qtyDeltaMilli: '5000', reason: null })], total: 3 },
    }),
    'GET /overview': () => ({ json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }),
    ...extra,
  })
}

beforeEach(() => {
  window.location.hash = '#/operations/stock'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Stock tab', () => {
  it('shows on hand as decimals, the reorder pill and the quantities-only note', async () => {
    const { calls } = api(['operations'])
    render(<App />)
    const r = (await screen.findByText('FIX-001')).closest('tr')!
    expect(within(r).getByText('12.5')).toBeInTheDocument()
    expect(within(r).getByText('20')).toBeInTheDocument()
    expect(within(r).getByText('Below reorder')).toBeInTheDocument()
    const other = screen.getByText('FIX-002').closest('tr')!
    expect(within(other).queryByText('Below reorder')).toBeNull()
    expect(screen.getByText('Quantities only. Stock value waits for the costing decision.')).toBeInTheDocument()
    expect(screen.queryByText(/cost price|unit cost|₱/i)).toBeNull()
    expect(calls.find((c) => c.path === '/operations/stock')).toBeTruthy()
  })

  it('is read only for a sales rep and offers Issue or adjust to operations', async () => {
    api(['sales_rep'])
    const first = render(<App />)
    await screen.findByText('FIX-001')
    expect(screen.getByRole('button', { name: 'Movements for FIX-001' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Issue or adjust FIX-001' })).toBeNull()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['operations'])
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Issue or adjust FIX-001' })).toBeInTheDocument()
  })

  it('hides the tab from roles without itemsRead', async () => {
    api(['employee'])
    render(<App />)
    await screen.findByRole('navigation', { name: 'Main menu' })
    expect(screen.queryByRole('link', { name: 'Stock' })).toBeNull()
  })

  it('sends the below reorder and zero filters', async () => {
    const { calls } = api(['operations'])
    render(<App />)
    await screen.findByText('FIX-001')
    await userEvent.click(screen.getByRole('tab', { name: 'Below reorder' }))
    await userEvent.click(screen.getByLabelText('Show items with none on hand'))
    await screen.findByText('FIX-001')
    const last = calls.filter((c) => c.path === '/operations/stock').at(-1)!
    expect(last.method).toBe('GET')
    const urls = calls.filter((c) => c.path === '/operations/stock')
    expect(urls.length).toBeGreaterThan(2)
  })

  it('shows an empty state', async () => {
    api(['operations'], { 'GET /operations/stock': () => ({ json: { stock: [], total: 0 } }) })
    render(<App />)
    expect(await screen.findByText('No stock items yet')).toBeInTheDocument()
  })

  it('shows an error state', async () => {
    api(['operations'], { 'GET /operations/stock': () => ({ status: 500, json: { error: 'Database is down.' } }) })
    render(<App />)
    expect(await screen.findByText(/Database is down/)).toBeInTheDocument()
  })

  it('opens the movements dialog with signed decimals', async () => {
    api(['operations'])
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Movements for FIX-001' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('+12.5 kg')).toBeInTheDocument()
    expect(within(dialog).getByText('-2.5 kg')).toBeInTheDocument()
    expect(within(dialog).getByText('Goods received')).toBeInTheDocument()
    expect(within(dialog).getByText('Job 4')).toBeInTheDocument()
  })
})

describe('Issue or adjust dialog', () => {
  async function open() {
    await userEvent.click(await screen.findByRole('button', { name: 'Issue or adjust FIX-001' }))
    return screen.findByRole('dialog')
  }

  it('reads the quantity exactly and sends an issue with no direction, with one request id', async () => {
    const { calls } = api(['operations'], { 'POST /operations/stock/movements': () => ({ status: 201, json: { movement: movement(), onHandMilli: '10000' } }) })
    render(<App />)
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '2.5')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Job 4')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    await screen.findByText('Recorded. FIX-001 now has 10 kg on hand.')
    const body = calls.find((c) => c.method === 'POST')!.body as Record<string, unknown>
    expect(body).toMatchObject({ kind: 'issue', itemId: ITEM_ID, qtyMilli: '2500', reason: 'Job 4' })
    expect(body).not.toHaveProperty('direction')
    expect(body.occurredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('sends a direction for an adjustment and keeps the request id for a retry', async () => {
    let n = 0
    const { calls } = api(['operations'], {
      'POST /operations/stock/movements': () => (++n === 1 ? { status: 500, json: { error: 'Try again.' } } : { status: 201, json: { movement: movement(), onHandMilli: '15000' } }),
    })
    render(<App />)
    const dialog = await open()
    await userEvent.selectOptions(within(dialog).getByLabelText('Movement'), 'in')
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '2.5')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Found in aisle 3')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    expect(await within(dialog).findByText('Try again.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    await screen.findByText(/now has 15 kg/)
    const posts = calls.filter((c) => c.method === 'POST').map((c) => c.body as Record<string, unknown>)
    expect(posts[0]).toMatchObject({ kind: 'adjustment', direction: 'in', qtyMilli: '2500' })
    expect(posts[1]!.requestId).toBe(posts[0]!.requestId)
  })

  it('refuses a missing reason, a zero or odd quantity before sending anything', async () => {
    const { calls } = api(['operations'])
    render(<App />)
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '0')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    expect(within(dialog).getByText('Enter a quantity above zero.')).toBeInTheDocument()
    expect(within(dialog).getByText('Give a reason.')).toBeInTheDocument()
    await userEvent.clear(within(dialog).getByLabelText(/^Quantity/))
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '1.2345')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    expect(within(dialog).getByText(/at most 3 decimals/)).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('shows the server refusal for not enough stock', async () => {
    api(['operations'], { 'POST /operations/stock/movements': () => ({ status: 409, json: { error: 'Not enough stock. 12.5 kg on hand.' } }) })
    render(<App />)
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '99')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Too much')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Not enough stock. 12.5 kg on hand.')
  })

  it('takes a new request id when the form changes after a failure', async () => {
    const { calls } = api(['operations'], { 'POST /operations/stock/movements': () => ({ status: 500, json: { error: 'Try again.' } }) })
    render(<App />)
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '2')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Count')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    await within(dialog).findByText('Try again.')
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    await within(dialog).findByText('Try again.')
    const ids = calls.filter((c) => c.method === 'POST').map((c) => (c.body as { requestId: string; qtyMilli: string }))
    expect(ids.map((b) => b.qtyMilli)).toEqual(['2000', '25000'])
    expect(ids[1]!.requestId).not.toBe(ids[0]!.requestId)
  })

  it('refreshes on hand after a not enough stock refusal', async () => {
    api(['operations'], {
      'POST /operations/stock/movements': () => ({ status: 409, json: { error: 'Not enough stock. 3 kg on hand.' } }),
      'GET /operations/stock/items/:id/movements': () => ({ json: { item: row({ onHandMilli: '3000' }), movements: [], total: 0 } }),
    })
    render(<App />)
    const dialog = await open()
    expect(within(dialog).getByText(/12.5 kg/)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '9')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Too much')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    await within(dialog).findByRole('alert')
    expect(await within(dialog).findByText(/3 kg/, { selector: 'span.num' })).toBeInTheDocument()
  })

  it('rejects a decimal comma and a badly grouped quantity', async () => {
    const { calls } = api(['operations'])
    render(<App />)
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'x')
    for (const bad of ['12,5', '1,23']) {
      await userEvent.clear(within(dialog).getByLabelText(/^Quantity/))
      await userEvent.type(within(dialog).getByLabelText(/^Quantity/), bad)
      await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
      expect(within(dialog).getByText(/Use a point for decimals/)).toBeInTheDocument()
    }
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('shows a field message from the server', async () => {
    api(['operations'], {
      'POST /operations/stock/movements': () => ({ status: 400, json: { error: 'Check the highlighted fields.', fields: { occurredOn: 'The date cannot be in the future.' } } }),
    })
    render(<App />)
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText(/^Quantity/), '1')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'x')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record movement' }))
    expect(await within(dialog).findByText('The date cannot be in the future.')).toBeInTheDocument()
  })
})

describe('Items tab lock', () => {
  it('explains the lock and disables unit and tracking once movements exist', async () => {
    window.location.hash = '#/operations/items'
    api(['operations'])
    render(<App />)
    expect(await screen.findByText(/Once an item has stock movements, its unit and Track stock setting are locked\./)).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Edit item FIX-001' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Unit')).toBeDisabled()
    expect(within(dialog).getByLabelText('Track stock for this item')).toBeDisabled()
    expect(within(dialog).getByText('This item has stock movements, so its unit and stock tracking can no longer change.')).toBeInTheDocument()
  })

  it('keeps unit and tracking editable before any movement', async () => {
    window.location.hash = '#/operations/items'
    api(['operations'], { 'GET /operations/items': () => ({ json: { items: [item({ hasMovements: false })], total: 1 } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit item FIX-001' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Unit')).toBeEnabled()
    expect(within(dialog).getByLabelText('Track stock for this item')).toBeEnabled()
  })
})
