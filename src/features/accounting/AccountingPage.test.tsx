import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'
import type { Role } from '@shared/access'

const ENTITY = '33333333-3333-4333-8333-333333333333'
const entity = { id: ENTITY, name: 'Synthetic ledger fixture', currency: 'PHP', isSample: true }
const setup = {
  entity,
  accounts: [{ id: 'a1', code: 'SAMPLE-A', name: 'Fixture account A' }],
  periods: [{ id: 'p1', startsOn: '2026-11-01', endsOn: '2026-11-30', closedAt: null, version: 1 }],
  nextPeriod: { startsOn: '2026-12-01', endsOn: '2026-12-31' },
}
const chart = {
  rows: [
    { id: 'a1', code: 'SAMPLE-A', name: 'Fixture account A', classification: 'asset', version: 2, hasPostings: true },
    { id: 'a2', code: 'SAMPLE-B', name: 'Fixture account B', classification: null, version: 1, hasPostings: false },
  ],
}
const rates = {
  rows: [
    { id: 't1', code: 'SYNTHETIC-NOT-REAL', startsOn: '2026-01-01', basisPoints: 1234, version: 1, inUse: true, roundingScope: 'line', roundingMode: 'half_up' },
    { id: 't2', code: 'SYNTHETIC-NOT-REAL', startsOn: '2026-07-01', basisPoints: 1250, version: 1, inUse: false, roundingScope: null, roundingMode: null },
  ],
}
const mappings = {
  rows: [
    { id: 'm1', kind: 'invoice', startsOn: '2026-01-01', debitAccountId: 'a1', creditAccountId: 'a2', taxAccountId: null, taxSide: null, version: 1, inUse: true },
    { id: 'm2', kind: 'payment', startsOn: '2026-01-01', debitAccountId: 'a2', creditAccountId: 'a1', taxAccountId: null, taxSide: null, version: 1, inUse: false },
  ],
}
const trialBalance = {
  state: 'ready',
  lineCount: 2,
  rows: [
    { accountId: 'a1', code: 'SAMPLE-A', name: 'Fixture account A', classification: 'asset', debitMinor: '9007199254740993', creditMinor: '0', lineCount: 1 },
    { accountId: 'a2', code: 'SAMPLE-B', name: 'Fixture account B', classification: 'liability', debitMinor: '0', creditMinor: '9007199254740993', lineCount: 1 },
  ],
  totals: { debitMinor: '9007199254740993', creditMinor: '9007199254740993' },
}

function api(roles: Role[]) {
  return fakeApi({
    'GET /auth/me': () => ({ json: meFor(roles) }),
    'GET /accounting/entities': () => ({ json: { entities: [entity] } }),
    'GET /accounting/entities/:id/setup': () => ({ json: setup }),
    'GET /accounting/entities/:id/chart': () => ({ json: chart }),
    'GET /accounting/entities/:id/tax-rates': () => ({ json: rates }),
    'GET /accounting/entities/:id/posting-mappings': () => ({ json: mappings }),
    'GET /accounting/entities/:id/reports/:kind': () => ({ json: trialBalance }),
    'POST /accounting/entities/:id/periods': () => ({ status: 201, json: { period: { id: 'p2' } } }),
  })
}

beforeEach(() => {
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Accounting tabs', () => {
  it('lets a finance approver add the next period and edit config, with used rows locked', async () => {
    window.location.hash = `#/accounting/${ENTITY}`
    const { calls } = api(['finance_approver'])
    render(<App />)
    const add = await screen.findByRole('button', { name: 'Add 2026-12-01 to 2026-12-31' })
    await userEvent.click(add)
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: `/accounting/entities/${ENTITY}/periods`, body: { startsOn: '2026-12-01' } })

    await userEvent.click(screen.getByRole('tab', { name: 'Chart of accounts' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit account SAMPLE-A' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Code')).toBeDisabled()
    expect(within(dialog).getByLabelText('Classification')).toBeDisabled()
    expect(within(dialog).getByLabelText('Name')).toBeEnabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await userEvent.click(screen.getByRole('tab', { name: 'Tax rates' }))
    expect(await screen.findByText('12.34%')).toBeInTheDocument()
    expect(screen.getByText(/Sample rates are synthetic/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a new dated row for SYNTHETIC-NOT-REAL' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit rate SYNTHETIC-NOT-REAL from 2026-01-01' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit rate SYNTHETIC-NOT-REAL from 2026-07-01' })).toBeInTheDocument()
    expect(screen.getByText('Per line, half up')).toBeInTheDocument()
    expect(screen.getByText('Not set')).toBeInTheDocument()
  })

  it('shows posting mappings with bill payment labeled, and used rows change only by a new dated row', async () => {
    window.location.hash = `#/accounting/${ENTITY}/mappings`
    api(['finance_approver'])
    render(<App />)
    expect(await screen.findByText('Bill payment')).toBeInTheDocument()
    expect(screen.getByText(/Sample mappings are synthetic/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a new dated row for Invoice' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit mapping Invoice from 2026-01-01' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit mapping Bill payment from 2026-01-01' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Tax side'), 'credit')
    expect(within(dialog).getByRole('button', { name: 'Save mapping' })).toBeDisabled()
    expect(within(dialog).getByText('Set both the tax account and the tax side, or neither.')).toBeInTheDocument()
  })

  it('shows reports as tables with exact money and says aging is not built yet', async () => {
    window.location.hash = `#/accounting/${ENTITY}/reports`
    const { calls } = api(['leadership'])
    render(<App />)
    const through = await screen.findByLabelText('Through')
    await userEvent.type(through, '2026-12-31')
    const table = await screen.findByRole('table', { name: 'Trial balance' })
    expect(within(table).getAllByText('₱90,071,992,547,409.93')).toHaveLength(2)
    expect(screen.getByText('Total debits')).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Report'), 'receivables-aging')
    expect(document.querySelector('[data-state="not-built"]')).toHaveTextContent(/Receivables aging.*Not built yet/)
    expect(calls.some((c) => c.path.includes('receivables-aging'))).toBe(false)
  })

  it('keeps leadership read only', async () => {
    window.location.hash = `#/accounting/${ENTITY}/chart`
    api(['leadership'])
    render(<App />)
    expect(await screen.findByText('Fixture account B')).toBeInTheDocument()
    expect(screen.getByText('Unclassified')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Edit|Add account/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Posting mappings' }))
    expect(await screen.findByText('Bill payment')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Edit|Add mapping|Add dated/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Periods' }))
    expect(await screen.findByText('2026-11-30')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add 2026-12-01|Close period/ })).not.toBeInTheDocument()
  })
})
