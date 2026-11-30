import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const overview = {
  json: {
    generatedAt: '2026-11-28T01:00:00.000Z',
    counts: {},
    actions: [],
    pipeline: [
      { stageId: 's1', name: 'Qualified', deals: 3, totalMinor: 60_000, withAmount: 3 },
      { stageId: 's2', name: 'Proposal', deals: 2, totalMinor: 40_000, withAmount: 2 },
    ],
  },
}
const row = (stageId: string, amountMinor: number | null, expectedCloseOn: string | null) => ({ stage: { id: stageId, kind: 'open' }, amountMinor, expectedCloseOn })

beforeEach(() => {
  window.location.hash = '#/overview'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Overview pipeline by quarter', () => {
  it('starts on All with the server totals and reads no deals until a quarter is chosen', async () => {
    const calls: string[] = []
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /overview': () => overview,
      'GET /deals': (_b, url) => {
        calls.push(url.search)
        return { json: { deals: [], total: 0 } }
      },
    })
    render(<App />)
    const card = await screen.findByRole('region', { name: 'Pipeline by stage' })
    expect(within(card).getByRole('tab', { name: 'All', selected: true })).toBeInTheDocument()
    expect(calls).toEqual([])
  })

  it('regroups open deals by expected close and says what has no date', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /overview': () => overview,
      'GET /deals': () => ({
        json: {
          total: 5,
          deals: [row('s1', 10_000, '2026-11-05'), row('s1', 5_000, '2026-12-20'), row('s2', 20_000, '2026-10-01'), row('s2', 7_000, '2027-01-10'), row('s1', 1_000, null)],
        },
      }),
    })
    render(<App />)
    const card = await screen.findByRole('region', { name: 'Pipeline by stage' })
    await userEvent.click(within(card).getByRole('tab', { name: 'Q4' }))
    const cover = await within(card).findByLabelText('What the quarter view covers')
    expect(cover).toHaveTextContent('3 open deals expected in Q4 2026.')
    expect(cover).toHaveTextContent('1 open deal has no expected close date, so it is in no quarter.')
    expect(cover).toHaveTextContent('1 more is expected in other periods.')
    await userEvent.click(within(card).getByRole('tab', { name: 'Table' }))
    const table = within(card).getByRole('table')
    expect(within(table).getByText('Qualified').closest('tr')).toHaveTextContent('2')
    expect(table).toHaveTextContent('₱150.00')
    expect(table).toHaveTextContent('₱200.00')
  })

  it('shows an error with a retry, never an empty chart, when the deals cannot be read', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /overview': () => overview,
      'GET /deals': () => ({ status: 500, json: { error: 'Server error.' } }),
    })
    render(<App />)
    const card = await screen.findByRole('region', { name: 'Pipeline by stage' })
    await userEvent.click(within(card).getByRole('tab', { name: 'Q1' }))
    expect(await within(card).findByRole('alert')).toBeInTheDocument()
    expect(within(card).queryByRole('group', { name: /Open pipeline value by stage/ })).not.toBeInTheDocument()
  })
})
