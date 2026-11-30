import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import type { FollowUpItem, TerritoryOverview, TerritoryProfile, TerritoryReport } from '@/features/territory/live'
import type { Snapshot } from '@/features/territory/model'
import { useTerritoryStore } from '@/features/territory/useTerritoryStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

// Invented figures only: the real company snapshot must never be committed.
const SNAPSHOT: Snapshot = {
  id: 'test',
  periodLabel: 'Test period',
  basis: 'Year-to-date sales, million PHP',
  unit: 'PHP million',
  source: 'Invented for tests.',
  asOf: null,
  synthetic: true,
  rows: [
    { territory: 'TL1', targetM: 100, actualM: 80, reportedPct: 80 },
    { territory: 'TL2', targetM: 40, actualM: 44, reportedPct: 110 },
    { territory: 'TL3', targetM: 30, actualM: 19, reportedPct: 61 },
  ],
  nationwide: { targetM: 170, actualM: 143, reportedPct: 84 },
}
const overview = { json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [] } }

const none = { totalMinor: null, categories: { product_project: null, services: null, trading: null } }
const stage = (i: number, name: string, n: number) => ({ stageId: `s${i}`, name, position: i, pursuits: n, totalMinor: n * 100_000, withAmount: n })
const report = (id: string, name: string, over: Partial<TerritoryReport> = {}): TerritoryReport => ({
  id,
  name,
  provisional: true,
  booked: { totalMinor: 400_000, orders: 2, byCategory: { product_project: 250_000, services: 100_000, trading: 50_000, unclassified: 0 } },
  confirmedWithoutPo: { orders: 0, totalMinor: 0 },
  pipeline: { stages: [stage(1, 'Sales Lead', 2), stage(2, 'Budgetary', 1), stage(3, 'RFQ', 0), stage(4, 'PO', 0)], pursuits: 3, totalMinor: 300_000, withAmount: 3 },
  followUps: { overdue: 1, today: 0, upcoming: 1 },
  target: { totalMinor: 1_000_000, categories: { product_project: 500_000, services: null, trading: null } },
  annualTarget: none,
  progress: { pct: 40, remainingMinor: 600_000, overMinor: 0, categoryPct: { product_project: 50, services: null, trading: null } },
  ...over,
})
const OVERVIEW: TerritoryOverview = {
  year: 2026,
  period: 'Q4',
  scope: 'company',
  complete: true,
  categoryLabels: { product_project: 'Product / Project', services: 'Services', trading: 'Trading' },
  territories: [report('TL1', 'Luzon'), report('TL2', 'Visayas'), report('TL3', 'Mindanao', { target: none, progress: { pct: null, remainingMinor: null, overMinor: null, categoryPct: { product_project: null, services: null, trading: null } }, booked: { totalMinor: 0, orders: 0, byCategory: { product_project: 0, services: 0, trading: 0, unclassified: 0 } } }), report('unassigned', 'Unassigned')],
  company: { ...report('x', 'x') },
}
const FOLLOW: { items: FollowUpItem[]; total: number } = {
  total: 2,
  items: [
    { id: 'f1', subject: 'Chase the quote', dueOn: '2026-11-20', group: 'overdue', owner: { id: 'u1', name: 'Rep One' }, account: { id: 'a1', name: 'Alder Works' }, pursuit: { id: 'p1', name: 'Alpha job' } },
    { id: 'f2', subject: 'Site visit', dueOn: '2026-12-02', group: 'upcoming', owner: { id: 'u1', name: 'Rep One' }, account: { id: 'a1', name: 'Alder Works' }, pursuit: null },
  ],
}
const REGION = (over: Partial<TerritoryProfile['regions'][number]> & { id: string; code: string; name: string }): TerritoryProfile['regions'][number] => ({
  provisional: true,
  customers: 0,
  openPursuits: 0,
  pipelineMinor: 0,
  pipelineWithAmount: 0,
  bookedMinor: 0,
  bookedOrders: 0,
  ...over,
})
const PROFILE: TerritoryProfile = {
  territory: { id: 'TL1', name: 'Luzon', provisional: true },
  year: 2026,
  period: 'Q4',
  scope: 'company',
  complete: true,
  regions: [
    REGION({ id: 'r3', code: 'III', name: 'Central Luzon', customers: 2, openPursuits: 3, pipelineMinor: 900_000, pipelineWithAmount: 2, bookedMinor: 400_000, bookedOrders: 1 }),
    REGION({ id: 'r4', code: 'IV-A', name: 'CALABARZON', customers: 1, openPursuits: 1, pipelineMinor: 0, pipelineWithAmount: 0 }),
    REGION({ id: 'r5', code: 'V', name: 'Bicol Region' }),
  ],
  customers: {
    total: 3,
    withOpenPursuit: 2,
    withBookedSales: 1,
    quiet: 1,
    top: [
      { id: 'a1', name: 'Alder Works', regionCode: 'III', bookedMinor: 400_000, pipelineMinor: 900_000, openPursuits: 3 },
      { id: 'a2', name: 'Aspen Foods', regionCode: 'IV-A', bookedMinor: 0, pipelineMinor: 0, openPursuits: 1 },
    ],
    disciplines: [
      { discipline: 'automation', pursuits: 2, estimateMinor: 600_000 },
      { discipline: 'unclassified', pursuits: 1, estimateMinor: 300_000 },
    ],
  },
  conversion: { created: 8, withPo: 2, lost: 1, inProgress: 5, conversionPct: 25, medianDaysToPo: 15, createdEstimateMinor: 2_200_000, createdWithAmount: 5, poEstimateMinor: 500_000, poWithAmount: 1 },
}
const ALL = [
  { id: 'TL1', name: 'Luzon', provisional: true },
  { id: 'TL2', name: 'Visayas', provisional: true },
  { id: 'TL3', name: 'Mindanao', provisional: true },
]

beforeEach(() => {
  window.location.hash = '#/territory'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
  useTerritoryStore.setState({ mode: 'live', metric: 'attainment', periodId: null, layers: ['territories'], visited: null })
})
afterEach(() => vi.unstubAllGlobals())

const connected = (roles: Parameters<typeof meFor>[0] = ['director'], extra: Record<string, (body: unknown, url: URL) => { status?: number; json?: unknown }> = {}) =>
  fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /overview': () => overview,
    'GET /territory/snapshot': () => ({ json: { snapshots: [SNAPSHOT] } }),
    'GET /territory/access': () => ({ json: { territories: ALL } }),
    'GET /territory/overview': () => ({ json: OVERVIEW }),
    'GET /territory/follow-ups': () => ({ json: FOLLOW }),
    'GET /territory/profile': () => ({ json: PROFILE }),
    ...extra,
  })

describe('Territories landing, historical view', () => {
  // These are about the reporting snapshot, so they open it. Live is the default and is covered below.
  beforeEach(() => useTerritoryStore.setState({ mode: 'historical' }))

  it('opens on the map and nationwide, with the snapshot labelled as history and the figures as reported', async () => {
    connected()
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(within(panel).getByRole('heading', { name: 'Nationwide' })).toBeInTheDocument()
    expect(panel).toHaveTextContent('₱143M')
    expect(panel).toHaveTextContent('84%')
    expect(panel).toHaveTextContent('Attainment, as reported')
    expect(screen.getByLabelText('Data freshness')).toHaveTextContent('Not live CRM sales')
    expect(screen.getAllByRole('heading', { name: 'Territories' }).length).toBeGreaterThan(0)
  })

  it('opens the same dashboard from a map click, the sidebar and the territory control', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.click(screen.getByRole('button', { name: /^TL3, Mindanao/ }))
    expect(window.location.hash).toBe('#/territory/mindanao')
    expect(await screen.findByRole('heading', { name: 'TL3 · Mindanao' })).toBeInTheDocument()
    // The map is not on the dashboard.
    expect(screen.queryByRole('region', { name: 'Philippine territory map' })).not.toBeInTheDocument()
    window.location.hash = '#/territory'
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.click(within(screen.getByRole('list', { name: 'Territories' })).getByRole('link', { name: 'TL3 · Mindanao' }))
    expect(window.location.hash).toBe('#/territory/mindanao')
    expect(await screen.findByRole('heading', { name: 'TL3 · Mindanao' })).toBeInTheDocument()
    window.location.hash = '#/territory'
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Territory/ }), 'TL3')
    expect(window.location.hash).toBe('#/territory/mindanao')
  })

  it('keeps marking the territory whose dashboard was open when the map comes back', async () => {
    connected()
    window.location.hash = '#/territory/visayas'
    render(<App />)
    await screen.findByRole('heading', { name: 'TL2 · Visayas' })
    await userEvent.click(screen.getByRole('link', { name: 'All territories' }))
    await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(screen.getByRole('button', { name: /^TL2, Visayas/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^TL1, Luzon/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('opens a dashboard with the keyboard from the map, and from the comparison chart', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    screen.getByRole('button', { name: /^TL2, Visayas/ }).focus()
    await userEvent.keyboard('{Enter}')
    expect(window.location.hash).toBe('#/territory/visayas')
    window.location.hash = '#/territory'
    await screen.findByRole('region', { name: 'Territory intelligence' })
    const chart = screen.getByRole('group', { name: 'Sales target and actual by territory' })
    await userEvent.click(within(chart).getByRole('button', { name: /^TL1:/ }))
    expect(window.location.hash).toBe('#/territory/luzon')
  })

  it('flags a reported attainment that does not match its figures on the comparison, shown as reported', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(screen.getByText(/Reported and calculated attainment differ. Shown as reported./)).toBeInTheDocument()
    const chart = screen.getByRole('group', { name: 'Sales target and actual by territory' })
    expect(within(chart).getByRole('button', { name: /^TL3:/ })).toHaveAccessibleName(/Reported and calculated differ/)
  })

  it('keeps the chosen map metric across the dashboards', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Map shows/ }), 'actual')
    await userEvent.click(screen.getByRole('button', { name: /^TL1, Luzon/ }))
    await screen.findByRole('heading', { name: 'TL1 · Luzon' })
    await userEvent.click(screen.getByRole('link', { name: 'All territories' }))
    await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(useTerritoryStore.getState().metric).toBe('actual')
    expect(screen.getByRole('group', { name: 'Map legend' })).toHaveTextContent('Actual sales')
  })

  it('lists measures it cannot show by territory as unavailable, not as options', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    const metric = screen.getByRole('combobox', { name: /^Map shows/ })
    for (const name of [/Pipeline value/, /Outstanding receivables/, /Active work orders/]) expect(within(metric).getByRole('option', { name })).toBeDisabled()
  })

  it('shows unassigned as an explicit zero and lists what it cannot show, with why', async () => {
    connected()
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(within(panel).getByText('Unassigned').closest('li')).toHaveTextContent('₱0M')
    expect(screen.getByRole('region', { name: 'Data coverage' })).toHaveTextContent('The CRM has no work-order records.')
  })

  it('treats an unknown territory in the URL as the landing page and says so', async () => {
    connected()
    window.location.hash = '#/territory/atlantis'
    render(<App />)
    expect(await screen.findByText(/There is no territory called “atlantis”/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Nationwide' })).toBeInTheDocument()
  })

  it('says the figures are not connected, rather than showing zeros, when the server has none', async () => {
    connected(['director'], { 'GET /territory/snapshot': () => ({ status: 404, json: { error: 'Not found.' } }) })
    render(<App />)
    expect(await screen.findByText('Territory figures are not connected yet')).toBeInTheDocument()
    expect(screen.queryByText('₱0M')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^TL1, Luzon: no figures connected/ })).toBeInTheDocument()
  })

  it('shows an error, not an empty page, when the figures fail to load', async () => {
    connected(['director'], { 'GET /territory/snapshot': () => ({ status: 500, json: { error: 'Server error.' } }) })
    render(<App />)
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0)
  })

  it('says a territory has no figures, rather than showing zero, when the snapshot has no row for it', async () => {
    const partial: Snapshot = { ...SNAPSHOT, rows: SNAPSHOT.rows.filter((r) => r.territory !== 'TL2') }
    connected(['director'], { 'GET /territory/snapshot': () => ({ json: { snapshots: [partial] } }) })
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(screen.getByRole('button', { name: /^TL2, Visayas: no figures connected/ })).toBeInTheDocument()
    const chart = screen.getByRole('group', { name: 'Sales target and actual by territory' })
    expect(within(chart).getByRole('button', { name: /^TL2:/ })).toHaveTextContent(/no figures/i)
  })

  it('does not claim every peso is placed when the territories do not add up to the nationwide line', async () => {
    const off: Snapshot = { ...SNAPSHOT, nationwide: { targetM: 170, actualM: 160, reportedPct: 94 } }
    connected(['director'], { 'GET /territory/snapshot': () => ({ json: { snapshots: [off] } }) })
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(screen.queryByText(/places every peso in a territory/)).not.toBeInTheDocument()
    expect(screen.getByText(/The territories add up to ₱143M, but the nationwide line reports ₱160M/)).toBeInTheDocument()
  })

  it('treats a reply with no snapshot list as not connected instead of crashing', async () => {
    connected(['director'], { 'GET /territory/snapshot': () => ({ json: { unexpected: true } }) })
    render(<App />)
    expect(await screen.findByText('Territory figures are not connected yet')).toBeInTheDocument()
  })

  it('closes the layer menu with Escape', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.click(screen.getByRole('button', { name: 'Layers' }))
    within(screen.getByRole('group', { name: 'Map layers' })).getByRole('checkbox', { name: /Sales territories/ }).focus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: 'Map layers' })).not.toBeInTheDocument()
    expect(window.location.hash).toBe('#/territory')
  })

  it('marks every layer without data as unavailable and says what it needs', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.click(screen.getByRole('button', { name: 'Layers' }))
    const layers = screen.getByRole('group', { name: 'Map layers' })
    expect(within(layers).getByRole('checkbox', { name: /Sales territories/ })).toBeChecked()
    expect(within(layers).getByRole('checkbox', { name: /Customer accounts/ })).toBeDisabled()
  })
})

describe('Territories landing, live by default', () => {
  it('opens on live sales with one period control, and never mixes in the historical snapshot', async () => {
    const { calls } = connected(['director'])
    render(<App />)
    expect(await screen.findByRole('region', { name: 'Live sales' })).toBeInTheDocument()
    const controls = screen.getByRole('group', { name: 'Territory controls' })
    expect(within(controls).getByLabelText('Year')).toBeInTheDocument()
    expect(within(controls).getByLabelText('Quarter')).toBeInTheDocument()
    // The snapshot's own controls belong to the Historical view.
    expect(within(controls).queryByLabelText('Reporting period')).toBeNull()
    expect(within(controls).queryByLabelText('Map shows')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Territory intelligence' })).toBeNull()
    expect(screen.getByLabelText('Data freshness')).toHaveTextContent('Live CRM sales')
    expect(screen.getByLabelText('Data freshness')).not.toHaveTextContent('Not live')
    expect(screen.getByRole('tab', { name: 'Live' })).toHaveAttribute('aria-selected', 'true')
    expect(calls.some((c) => c.path === '/territory/snapshot')).toBe(false)
  })

  it('draws the live map without the snapshot legend or a per-territory "No figures", which only the historical map has', async () => {
    connected(['director'])
    render(<App />)
    const map = await screen.findByRole('region', { name: 'Philippine territory map' })
    expect(within(map).queryByRole('group', { name: 'Map legend' })).toBeNull()
    expect(map).not.toHaveTextContent('No figures')
    expect(map).not.toHaveTextContent('Attainment against target')
    await userEvent.click(screen.getByRole('tab', { name: 'Historical' }))
    await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(within(screen.getByRole('region', { name: 'Philippine territory map' })).getByRole('group', { name: 'Map legend' })).toBeInTheDocument()
  })

  it('offers a way into each territory dashboard with what it has booked', async () => {
    connected(['director'])
    render(<App />)
    const list = await screen.findByRole('region', { name: 'Open a territory' })
    expect(within(list).getAllByRole('link').map((a) => a.textContent)).toEqual([expect.stringMatching(/^TL1 · Luzon/), expect.stringMatching(/^TL2 · Visayas/), expect.stringMatching(/^TL3 · Mindanao/)])
    await userEvent.click(within(list).getByRole('link', { name: /TL3 · Mindanao/ }))
    expect(window.location.hash).toBe('#/territory/mindanao')
    expect(await screen.findByRole('heading', { name: 'TL3 · Mindanao' })).toBeInTheDocument()
  })

  it('switches to the historical snapshot and back, each view reading only its own data', async () => {
    const { calls } = connected(['director'])
    render(<App />)
    await screen.findByRole('region', { name: 'Live sales' })
    expect(calls.filter((c) => c.path === '/territory/overview')).toHaveLength(1)
    await userEvent.click(screen.getByRole('tab', { name: 'Historical' }))
    expect(await screen.findByRole('region', { name: 'Territory intelligence' })).toBeInTheDocument()
    expect(calls.some((c) => c.path === '/territory/snapshot')).toBe(true)
    const controls = screen.getByRole('group', { name: 'Territory controls' })
    expect(within(controls).getByLabelText('Reporting period')).toBeInTheDocument()
    expect(within(controls).getByLabelText('Map shows')).toBeInTheDocument()
    expect(within(controls).queryByLabelText('Year')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Live sales' })).toBeNull()
    expect(screen.getByLabelText('Data freshness')).toHaveTextContent('Not live CRM sales')
    expect(useTerritoryStore.getState().mode).toBe('historical')
    await userEvent.click(screen.getByRole('tab', { name: 'Live' }))
    expect(await screen.findByRole('region', { name: 'Live sales' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Territory intelligence' })).toBeNull()
  })

  it('gives someone without snapshot access the live view alone, with no switch', async () => {
    connected(['sales_rep'], { 'GET /territory/overview': () => ({ json: { ...OVERVIEW, scope: 'partial', complete: false } }) })
    render(<App />)
    await screen.findByRole('region', { name: 'Live sales' })
    expect(screen.queryByRole('tab', { name: 'Historical' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Live' })).toBeNull()
  })

  it('stays on live for someone without access even if Historical was chosen earlier', async () => {
    useTerritoryStore.setState({ mode: 'historical' })
    const { calls } = connected(['sales_rep'], { 'GET /territory/overview': () => ({ json: { ...OVERVIEW, scope: 'partial', complete: false } }) })
    render(<App />)
    expect(await screen.findByRole('region', { name: 'Live sales' })).toBeInTheDocument()
    expect(calls.some((c) => c.path === '/territory/snapshot')).toBe(false)
  })
})

describe('who sees Territories', () => {
  it('offers it to anyone who reads accounts, with only the territories the server allows', async () => {
    const { calls } = connected(['sales_rep'], { 'GET /territory/access': () => ({ json: { territories: [ALL[1]] } }), 'GET /territory/overview': () => ({ json: { ...OVERVIEW, scope: 'partial', complete: false } }), 'GET /territory/snapshot': () => ({ status: 403, json: { error: 'Not allowed.' } }) })
    render(<App />)
    const menu = await screen.findByRole('navigation', { name: 'Main menu' })
    expect(within(menu).getAllByText('Territories').length).toBeGreaterThan(0)
    const list = await within(menu).findByRole('list', { name: 'Territories' })
    expect(within(list).getAllByRole('link').map((a) => a.textContent)).toEqual(['TL2 · Visayas'])
    // No historical snapshot is requested for them, and the landing still shows the live rollup of their scope.
    expect(await screen.findByRole('region', { name: 'Live sales' })).toHaveTextContent('Your own scope')
    expect(calls.some((c) => c.path === '/territory/snapshot')).toBe(false)
  })

  it('offers it to company-wide roles with all three, and not to roles that read no accounts', async () => {
    connected(['leadership'])
    const { unmount } = render(<App />)
    const list = await within(await screen.findByRole('navigation', { name: 'Main menu' })).findByRole('list', { name: 'Territories' })
    expect(within(list).getAllByRole('link').map((a) => a.textContent)).toEqual(['TL1 · Luzon', 'TL2 · Visayas', 'TL3 · Mindanao'])
    unmount()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    connected(['hr'])
    render(<App />)
    const menu = await screen.findByRole('navigation', { name: 'Main menu' })
    expect(within(menu).queryByText('Territories')).not.toBeInTheDocument()
  })

  it('expands and collapses the list, and highlights the open territory', async () => {
    connected()
    window.location.hash = '#/territory/visayas'
    render(<App />)
    const menu = await screen.findByRole('navigation', { name: 'Main menu' })
    const list = await within(menu).findByRole('list', { name: 'Territories' })
    expect(within(list).getByRole('link', { name: 'TL2 · Visayas' })).toHaveAttribute('aria-current', 'page')
    expect(within(list).getByRole('link', { name: 'TL1 · Luzon' })).not.toHaveAttribute('aria-current')
    await userEvent.click(within(menu).getByRole('button', { name: 'Collapse Territories' }))
    expect(within(menu).queryByRole('list', { name: 'Territories' })).not.toBeInTheDocument()
    await userEvent.click(within(menu).getByRole('button', { name: 'Expand Territories' }))
    expect(within(menu).getByRole('list', { name: 'Territories' })).toBeInTheDocument()
  })
})

describe('a territory dashboard', () => {
  it('leads with quota progress and follow-ups, and puts the pipeline and sales mix below them', async () => {
    connected(['director'])
    window.location.hash = '#/territory/luzon?year=2026&period=Q4'
    render(<App />)
    await screen.findByRole('heading', { name: 'TL1 · Luzon' })
    const quota = await screen.findByRole('region', { name: 'Quota progress' })
    const follow = screen.getByRole('region', { name: 'Follow-ups' })
    const pipeline = screen.getByRole('region', { name: 'Pipeline' })
    const mix = screen.getByRole('region', { name: 'Sales mix' })
    const before = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(before(quota, follow)).toBe(true)
    expect(before(follow, pipeline)).toBe(true)
    expect(before(pipeline, mix)).toBe(true)
  })

  it('shows quota progress, pipeline, follow-ups and sales mix for the selected territory and period', async () => {
    const asked: string[] = []
    connected(['director'], { 'GET /territory/overview': (_b, url) => { asked.push(url.search); return { json: OVERVIEW } } })
    window.location.hash = '#/territory/luzon?year=2026&period=Q4'
    render(<App />)
    await screen.findByRole('heading', { name: 'TL1 · Luzon' })
    const quota = await screen.findByRole('region', { name: 'Quota progress' })
    expect(quota).toHaveTextContent('Quota progress · Q4 2026')
    expect(quota).toHaveTextContent('₱4,000.00')
    expect(quota).toHaveTextContent('Target ₱10,000.00')
    expect(quota).toHaveTextContent('40%')
    expect(quota).toHaveTextContent('Remaining ₱6,000.00')
    expect(within(quota).getByRole('img', { name: /Booked ₱4,000.00 of ₱10,000.00 target, 40%/ })).toBeInTheDocument()
    const pipeline = screen.getByRole('region', { name: 'Pipeline' })
    expect(pipeline).toHaveTextContent('3 open pursuits')
    expect(pipeline).toHaveTextContent('Sales Lead')
    expect(screen.getByRole('region', { name: 'Follow-ups' })).toHaveTextContent('Chase the quote')
    expect(screen.getByRole('region', { name: 'Sales mix' })).toHaveTextContent('Product / Project')
    expect(asked.some((q) => q.includes('territory=TL1') && q.includes('year=2026') && q.includes('period=Q4'))).toBe(true)
    expect(asked.some((s) => s.includes('territory=TL1') && s.includes('year=2026') && s.includes('period=Q4'))).toBe(true)
  })

  it('shows a missing target apart from zero booked sales', async () => {
    connected()
    window.location.hash = '#/territory/mindanao?year=2026&period=Q4'
    render(<App />)
    const quota = await screen.findByRole('region', { name: 'Quota progress' })
    expect(quota).toHaveTextContent('₱0.00')
    expect(quota).toHaveTextContent('No target is set')
    expect(within(quota).queryByRole('img')).not.toBeInTheDocument()
    expect(quota.textContent).not.toMatch(/0%/)
    // Category attainment only where that category has a target.
    expect(screen.getByRole('region', { name: 'Sales mix' })).toHaveTextContent('No category target')
  })

  it('shows category attainment only for a category with a target', async () => {
    connected()
    window.location.hash = '#/territory/luzon?year=2026&period=Q4'
    render(<App />)
    const mix = await screen.findByRole('region', { name: 'Sales mix' })
    expect(mix).toHaveTextContent('Target ₱5,000.00 · 50% calculated')
    expect(within(mix).getAllByText('No category target')).toHaveLength(2)
  })

  it('opens Sales Pursuits with the territory, from View pursuits and from a pipeline stage', async () => {
    connected()
    window.location.hash = '#/territory/visayas?year=2026&period=Q4'
    render(<App />)
    await screen.findByRole('heading', { name: 'TL2 · Visayas' })
    expect(screen.getByRole('link', { name: /View pursuits/ })).toHaveAttribute('href', '#/pursuits?territory=TL2')
    const pipeline = await screen.findByRole('region', { name: 'Pipeline' })
    expect(within(pipeline).getByRole('link', { name: /Sales Lead/ })).toHaveAttribute('href', '#/pursuits?territory=TL2&stage=s1')
  })

  it('links each follow-up to its pursuit, or to its customer when it has none', async () => {
    connected()
    window.location.hash = '#/territory/luzon?year=2026&period=Q4'
    render(<App />)
    const list = await screen.findByRole('list', { name: 'Open follow-ups' })
    expect(within(list).getByRole('link', { name: 'Chase the quote' })).toHaveAttribute('href', '#/pursuits/p1')
    expect(within(list).getByRole('link', { name: 'Site visit' })).toHaveAttribute('href', '#/accounts/a1')
  })

  it('changes the period in the address, so it can be bookmarked', async () => {
    connected()
    window.location.hash = '#/territory/luzon?year=2026&period=Q4'
    render(<App />)
    await screen.findByRole('heading', { name: 'TL1 · Luzon' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Quarter' }), 'Q2')
    await waitFor(() => expect(window.location.hash).toBe('#/territory/luzon?year=2026&period=Q2'))
  })

  it('says there is no access, and shows no figures, for a territory the server refuses', async () => {
    connected(['sales_rep'], { 'GET /territory/overview': () => ({ status: 403, json: { error: 'You do not have access to this territory.' } }), 'GET /territory/snapshot': () => ({ status: 403, json: { error: 'Not allowed.' } }) })
    window.location.hash = '#/territory/luzon'
    render(<App />)
    expect(await screen.findByRole('alert', { name: 'No access' })).toHaveTextContent('You do not have access to this territory')
    expect(screen.queryByRole('region', { name: 'Quota progress' })).not.toBeInTheDocument()
  })

  it('shows booked sales but no targets to someone who is not a company-wide reader', async () => {
    connected(['sales_rep'], {
      'GET /territory/access': () => ({ json: { territories: [ALL[0]] } }),
      'GET /territory/overview': () => ({ json: { ...OVERVIEW, scope: 'partial', complete: false, territories: OVERVIEW.territories.map((t) => ({ ...t, target: null, annualTarget: null, progress: null })) } }),
      'GET /territory/snapshot': () => ({ status: 403, json: { error: 'Not allowed.' } }),
    })
    window.location.hash = '#/territory/luzon?year=2026&period=Q4'
    render(<App />)
    const quota = await screen.findByRole('region', { name: 'Quota progress' })
    expect(quota).toHaveTextContent('₱4,000.00')
    expect(quota).toHaveTextContent('Targets and attainment are shown to company-wide reporting roles')
    expect(quota.textContent).not.toMatch(/Target ₱/)
  })
})

describe('a territory dashboard: what the territory is made of', () => {
  const open = async (extra: Parameters<typeof connected>[1] = {}, roles: Parameters<typeof meFor>[0] = ['director']) => {
    connected(roles, extra)
    window.location.hash = '#/territory/luzon?year=2026&period=Q4'
    render(<App />)
    await screen.findByRole('heading', { name: 'TL1 · Luzon' })
  }

  it('asks for the profile of this territory, year and quarter', async () => {
    const asked: string[] = []
    await open({ 'GET /territory/profile': (_b, url) => (asked.push(url.search), { json: PROFILE }) })
    await screen.findByRole('region', { name: 'Sales activity' })
    expect(asked.at(-1)).toContain('territory=TL1')
    expect(asked.at(-1)).toContain('year=2026')
    expect(asked.at(-1)).toContain('period=Q4')
  })

  it('shows how many of the pursuits created in the period got a customer PO, and what became of the rest', async () => {
    await open()
    const card = await screen.findByRole('region', { name: 'Sales activity' })
    expect(card).toHaveTextContent('Pursuits created in Q4 2026')
    expect(within(card).getByLabelText('Conversion 25%')).toBeInTheDocument()
    expect(card).toHaveTextContent('got a customer PO · 2 of 8 pursuits')
    expect(within(card).getByRole('img', { name: 'Of 8 pursuits: 2 got a PO, 5 in progress, 1 lost' })).toBeInTheDocument()
    const legend = within(card).getAllByRole('listitem').map((li) => li.textContent)
    expect(legend).toEqual(['Got a PO2', 'In progress5', 'Lost1'])
    expect(card).toHaveTextContent('Median time to a PO15 days')
    expect(card).toHaveTextContent('₱22,000.00')
    expect(card).toHaveTextContent('5 of 8 have an estimate')
    expect(card).toHaveTextContent('Estimated value that got a PO₱5,000.00')
    expect(card).toHaveTextContent('1 of 2 have an estimate')
    expect(within(card).getByRole('link', { name: 'Open these pursuits' })).toHaveAttribute('href', '#/pursuits?territory=TL1&year=2026')
  })

  it('defines a PO, says the values are estimates and not sales, and that booked sales are separate', async () => {
    await open()
    const card = await screen.findByRole('region', { name: 'Sales activity' })
    expect(card).toHaveTextContent('customer PO number and date')
    expect(card).toHaveTextContent('not sales')
    expect(card).toHaveTextContent('Booked sales count confirmed orders only')
  })

  it('says there is no rate, not 0%, when no pursuit was created', async () => {
    const empty = { ...PROFILE.conversion, created: 0, withPo: 0, lost: 0, inProgress: 0, conversionPct: null, medianDaysToPo: null }
    await open({ 'GET /territory/profile': () => ({ json: { ...PROFILE, conversion: empty } }) })
    const card = await screen.findByRole('region', { name: 'Sales activity' })
    expect(card).toHaveTextContent('No pursuits were created in Q4 2026.')
    expect(card.textContent).not.toContain('%')
  })

  it('shows a real zero rate, and no median, when pursuits were created but none got a PO', async () => {
    const none = { ...PROFILE.conversion, withPo: 0, inProgress: 7, medianDaysToPo: null, poWithAmount: 0, poEstimateMinor: 0, conversionPct: 0 }
    await open({ 'GET /territory/profile': () => ({ json: { ...PROFILE, conversion: none } }) })
    const card = await screen.findByRole('region', { name: 'Sales activity' })
    expect(within(card).getByLabelText('Conversion 0%')).toBeInTheDocument()
    expect(card).toHaveTextContent('Median time to a PO—')
    expect(card).toHaveTextContent('No pursuit has a PO yet.')
  })

  it('profiles the customers: how many are active, the largest, and what they are buying', async () => {
    await open()
    const card = await screen.findByRole('region', { name: 'Customer profile' })
    const facts = Object.fromEntries(within(card).getAllByRole('term').map((t) => [t.textContent, (t.nextElementSibling as HTMLElement).textContent]))
    expect(facts).toMatchObject({ Customers: '3', 'With open pursuits': '2', 'Booked in Q4': '1', 'No activity': '1' })
    const top = within(within(card).getByRole('region', { name: 'Largest customers' }))
    expect(top.getByRole('link', { name: 'Alder Works' })).toHaveAttribute('href', '#/accounts/a1')
    expect(top.getByText(/Region III · 3 open pursuits/)).toBeInTheDocument()
    expect(top.getByText('₱4,000.00')).toBeInTheDocument()
    expect(top.getByText('₱9,000.00 estimated')).toBeInTheDocument()
    expect(top.getByText('No estimate')).toBeInTheDocument()
    const mix = within(card).getByRole('list', { name: 'Estimated open pipeline by discipline' })
    expect(within(mix).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('Automation'), expect.stringContaining('Unclassified')])
    expect(mix).toHaveTextContent('₱6,000.00')
    expect(card).toHaveTextContent('A pursuit with no lines is not counted')
  })

  it('says so when there is nothing to list yet', async () => {
    const bare = { ...PROFILE.customers, total: 1, withOpenPursuit: 0, withBookedSales: 0, quiet: 1, top: [], disciplines: [] }
    await open({ 'GET /territory/profile': () => ({ json: { ...PROFILE, customers: bare } }) })
    const card = await screen.findByRole('region', { name: 'Customer profile' })
    expect(card).toHaveTextContent('No customer has booked sales or an open pursuit.')
    expect(card).toHaveTextContent('No open pursuit has line items yet.')
  })

  it('tells someone who reads only some customers that the figures are only theirs', async () => {
    await open({ 'GET /territory/access': () => ({ json: { territories: [ALL[0]] } }), 'GET /territory/profile': () => ({ json: { ...PROFILE, scope: 'partial', complete: false } }) }, ['sales_rep'])
    const card = await screen.findByRole('region', { name: 'Customer profile' })
    expect(within(card).getByRole('note')).toHaveTextContent('Your own scope')
  })

  it('lists every region of the territory with its customers, pipeline and booked sales, adding up in a total row', async () => {
    await open()
    const card = await screen.findByRole('region', { name: 'Locations' })
    expect(card).toHaveTextContent('Locations · TL1 Luzon')
    expect(card).toHaveTextContent('Provisional regions')
    expect(card).toHaveTextContent('Region boundaries are provisional')
    const rows = within(card).getAllByRole('row').slice(1)
    const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent)
    expect(rows).toHaveLength(4)
    expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent('III · Central Luzon')
    expect(cells(rows[0]!)).toEqual(['2', '3', '₱9,000.00', '₱4,000.00'])
    // A region with open pursuits but no estimate says so, rather than showing zero.
    expect(cells(rows[1]!)).toEqual(['1', '1', 'No estimates', '—'])
    // A region with nothing yet is still listed.
    expect(within(rows[2]!).getByRole('rowheader')).toHaveTextContent('V · Bicol Region')
    expect(cells(rows[2]!)).toEqual(['0', '0', '—', '—'])
    expect(within(rows[3]!).getByRole('rowheader')).toHaveTextContent('Luzon')
    expect(cells(rows[3]!)).toEqual(['3', '4', '₱9,000.00', '₱4,000.00'])
  })

  it('opens the pursuits tracker filtered to a region', async () => {
    await open()
    const card = await screen.findByRole('region', { name: 'Locations' })
    expect(within(card).getByRole('link', { name: 'III · Central Luzon' })).toHaveAttribute('href', '#/pursuits?territory=TL1&region=r3')
  })

  it('does not call regions provisional once they are confirmed', async () => {
    const confirmed = PROFILE.regions.map((r) => ({ ...r, provisional: false }))
    await open({ 'GET /territory/profile': () => ({ json: { ...PROFILE, regions: confirmed } }) })
    const card = await screen.findByRole('region', { name: 'Locations' })
    expect(card).not.toHaveTextContent('Provisional')
  })

  it('leads with quota progress and follow-ups, then pipeline and sales mix, then sales activity and customers, then locations', async () => {
    await open()
    const names = ['Quota progress', 'Follow-ups', 'Pipeline', 'Sales mix', 'Sales activity', 'Customer profile', 'Locations']
    const cards = await Promise.all(names.map((n) => screen.findByRole('region', { name: n })))
    const before = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    for (let i = 0; i < cards.length - 1; i++) expect(before(cards[i]!, cards[i + 1]!), `${names[i]} before ${names[i + 1]}`).toBe(true)
  })

  it('keeps the figures above when the profile fails, and says so', async () => {
    await open({ 'GET /territory/profile': () => ({ status: 500, json: { error: 'Something went wrong.' } }) })
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Quota progress' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Pipeline' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Sales activity' })).toBeNull()
  })
})
