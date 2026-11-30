import type { Role } from '@shared/access'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const line = (over: Record<string, unknown> = {}) => ({
  lineNo: 1,
  itemId: null,
  itemSku: null,
  description: 'Widget',
  quantityMilli: '2000',
  unitPriceMinor: 125050,
  lineTotalMinor: '250100',
  ...over,
})
const quote = (over: Record<string, unknown> = {}) => ({
  id: 'q0000000-0000-4000-8000-000000000001',
  number: '1',
  status: 'sent',
  expired: false,
  account: { id: 'a1', name: 'Fixture Customer' },
  deal: null,
  validUntil: '2099-12-31',
  memo: null,
  lineCount: 1,
  totalMinor: '250100',
  isSample: false,
  version: 2,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: true,
  lines: [line()],
  ...over,
})
const item = {
  id: 'i0000000-0000-4000-8000-000000000001',
  sku: 'FIX-001',
  name: 'Fixture widget',
  description: null,
  kind: 'goods',
  uom: 'pc',
  tracksStock: false,
  salePriceMinor: 125050,
  reorderLevelMilli: null,
  currency: 'PHP',
  isSample: false,
  version: 1,
  archivedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: true,
}

type Routes = Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }>
function api(roles: Role[], extra: Routes = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /operations/quotes': () => ({ json: { quotes: [quote()], total: 1 } }),
    'GET /operations/quotes/:id': () => ({ json: { quote: quote() } }),
    'GET /operations/items': () => ({ json: { items: [item], total: 1 } }),
    'GET /accounts': () => ({ json: { accounts: [{ id: 'a1', name: 'Fixture Customer' }], total: 1 } }),
    'GET /deals': () => ({ json: { deals: [{ id: 'd1', name: 'Fixture deal' }], total: 1 } }),
    'GET /overview': () => ({ json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }),
    ...extra,
  })
}

beforeEach(() => {
  window.location.hash = '#/operations/quotes'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Quotes tab', () => {
  it.each<[Role, boolean]>([
    ['sales_rep', true],
    ['sales_manager', true],
    ['operations', true],
    ['finance_staff', true],
    ['leadership', true],
    ['employee', false],
    ['hr', false],
  ])('%s sees the Quotes tab: %s', async (role, visible) => {
    api([role])
    render(<App />)
    await screen.findByRole('navigation', { name: 'Main menu' })
    if (visible) expect(await screen.findByRole('link', { name: 'Quotes' })).toBeInTheDocument()
    else expect(screen.queryByRole('link', { name: 'Quotes' })).toBeNull()
  })

  it('lists quotes with status pills, Expired computed, totals and filters', async () => {
    const quotes = [
      quote(),
      quote({ id: 'q2', number: null, status: 'draft', totalMinor: '500', account: { id: 'a2', name: 'Draft Customer' } }),
      quote({ id: 'q3', number: '3', status: 'sent', expired: true, validUntil: '2020-01-01', account: { id: 'a3', name: 'Late Customer' } }),
      quote({ id: 'q4', number: '4', status: 'accepted', account: { id: 'a4', name: 'Won Customer' } }),
    ]
    const { calls } = api(['sales_rep'], { 'GET /operations/quotes': () => ({ json: { quotes, total: 4 } }) })
    render(<App />)
    const sent = (await screen.findByText('Fixture Customer')).closest('tr')!
    expect(within(sent).getByText('1', { selector: 'td' })).toBeInTheDocument()
    expect(within(sent).getByText('Sent')).toBeInTheDocument()
    expect(within(sent).getByText('₱2,501.00')).toBeInTheDocument()
    const draft = screen.getByText('Draft Customer').closest('tr')!
    expect(within(draft).getByText('Draft', { selector: 'span.text-faint' })).toBeInTheDocument()
    expect(within(draft).getByText('₱5.00')).toBeInTheDocument()
    const late = screen.getByText('Late Customer').closest('tr')!
    expect(within(late).getByText('Expired')).toBeInTheDocument()
    expect(within(late).queryByText('Sent')).toBeNull()
    expect(within(screen.getByText('Won Customer').closest('tr')!).getByText('Accepted')).toBeInTheDocument()
    expect(screen.getByText('Showing 1 to 4 of 4 quotes')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: 'Expired' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/operations/quotes' && c.method === 'GET')).toBe(true))
    await userEvent.type(screen.getByLabelText('Filter quotes by customer or number'), 'late')
    await screen.findByText('Late Customer')
  })

  it('shows empty and error states', async () => {
    api(['sales_rep'], { 'GET /operations/quotes': () => ({ json: { quotes: [], total: 0 } }) })
    const first = render(<App />)
    expect(await screen.findByText('No quotes yet')).toBeInTheDocument()
    expect(screen.getByText('Start one with New quote.')).toBeInTheDocument()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['sales_rep'], { 'GET /operations/quotes': () => ({ status: 500, json: { error: 'Database is down.' } }) })
    render(<App />)
    expect(await screen.findByText(/Database is down/)).toBeInTheDocument()
  })

  it('offers New quote only with salesWrite', async () => {
    api(['finance_staff'])
    const first = render(<App />)
    await screen.findByText('Fixture Customer')
    expect(screen.queryByRole('button', { name: 'New quote' })).toBeNull()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['sales_rep'])
    render(<App />)
    expect(await screen.findByRole('button', { name: 'New quote' })).toBeInTheDocument()
  })
})

describe('create flow', () => {
  async function openNew() {
    await userEvent.click(await screen.findByRole('button', { name: 'New quote' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Fixture Customer' })
    await userEvent.selectOptions(within(dialog).getByLabelText('Customer'), 'a1')
    return dialog
  }

  it('prefills from an item, totals live with BigInt, refuses rounding, then sends exact values', async () => {
    const { calls } = api(['sales_rep'], {
      'POST /operations/quotes': () => ({ status: 201, json: { quote: quote({ id: 'new1', number: null, status: 'draft', version: 1 }) } }),
      'GET /operations/quotes/:id': () => ({ json: { quote: quote({ id: 'new1', number: null, status: 'draft', version: 1 }) } }),
    })
    render(<App />)
    const dialog = await openNew()
    await userEvent.selectOptions(await within(dialog).findByLabelText('Item to add'), item.id)
    expect(within(dialog).getByLabelText('Description 1')).toHaveValue('Fixture widget')
    expect(within(dialog).getByLabelText('Quantity 1')).toHaveValue('1')
    expect(within(dialog).getByLabelText('Unit price in pesos 1')).toHaveValue('1250.50')
    expect(within(dialog).getByLabelText('Line total 1')).toHaveTextContent('₱1,250.50')

    // 1.5 of something priced 0.01 is half a centavo more than a whole one: refused, not rounded.
    const qty = within(dialog).getByLabelText('Quantity 1')
    const price = within(dialog).getByLabelText('Unit price in pesos 1')
    await userEvent.clear(qty)
    await userEvent.type(qty, '1.5')
    await userEvent.clear(price)
    await userEvent.type(price, '0.01')
    expect(await within(dialog).findByText(/needs rounding, set by accountant/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Create draft' })).toBeDisabled()

    await userEvent.clear(price)
    await userEvent.type(price, '10.00')
    expect(within(dialog).getByLabelText('Line total 1')).toHaveTextContent('₱15.00')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add custom line' }))
    await userEvent.type(within(dialog).getByLabelText('Description 2'), 'Delivery')
    await userEvent.type(within(dialog).getByLabelText('Unit price in pesos 2'), '100')
    expect(within(dialog).getByLabelText('Line total 2')).toHaveTextContent('₱100.00')
    expect(within(dialog).getByTestId('quote-total')).toHaveTextContent('₱115.00')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Thanks')
    await userEvent.type(within(dialog).getByLabelText('Valid until (optional)'), '2099-12-31')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await screen.findByText('Saved the draft quote.')
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.path).toBe('/operations/quotes')
    expect(post.body).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      accountId: 'a1',
      dealId: null,
      validUntil: '2099-12-31',
      memo: 'Thanks',
      lines: [
        { itemId: item.id, description: 'Fixture widget', quantityMilli: '1500', unitPriceMinor: 1000 },
        { itemId: null, description: 'Delivery', quantityMilli: '1000', unitPriceMinor: 10000 },
      ],
    })
  })

  it('keeps one request ID for a retry in the same dialog and a new one for a new dialog', async () => {
    let n = 0
    const { calls } = api(['sales_rep'], {
      'POST /operations/quotes': () => {
        n += 1
        return n === 1 ? { status: 500, json: { error: 'Try again.' } } : { status: 201, json: { quote: quote({ id: `new${n}`, status: 'draft', number: null }) } }
      },
    })
    render(<App />)
    let dialog = await openNew()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add custom line' }))
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Thing')
    await userEvent.type(within(dialog).getByLabelText('Unit price in pesos 1'), '5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await within(dialog).findByText(/Nothing was saved|Try again/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await screen.findByText('Saved the draft quote.')
    const ids = calls.filter((c) => c.method === 'POST').map((c) => (c.body as { requestId: string }).requestId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
    // A closed and reopened dialog is a new request.
    await userEvent.click((await screen.findAllByRole('button', { name: 'Close' })).at(-1)!)
    dialog = await openNew()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add custom line' }))
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Other')
    await userEvent.type(within(dialog).getByLabelText('Unit price in pesos 1'), '5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(3))
    expect((calls.filter((c) => c.method === 'POST')[2]!.body as { requestId: string }).requestId).not.toBe(ids[0])
  })

  it('shows a server refusal on the line without losing the form', async () => {
    api(['sales_rep'], {
      'POST /operations/quotes': () => ({ status: 400, json: { error: 'Check the highlighted fields.', fields: { 'lines.0.itemId': 'Line 1: that item is archived. Pick another or clear it.' } } }),
    })
    render(<App />)
    const dialog = await openNew()
    await userEvent.selectOptions(await within(dialog).findByLabelText('Item to add'), item.id)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    expect(await within(dialog).findAllByText(/that item is archived/)).not.toHaveLength(0)
    expect(within(dialog).getByLabelText('Description 1')).toHaveValue('Fixture widget')
  })
})

describe('detail and actions', () => {
  const open = async () => userEvent.click(await screen.findByRole('button', { name: 'Open quote 1' }))

  it('shows lines and a total, and a sent quote offers accept, reject and cancel to a writer', async () => {
    api(['sales_rep'])
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Widget')).toBeInTheDocument()
    expect(within(dialog).getByText('2')).toBeInTheDocument()
    expect(within(dialog).getAllByText('₱2,501.00').length).toBeGreaterThan(0)
    expect(within(dialog).getByRole('button', { name: 'Mark accepted' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Mark rejected' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Cancel quote' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Send quote' })).toBeNull()
  })

  it('hides every action from a reader, and from a writer whose row is not editable', async () => {
    api(['finance_staff'], { 'GET /operations/quotes/:id': () => ({ json: { quote: quote({ canEdit: false }) } }) })
    const first = render(<App />)
    await open()
    let dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Widget')
    expect(within(dialog).queryByRole('button', { name: /Mark|Cancel quote|Send quote|Edit draft/ })).toBeNull()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['sales_rep'], { 'GET /operations/quotes/:id': () => ({ json: { quote: quote({ canEdit: false }) } }) })
    render(<App />)
    await open()
    dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Widget')
    expect(within(dialog).queryByRole('button', { name: /Mark|Cancel quote|Send quote|Edit draft/ })).toBeNull()
  })

  it('offers Send and Edit for a draft, and no accept for an expired quote', async () => {
    api(['sales_rep'], {
      'GET /operations/quotes': () => ({ json: { quotes: [quote({ status: 'draft', number: null }), quote({ id: 'q9', number: '9', expired: true })], total: 2 } }),
      'GET /operations/quotes/:id': (_b, url) => ({ json: { quote: url.pathname.endsWith('q9') ? quote({ id: 'q9', number: '9', expired: true }) : quote({ status: 'draft', number: null }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open quote 9' }))
    let dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Widget')
    expect(within(dialog).getByText('Expired')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Mark accepted' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Mark rejected' })).toBeInTheDocument()
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!)
    await userEvent.click(await screen.findByRole('button', { name: /Open quote draft for Fixture Customer/ }))
    dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Widget')
    expect(within(dialog).getByRole('button', { name: 'Send quote' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Edit draft' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Mark accepted' })).toBeNull()
  })

  it('moves a quote with its version and shows the new status', async () => {
    const { calls } = api(['sales_rep'], {
      'POST /operations/quotes/:id/accept': () => ({ json: { quote: quote({ status: 'accepted', version: 3 }) } }),
    })
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Mark accepted' }))
    await screen.findByText('Accepted quote 1.')
    expect(calls.find((c) => c.path.endsWith('/accept'))?.body).toEqual({ version: 2 })
    expect(await within(dialog).findByText('Accepted')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Mark accepted' })).toBeNull()
  })

  it('shows a conflict note on 409 and the quote as it is now', async () => {
    api(['sales_rep'], {
      'POST /operations/quotes/:id/accept': () => ({
        status: 409,
        json: { error: 'Someone else changed this quote after you opened it.', current: quote({ status: 'rejected', version: 3 }) },
      }),
    })
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Mark accepted' }))
    expect(await within(dialog).findByText('Not saved: this changed while you were editing')).toBeInTheDocument()
    const note = within(dialog).getByRole('alert')
    expect(within(note).getByText('Rejected')).toBeInTheDocument()
    expect(within(note).getByText('Sent')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Mark accepted' })).toBeNull()
  })

  it('edits a draft with its version and shows a conflict note on 409', async () => {
    const draft = quote({ status: 'draft', number: null, version: 1 })
    let puts = 0
    const { calls } = api(['sales_rep'], {
      'GET /operations/quotes': () => ({ json: { quotes: [draft], total: 1 } }),
      'GET /operations/quotes/:id': () => ({ json: { quote: draft } }),
      'PUT /operations/quotes/:id': () => {
        puts += 1
        return puts === 1
          ? { status: 409, json: { error: 'Someone else changed this quote after you opened it.', current: { ...draft, version: 2, memo: 'Their memo' } } }
          : { json: { quote: { ...draft, version: 3 } } }
      },
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /Open quote draft for/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit draft' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Quantity 1')).toHaveValue('2')
    expect(within(dialog).getByLabelText('Unit price in pesos 1')).toHaveValue('1250.50')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Mine')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByText('Their memo')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Memo')).toHaveValue('Mine')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await screen.findByText('Saved the draft.')
    const sent = calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { version: number }).version)
    expect(sent).toEqual([1, 2])
    expect((calls.find((c) => c.method === 'PUT')!.body as { lines: unknown[] }).lines).toEqual([
      { itemId: null, description: 'Widget', quantityMilli: '2000', unitPriceMinor: 125050 },
    ])
  })
})

describe('numbers, confirms and focus', () => {
  it('shows plain numbers at 99999, 100000 and 123456 and titles the detail Quote N', async () => {
    const quotes = ['99999', '100000', '123456'].map((n, i) => quote({ id: `qn${i}`, number: n, account: { id: `a${i}`, name: `Number Customer ${i}` } }))
    api(['sales_rep'], {
      'GET /operations/quotes': () => ({ json: { quotes, total: 3 } }),
      'GET /operations/quotes/:id': () => ({ json: { quote: quotes[2] } }),
    })
    render(<App />)
    for (const n of ['99999', '100000', '123456']) expect(await screen.findByText(n, { selector: 'td' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Internal reference' })).toBeInTheDocument()
    expect(screen.queryByText(/Q-0/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Open quote 123456' }))
    expect(await screen.findByRole('heading', { name: 'Quote 123456' })).toBeInTheDocument()
  })

  it('asks before sending and before cancelling, and sends nothing on Back', async () => {
    const { calls } = api(['sales_rep'], {
      'GET /operations/quotes': () => ({ json: { quotes: [quote({ status: 'draft', number: null })], total: 1 } }),
      'GET /operations/quotes/:id': () => ({ json: { quote: quote({ status: 'draft', number: null, version: 1 }) } }),
      'POST /operations/quotes/:id/send': () => ({ json: { quote: quote({ version: 2 }) } }),
      'POST /operations/quotes/:id/cancel': () => ({ json: { quote: quote({ status: 'cancelled', version: 2 }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /Open quote draft for/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Send quote' }))
    let confirm = await screen.findByRole('dialog', { name: 'Send this quote?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Back' }))
    expect(calls.some((c) => c.path.endsWith('/send'))).toBe(false)
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel quote' }))
    confirm = await screen.findByRole('dialog', { name: 'Cancel this quote?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Yes, cancel quote' }))
    await screen.findByText('Cancelled quote 1.')
    expect(calls.find((c) => c.path.endsWith('/cancel'))?.body).toEqual({ version: 1 })
    expect(calls.some((c) => c.path.endsWith('/send'))).toBe(false)
  })

  it('sends after the confirm, with the version', async () => {
    const { calls } = api(['sales_rep'], {
      'GET /operations/quotes/:id': () => ({ json: { quote: quote({ status: 'draft', number: null, version: 1 }) } }),
      'POST /operations/quotes/:id/send': () => ({ json: { quote: quote({ version: 2, number: '12' }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open quote 1' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Send quote' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, send quote' }))
    await screen.findByText('Sent quote 12.')
    expect(calls.find((c) => c.path.endsWith('/send'))?.body).toEqual({ version: 1 })
  })

  it('detaches an item from a line and sends itemId null', async () => {
    const draft = quote({ status: 'draft', number: null, version: 1, lines: [line({ itemId: item.id, itemSku: 'FIX-001' })] })
    const { calls } = api(['sales_rep'], {
      'GET /operations/quotes/:id': () => ({ json: { quote: draft } }),
      'PUT /operations/quotes/:id': () => ({ json: { quote: { ...draft, version: 2 } } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open quote 1' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit draft' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Detach item from line 1' }))
    expect(within(dialog).queryByRole('button', { name: 'Detach item from line 1' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await screen.findByText('Saved the draft.')
    expect((calls.find((c) => c.method === 'PUT')!.body as { lines: { itemId: string | null }[] }).lines[0]!.itemId).toBeNull()
  })

  it('closes the editor and shows the current record when the draft was sent meanwhile', async () => {
    const draft = quote({ status: 'draft', number: null, version: 1 })
    api(['sales_rep'], {
      'GET /operations/quotes/:id': () => ({ json: { quote: draft } }),
      'PUT /operations/quotes/:id': () => ({ status: 409, json: { error: 'Someone else changed this quote after you opened it.', current: quote({ version: 2, number: '7' }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open quote 1' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit draft' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Mine')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Quote 7' })).toBeInTheDocument()
    expect(screen.getByText(/can no longer be edited/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit draft' })).toBeNull()
  })

  it('returns focus to a line field after removing a line, and announces the total', async () => {
    api(['sales_rep'])
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New quote' }))
    const dialog = await screen.findByRole('dialog')
    const add = within(dialog).getByRole('button', { name: 'Add custom line' })
    await userEvent.click(add)
    await userEvent.click(add)
    await userEvent.type(within(dialog).getByLabelText('Description 2'), 'Second')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove line 1' }))
    expect(within(dialog).getByLabelText('Description 1')).toHaveValue('Second')
    expect(within(dialog).getByLabelText('Description 1')).toHaveFocus()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove line 1' }))
    expect(add).toHaveFocus()
    expect(within(dialog).getByRole('status')).toHaveTextContent('₱0.00')
  })

  it('debounces the list search, shows the pager and clamps a stale page', async () => {
    const many = Array.from({ length: 50 }, (_, i) => quote({ id: `qm${i}`, number: String(i + 1), account: { id: `a${i}`, name: `Many ${i}` } }))
    const { calls } = api(['sales_rep'], {
      'GET /operations/quotes': (_b, url) => (url.searchParams.get('offset') === '50' ? { json: { quotes: [], total: 10 } } : { json: { quotes: many, total: 60 } }),
    })
    render(<App />)
    await screen.findByText('Many 0')
    expect(screen.getByText('Showing 1 to 50 of 60 quotes')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    // The server says only 10 remain, so the page falls back to the first one.
    await waitFor(() => expect(screen.getByText('Showing 1 to 50 of 60 quotes')).toBeInTheDocument())
    await userEvent.type(screen.getByLabelText('Filter quotes by customer or number'), 'late')
    await waitFor(() => expect(calls.some((c) => c.path === '/operations/quotes' && c.method === 'GET')).toBe(true))
    await new Promise((r) => setTimeout(r, 400))
    const asked = calls.filter((c) => c.path === '/operations/quotes').length
    expect(asked).toBeLessThanOrEqual(5)
  })
})
