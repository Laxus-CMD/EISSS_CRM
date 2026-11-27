import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { documentFixture, fakeApi, meFor } from '@/test/fakeApi'

const ENTITY = '33333333-3333-4333-8333-333333333333'
const entity = { id: ENTITY, name: 'Synthetic ledger fixture', currency: 'PHP', isSample: true }
const setup = { entity, accounts: [{ id: 'a1', code: 'A', name: 'Fixture receivable' }], periods: [], nextPeriod: { startsOn: '2026-12-01', endsOn: '2026-12-31' } }
const zero = { current: '0', days1to30: '0', days31to60: '0', days61to90: '0', over90: '0' }
const row = (over: Record<string, unknown>) => ({
  id: 'i1', kind: 'invoice', number: '1', accountId: 'c1', accountName: 'Fixture customer', entryOn: '2026-01-05', dueOn: '2026-02-04',
  totalMinor: '9007199254740993', outstandingMinor: '9007199254740993', bucket: 'over90', ...over,
})
const report = {
  state: 'ready', asOf: '2026-06-30', documentCount: 3,
  rows: [row({}), row({ id: 'i2', number: '2', outstandingMinor: '500', totalMinor: '500', bucket: 'current', dueOn: '2026-07-01' }), row({ id: 'i3', number: '3', accountId: 'c2', accountName: null, outstandingMinor: '700', totalMinor: '700', bucket: 'days1to30' })],
  totals: { ...zero, over90: '9007199254740993', current: '500', days1to30: '700' }, grandTotalMinor: '9007199254742193',
  byAccount: [
    { accountId: 'c1', accountName: 'Fixture customer', documentCount: 2, totals: { ...zero, over90: '9007199254740993', current: '500' }, totalMinor: '9007199254741493' },
    { accountId: 'c2', accountName: null, documentCount: 1, totals: { ...zero, days1to30: '700' }, totalMinor: '700' },
  ],
}

function api(data: unknown) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(['finance_staff']) }),
    'GET /accounting/entities': () => ({ json: { entities: [entity] } }),
    'GET /accounting/entities/:id/setup': () => ({ json: setup }),
    'GET /accounting/entities/:id/reports/:kind': () => ({ json: data }),
    'GET /accounting/entities/:id/documents/:doc': () => ({ json: { document: { ...documentFixture({ id: 'i1', number: '1', status: 'posted' }), payload: { items: [{ description: 'Consulting', netMinor: '100' }] } } } }),
  })
}

beforeEach(() => {
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
  window.location.hash = `#/accounting/${ENTITY}/reports`
})
afterEach(() => vi.unstubAllGlobals())

describe('Aging reports', () => {
  it('shows a table by account with exact totals, an as-of heading and a name-hidden account', async () => {
    const { calls } = api(report)
    render(<App />)
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'receivables-aging')
    expect(document.querySelector('[data-state="not-built"]')).toBeNull()
    await userEvent.type(screen.getByLabelText('As of (through)'), '2026-06-30')
    expect(await screen.findByRole('heading', { name: 'Receivables aging as of 2026-06-30' })).toBeInTheDocument()
    const table = await screen.findByRole('table', { name: 'Receivables aging' })
    expect(within(table).getAllByText('₱90,071,992,547,409.93').length).toBeGreaterThan(0)
    expect(within(table).getByText('₱90,071,992,547,421.93')).toBeInTheDocument()
    expect(within(table).getByText('Account not shown')).toBeInTheDocument()
    expect(within(table).getByText('Subtotal, Fixture customer')).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'Over 90 days' })).toBeInTheDocument()
    expect(screen.getAllByText('Sample').length).toBeGreaterThan(0)
    expect(calls.some((c) => c.path.endsWith('/reports/receivables-aging'))).toBe(true)
  })

  it('opens the document detail from a row', async () => {
    api(report)
    render(<App />)
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'payables-aging')
    await userEvent.type(screen.getByLabelText('As of (through)'), '2026-06-30')
    await userEvent.click(await screen.findByRole('button', { name: 'Open Invoice 1' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByText('Consulting')).toBeInTheDocument())
  })

  it('says so when nothing is owing', async () => {
    api({ state: 'empty', asOf: '2026-06-30', rows: [], documentCount: 0, totals: null, grandTotalMinor: null, byAccount: [] })
    render(<App />)
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'receivables-aging')
    await userEvent.type(screen.getByLabelText('As of (through)'), '2026-06-30')
    expect(await screen.findByText('Nothing is owing on this date')).toBeInTheDocument()
  })
})
