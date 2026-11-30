import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const ID = '22222222-2222-4222-8222-222222222222'
const ENTITY = '33333333-3333-4333-8333-333333333333'
const account = {
  id: ID, name: 'Bluefin Marine Supply', isCustomer: true, isSupplier: false, owner: { id: 'u1', name: 'Sample Sales Rep', isActive: true },
  phone: null, email: null, website: null, notes: null, isSample: true, version: 2, archivedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', contactCount: 0, canEdit: true, canManage: true, canReassign: false,
}
const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'i1', entityId: ENTITY, isSample: true, number: '1', entryOn: '2026-11-01', dueOn: '2026-11-10', totalMinor: '100000', outstandingMinor: '60000',
  status: 'partial', group: 'overdue', ...over,
})
const money = (over: Record<string, unknown> = {}) => ({
  asOf: '2026-11-28',
  invoices: { items: [invoice(), invoice({ id: 'i2', number: '2', totalMinor: '25000', outstandingMinor: '0', status: 'voided', group: undefined })], total: 2 },
  receipts: { items: [{ id: 'r1', entityId: ENTITY, isSample: true, number: '1', entryOn: '2026-11-05', totalMinor: '40000', appliesToId: 'i1', appliesToNumber: '1', status: 'received' }], total: 1 },
  summary: { invoicedMinor: '100000', receivedMinor: '40000', balanceMinor: '60000', openCount: 1, overdueMinor: '60000', overdueCount: 1 },
  ...over,
})
const base = (roles: Parameters<typeof meFor>[0], extra: Record<string, () => { status?: number; json?: unknown } | Promise<{ status?: number; json?: unknown }>> = {}) =>
  fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /accounts/:id': () => ({ json: { account } }),
    'GET /contacts': () => ({ json: { contacts: [], total: 0 } }),
    'GET /deals': () => ({ json: { deals: [], total: 0 } }),
    'GET /activities': () => ({ json: { activities: [], total: 0 } }),
    'GET /pursuits/feed': () => ({ json: { feed: [] } }),
    'GET /stages': () => ({ json: { stages: [] } }),
    ...extra,
  })

beforeEach(() => {
  window.location.hash = `#/accounts/${ID}`
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Customer 360 invoices and balance', () => {
  it('shows invoiced, received and balance first, with voided invoices not counted', async () => {
    base(['sales_rep'], { 'GET /receivables/accounts/:id': () => ({ json: money() }) })
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Invoices and payments received' })
    const totals = await within(panel).findByLabelText('Totals as of today')
    expect(totals).toHaveTextContent('Invoiced₱1,000.00')
    expect(totals).toHaveTextContent('Received₱400.00')
    expect(totals).toHaveTextContent('Balance₱600.00')
    expect(panel).toHaveTextContent('as of today, 2026-11-28')
    expect(panel).toHaveTextContent('Voided invoices are not counted.')
    expect(panel).toHaveTextContent('1 overdue')
    const invoices = within(panel).getByRole('table', { name: /Invoices of this account/ })
    expect(within(invoices).getByText('Partly paid')).toBeInTheDocument()
    expect(within(invoices).getByText('Voided')).toBeInTheDocument()
    expect(within(invoices).getByText('Not counted')).toBeInTheDocument()
    expect(within(panel).getByRole('table', { name: /Payments received/ })).toBeInTheDocument()
    expect(within(panel).getAllByText('Sample').length).toBeGreaterThan(0)
    // A rep cannot open accounting, so numbers are plain text and not links.
    expect(within(panel).queryAllByRole('link')).toHaveLength(0)
    // The Phase 4 placeholder stays.
    expect(screen.getByText('Sales orders').closest('[data-state]')).toHaveAttribute('data-state', 'not-built')
  })

  it('links to the documents tab only for people who read accounting', async () => {
    base(['finance_staff'], { 'GET /receivables/accounts/:id': () => ({ json: money() }) })
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Invoices and payments received' })
    const link = await within(panel).findAllByRole('link', { name: '#1' })
    expect(link[0]).toHaveAttribute('href', `#/accounting/${ENTITY}/documents`)
  })

  it('shows loading, then an error that is not an empty list', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    base(['sales_rep'], { 'GET /receivables/accounts/:id': async () => { await gate; return { status: 500, json: { error: 'Something went wrong on our side.' } } } })
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Invoices and payments received' })
    expect(within(panel).getByRole('status')).toHaveTextContent('Loading')
    release()
    const alert = await within(panel).findByRole('alert')
    expect(alert.closest('[data-state]')).toHaveAttribute('data-state', 'error')
    expect(within(panel).queryByText('No invoices yet')).not.toBeInTheDocument()
    expect(within(panel).queryByLabelText('Totals as of today')).not.toBeInTheDocument()
  })

  it('says so when there are no invoices', async () => {
    base(['sales_rep'], {
      'GET /receivables/accounts/:id': () => ({
        json: money({
          invoices: { items: [], total: 0 }, receipts: { items: [], total: 0 },
          summary: { invoicedMinor: '0', receivedMinor: '0', balanceMinor: '0', openCount: 0, overdueMinor: '0', overdueCount: 0 },
        }),
      }),
    })
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Invoices and payments received' })
    expect(await within(panel).findByText('No invoices yet')).toBeInTheDocument()
  })

  it('pages with Next and asks the server for the next offset', async () => {
    const { calls } = base(['sales_rep'], {
      'GET /receivables/accounts/:id': () => ({ json: money({ invoices: { items: [invoice()], total: 120 } }) }),
    })
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Invoices and payments received' })
    await userEvent.click(await within(panel).findByRole('button', { name: 'Next' }))
    await vi.waitFor(() => expect(calls.some((c) => c.path.includes('/receivables/accounts/') && c.path.length > 0)).toBe(true))
    await within(panel).findByText(/Showing 51 to 100 of 120/)
  })

  it('shows no panel and makes no request for roles without receivables access', async () => {
    const { calls } = base(['operations'])
    render(<App />)
    await screen.findByRole('heading', { name: 'Bluefin Marine Supply' })
    expect(screen.queryByRole('region', { name: 'Invoices and payments received' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument()
    expect(calls.some((c) => c.path.startsWith('/receivables'))).toBe(false)
  })
})
