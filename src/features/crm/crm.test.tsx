import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const S = (id: string, name: string, kind: 'open' | 'won' | 'lost', position: number) => ({ id, name, kind, position, version: 1, archivedAt: null, openDeals: 0 })
const STAGES = [S('s1', 'Qualify', 'open', 1), S('s2', 'Proposal', 'open', 2), S('s9', 'Won', 'won', 100), S('s10', 'Lost', 'lost', 101)]
const deal = (over: Record<string, unknown> = {}) => ({
  id: '55555555-5555-4555-8555-555555555555',
  account: { id: 'a1', name: 'Bluefin Marine Supply' },
  name: 'Harbor refit',
  owner: { id: 'u1', name: 'Sample Sales Rep', isActive: true },
  stage: { id: 's1', name: 'Qualify', kind: 'open' },
  amountMinor: null,
  currency: 'PHP',
  expectedCloseOn: null,
  closedAt: null,
  lostReason: null,
  sourceLeadId: null,
  isSample: true,
  version: 1,
  archivedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  canEdit: true,
  ...over,
})
const SUMMARY = { stages: [{ stageId: 's1', name: 'Qualify', deals: 1, totalMinor: 0, withAmount: 0 }], won: { deals: 0, totalMinor: 0, withAmount: 0, since: '2026-11-01T00:00:00Z' } }

beforeEach(() => {
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('the pipeline board', () => {
  it('reaches later pages and keeps stage totals independent of the displayed cards', async () => {
    window.location.hash = '#/deals'
    const firstPage = Array.from({ length: 50 }, (_, i) => deal({ id: `first-${i}`, name: `Opportunity ${i + 1}` }))
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['leadership']) }),
      'GET /stages': () => ({ json: { stages: STAGES } }),
      'GET /deals': (_, url) => ({
        json: { deals: url.searchParams.get('offset') === '50' ? [deal({ name: 'Later opportunity' })] : firstPage, total: 51 },
      }),
      'GET /deals/summary': () => ({ json: { ...SUMMARY, stages: [{ stageId: 's1', deals: 51, totalMinor: 0, withAmount: 0 }] } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('button', { name: /^Later opportunity/ })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Qualify stage' })).getByText('51')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('moves a deal with the keyboard-friendly Move to menu, and Undo moves it back', async () => {
    window.location.hash = '#/deals'
    let current = deal()
    const { calls } = fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /stages': () => ({ json: { stages: STAGES } }),
      'GET /deals': () => ({ json: { deals: [current], total: 1 } }),
      'GET /deals/summary': () => ({ json: SUMMARY }),
      'PATCH /deals/:id': (b) => {
        const { stageId, version } = b as { stageId: string; version: number }
        const s = STAGES.find((x) => x.id === stageId)!
        current = deal({ stage: { id: s.id, name: s.name, kind: s.kind }, version: version + 1 })
        return { json: { deal: current } }
      },
    })
    render(<App />)
    const qualify = await screen.findByRole('region', { name: 'Qualify stage' })
    expect(within(qualify).getByText('Harbor refit')).toBeInTheDocument()
    // No amount reads as words, not as a zero.
    expect(within(qualify).getAllByText('No amount').length).toBeGreaterThan(0)
    await userEvent.selectOptions(within(qualify).getByLabelText('Move Harbor refit to stage'), 's2')
    const proposal = await screen.findByRole('region', { name: 'Proposal stage' })
    expect(await within(proposal).findByText('Harbor refit')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ version: 1, stageId: 's2' }, { version: 2, stageId: 's1' }]))
  })

  it('offers a table view of the same deals', async () => {
    window.location.hash = '#/deals'
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['leadership']) }),
      'GET /stages': () => ({ json: { stages: STAGES } }),
      'GET /deals': () => ({ json: { deals: [deal({ canEdit: false, amountMinor: 12_500_00 })], total: 1 } }),
      'GET /deals/summary': () => ({ json: SUMMARY }),
    })
    render(<App />)
    await screen.findByRole('region', { name: 'Qualify stage' })
    // Read-only: no drag handle and no move menu.
    expect(screen.queryByLabelText(/Move Harbor refit/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Table' }))
    expect(screen.getByRole('cell', { name: '₱12,500.00' })).toBeInTheDocument()
  })
})

describe('the deal form', () => {
  it('sends an empty amount as null and a typed one as whole centavos', async () => {
    window.location.hash = '#/deals'
    const { calls } = fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /stages': () => ({ json: { stages: STAGES } }),
      'GET /deals': () => ({ json: { deals: [deal()], total: 1 } }),
      'GET /deals/summary': () => ({ json: SUMMARY }),
      'PATCH /deals/:id': () => ({ json: { deal: deal({ version: 2 }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /^Harbor refit/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await vi.waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ amountMinor: null }))
    await userEvent.click(await screen.findByRole('button', { name: /^Harbor refit/ }))
    const again = await screen.findByRole('dialog')
    await userEvent.type(within(again).getByLabelText(/Amount in pesos/), '1,250.50')
    await userEvent.click(within(again).getByRole('button', { name: 'Save changes' }))
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')[1]?.body).toMatchObject({ amountMinor: 125050 }))
  })
})

describe('CSV import', () => {
  it('previews every row and only imports when all are fine', async () => {
    window.location.hash = '#/accounts'
    const result = (ok: boolean, dryRun: boolean) => ({
      dryRun,
      ok,
      accounts: ok ? 1 : 0,
      contacts: 0,
      fileErrors: [],
      rows: [{ line: 2, accountName: 'Csv Co', outcome: ok ? 'new-account' : 'error', contact: false, errors: ok ? [] : ['No active user has that owner_email.'] }],
    })
    let good = false
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_manager']) }),
      'GET /accounts': () => ({ json: { accounts: [], total: 0 } }),
      'POST /import/accounts': (b) => ({ json: result(good, (b as { dryRun: boolean }).dryRun) }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Import CSV' }))
    const dialog = await screen.findByRole('dialog')
    const input = dialog.querySelector('input[type=file]') as HTMLInputElement
    await userEvent.upload(input, new File(['account_name,owner_email\nCsv Co,x@y.test\n'], 'bad.csv', { type: 'text/csv' }))
    expect(await within(dialog).findByText(/1 of 1 rows need fixing/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Import' })).toBeDisabled()
    good = true
    await userEvent.upload(input, new File(['account_name\nCsv Co\n'], 'good.csv', { type: 'text/csv' }))
    expect(await within(dialog).findByText(/Ready: 1 accounts/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }))
    expect(await within(dialog).findByText('Imported 1 accounts and 0 contacts.')).toBeInTheDocument()
  })
})
