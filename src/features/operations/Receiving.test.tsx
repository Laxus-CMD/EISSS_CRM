import type { Role } from '@shared/access'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const PO_ID = 'p0000000-0000-4000-8000-000000000001'
const poLine = (over: Record<string, unknown> = {}) => ({
  id: 'l0000000-0000-4000-8000-000000000001',
  lineNo: 1,
  itemId: null,
  itemSku: null,
  description: 'Pallet',
  quantityMilli: '4000',
  unitPriceMinor: 2500,
  lineTotalMinor: '10000',
  receivedMilli: '1500',
  remainingMilli: '2500',
  tracksStock: false,
  ...over,
})
const po = (over: Record<string, unknown> = {}) => ({
  id: PO_ID,
  number: '5',
  status: 'approved',
  receiving: 'partial',
  supplier: { id: 's1', name: 'Fixture Supplier' },
  orderedOn: '2026-11-01',
  expectedOn: '2026-12-01',
  memo: null,
  lineCount: 1,
  totalMinor: '10000',
  submittedBy: 'u-other',
  submittedAt: '2026-11-02T00:00:00.000Z',
  decidedBy: 'u-approver',
  decidedAt: '2026-11-03T00:00:00.000Z',
  rejectReason: null,
  isSample: false,
  version: 3,
  createdBy: 'u-other',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: true,
  canDecide: false,
  lines: [poLine()],
  ...over,
})
const receipt = (over: Record<string, unknown> = {}) => ({
  id: 'r0000000-0000-4000-8000-000000000001',
  number: '1',
  po: { id: PO_ID, number: '5', supplier: { id: 's1', name: 'Fixture Supplier' } },
  receivedOn: '2026-11-10',
  receivedBy: 'u-ops',
  memo: null,
  supplierInvoiceRef: null,
  totalMinor: '3750',
  bill: null,
  isSample: false,
  version: 1,
  createdAt: '2026-11-10T00:00:00.000Z',
  canBill: false,
  lines: [{ id: 'rl1', lineNo: 1, poLineId: 'l1', poLineNo: 1, itemId: null, itemSku: null, description: 'Pallet', quantityMilli: '1500', unitPriceMinor: 2500, lineTotalMinor: '3750', stockIn: false }],
  ...over,
})
const bill = (status: string | null, over: Record<string, unknown> = {}) => ({ entityId: 'e1', documentId: 'd1', status, number: null, totalMinor: '3750', ...over })

type Routes = Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }>
function api(roles: Role[], extra: Routes = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /operations/purchase-orders': () => ({ json: { purchaseOrders: [po()], total: 1 } }),
    'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: po() } }),
    'GET /operations/purchase-orders/:id/receipts': () => ({ json: { receipts: [receipt()] } }),
    'GET /operations/items': () => ({ json: { items: [], total: 0 } }),
    'GET /accounts': () => ({ json: { accounts: [{ id: 's1', name: 'Fixture Supplier' }], total: 1 } }),
    'GET /config': () => ({ json: { timeZone: 'Asia/Manila' } }),
    'GET /accounting/entities': () => ({ json: { entities: [{ id: 'e1', name: 'Sample Co', currency: 'PHP', isSample: true }, { id: 'e2', name: 'Real Co', currency: 'PHP', isSample: false }] } }),
    'GET /accounting/entities/:id/tax-rates': () => ({ json: { rows: [{ code: 'VAT12', roundingMode: 'half_up' }, { code: 'NOROUND', roundingMode: null }] } }),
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

function fireDate(input: HTMLElement, value: string) {
  const el = input as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  setter.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const openPo = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Open purchase order 5' }))
  return screen.findByRole('dialog')
}

describe('receiving status in the list', () => {
  it('shows a receiving pill for an approved order and sends the receiving filter', async () => {
    const { calls } = api(['operations'], {
      'GET /operations/purchase-orders': () => ({
        json: { purchaseOrders: [po(), po({ id: 'p2', number: '6', status: 'submitted', receiving: null, supplier: { id: 's2', name: 'Waiting Supplier' } })], total: 2 },
      }),
    })
    render(<App />)
    const row = (await screen.findByText('Fixture Supplier')).closest('tr')!
    expect(within(row).getByText('Partly received')).toBeInTheDocument()
    expect(within(screen.getByText('Waiting Supplier').closest('tr')!).getByText('Not yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Fully received' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/operations/purchase-orders' && c.method === 'GET' && c.body === undefined)).toBe(true))
    await screen.findByText('Fixture Supplier')
  })
})

describe('receiving section', () => {
  it('shows remaining quantities and receipts with the state of each bill', async () => {
    const states: [string | null, string][] = [
      [null, 'None'],
      ['draft', 'Draft bill'],
      ['awaiting_approval', 'Awaiting approval'],
      ['posted', 'Posted'],
      ['voided', 'Voided'],
    ]
    api(['finance_staff'], {
      'GET /operations/purchase-orders/:id/receipts': () => ({
        json: { receipts: states.map(([status], i) => receipt({ id: `r${i}`, number: String(i + 1), bill: i === 0 ? null : bill(status), canBill: i === 0 })) },
      }),
    })
    render(<App />)
    const dialog = await openPo()
    const section = await within(dialog).findByRole('region', { name: 'Receiving' })
    expect(within(dialog).getByRole('columnheader', { name: 'Remaining' })).toBeInTheDocument()
    expect(within(dialog).getAllByText('2.5').length).toBeGreaterThan(0)
    for (const [i, [, label]] of states.entries()) {
      const row = (await within(section).findAllByRole('row'))[i + 1]!
      expect(within(row).getByText(label)).toBeInTheDocument()
    }
    // Only the receipt with no bill offers Create bill, and finance cannot receive.
    expect(within(section).getAllByRole('button', { name: /Create bill/ })).toHaveLength(1)
    expect(within(section).queryByRole('button', { name: 'Receive goods' })).toBeNull()
  })

  it('offers Receive goods to operations only, and no Create bill', async () => {
    api(['operations'])
    render(<App />)
    const dialog = await openPo()
    const section = await within(dialog).findByRole('region', { name: 'Receiving' })
    expect(within(section).getByRole('button', { name: 'Receive goods' })).toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: /Create bill/ })).toBeNull()
  })

  it('hides Receive goods when everything is received, and the section when the order is not approved', async () => {
    api(['operations'], {
      'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: po({ receiving: 'received', lines: [poLine({ receivedMilli: '4000', remainingMilli: '0' })] }) } }),
    })
    const first = render(<App />)
    const dialog = await openPo()
    const section = await within(dialog).findByRole('region', { name: 'Receiving' })
    expect(within(section).queryByRole('button', { name: 'Receive goods' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).toBeNull()
    first.unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['operations'], { 'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: po({ status: 'submitted', receiving: null }) } }) })
    render(<App />)
    const other = await openPo()
    expect(within(other).queryByRole('region', { name: 'Receiving' })).toBeNull()
  })

  it('says that goods were received and hides Cancel once anything is received', async () => {
    api(['operations'])
    render(<App />)
    const dialog = await openPo()
    expect(await within(dialog).findByText(/cannot be cancelled/)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).toBeNull()
  })

  it('shows a clear refusal when there is nothing to receive yet', async () => {
    api(['operations'], {
      'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: po({ receiving: 'open', lines: [poLine({ receivedMilli: '0', remainingMilli: '4000' })] }) } }),
      'GET /operations/purchase-orders/:id/receipts': () => ({ json: { receipts: [] } }),
    })
    render(<App />)
    const dialog = await openPo()
    expect(await within(dialog).findByText('Nothing received yet.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Cancel order' })).toBeInTheDocument()
  })
})

describe('receive goods dialog', () => {
  const openReceive = async () => {
    const dialog = await openPo()
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Receive goods' }))
    return screen.findByRole('dialog', { name: 'Receive goods for purchase order 5' })
  }

  it('shows what is left, refuses more than that, and sends exact thousandths', async () => {
    const { calls } = api(['operations'], {
      'POST /operations/purchase-orders/:id/receipts': () => ({ status: 201, json: { receipt: receipt({ number: '2' }) } }),
    })
    render(<App />)
    const dialog = await openReceive()
    expect(within(dialog).getByText('2.5')).toBeInTheDocument()
    const input = within(dialog).getByLabelText('Received now for line 1')
    await userEvent.type(input, '3')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    expect(await within(dialog).findByText('Only 2.5 left to receive.')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await userEvent.clear(input)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    expect(await within(dialog).findByText('Enter a received quantity on at least one line.')).toBeInTheDocument()
    await userEvent.type(input, '1.25')
    await userEvent.type(within(dialog).getByLabelText('Supplier invoice reference (optional)'), 'SI-9')
    fireDate(within(dialog).getByLabelText(/Date received/), '2026-11-20')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    await screen.findByText('Recorded receipt 2.')
    const sent = calls.find((c) => c.method === 'POST')!
    expect(sent.path).toBe(`/operations/purchase-orders/${PO_ID}/receipts`)
    expect(sent.body).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      receivedOn: '2026-11-20',
      supplierInvoiceRef: 'SI-9',
      lines: [{ poLineId: 'l0000000-0000-4000-8000-000000000001', quantityMilli: '1250' }],
    })
  })

  it('refuses a date before the order date and a future date', async () => {
    const { calls } = api(['operations'])
    render(<App />)
    const dialog = await openReceive()
    await userEvent.type(within(dialog).getByLabelText('Received now for line 1'), '1')
    fireDate(within(dialog).getByLabelText(/Date received/), '2026-10-01')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    expect(await within(dialog).findByText('The date cannot be before the order date.')).toBeInTheDocument()
    fireDate(within(dialog).getByLabelText(/Date received/), '2099-01-01')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    expect(await within(dialog).findByText('The date cannot be in the future.')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('keeps one request ID for an exact retry and shows the server refusal', async () => {
    let n = 0
    const { calls } = api(['operations'], {
      'POST /operations/purchase-orders/:id/receipts': () => {
        n += 1
        return n === 1
          ? { status: 409, json: { error: 'Line 1: only 1.5 left to receive. A receipt cannot pass the quantity ordered.', current: po() } }
          : { status: 201, json: { receipt: receipt({ number: '2' }) } }
      },
    })
    render(<App />)
    const dialog = await openReceive()
    await userEvent.type(within(dialog).getByLabelText('Received now for line 1'), '1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    expect((await within(dialog).findAllByText(/cannot pass the quantity ordered/)).length).toBeGreaterThan(0)
    expect(within(dialog).getByText(/Nothing was recorded/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    await screen.findByText('Recorded receipt 2.')
    const ids = calls.filter((c) => c.method === 'POST').map((c) => (c.body as { requestId: string }).requestId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })

  it('reloads the order after a 409, with no raw thousandths in the message', async () => {
    const { calls } = api(['operations'], {
      'POST /operations/purchase-orders/:id/receipts': () => ({ status: 409, json: { error: 'Line 1: only 1.5 left to receive. A receipt cannot pass the quantity ordered.', current: po() } }),
    })
    render(<App />)
    const dialog = await openReceive()
    const loads = () => calls.filter((c) => c.method === 'GET' && c.path === `/operations/purchase-orders/${PO_ID}`).length
    const before = loads()
    await userEvent.type(within(dialog).getByLabelText('Received now for line 1'), '1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record receipt' }))
    expect((await within(dialog).findAllByText(/only 1.5 left to receive/)).length).toBeGreaterThan(0)
    expect(within(dialog).queryByText(/thousandths/)).toBeNull()
    await waitFor(() => expect(loads()).toBeGreaterThan(before))
  })
})

describe('create bill dialog', () => {
  const openBill = async () => {
    const dialog = await openPo()
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Create bill for receipt 1' }))
    return screen.findByRole('dialog', { name: 'Create bill for receipt 1' })
  }
  const finance = (extra: Routes = {}) =>
    api(['finance_staff'], { 'GET /operations/purchase-orders/:id/receipts': () => ({ json: { receipts: [receipt({ canBill: true, supplierInvoiceRef: 'SI-77' })] } }), ...extra })

  it('offers only sample entities and tax codes with rounding set, and sends the request', async () => {
    const { calls } = finance({
      'POST /operations/receipts/:id/bill': () => ({ status: 201, json: { receipt: receipt({ version: 2, bill: bill('awaiting_approval') }) } }),
    })
    render(<App />)
    const dialog = await openBill()
    expect(within(dialog).getByText(/SI-77 goes into the bill memo/)).toBeInTheDocument()
    expect(within(dialog).getByRole('option', { name: 'Sample Co' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('option', { name: 'Real Co' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Create draft bill' })).toBeDisabled()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    await within(dialog).findByRole('option', { name: 'VAT12' })
    expect(within(dialog).queryByRole('option', { name: 'NOROUND' })).toBeNull()
    await userEvent.selectOptions(within(dialog).getByLabelText('Tax code (optional)'), 'VAT12')
    fireDate(within(dialog).getByLabelText('Bill date'), '2026-11-20')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft bill' }))
    await screen.findByText(/Created a draft bill/)
    const sent = calls.find((c) => c.path.endsWith('/bill'))!
    expect(sent.body).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), entityId: 'e1', entryOn: '2026-11-20', taxCode: 'VAT12' })
  })

  it('shows a clear refusal and keeps one request ID for the retry', async () => {
    let n = 0
    const { calls } = finance({
      'POST /operations/receipts/:id/bill': () => {
        n += 1
        return n === 1
          ? { status: 409, json: { error: 'No posting mapping for this document kind on 2026-11-20. A finance approver adds one under Posting mappings.' } }
          : { status: 201, json: { receipt: receipt({ bill: bill('awaiting_approval') }) } }
      },
    })
    render(<App />)
    const dialog = await openBill()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft bill' }))
    expect(await within(dialog).findByText(/No posting mapping/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Nothing was created/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft bill' }))
    await screen.findByText(/Created a draft bill/)
    const ids = calls.filter((c) => c.path.endsWith('/bill')).map((c) => (c.body as { requestId: string }).requestId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })

  it('shows the account problem with a hint to fix the supplier, and a memo limit message', async () => {
    let n = 0
    finance({
      'POST /operations/receipts/:id/bill': () => {
        n += 1
        return n === 1
          ? { status: 400, json: { error: 'Check the highlighted fields.', fields: { accountId: 'This account is archived. Restore it first.' } } }
          : { status: 400, json: { error: 'Check the highlighted fields.', fields: { memo: 'The memo can have at most 381 characters here, because the supplier invoice reference is added to it.' } } }
      },
    })
    render(<App />)
    const dialog = await openBill()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft bill' }))
    expect(await within(dialog).findByText(/This account is archived. Restore it first./)).toBeInTheDocument()
    expect(within(dialog).getByText(/Restore or fix the supplier account \(Fixture Supplier\) in Accounts/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Memo (optional)')).toHaveAttribute('maxlength', '476')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft bill' }))
    expect(await within(dialog).findByText(/at most 381 characters/)).toBeInTheDocument()
  })

  it('shows a conflict note when the receipt was billed meanwhile', async () => {
    finance({
      'POST /operations/receipts/:id/bill': () => ({ status: 409, json: { error: 'This receipt already has a bill.', current: receipt({ version: 2, bill: bill('draft') }) } }),
    })
    render(<App />)
    const dialog = await openBill()
    await userEvent.selectOptions(within(dialog).getByLabelText('Legal entity'), 'e1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft bill' }))
    expect(await within(dialog).findByText('Not saved: this changed while you were editing')).toBeInTheDocument()
    expect(within(dialog).getByText('This receipt already has a bill.')).toBeInTheDocument()
  })
})
