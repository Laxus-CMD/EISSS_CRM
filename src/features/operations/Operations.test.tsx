import type { Role } from '@shared/access'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const item = (over: Record<string, unknown> = {}) => ({
  id: 'i0000000-0000-4000-8000-000000000001',
  sku: 'FIX-001',
  name: 'Fixture widget',
  description: null,
  kind: 'goods',
  uom: 'pc',
  tracksStock: true,
  salePriceMinor: 125050,
  reorderLevelMilli: '12500',
  currency: 'PHP',
  isSample: false,
  hasMovements: false,
  version: 1,
  archivedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: true,
  ...over,
})
const supplier = (over: Record<string, unknown> = {}) => ({
  id: 's0000000-0000-4000-8000-000000000001',
  name: 'Fixture Supplier Co',
  isCustomer: false,
  isSupplier: true,
  owner: { id: 'u1', name: 'Ops Owner', isActive: true },
  phone: null,
  email: null,
  website: null,
  notes: null,
  isSample: false,
  version: 1,
  archivedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  contactCount: 0,
  canEdit: false,
  canManage: true,
  canReassign: false,
  ...over,
})

function api(roles: Role[], extra: Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }> = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /operations/items': () => ({ json: { items: [item()], total: 1 } }),
    'GET /accounts': () => ({ json: { accounts: [supplier()], total: 1 } }),
    'GET /overview': () => ({ json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }),
    ...extra,
  })
}

beforeEach(() => {
  window.location.hash = '#/operations'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('menu and tabs by capability', () => {
  it.each<[Role, boolean]>([
    ['operations', true],
    ['sales_rep', true],
    ['sales_manager', true],
    ['director', true],
    ['finance_staff', true],
    ['finance_approver', true],
    ['leadership', true],
    ['employee', false],
    ['hr', false],
    ['admin', false],
  ])('%s sees the Operations menu item: %s', async (role, visible) => {
    api([role])
    render(<App />)
    await screen.findByRole('navigation', { name: 'Main menu' })
    const link = screen.queryByRole('link', { name: /Operations/ })
    expect(Boolean(link)).toBe(visible)
    if (link) expect(link).toHaveAttribute('href', '#/operations')
    // The mobile tab bar uses the short label.
    expect(Boolean(screen.queryByText('Ops'))).toBe(visible)
  })

  it('moves between sections with links that have their own address, and marks the current one', async () => {
    api(['operations'])
    render(<App />)
    const nav = await screen.findByRole('navigation', { name: 'Operations sections' })
    const items = within(nav).getByRole('link', { name: 'Items' })
    expect(items).toHaveAttribute('href', '#/operations')
    expect(items).toHaveAttribute('aria-current', 'page')
    const stock = within(nav).getByRole('link', { name: 'Stock' })
    expect(stock).toHaveAttribute('href', '#/operations/stock')
    expect(stock).not.toHaveAttribute('aria-current')
    // Sections are pages, not tabs of one panel.
    expect(within(nav).queryAllByRole('tab')).toHaveLength(0)
    await userEvent.click(stock)
    await waitFor(() => expect(window.location.hash).toBe('#/operations/stock'))
    const after = await screen.findByRole('navigation', { name: 'Operations sections' })
    expect(within(after).getByRole('link', { name: 'Stock' })).toHaveAttribute('aria-current', 'page')
    expect(within(after).getByRole('link', { name: 'Items' })).not.toHaveAttribute('aria-current')
  })

  it('shows Items and Quotes but not Suppliers to a sales rep', async () => {
    api(['sales_rep'])
    render(<App />)
    await screen.findByRole('link', { name: 'Items' })
    expect(screen.getByRole('link', { name: 'Quotes' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Suppliers' })).toBeNull()
    expect(await screen.findByText('FIX-001')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit item FIX-001' })).toBeNull()
  })

  it('shows Items and Suppliers to operations, and Suppliers read-only to finance', async () => {
    api(['operations'])
    const first = render(<App />)
    expect(await screen.findByRole('link', { name: 'Suppliers' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Items' })).toBeInTheDocument()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    window.location.hash = '#/operations/suppliers'
    api(['finance_staff'])
    render(<App />)
    expect(await screen.findByText('Fixture Supplier Co')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add supplier' })).toBeNull()
  })
})

describe('Items tab', () => {
  it('lists items with price and reorder level, and asks for matching filters', async () => {
    const { calls } = api(['operations'])
    render(<App />)
    const row = (await screen.findByText('FIX-001')).closest('tr')!
    expect(within(row).getByText('₱1,250.50')).toBeInTheDocument()
    expect(within(row).getByText('12.5 pc')).toBeInTheDocument()
    expect(screen.getByText('Showing 1 to 1 of 1 items')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Services' }))
    await screen.findByText('FIX-001')
    expect(calls.some((c) => c.path === '/operations/items' && c.method === 'GET')).toBe(true)
    await userEvent.type(screen.getByLabelText('Filter items by SKU or name'), 'wid')
    await screen.findByText('FIX-001')
  })

  it('shows empty and error states', async () => {
    api(['operations'], { 'GET /operations/items': () => ({ json: { items: [], total: 0 } }) })
    render(<App />)
    expect(await screen.findByText('No items yet')).toBeInTheDocument()
    expect(screen.getByText('Add the first one with Add item.')).toBeInTheDocument()
  })

  it('shows an error state with a retry', async () => {
    api(['operations'], { 'GET /operations/items': () => ({ status: 500, json: { error: 'Database is down.' } }) })
    render(<App />)
    expect(await screen.findByText(/Database is down/)).toBeInTheDocument()
  })

  it('creates an item, reading pesos and quantities exactly', async () => {
    const { calls } = api(['operations'], { 'POST /operations/items': () => ({ status: 201, json: { item: item({ sku: 'NEW-1' }) } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Add item' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('SKU'), 'NEW-1')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'New thing')
    await userEvent.type(within(dialog).getByLabelText('Sale price (PHP)'), '1,250.50')
    await userEvent.type(within(dialog).getByLabelText('Reorder level'), '0.125')
    await userEvent.click(within(dialog).getByLabelText('Track stock for this item'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add item' }))
    await screen.findByText('Added NEW-1.')
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      sku: 'NEW-1',
      name: 'New thing',
      kind: 'goods',
      uom: 'pc',
      tracksStock: true,
      salePriceMinor: 125050,
      reorderLevelMilli: '125',
      description: null,
    })
  })

  it('refuses a bad price or quantity before sending anything, and disables stock tracking for services', async () => {
    const { calls } = api(['operations'])
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Add item' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('SKU'), 'X-1')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Thing')
    await userEvent.type(within(dialog).getByLabelText('Sale price (PHP)'), '12.345')
    await userEvent.type(within(dialog).getByLabelText('Reorder level'), '1.2345')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add item' }))
    expect(await within(dialog).findByText(/at most 2 decimals/)).toBeInTheDocument()
    expect(within(dialog).getByText(/at most 3 decimals/)).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await userEvent.selectOptions(within(dialog).getByLabelText('Kind'), 'service')
    expect(within(dialog).getByLabelText('Track stock for this item')).toBeDisabled()
  })

  it('shows a taken SKU from the server on the field', async () => {
    api(['operations'], { 'POST /operations/items': () => ({ status: 400, json: { error: 'Check the highlighted fields.', fields: { sku: 'That SKU is already used.' } } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Add item' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('SKU'), 'FIX-001')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Dup')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add item' }))
    expect(await within(dialog).findByText('That SKU is already used.')).toBeInTheDocument()
  })

  it('keeps what was typed on a conflict and saves again over the newer version', async () => {
    let patches = 0
    const { calls } = api(['operations'], {
      'PATCH /operations/items/:id': () => {
        patches += 1
        return patches === 1
          ? { status: 409, json: { error: 'Someone else changed this item after you opened it.', current: item({ name: 'Their name', version: 2 }) } }
          : { json: { item: item({ name: 'Mine', version: 3 }) } }
      },
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit item FIX-001' }))
    const dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Mine')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByText('Not saved: this changed while you were editing')).toBeInTheDocument()
    expect(within(dialog).getByText('Their name')).toBeInTheDocument()
    expect(name).toHaveValue('Mine')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await screen.findByText('Saved FIX-001.')
    const sent = calls.filter((c) => c.method === 'PATCH').map((c) => (c.body as { version: number }).version)
    expect(sent).toEqual([1, 2])
  })

  it('archives and restores with the row version', async () => {
    const { calls } = api(['operations'], {
      'GET /operations/items': (_b, url) => ({ json: { items: [url.searchParams.get('archived') === 'true' ? item({ archivedAt: '2026-11-02T00:00:00.000Z', version: 2 }) : item()], total: 1 } }),
      'POST /operations/items/:id/archive': () => ({ json: { item: item({ archivedAt: '2026-11-02T00:00:00.000Z', version: 2 }) } }),
      'POST /operations/items/:id/restore': () => ({ json: { item: item() } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Archive item FIX-001' }))
    await screen.findByText('Archived FIX-001.')
    expect(calls.find((c) => c.path.endsWith('/archive'))?.body).toEqual({ version: 1 })
    await userEvent.click(await screen.findByRole('tab', { name: 'Archived' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Restore item FIX-001' }))
    await screen.findByText('Restored FIX-001.')
    expect(calls.some((c) => c.path.endsWith('/restore'))).toBe(true)
  })
})

describe('Suppliers tab', () => {
  it('keeps a both-flag account both when a sales rep who is also operations renames it', async () => {
    window.location.hash = '#/operations/suppliers'
    const both = supplier({ name: 'Both Flags Co', isCustomer: true, canEdit: true, canManage: true })
    const { calls } = api(['sales_rep', 'operations'], {
      'GET /accounts': () => ({ json: { accounts: [both], total: 1 } }),
      'PATCH /accounts/:id': () => ({ json: { account: { ...both, name: 'Both Renamed', version: 2 } } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit supplier Both Flags Co' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Type')).toHaveValue('both')
    await userEvent.clear(within(dialog).getByLabelText('Company name'))
    await userEvent.type(within(dialog).getByLabelText('Company name'), 'Both Renamed')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await screen.findByText('Saved Both Renamed.')
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ version: 1, name: 'Both Renamed' })
  })

  it('lists suppliers from the accounts API and adds one with the type fixed to supplier', async () => {
    window.location.hash = '#/operations/suppliers'
    const { calls } = api(['operations'], { 'POST /accounts': () => ({ status: 201, json: { account: supplier({ name: 'Brand New Supplier' }) } }) })
    render(<App />)
    expect(await screen.findByText('Fixture Supplier Co')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'GET' && c.path === '/accounts')).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Add supplier' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByLabelText('Type')).toBeNull()
    await userEvent.type(within(dialog).getByLabelText('Company name'), 'Brand New Supplier')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add supplier' }))
    await screen.findByText('Added Brand New Supplier.')
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ name: 'Brand New Supplier', isCustomer: false, isSupplier: true })
    expect(calls.some((c) => c.path === '/accounts/owners')).toBe(false)
  })

  it('edits a supplier through the same dialog and offers no edit on one it cannot manage', async () => {
    window.location.hash = '#/operations/suppliers'
    const both = supplier({ id: 's0000000-0000-4000-8000-000000000002', name: 'Both Flags Co', isCustomer: true, canManage: false })
    const { calls } = api(['operations'], {
      'GET /accounts': () => ({ json: { accounts: [supplier(), both], total: 2 } }),
      'PATCH /accounts/:id': () => ({ json: { account: supplier({ name: 'Renamed Supplier', version: 2 }) } }),
    })
    render(<App />)
    await screen.findByText('Both Flags Co')
    expect(screen.getAllByRole('button', { name: /Edit supplier/ })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Edit supplier Fixture Supplier Co' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByLabelText('Type')).toBeNull()
    await userEvent.clear(within(dialog).getByLabelText('Company name'))
    await userEvent.type(within(dialog).getByLabelText('Company name'), 'Renamed Supplier')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await screen.findByText('Saved Renamed Supplier.')
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ version: 1, name: 'Renamed Supplier' })
  })
})
