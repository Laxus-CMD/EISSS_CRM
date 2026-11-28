import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi, meFor } from '@/test/fakeApi'

const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'rep@harness.test',
  name: 'Rita Rep',
  isActive: true,
  roles: ['sales_rep'],
  lastLoginAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  version: 3,
  employee: null,
}

beforeEach(() => {
  window.location.hash = ''
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('signing in', () => {
  it('shows the sign-in page, then the app, with no sign-up option', async () => {
    let signedIn = false
    fakeApi({
      'GET /auth/me': () => (signedIn ? { json: meFor(['sales_rep']) } : { status: 401, json: { error: 'Please sign in.' } }),
      'POST /auth/login': (b) => {
        const { password } = b as { password: string }
        if (password !== 'right-password') return { status: 401, json: { error: 'Incorrect email or password.' } }
        signedIn = true
        return { json: meFor(['sales_rep']) }
      },
    })
    render(<App />)
    const email = await screen.findByLabelText('Work email')
    expect(screen.queryByText(/sign up/i)).not.toBeInTheDocument()
    await userEvent.type(email, 'rep@harness.test')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.')
    await userEvent.type(screen.getByLabelText('Password'), 'right-password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('region', { name: 'Focus' })).toBeInTheDocument()
  })
})

describe('the menu', () => {
  it('hides Admin from everyone but admins, and falls back to Overview', async () => {
    window.location.hash = '#/admin'
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['sales_rep', 'leadership']) }) })
    render(<App />)
    expect(await screen.findByRole('region', { name: 'Focus' })).toBeInTheDocument()
    expect(within(screen.getByRole('navigation', { name: 'Main menu' })).queryByText('Admin')).not.toBeInTheDocument()
  })
})

describe('a stale save in the admin screen', () => {
  it('keeps what was typed and shows what changed', async () => {
    window.location.hash = '#/admin'
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['admin']) }),
      'GET /admin/users': () => ({ json: { users: [USER], total: 1 } }),
      'PATCH /admin/users/:id': () => ({
        status: 409,
        json: { error: 'Someone else changed this user after you opened it.', current: { ...USER, name: 'Rita Renamed', version: 4 } },
      }),
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Rita Rep' }))
    const dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Rita My Edit')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save details' }))
    const note = await within(dialog).findByText(/changed while you were editing/)
    expect(note).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Rita My Edit')
    expect(within(within(dialog).getByRole('table')).getByText('Rita Renamed')).toBeInTheDocument()
    // The sidebar says it is not saved, in words.
    expect(screen.getAllByText('Not saved').length).toBeGreaterThan(0)
  })
})

describe('Overview', () => {
  it('puts a failed save first, and never claims all clear when it could not load', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /overview': () => ({ status: 500, json: { error: 'Something went wrong on our side.' } }),
    })
    render(<App />)
    const banner = await screen.findByRole('region', { name: 'Focus' })
    await vi.waitFor(() => expect(banner).toHaveAttribute('data-focus', 'unknown'))
    expect(screen.queryByText(/Nothing needs your action/)).not.toBeInTheDocument()
    await useSaveStore.getState().track('account:x', 'Account Bluefin', () => Promise.reject(new Error('It changed.'))).catch(() => {})
    await vi.waitFor(() => expect(banner).toHaveAttribute('data-focus', 'failed-save'))
    expect(banner).toHaveTextContent('Not saved: Account Bluefin')
  })

  it('shows counts with what they cover, and later phases as not built', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_manager']) }),
      'GET /overview': () => ({
        json: {
          generatedAt: '2026-11-27T01:00:00.000Z',
          counts: { accounts: { open: 3, customers: 3, suppliers: 0, archived: 1 }, contacts: { open: 4 }, employees: { active: 2, inactive: 0, scope: 'tree' } },
          actions: [],
          accountsByOwner: [{ ownerId: 'a', ownerName: 'Sample Sales Rep', ownerActive: true, count: 3 }],
        },
      }),
    })
    render(<App />)
    const focus = await screen.findByRole('region', { name: 'Focus' })
    await vi.waitFor(() => expect(focus).toHaveAttribute('data-focus', 'all-clear'))
    // A small status in words inside Needs action, not a full-width banner.
    expect(focus).toHaveTextContent('All clear')
    expect(screen.getByText('Open accounts').parentElement).toHaveTextContent('3 customers · 0 suppliers · 1 archived')
    // Later sources are one muted note, not a row of placeholders. This payload has no due work.
    expect(screen.getByText(/Approvals will join with HR/)).toBeInTheDocument()
    expect(screen.queryByText(/Not built yet/)).not.toBeInTheDocument()
    // One owner reads as a compact row, with no chart to toggle.
    expect(screen.queryByRole('tab', { name: 'Table' })).not.toBeInTheDocument()
    expect(screen.getByText('Sample Sales Rep').parentElement).toHaveTextContent('Sample Sales Rep · 3 accounts')
  })
})

describe('search', () => {
  it('opens with / and moves through results with the keyboard', async () => {
    fakeApi({
      'GET /auth/me': () => ({ json: meFor(['sales_rep']) }),
      'GET /overview': () => ({ json: { generatedAt: '2026-11-27T01:00:00.000Z', counts: {}, actions: [] } }),
      'GET /search': () => ({
        json: {
          hits: [
            { kind: 'account', id: '33333333-3333-4333-8333-333333333333', title: 'Bluefin Marine Supply', subtitle: 'Customer', isSample: true },
            { kind: 'contact', id: '44444444-4444-4444-8444-444444444444', title: 'Mara Quint', subtitle: 'Bluefin', accountId: '33333333-3333-4333-8333-333333333333' },
          ],
        },
      }),
    })
    render(<App />)
    await screen.findByRole('region', { name: 'Focus' })
    await userEvent.keyboard('/')
    expect(screen.getByRole('combobox')).toHaveFocus()
    await userEvent.keyboard('blue')
    expect(await screen.findByRole('option', { name: /Bluefin Marine Supply/ })).toBeInTheDocument()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await vi.waitFor(() => expect(window.location.hash).toBe('#/accounts/33333333-3333-4333-8333-333333333333'))
  })
})
