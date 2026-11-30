import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import type { FollowUpItem, TerritoryOverview, TerritoryReport } from '@/features/territory/live'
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
const ALL = [
  { id: 'TL1', name: 'Luzon', provisional: true },
  { id: 'TL2', name: 'Visayas', provisional: true },
  { id: 'TL3', name: 'Mindanao', provisional: true },
]

beforeEach(() => {
  window.location.hash = '#/territory'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
  useTerritoryStore.setState({ metric: 'attainment', periodId: null, layers: ['territories'], visited: null })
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
    ...extra,
  })

describe('Territories landing', () => {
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
