import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const ID = '22222222-2222-4222-8222-222222222222'
const account = (over: Record<string, unknown> = {}) => ({
  id: ID,
  name: 'Bluefin Marine Supply',
  isCustomer: true,
  isSupplier: false,
  owner: { id: 'u1', name: 'Sample Sales Rep', isActive: true },
  phone: null,
  email: null,
  website: null,
  notes: null,
  isSample: true,
  version: 2,
  archivedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  contactCount: 0,
  canEdit: true,
  canManage: true,
  canReassign: false,
  ...over,
})

beforeEach(() => {
  window.location.hash = `#/accounts/${ID}`
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Customer 360', () => {
  it('shows real Phase 1 data, labels samples and never shows a made-up balance', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /accounts/:id': () => ({ json: { account: account() } }),
      'GET /contacts': () => ({ json: { contacts: [], total: 0 } }),
      'GET /deals': () => ({ json: { deals: [], total: 0 } }),
      'GET /activities': () => ({ json: { activities: [], total: 0 } }),
      'GET /stages': () => ({ json: { stages: [] } }),
      'GET /receivables/accounts/:id': () => ({ json: { asOf: '2026-11-28', invoices: { items: [], total: 0 }, receipts: { items: [], total: 0 }, summary: { invoicedMinor: '0', receivedMinor: '0', balanceMinor: '0', openCount: 0, overdueMinor: '0', overdueCount: 0 } } }),
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Bluefin Marine Supply' })).toBeInTheDocument()
    expect(screen.getAllByText('Sample').length).toBeGreaterThan(0)
    expect(await screen.findByText('No contacts yet')).toBeInTheDocument()
    expect(await screen.findByText('No invoices yet')).toBeInTheDocument()
    expect(screen.getByText('Sales orders').closest('[data-state]')).toHaveAttribute('data-state', 'not-built')
    expect(screen.queryByText(/\b0\.00\b|₱0|\$0/)).not.toBeInTheDocument()
  })

  it('keeps a load error apart from an empty list', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /accounts/:id': () => ({ json: { account: account() } }),
      'GET /contacts': () => ({ status: 500, json: { error: 'Something went wrong on our side.' } }),
      'GET /deals': () => ({ json: { deals: [], total: 0 } }),
      'GET /activities': () => ({ json: { activities: [], total: 0 } }),
      'GET /stages': () => ({ json: { stages: [] } }),
      'GET /receivables/accounts/:id': () => ({ json: { asOf: '2026-11-28', invoices: { items: [], total: 0 }, receipts: { items: [], total: 0 }, summary: { invoicedMinor: '0', receivedMinor: '0', balanceMinor: '0', openCount: 0, overdueMinor: '0', overdueCount: 0 } } }),
    })
    render(<App />)
    const alert = await screen.findByText('Could not load')
    expect(alert.closest('[data-state]')).toHaveAttribute('data-state', 'error')
    expect(screen.queryByText('No contacts yet')).not.toBeInTheDocument()
  })

  it('keeps typed edits after a stale save', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /accounts/:id': () => ({ json: { account: account() } }),
      'GET /contacts': () => ({ json: { contacts: [], total: 0 } }),
      'GET /deals': () => ({ json: { deals: [], total: 0 } }),
      'GET /activities': () => ({ json: { activities: [], total: 0 } }),
      'GET /stages': () => ({ json: { stages: [] } }),
      'GET /receivables/accounts/:id': () => ({ json: { asOf: '2026-11-28', invoices: { items: [], total: 0 }, receipts: { items: [], total: 0 }, summary: { invoicedMinor: '0', receivedMinor: '0', balanceMinor: '0', openCount: 0, overdueMinor: '0', overdueCount: 0 } } }),
      'PATCH /accounts/:id': () => ({ status: 409, json: { error: 'Someone else changed this account.', current: account({ name: 'Bluefin Renamed', version: 3 }) } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    const phone = within(dialog).getByLabelText('Phone')
    await userEvent.type(phone, '+1 555 0199')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByText(/changed while you were editing/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Phone')).toHaveValue('+1 555 0199')
    expect(within(within(dialog).getByRole('table')).getByText('Bluefin Renamed')).toBeInTheDocument()
  })

  it('archives with an Undo that restores the archived version', async () => {
    let current = account()
    const { calls } = fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /accounts/:id': () => ({ json: { account: current } }),
      'GET /contacts': () => ({ json: { contacts: [], total: 0 } }),
      'GET /deals': () => ({ json: { deals: [], total: 0 } }),
      'GET /activities': () => ({ json: { activities: [], total: 0 } }),
      'GET /stages': () => ({ json: { stages: [] } }),
      'GET /receivables/accounts/:id': () => ({ json: { asOf: '2026-11-28', invoices: { items: [], total: 0 }, receipts: { items: [], total: 0 }, summary: { invoicedMinor: '0', receivedMinor: '0', balanceMinor: '0', openCount: 0, overdueMinor: '0', overdueCount: 0 } } }),
      'POST /accounts/:id/archive': () => ((current = account({ archivedAt: '2026-11-27T00:00:00.000Z', version: 3 })), { json: { account: current } }),
      'POST /accounts/:id/restore': () => ((current = account({ version: 4 })), { json: { account: current } }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }))
    expect(await screen.findByText('Archived', { selector: 'span' })).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('button', { name: 'Archive' })).toBeInTheDocument()
    expect(calls.find((c) => c.path.endsWith('/restore'))?.body).toEqual({ version: 3 })
  })

  it('shows read-only roles no edit buttons', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['leadership']) }),
      'GET /accounts/:id': () => ({ json: { account: account({ canEdit: false, canManage: false, canReassign: false }) } }),
      'GET /contacts': () => ({ json: { contacts: [], total: 0 } }),
      'GET /deals': () => ({ json: { deals: [], total: 0 } }),
      'GET /activities': () => ({ json: { activities: [], total: 0 } }),
      'GET /stages': () => ({ json: { stages: [] } }),
      'GET /receivables/accounts/:id': () => ({ json: { asOf: '2026-11-28', invoices: { items: [], total: 0 }, receipts: { items: [], total: 0 }, summary: { invoicedMinor: '0', receivedMinor: '0', balanceMinor: '0', openCount: 0, overdueMinor: '0', overdueCount: 0 } } }),
    })
    render(<App />)
    await screen.findByRole('heading', { name: 'Bluefin Marine Supply' })
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add contact/ })).not.toBeInTheDocument()
  })
})
