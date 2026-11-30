import type { Role } from '@shared/access'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const line = (over: Record<string, unknown> = {}) => ({
  id: 'l0000000-0000-4000-8000-000000000001',
  receivedMilli: '0',
  remainingMilli: '2000',
  tracksStock: false,
  lineNo: 1,
  itemId: null,
  itemSku: null,
  description: 'Pallet',
  quantityMilli: '2000',
  unitPriceMinor: 125050,
  lineTotalMinor: '250100',
  ...over,
})
const po = (over: Record<string, unknown> = {}) => ({
  id: 'p0000000-0000-4000-8000-000000000001',
  number: '1',
  status: 'submitted',
  receiving: null,
  supplier: { id: 's1', name: 'Fixture Supplier' },
  orderedOn: '2026-11-01',
  expectedOn: '2026-12-01',
  memo: null,
  lineCount: 1,
  totalMinor: '250100',
  submittedBy: 'u-other',
  submittedAt: '2026-11-02T00:00:00.000Z',
  decidedBy: null,
  decidedAt: null,
  rejectReason: null,
  isSample: false,
  version: 2,
  createdBy: 'u-other',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: false,
  canDecide: false,
  lines: [line()],
  ...over,
})

type Routes = Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }>
function api(roles: Role[], extra: Routes = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /operations/purchase-orders': () => ({ json: { purchaseOrders: [po()], total: 1 } }),
    'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: po() } }),
    'GET /operations/purchase-orders/:id/receipts': () => ({ json: { receipts: [] } }),
    'GET /operations/items': () => ({ json: { items: [], total: 0 } }),
    'GET /accounts': () => ({ json: { accounts: [{ id: 's1', name: 'Fixture Supplier' }], total: 1 } }),
    'GET /overview': () => ({ json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }),
    ...extra,
  })
}

beforeEach(() => {
  window.location.hash = '#/operations/purchasing'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Purchasing tab', () => {
  it.each<[Role, boolean]>([
    ['operations', true],
    ['finance_staff', true],
    ['finance_approver', true],
    ['director', true],
    ['leadership', true],
    ['sales_rep', false],
    ['employee', false],
    ['hr', false],
  ])('%s sees the Purchasing tab: %s', async (role, visible) => {
    api([role])
    render(<App />)
    await screen.findByRole('navigation', { name: 'Main menu' })
    if (visible) expect(await screen.findByRole('link', { name: 'Purchasing' })).toBeInTheDocument()
    else expect(screen.queryByRole('link', { name: 'Purchasing' })).toBeNull()
  })

  it('lists purchase orders with status pills, totals and a count', async () => {
    const list = [
      po(),
      po({ id: 'p2', number: null, status: 'draft', totalMinor: '500', supplier: { id: 's2', name: 'Draft Supplier' } }),
      po({ id: 'p3', number: '3', status: 'approved', supplier: { id: 's3', name: 'Won Supplier' } }),
      po({ id: 'p4', number: '4', status: 'rejected', supplier: { id: 's4', name: 'Refused Supplier' } }),
    ]
    api(['operations'], { 'GET /operations/purchase-orders': () => ({ json: { purchaseOrders: list, total: 4 } }) })
    render(<App />)
    const first = (await screen.findByText('Fixture Supplier')).closest('tr')!
    expect(within(first).getByText('Awaiting approval')).toBeInTheDocument()
    expect(within(first).getByText('₱2,501.00')).toBeInTheDocument()
    expect(within(screen.getByText('Draft Supplier').closest('tr')!).getByText('Draft', { selector: 'span.text-faint' })).toBeInTheDocument()
    expect(within(screen.getByText('Won Supplier').closest('tr')!).getByText('Approved')).toBeInTheDocument()
    expect(within(screen.getByText('Refused Supplier').closest('tr')!).getByText('Rejected')).toBeInTheDocument()
    expect(screen.getByText('Showing 1 to 4 of 4 purchase orders')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Internal reference' })).toBeInTheDocument()
  })

  it('shows empty and error states', async () => {
    api(['operations'], { 'GET /operations/purchase-orders': () => ({ json: { purchaseOrders: [], total: 0 } }) })
    const first = render(<App />)
    expect(await screen.findByText('No purchase orders yet')).toBeInTheDocument()
    expect(screen.getByText('Start one with New purchase order.')).toBeInTheDocument()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['operations'], { 'GET /operations/purchase-orders': () => ({ status: 500, json: { error: 'Database is down.' } }) })
    render(<App />)
    expect(await screen.findByText(/Database is down/)).toBeInTheDocument()
  })

  it('offers New purchase order only with purchasingWrite', async () => {
    api(['finance_approver'])
    const first = render(<App />)
    await screen.findByText('Fixture Supplier')
    expect(screen.queryByRole('button', { name: 'New purchase order' })).toBeNull()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['operations'])
    render(<App />)
    expect(await screen.findByRole('button', { name: 'New purchase order' })).toBeInTheDocument()
  })

  it('offers the Awaiting my approval shortcut only to approvers, and asks the server for decidable ones', async () => {
    const { calls } = api(['director'])
    const first = render(<App />)
    await userEvent.click(await screen.findByRole('tab', { name: 'Awaiting my approval' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/operations/purchase-orders' && c.method === 'GET')).toBe(true))
    await waitFor(() => expect(calls.filter((c) => c.path === '/operations/purchase-orders').length).toBeGreaterThan(1))
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['operations'])
    render(<App />)
    await screen.findByText('Fixture Supplier')
    expect(screen.queryByRole('tab', { name: 'Awaiting my approval' })).toBeNull()
  })
})

describe('create flow', () => {
  it('picks a supplier, totals live, refuses rounding, then sends exact values with one request ID', async () => {
    const { calls } = api(['operations'], {
      'POST /operations/purchase-orders': () => ({ status: 201, json: { purchaseOrder: po({ id: 'new1', number: null, status: 'draft', version: 1, canEdit: true }) } }),
      'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: po({ id: 'new1', number: null, status: 'draft', version: 1, canEdit: true }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Fixture Supplier' })
    expect(calls.some((c) => c.path === '/accounts')).toBe(true)
    await userEvent.selectOptions(within(dialog).getByLabelText('Supplier'), 's1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add custom line' }))
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Pallet')
    const qty = within(dialog).getByLabelText('Quantity 1')
    const price = within(dialog).getByLabelText('Unit price in pesos 1')
    await userEvent.clear(qty)
    await userEvent.type(qty, '1.5')
    await userEvent.type(price, '0.01')
    expect(await within(dialog).findByText(/needs rounding, set by accountant/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Create draft' })).toBeDisabled()
    await userEvent.clear(price)
    await userEvent.type(price, '10.00')
    expect(within(dialog).getByTestId('po-total')).toHaveTextContent('₱15.00')
    await userEvent.type(within(dialog).getByLabelText('Expected on (optional)'), '2099-12-31')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Thanks')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await screen.findByText('Saved the draft purchase order.')
    const sent = calls.find((c) => c.method === 'POST')!
    expect(sent.path).toBe('/operations/purchase-orders')
    expect(sent.body).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      supplierId: 's1',
      projectId: null,
      expectedOn: '2099-12-31',
      memo: 'Thanks',
      lines: [{ itemId: null, description: 'Pallet', quantityMilli: '1500', unitPriceMinor: 1000 }],
    })
  })

  it('shows a server refusal on the supplier without losing the form', async () => {
    api(['operations'], {
      'POST /operations/purchase-orders': () => ({ status: 400, json: { error: 'Check the highlighted fields.', fields: { accountId: 'This document needs an account marked as a supplier.' } } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Fixture Supplier' })
    await userEvent.selectOptions(within(dialog).getByLabelText('Supplier'), 's1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add custom line' }))
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Pallet')
    await userEvent.type(within(dialog).getByLabelText('Unit price in pesos 1'), '5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    expect(await within(dialog).findByText(/marked as a supplier/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Description 1')).toHaveValue('Pallet')
  })
})

describe('detail and actions', () => {
  const open = async () => userEvent.click(await screen.findByRole('button', { name: 'Open purchase order 1' }))
  const GET_ID = (order: Record<string, unknown>) => ({ 'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: order } }) })

  it('shows lines and a total, with agreed price wording', async () => {
    api(['finance_staff'])
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Pallet')).toBeInTheDocument()
    expect(within(dialog).getByRole('columnheader', { name: 'Agreed unit price' })).toBeInTheDocument()
    expect(within(dialog).getAllByText('₱2,501.00').length).toBeGreaterThan(0)
    expect(within(dialog).queryByRole('button', { name: /Approve|Reject|Cancel order|Submit|Edit draft/ })).toBeNull()
  })

  it('offers Submit, Edit and Cancel for a draft to a writer, and submits after the confirm with the version', async () => {
    const draft = po({ status: 'draft', number: null, version: 1, canEdit: true })
    const { calls } = api(['operations'], {
      ...GET_ID(draft),
      'GET /operations/purchase-orders': () => ({ json: { purchaseOrders: [draft], total: 1 } }),
      'POST /operations/purchase-orders/:id/submit': () => ({ json: { purchaseOrder: po({ version: 2, number: '12', canEdit: true }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /Open purchase order draft for/ }))
    expect(await screen.findByRole('button', { name: 'Edit draft' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    const confirm = await screen.findByRole('dialog', { name: 'Submit this purchase order?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Back' }))
    expect(calls.some((c) => c.path.endsWith('/submit'))).toBe(false)
    await userEvent.click(await screen.findByRole('button', { name: 'Submit for approval' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, submit' }))
    await screen.findByText('Submitted purchase order 12.')
    expect(calls.find((c) => c.path.endsWith('/submit'))?.body).toEqual({ version: 1 })
  })

  it('lets an approver who may decide approve after a confirm', async () => {
    const { calls } = api(['director'], {
      ...GET_ID(po({ canDecide: true })),
      'POST /operations/purchase-orders/:id/approve': () => ({ json: { purchaseOrder: po({ status: 'approved', receiving: 'open', version: 3, decidedBy: 'me' }) } }),
    })
    render(<App />)
    await open()
    expect(await screen.findByRole('button', { name: 'Reject' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, approve' }))
    await screen.findByText('Approved purchase order 1.')
    expect(calls.find((c) => c.path.endsWith('/approve'))?.body).toEqual({ version: 2 })
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findAllByText('Approved')).not.toHaveLength(0)
    expect(within(dialog).queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('hides Approve and Reject from an approver who created or submitted it, and says why', async () => {
    api(['director'], GET_ID(po({ canDecide: false })))
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Pallet')
    expect(within(dialog).getByText(/another approver must decide it/)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /Approve|Reject/ })).toBeNull()
  })

  it('never shows Approve to a creator without the approve right', async () => {
    api(['operations'], GET_ID(po({ canEdit: true, canDecide: false })))
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Pallet')
    expect(within(dialog).queryByRole('button', { name: /Approve|Reject/ })).toBeNull()
    expect(within(dialog).queryByText(/another approver/)).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeInTheDocument()
  })

  it('needs a reason to reject and sends it with the version', async () => {
    const { calls } = api(['finance_approver'], {
      ...GET_ID(po({ canDecide: true })),
      'POST /operations/purchase-orders/:id/reject': () => ({ json: { purchaseOrder: po({ status: 'rejected', version: 3, rejectReason: 'Too dear' }) } }),
    })
    render(<App />)
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }))
    const confirm = await screen.findByRole('dialog', { name: 'Reject this purchase order?' })
    const yes = within(confirm).getByRole('button', { name: 'Yes, reject' })
    expect(yes).toBeDisabled()
    expect(within(confirm).getByLabelText(/Reason for rejecting/)).toHaveAttribute('aria-invalid', 'true')
    expect(within(confirm).getByText(/Give a reason to reject/)).toBeInTheDocument()
    await userEvent.type(within(confirm).getByLabelText(/Reason for rejecting/), 'Too dear')
    await userEvent.click(yes)
    await screen.findByText('Rejected purchase order 1.')
    expect(calls.find((c) => c.path.endsWith('/reject'))?.body).toEqual({ version: 2, reason: 'Too dear' })
    expect(await screen.findByText('Too dear')).toBeInTheDocument()
  })

  it('lets a writer cancel an approved order after a confirm', async () => {
    const { calls } = api(['operations'], {
      ...GET_ID(po({ status: 'approved', receiving: 'open', canEdit: true })),
      'POST /operations/purchase-orders/:id/cancel': () => ({ json: { purchaseOrder: po({ status: 'cancelled', version: 3 }) } }),
    })
    render(<App />)
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel order' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, cancel order' }))
    await screen.findByText('Cancelled purchase order 1.')
    expect(calls.find((c) => c.path.endsWith('/cancel'))?.body).toEqual({ version: 2 })
  })

  it('shows a conflict note on 409 and the order as it is now, and reloads the list', async () => {
    const { calls } = api(['director'], {
      ...GET_ID(po({ canDecide: true })),
      'POST /operations/purchase-orders/:id/approve': () => ({
        status: 409,
        json: { error: 'Someone else changed this purchase order after you opened it.', current: po({ status: 'cancelled', version: 3, canEdit: false }) },
      }),
    })
    render(<App />)
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, approve' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Not saved: this changed while you were editing')).toBeInTheDocument()
    const note = within(dialog).getByRole('alert')
    expect(within(note).getByText('Cancelled')).toBeInTheDocument()
    expect(within(note).getByText('Awaiting approval')).toBeInTheDocument()
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.path === '/operations/purchase-orders').length).toBeGreaterThan(1))
  })

  it('shows the server message when the creator tries to approve', async () => {
    api(['director'], {
      ...GET_ID(po({ canDecide: true })),
      'POST /operations/purchase-orders/:id/approve': () => ({ status: 403, json: { error: 'You cannot approve or reject a purchase order you created or submitted. Another approver must decide it.' } }),
    })
    render(<App />)
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, approve' }))
    expect(await screen.findByText(/created or submitted\. Another approver/)).toBeInTheDocument()
  })
})
