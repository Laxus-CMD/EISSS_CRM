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
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
  })
})

describe('the menu', () => {
  it('hides Admin from everyone but admins, and falls back to Overview', async () => {
    window.location.hash = '#/admin'
    fakeApi({ 'GET /auth/me': () => ({ json: meFor(['sales_rep', 'leadership']) }) })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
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
