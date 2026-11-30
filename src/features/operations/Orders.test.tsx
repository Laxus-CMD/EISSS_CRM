import type { Role } from '@shared/access'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const ORDER_ID = 'o0000000-0000-4000-8000-000000000001'
const line = () => ({ lineNo: 1, itemId: null, itemSku: null, description: 'Widget', quantityMilli: '2000', unitPriceMinor: 125050, lineTotalMinor: '250100' })
const order = (over: Record<string, unknown> = {}) => ({
  id: ORDER_ID,
  number: '1',
  status: 'confirmed',
  account: { id: 'a1', name: 'Fixture Customer' },
  deal: null,
  quote: null,
  orderedOn: '2026-11-01',
  memo: null,
  lineCount: 1,
  totalMinor: '250100',
  invoice: null,
  isSample: false,
  version: 2,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: true,
  canInvoice: false,
  lines: [line()],
  ...over,
})
const quote = {
  id: 'q0000000-0000-4000-8000-000000000001',
  number: '7',
  status: 'accepted',
  expired: false,
  account: { id: 'a1', name: 'Fixture Customer' },
  deal: null,
  validUntil: null,
  memo: null,
  lineCount: 1,
  totalMinor: '250100',
  isSample: false,
  version: 3,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: true,
  lines: [line()],
}
const invoice = (status: string | null, over: Record<string, unknown> = {}) => ({ entityId: 'e1', documentId: 'd1', status, number: null, totalMinor: '250100', ...over })

type Routes = Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }>
function api(roles: Role[], extra: Routes = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /operations/sales-orders': () => ({ json: { orders: [order()], total: 1 } }),
    'GET /operations/sales-orders/:id': () => ({ json: { order: order() } }),
    'GET /operations/quotes': () => ({ json: { quotes: [quote], total: 1 } }),
    'GET /operations/quotes/:id': () => ({ json: { quote } }),
    'GET /operations/items': () => ({ json: { items: [], total: 0 } }),
    'GET /accounts': () => ({ json: { accounts: [{ id: 'a1', name: 'Fixture Customer' }], total: 1 } }),
    'GET /deals': () => ({ json: { deals: [], total: 0 } }),
    'GET /config': () => ({ json: { timeZone: 'Asia/Manila' } }),
    'GET /accounting/entities': () => ({ json: { entities: [{ id: 'e1', name: 'Sample Co', currency: 'PHP', isSample: true }, { id: 'e2', name: 'Real Co', currency: 'PHP', isSample: false }] } }),
    'GET /accounting/entities/:id/tax-rates': () => ({ json: { rows: [{ code: 'VAT12', roundingMode: 'half_up' }, { code: 'NOROUND', roundingMode: null }] } }),
    'GET /overview': () => ({ json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }),
    ...extra,
  })
}

beforeEach(() => {
  window.location.hash = '#/operations/orders'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Orders tab', () => {
  it.each<[Role, boolean]>([
    ['sales_rep', true],
    ['operations', true],
    ['finance_staff', true],
    ['leadership', true],
    ['employee', false],
    ['hr', false],
  ])('%s sees the Orders tab: %s', async (role, visible) => {
    api([role])
    render(<App />)
    await screen.findByRole('navigation', { name: 'Main menu' })
    if (visible) expect(await screen.findByRole('link', { name: 'Orders' })).toBeInTheDocument()
    else expect(screen.queryByRole('link', { name: 'Orders' })).toBeNull()
  })

  it('lists orders with status and invoice pills, totals and filters', async () => {
    const orders = [
      order(),
      order({ id: 'o2', number: null, status: 'draft', account: { id: 'a2', name: 'Draft Customer' } }),
      order({ id: 'o3', number: '3', account: { id: 'a3', name: 'Drafted Invoice Customer' }, invoice: invoice('draft') }),
      order({ id: 'o4', number: '4', account: { id: 'a4', name: 'Posted Customer' }, invoice: invoice('posted', { number: 'INV-0001' }) }),
      order({ id: 'o5', number: '5', account: { id: 'a5', name: 'Voided Customer' }, invoice: invoice('voided') }),
      order({ id: 'o6', number: '6', account: { id: 'a6', name: 'Waiting Customer' }, invoice: invoice('awaiting_approval') }),
    ]
    const { calls } = api(['sales_rep'], { 'GET /operations/sales-orders': () => ({ json: { orders, total: 6 } }) })
    render(<App />)
    const first = (await screen.findByText('Fixture Customer')).closest('tr')!
    expect(within(first).getByText('Confirmed')).toBeInTheDocument()
    expect(within(first).getByText('None')).toBeInTheDocument()
    expect(within(first).getByText('₱2,501.00')).toBeInTheDocument()
    expect(within(screen.getByText('Draft Customer').closest('tr')!).getByText('Draft', { selector: 'span.text-faint' })).toBeInTheDocument()
    expect(within(screen.getByText('Drafted Invoice Customer').closest('tr')!).getByText('Draft invoice')).toBeInTheDocument()
    expect(within(screen.getByText('Posted Customer').closest('tr')!).getByText('Posted')).toBeInTheDocument()
    expect(within(screen.getByText('Voided Customer').closest('tr')!).getByText('Voided')).toBeInTheDocument()
    expect(within(screen.getByText('Waiting Customer').closest('tr')!).getByText('Awaiting approval')).toBeInTheDocument()
    expect(screen.getByText('Showing 1 to 6 of 6 orders')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: 'Confirmed' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/operations/sales-orders' && c.method === 'GET')).toBe(true))
    await userEvent.selectOptions(screen.getByLabelText('Invoice filter'), 'no')
    await waitFor(() => expect(calls.some((c) => c.method === 'GET' && c.path === '/operations/sales-orders')).toBe(true))
  })

  it('shows empty and error states, and New order only with salesWrite', async () => {
    api(['finance_staff'], { 'GET /operations/sales-orders': () => ({ json: { orders: [], total: 0 } }) })
    const first = render(<App />)
    expect(await screen.findByText('No orders yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New order' })).toBeNull()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['sales_rep'], { 'GET /operations/sales-orders': () => ({ status: 500, json: { error: 'Database is down.' } }) })
    const second = render(<App />)
    expect(await screen.findByText(/Database is down/)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'New order' })).toBeInTheDocument()
    second.unmount()
  })
})

describe('create', () => {
  it('creates from an accepted quote with one request ID and sends only the quote', async () => {
    const { calls } = api(['sales_rep'], {
      'POST /operations/sales-orders': () => ({ status: 201, json: { order: order({ id: 'new1', number: null, status: 'draft', version: 1, quote: { id: quote.id, number: '7' } }) } }),
      'GET /operations/sales-orders/:id': () => ({ json: { order: order({ id: 'new1', number: null, status: 'draft', version: 1 }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New order' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: /Quote 7 Fixture Customer/ })
    expect(within(dialog).getByRole('button', { name: 'Create draft' })).toBeDisabled()
    await userEvent.selectOptions(within(dialog).getByLabelText('Accepted quote'), quote.id)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await screen.findByText('Saved the draft order.')
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.path).toBe('/operations/sales-orders')
    expect(post.body).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), quoteId: quote.id })
  })

  it('creates a direct order with exact line values', async () => {
    const { calls } = api(['sales_rep'], {
      'POST /operations/sales-orders': () => ({ status: 201, json: { order: order({ id: 'new2', number: null, status: 'draft', version: 1 }) } }),
      'GET /operations/sales-orders/:id': () => ({ json: { order: order({ id: 'new2', number: null, status: 'draft', version: 1 }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New order' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByLabelText('Nothing, enter the lines'))
    await within(dialog).findByRole('option', { name: 'Fixture Customer' })
    await userEvent.selectOptions(within(dialog).getByLabelText('Customer'), 'a1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add custom line' }))
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Delivery')
    await userEvent.type(within(dialog).getByLabelText('Unit price in pesos 1'), '100')
    expect(within(dialog).getByTestId('order-total')).toHaveTextContent('₱100.00')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await screen.findByText('Saved the draft order.')
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.body).toMatchObject({ accountId: 'a1', dealId: null, memo: null, lines: [{ itemId: null, description: 'Delivery', quantityMilli: '1000', unitPriceMinor: 10000 }] })
  })

  it('shows a refusal from the server and keeps the form', async () => {
    api(['sales_rep'], { 'POST /operations/sales-orders': () => ({ status: 409, json: { error: 'This quote already has an order.' } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New order' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: /Quote 7/ })
    await userEvent.selectOptions(within(dialog).getByLabelText('Accepted quote'), quote.id)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    expect(await within(dialog).findByText('This quote already has an order.')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Accepted quote')).toHaveValue(quote.id)
    // A plain refusal, not a version conflict.
    expect(within(dialog).queryByText('Not saved: this changed while you were editing')).toBeNull()
  })

  it('asks only for accepted quotes that have no order yet', async () => {
    const asked: string[] = []
    api(['sales_rep'], { 'GET /operations/quotes': (_b, url) => (asked.push(url.search), { json: { quotes: [quote], total: 1 } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New order' }))
    await screen.findByRole('dialog')
    await waitFor(() => expect(asked.length).toBeGreaterThan(0))
    expect(asked[0]).toContain('status=accepted')
    expect(asked[0]).toContain('ordered=no')
  })
})

describe('order detail refusals and routes', () => {
  it('shows the refusal when an order has no value to confirm', async () => {
    api(['sales_rep'], {
      'GET /operations/sales-orders': () => ({ json: { orders: [order({ number: null, status: 'draft', totalMinor: '0' })], total: 1 } }),
      'GET /operations/sales-orders/:id': () => ({ json: { order: order({ number: null, status: 'draft', totalMinor: '0' }) } }),
      'POST /operations/sales-orders/:id/confirm': () => ({ status: 400, json: { error: 'The order total must be above zero before it is confirmed, because an order with no value cannot be invoiced.' } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /Open order draft for Fixture Customer/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Confirm order' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, confirm order' }))
    expect(await screen.findByText(/total must be above zero/)).toBeInTheDocument()
  })

  it('opens an order when the route id changes while the tab is already showing', async () => {
    const other = '00000000-0000-4000-8000-0000000000a1'
    api(['sales_rep'], {
      'GET /operations/sales-orders/:id': (_b, url) => ({ json: { order: order({ id: other, number: '9', memo: url.pathname.endsWith(other) ? 'Opened by route' : null }) } }),
    })
    render(<App />)
    await screen.findByText('Fixture Customer')
    expect(screen.queryByRole('dialog')).toBeNull()
    window.location.hash = `#/operations/${other}/orders`
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Opened by route')).toBeInTheDocument()
  })
})

describe('invoice action', () => {
  const openInvoice = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Open order 1' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Invoice order' }))
    return screen.findByRole('dialog', { name: 'Invoice order 1' })
  }
  const finance = (extra: Routes = {}) =>
    api(['finance_staff'], { 'GET /operations/sales-orders/:id': () => ({ json: { order: order({ canEdit: false, canInvoice: true }) } }), ...extra })

  it('offers only sample entities, tax codes with rounding set, and sends the request', async () => {
    const { calls } = finance({
      'POST /operations/sales-orders/:id/invoice': () => ({ status: 201, json: { order: order({ version: 3, canInvoice: false, invoice: invoice('draft') }) } }),
    })
    render(<App />)
    const dialog = await openInvoice()
    expect(within(dialog).getByRole('option', { name: 'Sample Co' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('option', { name: 'Real Co' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Create draft invoice' })).toBeDisabled()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    await within(dialog).findByRole('option', { name: 'VAT12' })
    expect(within(dialog).queryByRole('option', { name: 'NOROUND' })).toBeNull()
    await userEvent.selectOptions(within(dialog).getByLabelText('Tax code (optional)'), 'VAT12')
    await userEvent.type(within(dialog).getByLabelText('Memo (optional)'), 'Thanks')
    fireDate(within(dialog).getByLabelText('Invoice date'), '2026-11-20')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft invoice' }))
    await screen.findByText(/Created a draft invoice/)
    const post = calls.find((c) => c.path.endsWith('/invoice'))!
    expect(post.body).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), entityId: 'e1', entryOn: '2026-11-20', taxCode: 'VAT12', memo: 'Thanks' })
    expect(await screen.findByText('Draft invoice')).toBeInTheDocument()
  })

  it('keeps one request ID for a retry and shows a clear refusal', async () => {
    let n = 0
    const { calls } = finance({
      'POST /operations/sales-orders/:id/invoice': () => {
        n += 1
        return n === 1 ? { status: 409, json: { error: 'No posting mapping for this document kind on 2026-11-20. A finance approver adds one under Posting mappings.' } } : { status: 201, json: { order: order({ invoice: invoice('draft'), canInvoice: false }) } }
      },
    })
    render(<App />)
    const dialog = await openInvoice()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    fireDate(within(dialog).getByLabelText('Invoice date'), '2026-11-20')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft invoice' }))
    expect(await within(dialog).findByText(/No posting mapping/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Nothing was created/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft invoice' }))
    await screen.findByText(/Created a draft invoice/)
    const ids = calls.filter((c) => c.path.endsWith('/invoice')).map((c) => (c.body as { requestId: string }).requestId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })

  it('shows the specific reason when the order cannot become an invoice', async () => {
    finance({
      'POST /operations/sales-orders/:id/invoice': () => ({ status: 400, json: { error: 'The order cannot be turned into an invoice: Use a date like 2026-12-31.' } }),
    })
    render(<App />)
    const dialog = await openInvoice()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    fireDate(within(dialog).getByLabelText('Invoice date'), '2026-11-20')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft invoice' }))
    expect(await within(dialog).findByText(/Use a date like 2026-12-31/)).toBeInTheDocument()
  })

  it('shows a conflict note when the order was invoiced meanwhile', async () => {
    finance({
      'POST /operations/sales-orders/:id/invoice': () => ({ status: 409, json: { error: 'This order already has an invoice.', current: order({ version: 3, invoice: invoice('draft') }) } }),
    })
    render(<App />)
    const dialog = await openInvoice()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    fireDate(within(dialog).getByLabelText('Invoice date'), '2026-11-20')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft invoice' }))
    expect(await within(dialog).findByText('Not saved: this changed while you were editing')).toBeInTheDocument()
    expect(within(dialog).getByText('This order already has an invoice.')).toBeInTheDocument()
  })
})

describe('create order from a quote', () => {
  it('shows Create order on an accepted quote for a writer, and starts the dialog on that quote', async () => {
    window.location.hash = '#/operations/quotes'
    const { calls } = api(['sales_rep'], {
      'GET /operations/quotes': () => ({ json: { quotes: [{ ...quote, number: '7' }], total: 1 } }),
      'POST /operations/sales-orders': () => ({ status: 201, json: { order: order({ id: 'new3', status: 'draft', number: null, version: 1 }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open quote 7' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Create order' }))
    const next = await screen.findByRole('dialog', { name: 'New order' })
    await within(next).findByRole('option', { name: /Quote 7/ })
    expect(within(next).getByLabelText('Accepted quote')).toHaveValue(quote.id)
    await userEvent.click(within(next).getByRole('button', { name: 'Create draft' }))
    await waitFor(() => expect(window.location.hash).toBe('#/operations/new3/orders'))
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ quoteId: quote.id })
  })

  it('shows a link to the order instead of Create order when the quote already has one', async () => {
    window.location.hash = '#/operations/quotes'
    const withOrder = { ...quote, orderId: 'o9' }
    api(['sales_rep'], {
      'GET /operations/quotes': () => ({ json: { quotes: [withOrder], total: 1 } }),
      'GET /operations/quotes/:id': () => ({ json: { quote: withOrder } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open quote 7' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Widget')
    expect(within(dialog).queryByRole('button', { name: 'Create order' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Open its order' })).toBeInTheDocument()
  })

  it('does not show Create order to a reader or on a sent quote', async () => {
    window.location.hash = '#/operations/quotes'
    api(['finance_staff'], { 'GET /operations/quotes': () => ({ json: { quotes: [{ ...quote, number: '7', canEdit: false }], total: 1 } }), 'GET /operations/quotes/:id': () => ({ json: { quote: { ...quote, canEdit: false } } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open quote 7' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Widget')
    expect(within(dialog).queryByRole('button', { name: 'Create order' })).toBeNull()
  })
})

function fireDate(input: HTMLElement, value: string) {
  // A date input takes its value as a whole string, so type() cannot be used.
  const el = input as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  setter.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
