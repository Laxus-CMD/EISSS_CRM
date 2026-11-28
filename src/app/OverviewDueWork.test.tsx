import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const ACCOUNT = '22222222-2222-4222-8222-222222222222'
const zero = { overdue: 0, today: 0, 'this-week': 0, later: 0 }
const zeroMinor = { overdue: '0', today: '0', 'this-week': '0', later: '0' }
const due = (over: Record<string, unknown> = {}) => ({
  counts: { overdue: 1, today: 0, 'this-week': 1, later: 0 },
  amountMinor: { overdue: '60000', today: '0', 'this-week': '5000', later: '0' },
  total: 2,
  totalMinor: '65000',
  items: [
    { id: 'i1', entityId: 'e1', isSample: true, number: '4', dueOn: '2026-11-10', group: 'overdue', outstandingMinor: '60000', account: { id: ACCOUNT, name: 'Bluefin Marine Supply' } },
    { id: 'i2', entityId: 'e1', isSample: true, number: '5', dueOn: '2026-12-01', group: 'this-week', outstandingMinor: '5000', account: { id: ACCOUNT, name: 'Bluefin Marine Supply' } },
  ],
  ...over,
})
const overview = (extra: Record<string, unknown>) => ({ json: { generatedAt: '2026-11-28T01:00:00.000Z', counts: {}, actions: [], ...extra } })

beforeEach(() => {
  window.location.hash = '#/overview'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Overview collections and bills', () => {
  it('renders each section only when its key is present', async () => {
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['sales_rep']) }), 'GET /overview': () => overview({ collections: due() }) })
    render(<App />)
    const collections = await screen.findByRole('region', { name: 'Collections' })
    expect(screen.queryByRole('region', { name: 'Bills' })).not.toBeInTheDocument()
    expect(collections).toHaveTextContent('2 open')
    const table = within(collections).getByRole('table', { name: /Collections, earliest due first/ })
    expect(within(table).getAllByRole('link', { name: 'Bluefin Marine Supply' })[0]).toHaveAttribute('href', `#/accounts/${ACCOUNT}`)
    expect(within(table).getByText('Overdue')).toBeInTheDocument()
    expect(within(table).getAllByText('Sample').length).toBe(2)
    expect(within(collections).getByLabelText('Collections by due date')).toHaveTextContent('1overdue')
  })

  it('shows both for finance and neither (no zeros) when the keys are absent', async () => {
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['finance_staff']) }), 'GET /overview': () => overview({ collections: due(), bills: due() }) })
    const { unmount } = render(<App />)
    expect(await screen.findByRole('region', { name: 'Collections' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Bills' })).toBeInTheDocument()
    unmount()
    vi.unstubAllGlobals()
    useAuthStore.setState({ phase: 'checking', me: null, notice: null })
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['operations']) }), 'GET /overview': () => overview({}) })
    render(<App />)
    await screen.findByRole('region', { name: 'Focus' })
    expect(screen.queryByRole('region', { name: 'Collections' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Bills' })).not.toBeInTheDocument()
    expect(screen.queryByText('Nothing to collect.')).not.toBeInTheDocument()
  })

  it('says nothing to collect or no bills due when allowed but empty', async () => {
    const empty = { counts: zero, amountMinor: zeroMinor, total: 0, totalMinor: '0', items: [] }
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['leadership']) }), 'GET /overview': () => overview({ collections: empty, bills: empty }) })
    render(<App />)
    expect(await screen.findByText('Nothing to collect.')).toBeInTheDocument()
    expect(screen.getByText('No bills due.')).toBeInTheDocument()
  })

  it('leads the focus banner with overdue collections', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['finance_staff']) }),
      'GET /overview': () =>
        overview({
          collections: due(),
          actions: [{ id: 'overdue-collections', urgent: true, title: '1 invoice is overdue', detail: 'Oldest due 2026-11-10, PHP 600.00.', count: 1, items: [{ kind: 'account', id: ACCOUNT, label: 'Bluefin Marine Supply' }] }],
        }),
    })
    render(<App />)
    const focus = await screen.findByRole('region', { name: 'Focus' })
    await vi.waitFor(() => expect(focus).toHaveAttribute('data-focus', 'action'))
    expect(focus).toHaveTextContent('Oldest due 2026-11-10, PHP 600.00.')
  })
})
