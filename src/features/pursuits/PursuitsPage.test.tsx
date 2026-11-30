import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import type { FeedItem, PursuitDetail, PursuitList, PursuitRow, StageTotal } from '@/features/pursuits/api'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

// Invented names and amounts only.
const ID1 = '10000000-0000-4000-8000-000000000001'
const ID2 = '10000000-0000-4000-8000-000000000002'
const ST_LEAD = '20000000-0000-4000-8000-000000000001'
const ST_RFQ = '20000000-0000-4000-8000-000000000002'
const REGION = '0000001a-0000-4000-8000-000000000002'

const row = (over: Partial<PursuitRow> & { id: string; name: string }): PursuitRow => ({
  version: 1,
  account: { id: 'a1', name: 'Alder Works' },
  owner: { id: 'u1', name: 'Rep One', isActive: true },
  stage: { id: ST_LEAD, name: 'Sales Lead', kind: 'open', position: 1 },
  amountMinor: 500_000,
  winnability: 'high',
  expectedCloseOn: '2026-12-01',
  createdOn: '2026-11-01',
  customerPoOn: null,
  dateOn: '2026-11-01',
  region: { id: REGION, code: 'VII', name: 'Central Visayas' },
  territory: { id: 'TL2', name: 'Visayas', provisional: true },
  disciplines: ['automation'],
  profitability: ['unclassified'],
  customerTier: 'unclassified',
  lineCount: 1,
  nextFollowUpOn: '2026-12-05',
  canEdit: true,
  ...over,
})
const STAGES: StageTotal[] = [
  { stageId: ST_LEAD, name: 'Sales Lead', kind: 'open', position: 1, pursuits: 2, totalMinor: 500_000, withAmount: 1 },
  { stageId: ST_RFQ, name: 'RFQ', kind: 'open', position: 2, pursuits: 0, totalMinor: 0, withAmount: 0 },
]
const LIST: PursuitList = {
  pursuits: [row({ id: ID1, name: 'Alpha' }), row({ id: ID2, name: 'Beta', amountMinor: null, winnability: 'unclassified', nextFollowUpOn: null })],
  total: 2,
  dateBasis: 'created',
  stages: STAGES,
}
const DETAIL: PursuitDetail = {
  deal: { id: ID1, name: 'Alpha', account: { id: 'a1', name: 'Alder Works' }, owner: { id: 'u1', name: 'Rep One', isActive: true }, stage: { id: ST_LEAD, name: 'Sales Lead', kind: 'open' }, amountMinor: 500_000, winnability: 'high', expectedCloseOn: '2026-12-01', version: 3, archivedAt: null, canEdit: true, isSample: false, createdAt: '2026-11-01T00:00:00Z' },
  region: { id: REGION, code: 'VII', name: 'Central Visayas' },
  territory: { id: 'TL2', name: 'Visayas', provisional: true },
  customerTier: 'unclassified',
  lines: [{ id: 'l1', lineNo: 1, itemId: null, description: 'Controls', discipline: 'automation', estimateMinor: 500_000, expectedMarginBp: null, profitability: 'unclassified' }],
  followUps: [],
  quotes: [],
  orders: [],
  thread: [
    { id: 't1', kind: 'stage_change', body: null, actor: { id: 'u1', name: 'Rep One' }, fromStage: { id: ST_LEAD, name: 'Sales Lead' }, toStage: { id: ST_RFQ, name: 'RFQ' }, createdAt: '2026-11-02T01:00:00Z' },
    { id: 't2', kind: 'post', body: 'Sent the budgetary quote.', actor: { id: 'u1', name: 'Rep One' }, fromStage: null, toStage: null, createdAt: '2026-11-03T01:00:00Z' },
  ],
}
const FEED: FeedItem[] = [
  { id: 't1', type: 'stage_change', origin: 'pursuit', at: '2026-11-02T01:00:00Z', actor: { id: 'u1', name: 'Rep One' }, body: null, subject: null, fromStage: { id: ST_LEAD, name: 'Sales Lead' }, toStage: { id: ST_RFQ, name: 'RFQ' }, task: null, pursuit: null },
  { id: 't2', type: 'message', origin: 'pursuit', at: '2026-11-03T01:00:00Z', actor: { id: 'u1', name: 'Rep One' }, body: 'Sent the budgetary quote.', subject: null, fromStage: null, toStage: null, task: null, pursuit: null },
  { id: 'a1', type: 'task', origin: 'pursuit', at: '2026-11-04T01:00:00Z', actor: { id: 'u1', name: 'Rep One' }, body: null, subject: 'Call about the site visit', fromStage: null, toStage: null, task: { owner: { id: 'u1', name: 'Rep One' }, dueOn: '2026-12-05', doneAt: null, canComplete: true, version: 2 }, pursuit: null },
]
const REGIONS = { territories: [{ id: 'TL2', name: 'Visayas', provisional: true, regions: [{ id: REGION, code: 'VII', name: 'Central Visayas', provisional: true }] }] }
const overview = { json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }

beforeEach(() => {
  window.location.hash = '#/pursuits'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

type Reply = { json?: unknown; status?: number }
const api = (roles: Parameters<typeof meFor>[0] = ['sales_rep'], extra: Record<string, (body: unknown, url: URL) => Reply | Promise<Reply>> = {}) =>
  fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /overview': () => overview,
    'GET /pursuits': () => ({ json: LIST }),
    'GET /pursuits/:id': () => ({ json: DETAIL }),
    'GET /pursuits/:id/feed': () => ({ json: { feed: FEED } }),
    'GET /regions': () => ({ json: REGIONS }),
    'GET /accounts': () => ({ json: { accounts: [{ id: 'a1', name: 'Alder Works' }], total: 1 } }),
    'GET /stages': () => ({ json: { stages: [] } }),
    ...extra,
  })

const openFilters = () => userEvent.click(screen.getByRole('button', { name: /^Filters/ }))

describe('Sales Pursuits', () => {
  it('shows each stage with its count and estimated value, and says when an estimate is missing', async () => {
    api()
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    expect(within(lead).getByRole('heading', { name: /Sales Lead/ })).toBeInTheDocument()
    expect(lead).toHaveTextContent('₱5,000.00')
    expect(lead).toHaveTextContent('1 with no estimate, not summed')
    expect(within(lead).getByText('No estimate')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'RFQ stage' })).getByText('No estimates')).toBeInTheDocument()
  })

  it('shows the same pursuits as a searchable table, grouped by territory, region and customer', async () => {
    api()
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(screen.getByRole('tab', { name: 'Table' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByRole('button', { name: 'Alpha' })).toBeInTheDocument()
    expect(within(table).getByRole('button', { name: 'Beta' })).toBeInTheDocument()
    expect(within(table).getByText(/TL2 Visayas/)).toBeInTheDocument()
    expect(within(table).getByText(/Region VII · Central Visayas/)).toBeInTheDocument()
    expect(within(table).getAllByText('Alder Works').length).toBeGreaterThanOrEqual(2)
    await waitFor(() => expect(window.location.hash).toContain('view=table'))
  })

  it('opens from a territory link with its filter already applied, and asks the server for exactly that', async () => {
    const asked: URLSearchParams[] = []
    api(['sales_rep'], { 'GET /pursuits': (_b, url) => (asked.push(url.searchParams), { json: LIST }) })
    window.location.hash = '#/pursuits?territory=TL2&year=2026&month=11&basis=expected_close'
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    const last = asked[asked.length - 1]!
    expect(last.get('territory')).toBe('TL2')
    expect(last.get('year')).toBe('2026')
    expect(last.get('month')).toBe('11')
    expect(last.get('basis')).toBe('expected_close')
    expect(last.get('region')).toBeNull()
    const filters = screen.getByRole('region', { name: 'Filters' })
    expect(within(filters).getByRole('button', { name: /Territory\s*TL2/ })).toBeInTheDocument()
    await openFilters()
    expect(within(filters).getByLabelText('Year')).toHaveValue('2026')
    expect(within(filters).getByLabelText('Date basis')).toHaveValue('expected_close')
    expect(screen.getByTestId('date-basis-note')).toHaveTextContent('Showing pursuits whose expected close is in November 2026.')
  })

  it('states which date is shown, and changes it with the basis', async () => {
    api()
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    await openFilters()
    expect(screen.getByTestId('date-basis-note')).toHaveTextContent('Dates shown are the created.')
    await userEvent.selectOptions(screen.getByLabelText('Date basis'), 'customer_po')
    expect(screen.getByTestId('date-basis-note')).toHaveTextContent('customer po date')
  })

  it('keeps the filters when switching between board and table', async () => {
    api()
    window.location.hash = '#/pursuits?winnability=high'
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(screen.getByRole('tab', { name: 'Table' }))
    await waitFor(() => expect(window.location.hash).toContain('view=table'))
    expect(window.location.hash).toContain('winnability=high')
    await userEvent.click(screen.getByRole('tab', { name: 'Board' }))
    await waitFor(() => expect(window.location.hash).not.toContain('view=table'))
    expect(window.location.hash).toContain('winnability=high')
  })

  it('lets a month be chosen only once a year is', async () => {
    api()
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    await openFilters()
    const month = screen.getByLabelText('Month')
    expect(month).toBeDisabled()
    await userEvent.selectOptions(screen.getByLabelText('Year'), '2026')
    expect(month).toBeEnabled()
  })

  it('opens a pursuit with its details, line items, and a thread that shows the stage change and the posts', async () => {
    api()
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(within(lead).getByRole('button', { name: /Alpha/ }))
    const dialog = await screen.findByRole('dialog')
    expect(window.location.hash).toContain(ID1)
    expect(within(dialog).getByRole('link', { name: 'Alder Works' })).toBeInTheDocument()
    expect(within(dialog).getByText(/TL2 Visayas/)).toBeInTheDocument()
    const thread = await within(dialog).findByRole('list', { name: 'Activity feed' })
    expect(thread).toHaveTextContent('Rep One moved this from Sales Lead to RFQ')
    expect(thread).toHaveTextContent('Sent the budgetary quote.')
    expect(thread).toHaveTextContent('Call about the site visit')
    expect(thread).toHaveTextContent('Owner Rep One')
    expect(thread).toHaveTextContent('Open')
    expect(within(dialog).getByLabelText('Line 1 description')).toHaveValue('Controls')
  })

  it('posts an update to the thread', async () => {
    const { calls } = api(['sales_rep'], { 'POST /pursuits/:id/thread': () => ({ status: 201, json: { entry: DETAIL.thread[1] } }) })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(within(lead).getByRole('button', { name: /Alpha/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(await within(dialog).findByLabelText('Message'), 'Site visit booked')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Post update' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/pursuits/${ID1}/thread`)?.body).toEqual({ body: 'Site visit booked' }))
  })

  it('moves a pursuit to another stage through the one move route, so the database logs it', async () => {
    const { calls } = api(['sales_rep'], { 'POST /pursuits/:id/move': () => ({ json: { deal: { version: 2 } } }) })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.selectOptions(within(lead).getByLabelText('Move Alpha to stage'), ST_RFQ)
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.path).toBe(`/pursuits/${ID1}/move`))
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ version: 1, toStageId: ST_RFQ })
  })

  it('moves a pursuit when its card is dropped on another stage, through the same route', async () => {
    const { calls } = api(['sales_rep'], { 'POST /pursuits/:id/move': () => ({ json: { deal: { version: 2 } } }) })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    const card = within(lead).getByRole('button', { name: /Alpha/ }).closest('li')!
    const data: Record<string, string> = {}
    const dataTransfer = { setData: (k: string, v: string) => (data[k] = v), getData: (k: string) => data[k] ?? '', effectAllowed: '' }
    fireEvent.dragStart(card, { dataTransfer })
    fireEvent.dragOver(screen.getByRole('region', { name: 'RFQ stage' }), { dataTransfer })
    fireEvent.drop(screen.getByRole('region', { name: 'RFQ stage' }), { dataTransfer })
    await waitFor(() => expect(calls.find((c) => c.path === `/pursuits/${ID1}/move`)?.body).toEqual({ version: 1, toStageId: ST_RFQ }))
  })

  it('leaves the card where it was and says what to fix when a move is refused', async () => {
    api(['sales_rep'], { 'POST /pursuits/:id/move': () => ({ status: 422, json: { error: 'This move is not allowed.', fields: { stageId: 'Link a sales order with a customer PO number and date to this pursuit before moving it to PO.' } } }) })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.selectOptions(within(lead).getByLabelText('Move Alpha to stage'), ST_RFQ)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Alpha stays in Sales Lead.')
    expect(alert).toHaveTextContent('Link a sales order with a customer PO number')
    expect(within(screen.getByRole('region', { name: 'Sales Lead stage' })).getByRole('button', { name: /Alpha/ })).toBeInTheDocument()
  })

  it('logs a follow-up task from the feed, with a due date', async () => {
    const { calls } = api(['sales_rep'], { 'POST /pursuits/:id/activities': () => ({ status: 201, json: { activity: { id: 'a2' } } }) })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(within(lead).getByRole('button', { name: /Alpha/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(await within(dialog).findByLabelText('What to add'), 'task')
    await userEvent.type(within(dialog).getByLabelText('Subject'), 'Send the drawings')
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: '2026-12-10' } })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add follow-up' }))
    await waitFor(() => expect(calls.find((c) => c.path === `/pursuits/${ID1}/activities`)?.body).toEqual({ kind: 'task', subject: 'Send the drawings', notes: null, dueOn: '2026-12-10' }))
  })

  it('keeps a territory chosen elsewhere across the board and the table, and asks the server for it each time', async () => {
    const asked: string[] = []
    api(['sales_rep'], { 'GET /pursuits': (_b, url) => { asked.push(url.search); return { json: LIST } } })
    window.location.hash = '#/pursuits?territory=TL2'
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    expect(asked.at(-1)).toContain('territory=TL2')
    await userEvent.click(screen.getByRole('tab', { name: 'Table' }))
    await waitFor(() => expect(window.location.hash).toContain('view=table'))
    expect(window.location.hash).toContain('territory=TL2')
    expect(asked.at(-1)).toContain('territory=TL2')
    await userEvent.click(screen.getByRole('tab', { name: 'Board' }))
    await waitFor(() => expect(window.location.hash).not.toContain('view=table'))
    expect(window.location.hash).toContain('territory=TL2')
  })

  it('offers no move, post or edit to someone who may only read the pursuit', async () => {
    api(['leadership'], { 'GET /pursuits': () => ({ json: { ...LIST, pursuits: LIST.pursuits.map((p) => ({ ...p, canEdit: false })) } }), 'GET /pursuits/:id': () => ({ json: { ...DETAIL, deal: { ...DETAIL.deal, canEdit: false } } }) })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    expect(within(lead).queryByLabelText('Move Alpha to stage')).not.toBeInTheDocument()
    await userEvent.click(within(lead).getByRole('button', { name: /Alpha/ }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('list', { name: 'Activity feed' })
    expect(within(dialog).queryByRole('button', { name: 'Post update' })).not.toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Stage')).not.toBeInTheDocument()
    expect(within(dialog).getByText(/Only people who edit this customer can add to it/)).toBeInTheDocument()
  })

  it('says nothing matches, with a way out, and shows an error instead of an empty board when loading fails', async () => {
    api(['sales_rep'], { 'GET /pursuits': () => ({ json: { pursuits: [], total: 0, dateBasis: 'created', stages: STAGES } }) })
    window.location.hash = '#/pursuits?winnability=low'
    const { unmount } = render(<App />)
    expect(await screen.findByText('No pursuits match')).toBeInTheDocument()
    expect(screen.getByText('Loosen a filter, or clear them all.')).toBeInTheDocument()
    unmount()
    vi.unstubAllGlobals()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['sales_rep'], { 'GET /pursuits': () => ({ status: 500, json: { error: 'Server error.' } }) })
    render(<App />)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('greys out the columns outside a stage filter and says so, instead of showing totals above no cards', async () => {
    api()
    window.location.hash = `#/pursuits?stage=${ST_RFQ}`
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    expect(lead).toHaveTextContent('Outside the stage filter')
    expect(lead).not.toHaveTextContent('estimated')
    expect(screen.getByRole('region', { name: 'RFQ stage' })).not.toHaveTextContent('Outside the stage filter')
    expect(screen.getByText(/Stage totals follow every filter except Stage/)).toBeInTheDocument()
  })

  it('keeps typed line edits when an unrelated action succeeds, and clears them only when the lines are saved', async () => {
    const { calls } = api(['sales_rep'], {
      'PATCH /deals/:id': () => ({ json: { deal: { version: 4 } } }),
      'PUT /pursuits/:id/lines': () => ({ json: { lines: DETAIL.lines } }),
    })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(within(lead).getByRole('button', { name: /Alpha/ }))
    const dialog = await screen.findByRole('dialog')
    const desc = await within(dialog).findByLabelText('Line 1 description')
    await userEvent.type(desc, ' extended')
    await userEvent.selectOptions(within(dialog).getByLabelText('Winnability'), 'low')
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    await waitFor(() => expect(within(dialog).getByLabelText('Line 1 description')).toHaveValue('Controls extended'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save line items' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ lines: [{ description: 'Controls extended' }] }))
  })

  it('shows a rating beside a line only while its margin is the saved one, and a lines total that notes a mismatch', async () => {
    api()
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(within(lead).getByRole('button', { name: /Alpha/ }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByLabelText('Line 1 description')
    expect(within(dialog).getByText(/Profitability:/).parentElement).toHaveTextContent('Unclassified')
    await userEvent.type(within(dialog).getByLabelText('Line 1 expected margin'), '25')
    expect(within(dialog).getByText(/Profitability:/).parentElement).toHaveTextContent('set when saved')
    expect(within(dialog).getByTestId('lines-total')).toHaveTextContent('Lines total ₱5,000.00')
    await userEvent.clear(within(dialog).getByLabelText('Line 1 estimate'))
    await userEvent.type(within(dialog).getByLabelText('Line 1 estimate'), '4000')
    expect(within(dialog).getByTestId('lines-total')).toHaveTextContent('differs from the pursuit estimate ₱5,000.00')
  })

  it('keeps the board on screen while a move is reloaded, instead of blanking it', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let n = 0
    api(['sales_rep'], {
      'GET /pursuits': async () => {
        n += 1
        if (n > 1) await held
        return { json: LIST }
      },
      'PATCH /deals/:id': () => ({ json: { deal: { version: 2 } } }),
    })
    render(<App />)
    const lead = await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.selectOptions(within(lead).getByLabelText('Move Alpha to stage'), ST_RFQ)
    await waitFor(() => expect(screen.getByText(/Updating…/)).toBeInTheDocument())
    expect(screen.getByRole('region', { name: 'Sales Lead stage' })).toBeInTheDocument()
    expect(screen.queryByText('Loading pursuits…')).not.toBeInTheDocument()
    release()
    await waitFor(() => expect(screen.queryByText(/Updating…/)).not.toBeInTheDocument())
  })

  it('rewrites the address for filter changes instead of adding a history entry for each', async () => {
    api()
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    const before = window.history.length
    await openFilters()
    await userEvent.selectOptions(screen.getByLabelText('Year'), '2026')
    await userEvent.click(screen.getByRole('tab', { name: 'Table' }))
    await waitFor(() => expect(window.location.hash).toContain('view=table'))
    expect(window.location.hash).toContain('year=2026')
    expect(window.history.length).toBe(before)
  })

  it('reads up to 500 for the board and one page of 50 for the table', async () => {
    const asked: URLSearchParams[] = []
    api(['sales_rep'], { 'GET /pursuits': (_b, url) => (asked.push(url.searchParams), { json: LIST }) })
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    expect(asked.at(-1)!.get('limit')).toBe('500')
    expect(asked.at(-1)!.get('offset')).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: 'Table' }))
    await screen.findByRole('table')
    await waitFor(() => expect(asked.at(-1)!.get('limit')).toBe('50'))
    expect(asked.at(-1)!.get('offset')).toBeNull()
  })

  it('keeps only search, stage, territory and the Filters button in view until Filters is opened', async () => {
    api()
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    const filters = screen.getByRole('region', { name: 'Filters' })
    expect(within(filters).getByRole('searchbox', { name: 'Search pursuits' })).toBeInTheDocument()
    expect(within(filters).getByRole('button', { name: /^Stage/ })).toBeInTheDocument()
    expect(within(filters).getByRole('button', { name: /^Territory/ })).toBeInTheDocument()
    for (const hidden of [/^Region/, /^Customer/, /^Winnability/, /^Discipline/]) expect(within(filters).queryByRole('button', { name: hidden })).toBeNull()
    expect(within(filters).queryByLabelText('Year')).toBeNull()
    await openFilters()
    for (const shown of [/^Region/, /^Customer/, /^Winnability/, /^Discipline/]) expect(within(filters).getByRole('button', { name: shown })).toBeInTheDocument()
    expect(within(filters).getByLabelText('Year')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveAttribute('aria-expanded', 'true')
  })

  it('shows every applied filter as a chip that removes just that filter, and says how many are behind Filters', async () => {
    api()
    window.location.hash = '#/pursuits?territory=TL2&winnability=high,low&year=2026&month=11'
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    const chips = screen.getByRole('list', { name: 'Applied filters' })
    expect(within(chips).getByRole('button', { name: 'Remove filter Territory: TL2 Visayas' })).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: 'Remove filter Winnability: High' })).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: 'Remove filter Winnability: Low' })).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: 'Remove filter Year: 2026' })).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: 'Remove filter Month: November' })).toBeInTheDocument()
    // Winnability and Year are behind the button.
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveTextContent('2')
    await userEvent.click(within(chips).getByRole('button', { name: 'Remove filter Winnability: High' }))
    await waitFor(() => expect(window.location.hash).toContain('winnability=low'))
    expect(window.location.hash).not.toContain('high')
    expect(window.location.hash).toContain('territory=TL2')
    await userEvent.click(within(screen.getByRole('list', { name: 'Applied filters' })).getByRole('button', { name: 'Clear all' }))
    await waitFor(() => expect(window.location.hash).not.toContain('territory'))
    expect(window.location.hash).not.toContain('winnability')
    expect(window.location.hash).not.toContain('year')
  })

  it('removing the year also removes the month', async () => {
    api()
    window.location.hash = '#/pursuits?year=2026&month=11'
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    await userEvent.click(screen.getByRole('button', { name: 'Remove filter Year: 2026' }))
    await waitFor(() => expect(window.location.hash).not.toContain('year'))
    expect(window.location.hash).not.toContain('month')
  })

  it('puts sort next to the results, and group only where it applies: the table', async () => {
    api()
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    expect(within(screen.getByRole('region', { name: 'Filters' })).queryByLabelText('Sort by')).toBeNull()
    expect(screen.getByLabelText('Sort by')).toBeInTheDocument()
    expect(screen.queryByLabelText('Group by')).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: 'Table' }))
    await screen.findByRole('table')
    expect(screen.getByLabelText('Group by')).toBeInTheDocument()
  })

  it('shows six columns, with next follow-up among them, and the rest on request', async () => {
    api()
    window.location.hash = '#/pursuits?view=table'
    render(<App />)
    const table = await screen.findByRole('table')
    const heads = () => within(table).getAllByRole('columnheader').map((h) => h.textContent)
    expect(heads()).toEqual(['Pursuit', 'Customer', 'Stage', 'Estimate', 'Next follow-up', 'Owner'])
    await userEvent.click(screen.getByRole('button', { name: 'More columns' }))
    expect(heads()).toEqual(['Pursuit', 'Customer', 'Territory · region', 'Stage', 'Estimate', 'Next follow-up', 'Winnability', 'Disciplines', 'Created', 'Owner'])
    await userEvent.click(screen.getByRole('button', { name: 'Fewer columns' }))
    expect(heads()).toHaveLength(6)
  })

  it('pages the table: says which rows these are, asks for the next page, and starts again after a filter changes', async () => {
    const asked: URLSearchParams[] = []
    api(['sales_rep'], { 'GET /pursuits': (_b, url) => (asked.push(url.searchParams), { json: { ...LIST, total: 120 } }) })
    window.location.hash = '#/pursuits?view=table'
    render(<App />)
    await screen.findByRole('table')
    const pager = screen.getByRole('navigation', { name: 'Pagination' })
    expect(pager).toHaveTextContent('Showing 1 to 50 of 120')
    expect(pager).toHaveTextContent('Page 1 of 3')
    expect(within(pager).getByRole('button', { name: 'Previous' })).toBeDisabled()
    await userEvent.click(within(pager).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(asked.at(-1)!.get('offset')).toBe('50'))
    expect(await screen.findByText(/Showing 51 to 100 of 120/)).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Pagination' })).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(asked.at(-1)!.get('offset')).toBe('100'))
    expect(await screen.findByText(/Showing 101 to 120 of 120/)).toBeInTheDocument()
    expect(within(screen.getByRole('navigation', { name: 'Pagination' })).getByRole('button', { name: 'Next' })).toBeDisabled()
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search pursuits' }), 'a')
    await waitFor(() => expect(asked.at(-1)!.get('q')).toBe('a'))
    expect(asked.at(-1)!.get('offset')).toBeNull()
    expect(await screen.findByText(/Showing 1 to 50 of 120/)).toBeInTheDocument()
  })

  it('leaves out group counts when the table shows only one page, since they would count only that page', async () => {
    api(['sales_rep'], { 'GET /pursuits': () => ({ json: { ...LIST, total: 120 } }) })
    window.location.hash = '#/pursuits?view=table'
    render(<App />)
    const table = await screen.findByRole('table')
    const group = within(table).getAllByRole('rowheader').find((h) => /TL2 Visayas/.test(h.textContent ?? ''))!
    expect(group.textContent).toBe('TL2 Visayas')
  })

  it('shows no pager when everything fits on one page', async () => {
    api()
    window.location.hash = '#/pursuits?view=table'
    render(<App />)
    await screen.findByRole('table')
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
  })

  it('tells a capped board to use the table, not just to narrow the filters', async () => {
    api(['sales_rep'], { 'GET /pursuits': () => ({ json: { ...LIST, total: 612 } }) })
    render(<App />)
    await screen.findByRole('region', { name: 'Sales Lead stage' })
    expect(screen.getByText(/Showing the first 2 of 612\. The Table view pages through all of them\./)).toBeInTheDocument()
  })

  it('is offered to anyone who reads accounts and to no one else', async () => {
    api(['sales_rep'])
    const { unmount } = render(<App />)
    const menu = await screen.findByRole('navigation', { name: 'Main menu' })
    expect(within(menu).getAllByText('Sales Pursuits').length).toBeGreaterThan(0)
    unmount()
    vi.unstubAllGlobals()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    api(['hr'])
    render(<App />)
    const menu2 = await screen.findByRole('navigation', { name: 'Main menu' })
    expect(within(menu2).queryByText('Sales Pursuits')).not.toBeInTheDocument()
  })
})
