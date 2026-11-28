import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { documentFixture, fakeApi, meFor } from '@/test/fakeApi'
import type { Role } from '@shared/access'
import { todayIn } from './documentsApi'

const ENTITY = '33333333-3333-4333-8333-333333333333'
const entity = { id: ENTITY, name: 'Synthetic ledger fixture', currency: 'PHP', isSample: true }
const setup = {
  entity,
  accounts: [{ id: 'a1', code: 'SAMPLE-A', name: 'Fixture receivable' }, { id: 'a2', code: 'SAMPLE-B', name: 'Fixture income' }],
  periods: [{ id: 'p1', startsOn: '2026-11-01', endsOn: '2026-11-30', closedAt: null, version: 1 }],
  nextPeriod: { startsOn: '2026-12-01', endsOn: '2026-12-31' },
}
const rates = { rows: [
  { id: 't1', code: 'SYNTHETIC-NOT-REAL', startsOn: '2026-01-01', basisPoints: 1234, roundingScope: 'line', roundingMode: 'half_up' },
  { id: 't2', code: 'UNROUNDED', startsOn: '2026-01-01', basisPoints: 1000, roundingScope: null, roundingMode: null },
] }
const ME = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const docs = [
  documentFixture({ id: 'd1', memo: 'Draft invoice', status: 'draft' }),
  documentFixture({ id: 'd2', kind: 'bill', memo: 'Bill to approve', status: 'awaiting_approval', creator: OTHER, accountName: 'Fixture supplier' }),
  documentFixture({ id: 'd3', memo: 'Posted invoice', status: 'posted', number: '7', journalId: 'j1', version: 2, settledMinor: '40000' }),
  documentFixture({ id: 'd4', memo: 'Voided invoice', status: 'voided', number: '6', journalId: 'j2', voidJournalId: 'j3', voidReason: 'Wrong customer', version: 3 }),
]
const journal = (id: string, flip: boolean) => ({
  id, memo: flip ? 'Void invoice 6' : 'Invoice', entryOn: '2026-11-10',
  lines: [{ accountId: 'a1', debitMinor: flip ? '0' : '100000', creditMinor: flip ? '100000' : '0' }, { accountId: 'a2', debitMinor: flip ? '100000' : '0', creditMinor: flip ? '0' : '100000' }],
})

function api(roles: Role[], extra: Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }> = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /config': () => ({ json: { timeZone: 'Asia/Manila' } }),
    'GET /accounting/entities': () => ({ json: { entities: [entity] } }),
    'GET /accounting/entities/:id/setup': () => ({ json: setup }),
    'GET /accounting/entities/:id/tax-rates': () => ({ json: rates }),
    'GET /accounting/entities/:id/documents': (_b, url) => {
      const kind = url.searchParams.get('kind')
      const status = url.searchParams.get('status')
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const rows = docs.filter((d) => (!kind || d.kind === kind) && (!status || d.status === status))
      return { json: { documents: rows, total: url.searchParams.get('account') ? 0 : rows.length + (offset === 0 && !kind && !status ? 80 : 0) } }
    },
    'GET /accounting/entities/:id/documents/:doc': () => ({ json: { document: { ...docs[3], payload: { items: [{ description: 'Consulting', netMinor: '100000' }] } } } }),
    'GET /accounting/entities/:id/journals/:jid': (_b, url) => ({ json: { journal: journal(url.pathname.split('/').pop()!, url.pathname.endsWith('j3')) } }),
    ...extra,
  })
}

beforeEach(() => {
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
  window.location.hash = `#/accounting/${ENTITY}/documents`
})
afterEach(() => vi.unstubAllGlobals())

async function setDate(dialog: HTMLElement, value: string) {
  const field = within(dialog).getByLabelText('Document date')
  fireEvent.change(field, { target: { value } })
}

const rowOf = (memo: string) => screen.getByRole('button', { name: new RegExp(`: ${memo}$`) }).closest('tr')!

describe('Documents tab', () => {
  it('lists documents with their statuses and shows a voided one with its number', async () => {
    api(['finance_staff'])
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(within(rowOf('Voided invoice')).getByText('Voided')).toBeInTheDocument()
    expect(within(rowOf('Voided invoice')).getByText('6')).toBeInTheDocument()
    expect(within(rowOf('Bill to approve')).getByText('Awaiting approval')).toBeInTheDocument()
    expect(within(rowOf('Draft invoice')).getByText('Not numbered')).toBeInTheDocument()
    expect(screen.getByText(/test documents/)).toBeInTheDocument()
  })

  it('filters by type and status and pages with fifty a page', async () => {
    const { calls } = api(['finance_staff'])
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(screen.getByText('Showing 1–4 of 84 documents')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/documents') && c.method === 'GET')).toBe(true))
    await waitFor(() => expect(screen.getByText(/Showing 51/)).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'bill')
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'awaiting_approval')
    await screen.findByText('Bill to approve')
    expect(screen.queryByText('Draft invoice')).not.toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'voided')
    expect(await screen.findByText('No documents match these filters')).toBeInTheDocument()
  })

  it('shows actions by capability: staff post and void drafts, approvers approve and void posted, leadership only reads', async () => {
    api(['finance_staff'])
    const { unmount } = render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(within(rowOf('Draft invoice')).getByRole('button', { name: 'Post Invoice draft' })).toBeInTheDocument()
    expect(within(rowOf('Draft invoice')).getByRole('button', { name: /^Void / })).toBeInTheDocument()
    expect(within(rowOf('Bill to approve')).queryByRole('button', { name: /^Approve / })).not.toBeInTheDocument()
    expect(within(rowOf('Posted invoice')).queryByRole('button', { name: /^Void / })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New document' })).toBeInTheDocument()
    unmount()

    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['finance_approver'])
    const second = render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(within(rowOf('Bill to approve')).getByRole('button', { name: 'Approve Bill draft' })).toBeInTheDocument()
    expect(within(rowOf('Posted invoice')).getByRole('button', { name: /^Void / })).toBeInTheDocument()
    expect(within(rowOf('Draft invoice')).queryByRole('button', { name: /^Post / })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New document' })).not.toBeInTheDocument()
    expect(within(rowOf('Voided invoice')).queryByRole('button', { name: /^Void / })).not.toBeInTheDocument()
    second.unmount()

    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['leadership'])
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(screen.queryByRole('button', { name: /^(Approve |Post |Void |New document)/ })).not.toBeInTheDocument()
  })

  it('does not offer a new document on a non-sample entity', async () => {
    api(['finance_staff'], { 'GET /accounting/entities': () => ({ json: { entities: [{ ...entity, isSample: false }] } }) })
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(screen.queryByRole('button', { name: 'New document' })).not.toBeInTheDocument()
  })

  it('does not let the creator approve their own document', async () => {
    const own = [documentFixture({ id: 'x1', kind: 'bill', status: 'awaiting_approval', creator: ME, memo: 'My own bill' })]
    api(['finance_approver'], { 'GET /accounting/entities/:id/documents': () => ({ json: { documents: own, total: 1 } }) })
    render(<App />)
    await screen.findByText('My own bill')
    expect(screen.queryByRole('button', { name: /^Approve / })).not.toBeInTheDocument()
  })

  it('approves a document and keeps the version, and shows a conflict note on 409', async () => {
    const { calls } = api(['finance_approver'], {
      'POST /accounting/entities/:id/documents/:doc/approve': () => ({ status: 409, json: { error: 'Document version changed.' } }),
    })
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    await userEvent.click(within(rowOf('Bill to approve')).getByRole('button', { name: 'Approve Bill draft' }))
    expect(await screen.findByText(/Not saved: this changed/)).toBeInTheDocument()
    expect(screen.getByText('Document version changed.')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: `/accounting/entities/${ENTITY}/documents/d2/approve`, body: { version: 1 } })
  })

  it('opens a voided document with its items, journal and reversal journal', async () => {
    api(['finance_staff'])
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    await userEvent.click(screen.getByRole('button', { name: /Voided invoice$/ }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Consulting')).toBeInTheDocument()
    expect(within(dialog).getByText('Reason: Wrong customer')).toBeInTheDocument()
    expect(await within(dialog).findByRole('table', { name: 'Journal' })).toBeInTheDocument()
    expect(await within(dialog).findByRole('table', { name: 'Reversal journal' })).toBeInTheDocument()
    expect(within(dialog).getAllByText('Fixture receivable')).toHaveLength(2)
  })
})

describe('Documents paging', () => {
  it('falls back to the last page when the last row on a later page is voided', async () => {
    let total = 51
    const offsets: string[] = []
    api(['finance_approver'], {
      'GET /accounting/entities/:id/documents': (_b, url) => {
        const offset = Number(url.searchParams.get('offset') ?? 0)
        offsets.push(String(offset))
        return { json: { documents: offset >= total ? [] : offset === 50 ? [docs[2]] : [docs[0]], total } }
      },
      'POST /accounting/entities/:id/documents/:doc/void': () => {
        total = 50
        return { json: { document: docs[3] } }
      },
    })
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Void Invoice 7' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Typo')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Void document' }))
    expect(await screen.findByText('Showing 1–1 of 50 documents')).toBeInTheDocument()
    expect(offsets.slice(-2)).toEqual(['50', '0'])
  })
})

describe('Void dialog', () => {
  it('limits the void date to today and ties errors to the fields', async () => {
    api(['finance_approver'], {
      'POST /accounting/entities/:id/documents/:doc/void': () => ({ status: 400, json: { error: 'Check the highlighted fields.', fields: { voidOn: 'The void date cannot be after today, 2026-11-28.' } } }),
    })
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    await userEvent.click(screen.getByRole('button', { name: 'Void Invoice 7' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByLabelText('Void date')).toHaveAttribute('max', todayIn('Asia/Manila')))
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Typo')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Void document' }))
    expect(await within(dialog).findByText(/cannot be after today/)).toHaveAttribute('role', 'alert')
    expect(within(dialog).getByLabelText('Void date')).toHaveAccessibleDescription(/after today/)
    expect(within(dialog).getByLabelText('Void date')).toBeInvalid()
  })

  it('sends the date, reason and one request ID, defaulting to today in the company time zone', async () => {
    const { calls } = api(['finance_approver'], {
      'POST /accounting/entities/:id/documents/:doc/void': () => ({ json: { document: docs[3] } }),
    })
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    await userEvent.click(within(rowOf('Posted invoice')).getByRole('button', { name: /^Void / }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByLabelText('Void date')).toHaveValue(todayIn('Asia/Manila')))
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Wrong customer')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Void document' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const sent = calls.find((c) => c.path.endsWith('/void'))!
    expect(sent.body).toMatchObject({ version: 2, voidOn: todayIn('Asia/Manila'), reason: 'Wrong customer' })
    expect((sent.body as { requestId: string }).requestId).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('keeps the form and shows a conflict note when the document changed', async () => {
    api(['finance_approver'], {
      'POST /accounting/entities/:id/documents/:doc/void': () => ({ status: 409, json: { error: 'Void the receipt or bill payment first.' } }),
    })
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    await userEvent.click(within(rowOf('Posted invoice')).getByRole('button', { name: /^Void / }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Typo')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Void document' }))
    expect(await within(dialog).findByText('Void the receipt or bill payment first.')).toBeInTheDocument()
    expect(within(dialog).getByText(/Not saved: this changed/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Reason')).toHaveValue('Typo')
  })

  it('does not ask a draft for a void date', async () => {
    api(['finance_staff'])
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    await userEvent.click(within(rowOf('Draft invoice')).getByRole('button', { name: /^Void / }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByLabelText('Void date')).not.toBeInTheDocument()
    expect(within(dialog).getByText(/never posted/)).toBeInTheDocument()
  })
})

describe('New document dialog', () => {
  const party = { id: 'c1', name: 'Fixture customer' }
  const created = { json: { document: { ...documentFixture(), payload: { items: [] } } }, status: 201 }

  it('searches customers, picks a deal, converts pesos to centavos and sends one request ID', async () => {
    const { calls } = api(['finance_staff'], {
      'GET /accounts': () => ({ json: { accounts: [party], total: 1 } }),
      'GET /deals': () => ({ json: { deals: [{ id: 'dl1', name: 'Fixture deal' }] } }),
      'POST /accounting/entities/:id/documents': () => created,
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New document' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Search customers'), 'Fix')
    await waitFor(() => expect(calls.some((c) => c.path === '/accounts' && c.method === 'GET')).toBe(true))
    await userEvent.selectOptions(await within(dialog).findByLabelText('Customer'), 'c1')
    const dealSelect = await within(dialog).findByLabelText('Deal (optional)')
    await within(dialog).findByRole('option', { name: /Fixture deal/ })
    await userEvent.selectOptions(dealSelect, 'dl1')
    await userEvent.selectOptions(within(dialog).getByLabelText('Tax code'), 'SYNTHETIC-NOT-REAL')
    expect(within(dialog).queryByRole('option', { name: 'UNROUNDED' })).not.toBeInTheDocument()
    await setDate(dialog, '2026-11-12')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Consulting')
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Hours')
    await userEvent.type(within(dialog).getByLabelText('Amount in pesos 1'), '1,250.50')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add item' }))
    await userEvent.type(within(dialog).getByLabelText('Description 2'), 'Travel')
    await userEvent.type(within(dialog).getByLabelText('Amount in pesos 2'), '10')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const search = calls.find((c) => c.path === '/accounts')!
    expect(search).toBeTruthy()
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.body).toMatchObject({
      kind: 'invoice', accountId: 'c1', dealId: 'dl1', entryOn: '2026-11-12', memo: 'Consulting', taxCode: 'SYNTHETIC-NOT-REAL',
      items: [{ description: 'Hours', netMinor: '125050' }, { description: 'Travel', netMinor: '1000' }],
    })
  })

  it('keeps the request ID when a save is retried and shows the server error in an alert', async () => {
    let n = 0
    const { calls } = api(['finance_staff'], {
      'GET /accounts': () => ({ json: { accounts: [party], total: 1 } }),
      'POST /accounting/entities/:id/documents': () => (++n === 1 ? { status: 409, json: { error: 'No posting mapping for this document kind.' } } : created),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New document' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(await within(dialog).findByLabelText('Customer'), 'c1')
    await setDate(dialog, '2026-11-12')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Retry')
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Hours')
    await userEvent.type(within(dialog).getByLabelText('Amount in pesos 1'), '5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('No posting mapping for this document kind.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const ids = calls.filter((c) => c.method === 'POST').map((c) => (c.body as { requestId: string }).requestId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })

  it('refuses a bad amount before sending anything', async () => {
    const { calls } = api(['finance_staff'], { 'GET /accounts': () => ({ json: { accounts: [party], total: 1 } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New document' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(await within(dialog).findByLabelText('Customer'), 'c1')
    await setDate(dialog, '2026-11-12')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Bad')
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Hours')
    await userEvent.type(within(dialog).getByLabelText('Amount in pesos 1'), '1.234')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/at most 2 decimals/)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('offers posted invoices with their open balance for a receipt and hides the tax code', async () => {
    let query = ''
    const { calls } = api(['finance_staff'], {
      'GET /accounting/entities/:id/documents': (_b, url) => {
        query = url.search
        return { json: { documents: [docs[2]], total: 1 } }
      },
      'GET /accounts': () => ({ json: { accounts: [party], total: 1 } }),
      'POST /accounting/entities/:id/documents': () => created,
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New document' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Type'), 'receipt')
    expect(within(dialog).queryByLabelText('Tax code')).not.toBeInTheDocument()
    await userEvent.selectOptions(await within(dialog).findByLabelText('Customer'), 'c1')
    const target = await within(dialog).findByLabelText('Apply to invoice')
    expect(await within(target).findByRole('option', { name: '7 · Posted invoice · open ₱600.00' })).toBeInTheDocument()
    expect(query).toContain('open=true')
    expect(query).toContain('kind=invoice')
    expect(query).toContain('limit=200')
    expect(query).not.toContain('status=')
    await userEvent.selectOptions(target, 'd3')
    await setDate(dialog, '2026-11-12')
    await userEvent.type(within(dialog).getByLabelText('Memo'), 'Part payment')
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Payment')
    await userEvent.type(within(dialog).getByLabelText('Amount in pesos 1'), '100')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.body).toMatchObject({ kind: 'receipt', appliesTo: 'd3', items: [{ netMinor: '10000' }] })
    expect(post.body).not.toHaveProperty('taxCode')
  })

  it('searches suppliers, not customers, for a bill', async () => {
    const { calls } = api(['finance_staff'], { 'GET /accounts': () => ({ json: { accounts: [], total: 0 } }) })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New document' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Type'), 'bill')
    await waitFor(() => expect(calls.some((c) => c.path === '/accounts')).toBe(true))
    expect(within(dialog).getByLabelText('Search suppliers')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Supplier')).toBeInTheDocument()
  })
})

describe('Journals tab', () => {
  it('shows the server message when a document journal cannot be reversed here', async () => {
    window.location.hash = `#/accounting/${ENTITY}/journals`
    api(['finance_approver'], {
      'POST /accounting/entities/:id/journals/:jid/reverse': () => ({ status: 409, json: { error: 'This journal belongs to a document. Void the document instead.' } }),
    })
    render(<App />)
    await userEvent.type(await screen.findByLabelText('Journal ID'), 'j1')
    await userEvent.click(screen.getByRole('button', { name: 'Find journal' }))
    await screen.findByText(/Invoice/)
    await userEvent.type(screen.getByLabelText('Posting date'), '2026-11-20')
    await userEvent.type(screen.getByLabelText('Memo'), 'Undo')
    await userEvent.click(screen.getByRole('button', { name: 'Post reversal' }))
    expect(await screen.findByText('This journal belongs to a document. Void the document instead.')).toBeInTheDocument()
  })
})

describe('Invoice export', () => {
  const notice = 'Not the official tax office format. The tax office format is not confirmed yet.'

  it('shows the export with its notice in the list and downloads the filtered range', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const { calls } = api(['finance_staff'])
    render(<App />)
    await screen.findByRole('table', { name: 'Documents' })
    expect(screen.getByText(notice)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Export from'), { target: { value: '2026-11-01' } })
    fireEvent.change(screen.getByLabelText('Export through'), { target: { value: '2026-11-30' } })
    await userEvent.selectOptions(screen.getByLabelText('Export format'), 'csv')
    await userEvent.click(screen.getByRole('button', { name: 'Export posted invoices' }))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/documents/export'))).toBe(true))
  })

  it('offers the export in the detail dialog of a posted invoice, with the notice', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const { calls } = api(['leadership'])
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /Open Invoice 6/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(notice)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Export invoice' }))
    await waitFor(() => expect(calls.some((c) => /documents\/d4\/export$/.test(c.path) || c.path.endsWith('/export'))).toBe(true))
  })

  it('hides the export from roles without accounting read', async () => {
    const roles: Role[] = ['sales_rep']
    window.location.hash = '#/accounting'
    api(roles)
    render(<App />)
    await waitFor(() => expect(useAuthStore.getState().phase).toBe('signed-in'))
    expect(screen.queryByRole('button', { name: /^Export / })).not.toBeInTheDocument()
  })
})
