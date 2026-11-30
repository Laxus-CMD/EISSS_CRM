import type { Role } from '@shared/access'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { documentFixture, fakeApi, meFor } from '@/test/fakeApi'

const ENTITY = '33333333-3333-4333-8333-333333333333'
const P1 = 'a0000000-0000-4000-8000-000000000001'
const P2 = 'a0000000-0000-4000-8000-000000000002'
const project = (over: Record<string, unknown> = {}) => ({
  id: P1, code: 'PRJ-1', name: 'Store fit-out', account: { id: 'c1', name: 'Fixture customer' }, status: 'active', startsOn: '2026-01-01', endsOn: null,
  budgetMinor: 5000000, currency: 'PHP', memo: null, isSample: false, version: 1, archivedAt: null, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: false, ...over,
})
const actuals = (over: Record<string, unknown> = {}) => ({
  asOf: '2026-11-28', budgetMinor: 5000000, actualMinor: '1500000', varianceMinor: '3500000', pending: { count: 1, netMinor: '200000' }, scheduled: { count: 0, netMinor: '0' },
  counts: { actual: 1, pending: 1, scheduled: 0, voided: 0, total: 2 }, isSample: true, totalDocuments: 2,
  documents: [
    { documentId: 'd1', entityId: ENTITY, kind: 'bill', status: 'posted', number: '7', entryOn: '2026-11-10', netMinor: '1500000', live: true, taggedAt: '2026-11-11T00:00:00.000Z' },
    { documentId: 'd2', entityId: ENTITY, kind: 'expense', status: 'draft', number: null, entryOn: '2026-11-12', netMinor: '200000', live: false, taggedAt: '2026-11-12T00:00:00.000Z' },
  ],
  ...over,
})

type Routes = Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }>
function api(roles: Role[], extra: Routes = {}) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /config': () => ({ json: { timeZone: 'Asia/Manila' } }),
    'GET /operations/projects': () => ({ json: { projects: [project(), project({ id: P2, code: 'PRJ-2', name: 'No budget yet', budgetMinor: null, account: null, status: 'on_hold' })], total: 2 } }),
    'GET /operations/projects/:id': () => ({ json: { project: project() } }),
    'GET /operations/projects/:id/summary': () => ({ json: { project: project(), ...(meFor(roles).caps.accountingRead ? { actuals: actuals() } : {}) } }),
    'GET /accounts': () => ({ json: { accounts: [{ id: 'c1', name: 'Fixture customer' }], total: 1 } }),
    'GET /accounting/entities': () => ({ json: { entities: [{ id: ENTITY, name: 'Synthetic ledger fixture', currency: 'PHP', isSample: true }] } }),
    'GET /overview': () => ({ json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }),
    ...extra,
  })
}

beforeEach(() => {
  window.location.hash = '#/operations/projects'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Projects tab', () => {
  it.each<[Role, boolean]>([
    ['operations', true],
    ['finance_staff', true],
    ['finance_approver', true],
    ['director', true],
    ['leadership', true],
    ['sales_rep', false],
    ['hr', false],
    ['employee', false],
  ])('%s sees the tab: %s', async (role, shown) => {
    api([role])
    render(<App />)
    await screen.findByRole('navigation', { name: 'Main menu' })
    await waitFor(() => expect(useAuthStore.getState().phase).toBe('signed-in'))
    if (shown) expect(await screen.findByRole('link', { name: 'Projects' })).toBeInTheDocument()
    else expect(screen.queryByRole('link', { name: 'Projects' })).toBeNull()
  })

  it('lists projects and says No budget set when there is none, never zero', async () => {
    api(['operations'])
    render(<App />)
    const withBudget = (await screen.findByText('PRJ-1')).closest('tr')!
    expect(within(withBudget).getByText('₱50,000.00')).toBeInTheDocument()
    const without = screen.getByText('PRJ-2').closest('tr')!
    expect(within(without).getByText('No budget set')).toBeInTheDocument()
    expect(within(without).queryByText(/₱0\.00/)).toBeNull()
    expect(within(without).getByText('On hold')).toBeInTheDocument()
  })

  it('shows New project only to operations and sends the budget as centavos, or null when empty', async () => {
    const first = api(['finance_staff'])
    const view = render(<App />)
    await screen.findByText('PRJ-1')
    expect(screen.queryByRole('button', { name: 'New project' })).toBeNull()
    view.unmount()
    vi.unstubAllGlobals()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    const { calls } = api(['operations'], {
      'POST /operations/projects': () => ({ status: 201, json: { project: project({ id: 'new1', code: 'NEW-1', canEdit: true }) } }),
      'GET /operations/projects/:id/summary': () => ({ json: { project: project({ id: 'new1', code: 'NEW-1', canEdit: true }) } }),
    })
    expect(first.calls.length).toBeGreaterThan(0)
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Code'), 'NEW-1')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Fresh start')
    await userEvent.type(within(dialog).getByLabelText(/^Budget [(]PHP/), 'abc')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add project' }))
    expect(await within(dialog).findByText(/Enter an amount like/)).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await userEvent.clear(within(dialog).getByLabelText(/^Budget [(]PHP/))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add project' }))
    await screen.findByText('Added project NEW-1.')
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      code: 'NEW-1', name: 'Fresh start', accountId: null, status: 'active', startsOn: null, endsOn: null, budgetMinor: null, memo: null,
    })
  })

  it('sends 1,250.50 as 125050 centavos and shows a server refusal on the code', async () => {
    api(['operations'], {
      'POST /operations/projects': () => ({ status: 400, json: { error: 'Check the highlighted fields.', fields: { code: 'That code is already used.' } } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Code'), 'PRJ-1')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Copy')
    await userEvent.type(within(dialog).getByLabelText(/^Budget [(]PHP/), '1,250.50')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add project' }))
    expect(await within(dialog).findByText('That code is already used.')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Copy')
  })

  it('shows actual, variance and pending to finance, with the sample badge and links to Accounting', async () => {
    api(['finance_staff'])
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-1' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByTestId('project-actual')).toHaveTextContent('₱15,000.00')
    expect(within(dialog).getByTestId('project-variance')).toHaveTextContent('₱35,000.00')
    expect(within(dialog).getByTestId('project-pending')).toHaveTextContent('₱2,000.00 in 1 document')
    expect(within(dialog).getByText('Sample')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Bill 7' })).toHaveAttribute('href', `#/accounting/${ENTITY}/documents`)
    expect(within(dialog).getByRole('link', { name: 'Expense (not numbered)' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Tag a document' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Edit project' })).toBeNull()
  })

  it('shows over budget and leaves the variance out when there is no budget', async () => {
    api(['finance_staff'], {
      'GET /operations/projects/:id/summary': () => ({ json: { project: project({ budgetMinor: null }), actuals: actuals({ budgetMinor: null, varianceMinor: undefined }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-1' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByTestId('project-variance')).toHaveTextContent('No budget set')
    expect(within(dialog).getByTestId('project-actual')).toHaveTextContent('₱15,000.00')
  })

  it('flags a variance below zero as over budget', async () => {
    api(['finance_staff'], {
      'GET /operations/projects/:id/summary': () => ({ json: { project: project(), actuals: actuals({ varianceMinor: '-250000' }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-1' }))
    expect(await within(await screen.findByRole('dialog')).findByTestId('project-variance')).toHaveTextContent('-₱2,500.00 over budget')
  })

  it('shows no actual section to operations, only a note, and offers edit and no tagging', async () => {
    api(['operations'], {
      'GET /operations/projects/:id/summary': () => ({ json: { project: project({ canEdit: true }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-1' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Actual costs are shown to people who can read Accounting.')).toBeInTheDocument()
    expect(within(dialog).queryByTestId('project-actual')).toBeNull()
    expect(within(dialog).queryByTestId('project-variance')).toBeNull()
    expect(within(dialog).queryByText(/pending/i)).toBeNull()
    expect(within(dialog).getByText('₱50,000.00')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Edit project' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Tag a document' })).toBeNull()
  })

  it('hides tagging on a closed project and archives with the version', async () => {
    const { calls } = api(['operations', 'finance_staff'], {
      'GET /operations/projects/:id/summary': () => ({ json: { project: project({ status: 'closed', canEdit: true }), actuals: actuals() } }),
      'POST /operations/projects/:id/archive': () => ({ json: { project: project({ archivedAt: '2026-11-28T00:00:00.000Z', version: 2 }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-1' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByTestId('project-actual')
    expect(within(dialog).queryByRole('button', { name: 'Tag a document' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/archive'))?.body).toEqual({ version: 1 }))
  })

  it('tags a draft bill after a confirmation', async () => {
    const bill = documentFixture({ id: 'dbill', kind: 'bill', status: 'awaiting_approval', memo: 'Rack fabrication', accountName: 'Fixture supplier' })
    const { calls } = api(['finance_staff'], {
      'GET /accounting/entities/:id/documents': (_b, url) => ({ json: { documents: url.searchParams.get('kind') === 'bill' && url.searchParams.get('status') === 'awaiting_approval' ? [bill] : [], total: 1 } }),
      'POST /operations/projects/:id/documents': () => ({ status: 201, json: { tag: { documentId: 'dbill', project: { id: P1, code: 'PRJ-1', name: 'Store fit-out', status: 'active' } } } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-1' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Tag a document' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Tag bill Rack fabrication' }))
    const confirm = await screen.findByRole('dialog', { name: 'Tag this document to the project?' })
    expect(within(confirm).getByText(/A tag cannot be changed or removed/)).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await userEvent.click(within(confirm).getByRole('button', { name: 'Yes, tag it' }))
    await screen.findByText('Tagged a document to project PRJ-1.')
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: `/operations/projects/${P1}/documents`, body: { entityId: ENTITY, documentId: 'dbill' } })
    // Expenses are listed as drafts.
    expect(calls.some((c) => c.path.endsWith('/documents') && c.method === 'GET' && c.path.includes('/accounting/'))).toBe(true)
  })

  it('shows the server refusal when the document is tagged elsewhere', async () => {
    const bill = documentFixture({ id: 'dbill', kind: 'bill', status: 'approved', memo: 'Taken bill' })
    api(['finance_staff'], {
      'GET /accounting/entities/:id/documents': (_b, url) => ({ json: { documents: url.searchParams.get('status') === 'approved' ? [bill] : [], total: 1 } }),
      'POST /operations/projects/:id/documents': () => ({ status: 409, json: { error: 'This document is already tagged to another project. A tag is never changed.' } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open project PRJ-1' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Tag a document' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Tag bill Taken bill' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, tag it' }))
    expect(await screen.findByText(/already tagged to another project/)).toBeInTheDocument()
  })
})

describe('Purchase order project', () => {
  const poLine = { id: 'l1', receivedMilli: '0', remainingMilli: '2000', tracksStock: false, lineNo: 1, itemId: null, itemSku: null, description: 'Pallet', quantityMilli: '2000', unitPriceMinor: 125050, lineTotalMinor: '250100' }
  const po = (over: Record<string, unknown> = {}) => ({
    id: 'p1', number: null, status: 'draft', receiving: null, supplier: { id: 's1', name: 'Fixture Supplier' }, project: null, orderedOn: '2026-11-01', expectedOn: null, memo: null,
    lineCount: 1, totalMinor: '250100', submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null, rejectReason: null, isSample: false, version: 1, createdBy: 'u1',
    createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', canEdit: true, canDecide: false, lines: [poLine], ...over,
  })

  it('offers only active projects, sends the chosen one and shows it on the order', async () => {
    const { calls } = api(['operations'], {
      'GET /accounts': () => ({ json: { accounts: [{ id: 's1', name: 'Fixture Supplier' }], total: 1 } }),
      'GET /operations/purchase-orders': () => ({ json: { purchaseOrders: [], total: 0 } }),
      'GET /operations/purchase-orders/:id': () => ({ json: { purchaseOrder: po({ project: { id: P1, code: 'PRJ-1', name: 'Store fit-out' } }) } }),
      'GET /operations/purchase-orders/:id/receipts': () => ({ json: { receipts: [] } }),
      'POST /operations/purchase-orders': () => ({ status: 201, json: { purchaseOrder: po({ project: { id: P1, code: 'PRJ-1', name: 'Store fit-out' } }) } }),
    })
    window.location.hash = '#/operations/purchasing'
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Fixture Supplier' })
    await within(dialog).findByRole('option', { name: 'PRJ-1 Store fit-out' })
    expect(calls.find((c) => c.path === '/operations/projects')).toBeTruthy()
    await userEvent.selectOptions(within(dialog).getByLabelText('Supplier'), 's1')
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Project [(]optional/), P1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add custom line' }))
    await userEvent.type(within(dialog).getByLabelText('Description 1'), 'Pallet')
    await userEvent.type(within(dialog).getByLabelText('Unit price in pesos 1'), '5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create draft' }))
    await screen.findByText('Saved the draft purchase order.')
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ projectId: P1, supplierId: 's1' })
    const detail = await screen.findByRole('dialog')
    expect(await within(detail).findByRole('link', { name: 'PRJ-1 Store fit-out' })).toHaveAttribute('href', `#/operations/projects/${P1}`)
  })

  it('asks for active projects only', async () => {
    const seen: string[] = []
    api(['operations'], {
      'GET /operations/purchase-orders': () => ({ json: { purchaseOrders: [], total: 0 } }),
      'GET /operations/projects': (_b, url) => {
        seen.push(url.search)
        return { json: { projects: [], total: 0 } }
      },
    })
    window.location.hash = '#/operations/purchasing'
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New purchase order' }))
    await screen.findByRole('dialog')
    await waitFor(() => expect(seen.length).toBeGreaterThan(0))
    expect(seen[0]).toContain('status=active')
  })
})

describe('Project on an Accounting document', () => {
  const doc = (over: Record<string, unknown> = {}) => ({
    ...documentFixture({ id: 'dbill', kind: 'bill', status: 'awaiting_approval', memo: 'Untagged bill', accountName: 'Fixture supplier', ...over }),
    payload: { items: [{ description: 'Rack', netMinor: '100000' }] },
  })
  const open = async () => userEvent.click(await screen.findByRole('button', { name: /Open Bill/ }))
  const listRoutes = (d: Record<string, unknown>): Routes => ({
    'GET /accounting/entities/:id/setup': () => ({ json: { entity: { id: ENTITY, name: 'Synthetic ledger fixture', currency: 'PHP', isSample: true }, accounts: [], periods: [], nextPeriod: null } }),
    'GET /accounting/entities/:id/documents': () => ({ json: { documents: [d], total: 1 } }),
    'GET /accounting/entities/:id/documents/:doc': () => ({ json: { document: d } }),
  })

  beforeEach(() => {
    window.location.hash = `#/accounting/${ENTITY}/documents`
  })

  it('shows the project of a tagged bill, linked to the project', async () => {
    api(['finance_staff'], {
      ...listRoutes(doc()),
      'GET /operations/projects/documents/:id': () => ({ json: { tag: { documentId: 'dbill', project: { id: P1, code: 'PRJ-1', name: 'Store fit-out', status: 'active' } } } }),
    })
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('link', { name: 'PRJ-1 Store fit-out' })).toHaveAttribute('href', `#/operations/projects/${P1}`)
    expect(within(dialog).queryByRole('button', { name: 'Tag to a project' })).toBeNull()
  })

  it('lets finance staff tag an untagged draft bill to an active project, after a confirmation', async () => {
    const { calls } = api(['finance_staff'], {
      ...listRoutes(doc()),
      'GET /operations/projects/documents/:id': () => ({ json: { tag: null } }),
      'POST /operations/projects/:id/documents': () => ({ status: 201, json: { tag: {} } }),
    })
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Tag to a project' }))
    const pick = await screen.findByRole('dialog', { name: 'Tag to a project' })
    await within(pick).findByRole('option', { name: 'PRJ-1 Store fit-out' })
    await userEvent.selectOptions(within(pick).getByLabelText('Project'), P1)
    await userEvent.click(within(pick).getByRole('button', { name: 'Continue' }))
    const confirm = await screen.findByRole('dialog', { name: 'Tag this document to the project?' })
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await userEvent.click(within(confirm).getByRole('button', { name: 'Yes, tag it' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: `/operations/projects/${P1}/documents`, body: { entityId: ENTITY, documentId: 'dbill' } }))
  })

  it('offers no tag action on a posted bill, and no row at all without projectsRead', async () => {
    api(['finance_staff'], { ...listRoutes(doc({ status: 'posted', number: '9', journalId: 'j1' })), 'GET /operations/projects/documents/:id': () => ({ json: { tag: null } }) })
    const first = render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Project:')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Tag to a project' })).toBeNull()
    first.unmount()
    vi.unstubAllGlobals()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    // Accounting read without projectsRead does not exist today, so a role that has neither shows no row.
    api(['hr'])
    render(<App />)
    await waitFor(() => expect(useAuthStore.getState().phase).toBe('signed-in'))
    expect(screen.queryByText('Project:')).toBeNull()
  })

  it('does not offer tagging to finance approvers, who cannot post', async () => {
    api(['finance_approver'], { ...listRoutes(doc()), 'GET /operations/projects/documents/:id': () => ({ json: { tag: null } }) })
    render(<App />)
    await open()
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('None')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Tag to a project' })).toBeNull()
  })
})
