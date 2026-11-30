import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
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

beforeEach(() => {
  window.location.hash = '#/territory'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
  useTerritoryStore.setState({ metric: 'attainment', periodId: null, layers: ['territories'] })
})
afterEach(() => vi.unstubAllGlobals())

const connected = (roles: Parameters<typeof meFor>[0] = ['director']) =>
  fakeApi({ 'GET /auth/me': () => ({ json: meFor(roles) }), 'GET /overview': () => overview, 'GET /territory/snapshot': () => ({ json: { snapshots: [SNAPSHOT] } }) })

describe('Territory Intelligence', () => {
  it('opens on nationwide, with the snapshot labelled as history and the figures as reported', async () => {
    connected()
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(within(panel).getByRole('heading', { name: 'Nationwide' })).toBeInTheDocument()
    expect(panel).toHaveTextContent('₱143M')
    expect(panel).toHaveTextContent('84%')
    expect(panel).toHaveTextContent('Attainment, as reported')
    expect(screen.getByLabelText('Data freshness')).toHaveTextContent('Not live CRM sales')
    expect(screen.getByLabelText('Data freshness')).toHaveTextContent('Synthetic demo figures')
  })

  it('selects a territory from the map and updates the URL, the panel and the controls together', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.click(screen.getByRole('button', { name: /^TL3, Mindanao/ }))
    expect(window.location.hash).toBe('#/territory/mindanao')
    const panel = await screen.findByRole('heading', { name: 'TL3 · Mindanao' })
    expect(panel).toBeInTheDocument()
    const region = screen.getByRole('region', { name: 'Territory intelligence' })
    expect(region).toHaveTextContent('₱19M')
    expect(region).toHaveTextContent('61%')
    expect(screen.getByRole('combobox', { name: /^Territory/ })).toHaveValue('TL3')
    expect(screen.getByRole('button', { name: /^TL3, Mindanao/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^TL1, Luzon/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('flags a reported attainment that does not match its figures, and shows it as reported', async () => {
    connected()
    window.location.hash = '#/territory/mindanao'
    render(<App />)
    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent('Needs checking')
    expect(note).toHaveTextContent('Reported 61%')
    expect(note).toHaveTextContent('63%')
    expect(note).toHaveTextContent('Shown as reported')
  })

  it('selects with the keyboard, and Escape returns to nationwide', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    screen.getByRole('button', { name: /^TL2, Visayas/ }).focus()
    await userEvent.keyboard('{Enter}')
    expect(window.location.hash).toBe('#/territory/visayas')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(window.location.hash).toBe('#/territory'))
  })

  it('keeps the period and metric when the selection changes', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Map shows/ }), 'actual')
    await userEvent.click(screen.getByRole('button', { name: /^TL1, Luzon/ }))
    expect(useTerritoryStore.getState().metric).toBe('actual')
    expect(screen.getByRole('combobox', { name: /^Map shows/ })).toHaveValue('actual')
    expect(screen.getByRole('group', { name: 'Map legend' })).toHaveTextContent('Actual sales')
  })

  it('lists measures it cannot show by territory as unavailable, not as options', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    const metric = screen.getByRole('combobox', { name: /^Map shows/ })
    for (const name of [/Pipeline value/, /Outstanding receivables/, /Active work orders/]) expect(within(metric).getByRole('option', { name })).toBeDisabled()
  })

  it('syncs the comparison chart with the selection in both directions', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    const chart = screen.getByRole('group', { name: 'Sales target and actual by territory' })
    await userEvent.click(within(chart).getByRole('button', { name: /^TL2:/ }))
    expect(window.location.hash).toBe('#/territory/visayas')
    expect(within(chart).getByRole('button', { name: /^TL2:/ })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(chart).getByRole('button', { name: /^TL2:/ }))
    await waitFor(() => expect(window.location.hash).toBe('#/territory'))
  })

  it('shows unassigned as an explicit zero and lists what it cannot show, with why', async () => {
    connected()
    render(<App />)
    const panel = await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(within(panel).getByText('Unassigned').closest('li')).toHaveTextContent('₱0M')
    const coverage = screen.getByRole('region', { name: 'Data coverage' })
    expect(coverage).toHaveTextContent('Deals carry no territory.')
    expect(coverage).toHaveTextContent('The CRM has no work-order records.')
  })

  it('treats an unknown territory in the URL as nationwide and says so', async () => {
    connected()
    window.location.hash = '#/territory/atlantis'
    render(<App />)
    expect(await screen.findByText(/There is no territory called “atlantis”/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Nationwide' })).toBeInTheDocument()
  })

  it('says the figures are not connected, rather than showing zeros, when the server has none', async () => {
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['director']) }), 'GET /overview': () => overview, 'GET /territory/snapshot': () => ({ status: 404, json: { error: 'Not found.' } }) })
    render(<App />)
    expect(await screen.findByText('Territory figures are not connected yet')).toBeInTheDocument()
    expect(screen.queryByText('₱0M')).not.toBeInTheDocument()
    // The geography still works.
    expect(screen.getByRole('button', { name: /^TL1, Luzon: no figures connected/ })).toBeInTheDocument()
  })

  it('shows an error, not an empty page, when the figures fail to load', async () => {
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['director']) }), 'GET /overview': () => overview, 'GET /territory/snapshot': () => ({ status: 500, json: { error: 'Server error.' } }) })
    render(<App />)
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0)
  })

  it('says a territory has no figures, rather than showing zero, when the snapshot has no row for it', async () => {
    const partial: Snapshot = { ...SNAPSHOT, rows: SNAPSHOT.rows.filter((r) => r.territory !== 'TL2') }
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['director']) }), 'GET /overview': () => overview, 'GET /territory/snapshot': () => ({ json: { snapshots: [partial] } }) })
    window.location.hash = '#/territory/visayas'
    render(<App />)
    const region = await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(region).toHaveTextContent('This snapshot has no figures for TL2 · Visayas')
    // Not merely hidden: the zero figures must not be in the page at all.
    expect(within(region).queryByText('Actual sales')).not.toBeInTheDocument()
    expect(region.textContent).not.toMatch(/₱0M/)
    expect(region.textContent).not.toMatch(/of ₱[\d.]+M target/)
    expect(screen.getByRole('button', { name: /^TL2, Visayas: no figures connected/ })).toBeInTheDocument()
  })

  it('does not claim every peso is placed when the territories do not add up to the nationwide line', async () => {
    const off: Snapshot = { ...SNAPSHOT, nationwide: { targetM: 170, actualM: 160, reportedPct: 94 } }
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['director']) }), 'GET /overview': () => overview, 'GET /territory/snapshot': () => ({ json: { snapshots: [off] } }) })
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    expect(screen.queryByText(/places every peso in a territory/)).not.toBeInTheDocument()
    expect(screen.getByText(/The territories add up to ₱143M, but the nationwide line reports ₱160M/)).toBeInTheDocument()
  })

  it('treats a reply with no snapshot list as not connected instead of crashing', async () => {
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['director']) }), 'GET /overview': () => overview, 'GET /territory/snapshot': () => ({ json: { unexpected: true } }) })
    render(<App />)
    expect(await screen.findByText('Territory figures are not connected yet')).toBeInTheDocument()
  })

  it('closes the layer menu with Escape without resetting the selection', async () => {
    connected()
    window.location.hash = '#/territory/luzon'
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.click(screen.getByRole('button', { name: 'Layers' }))
    const first = within(screen.getByRole('group', { name: 'Map layers' })).getByRole('checkbox', { name: /Sales territories/ })
    first.focus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: 'Map layers' })).not.toBeInTheDocument()
    expect(window.location.hash).toBe('#/territory/luzon')
  })

  it('is not offered to roles that cannot read every account', async () => {
    connected(['sales_rep'])
    render(<App />)
    const menu = await screen.findByRole('navigation', { name: 'Main menu' })
    expect(within(menu).queryByText('Territory Intelligence')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Territory intelligence' })).not.toBeInTheDocument()
  })

  it('is offered to roles that read every account', async () => {
    connected(['leadership'])
    render(<App />)
    const menu = await screen.findByRole('navigation', { name: 'Main menu' })
    expect(within(menu).getAllByText('Territory Intelligence').length).toBeGreaterThan(0)
  })

  it('marks every layer without data as unavailable and says what it needs', async () => {
    connected()
    render(<App />)
    await screen.findByRole('region', { name: 'Territory intelligence' })
    await userEvent.click(screen.getByRole('button', { name: 'Layers' }))
    const layers = screen.getByRole('group', { name: 'Map layers' })
    expect(within(layers).getByRole('checkbox', { name: /Sales territories/ })).toBeChecked()
    const accounts = within(layers).getByRole('checkbox', { name: /Customer accounts/ })
    expect(accounts).toBeDisabled()
    expect(layers).toHaveTextContent('Needs: A territory and a location on each account.')
  })
})
