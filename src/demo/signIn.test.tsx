import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { DEMO_ACCOUNTS, hashPassword } from './accounts'
import { DemoShell } from './DemoShell'
import { READ_ONLY_MESSAGE, session } from './handler'
import { installDemo } from './install'

// The real passwords are never in this repository, so these tests use their own accounts and passwords.
// Everything else (the form, the check, the roles, sign-out) is the real code.
const PASSWORDS = vi.hoisted(() => ({ admin: 'test-admin-password', demo: 'test-demo-password' }))
vi.mock('./accounts', async (original) => {
  const real = await original<typeof import('./accounts')>()
  const accounts = await Promise.all(real.DEMO_ACCOUNTS.map(async (a) => ({ ...a, hash: await real.hashPassword(PASSWORDS[a.id], a.salt) })))
  return { ...real, authenticate: (id: string, password: string) => real.authenticate(id, password, accounts) }
})

beforeAll(() => installDemo())
beforeEach(() => {
  window.location.hash = ''
  session.signedIn = false
  session.account = null
  session.persona = 'all'
  useAuthStore.setState({ phase: 'checking', me: null, notice: null })
  useSaveStore.getState().reset()
})
afterEach(() => vi.restoreAllMocks())

const signIn = async (name: string, password: string) => {
  await userEvent.clear(screen.getByLabelText('Work email'))
  await userEvent.type(screen.getByLabelText('Work email'), name)
  await userEvent.type(screen.getByLabelText('Password'), password)
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}
const opened = async () => {
  render(<DemoShell />)
  await screen.findByLabelText('Work email')
}
const menu = () => within(screen.getByRole('navigation', { name: 'Main menu' }))

describe('the demo sign-in', () => {
  it('opens on the sign-in screen with nothing behind it, and says what to do', async () => {
    await opened()
    expect(screen.queryByRole('navigation', { name: 'Main menu' })).toBeNull()
    const notice = screen.getByRole('region', { name: 'Demo notice' })
    expect(notice).toHaveTextContent('Demo with synthetic data. Nothing is saved. Read only.')
    expect(notice).toHaveTextContent('Sign in with a demo account')
    expect(screen.queryByLabelText('View as')).toBeNull()
  })

  it('refuses a wrong password and an unknown name with the same message, and stays on the screen', async () => {
    await opened()
    await signIn('admin', 'not-the-password')
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.')
    expect(screen.queryByRole('navigation', { name: 'Main menu' })).toBeNull()
    expect(session.signedIn).toBe(false)
    await signIn('nobody', PASSWORDS.admin)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Incorrect email or password.'))
    expect(screen.queryByRole('navigation', { name: 'Main menu' })).toBeNull()
  })

  it('gives the admin account the Admin role only, with no role switch', async () => {
    await opened()
    await signIn('admin', PASSWORDS.admin)
    await screen.findByRole('navigation', { name: 'Main menu' })
    expect(menu().getAllByText('Admin').length).toBeGreaterThan(0)
    for (const other of ['Accounting', 'Operations', 'Sales Pursuits', 'Leads']) expect(menu().queryAllByText(other), other).toHaveLength(0)
    expect(screen.queryByLabelText('View as')).toBeNull()
    expect(screen.getByRole('region', { name: 'Demo notice' })).toHaveTextContent('Signed in as Admin, with the Admin role')
    expect(useAuthStore.getState().me?.user.name).toBe('Admin')
  })

  it('gives the demo account every screen, and the choice to look through another role', async () => {
    await opened()
    await signIn('demo', PASSWORDS.demo)
    await screen.findByRole('navigation', { name: 'Main menu' })
    for (const item of ['Accounting', 'Operations', 'Admin', 'Territories']) expect(menu().getAllByText(item).length, item).toBeGreaterThan(0)
    const select = screen.getByLabelText('View as')
    expect(select).toHaveValue('all')
    await userEvent.selectOptions(select, 'sales_rep')
    await waitFor(() => expect(menu().queryAllByText('Admin')).toHaveLength(0))
    expect(useAuthStore.getState().me?.user.name).toBe('Demo')
  })

  it('takes the name or the email in any case, with spaces around it', async () => {
    await opened()
    await signIn('  Demo@Demo.Example ', PASSWORDS.demo)
    await screen.findByRole('navigation', { name: 'Main menu' })
    expect(useAuthStore.getState().me?.user.email).toBe('demo@demo.example')
  })

  it('returns to the sign-in screen on sign out, and the next account gets its own view, not the last one', async () => {
    await opened()
    await signIn('demo', PASSWORDS.demo)
    await screen.findByRole('navigation', { name: 'Main menu' })
    await userEvent.selectOptions(screen.getByLabelText('View as'), 'hr')
    await userEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!)
    await screen.findByLabelText('Work email')
    expect(session.account).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Main menu' })).toBeNull()
    await signIn('admin', PASSWORDS.admin)
    await screen.findByRole('navigation', { name: 'Main menu' })
    expect(screen.queryByLabelText('View as')).toBeNull()
    expect(session.persona).toBe('admin')
    await userEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!)
    await screen.findByLabelText('Work email')
    await signIn('demo', PASSWORDS.demo)
    await screen.findByRole('navigation', { name: 'Main menu' })
    expect(screen.getByLabelText('View as')).toHaveValue('all')
  })

  it('stays read only once signed in', async () => {
    await opened()
    await signIn('demo', PASSWORDS.demo)
    await screen.findByRole('navigation', { name: 'Main menu' })
    const res = await fetch('/api/accounts', { method: 'POST', body: '{}' })
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error: string }).error).toBe(READ_ONLY_MESSAGE)
  })

  it('does not let an API call read data before signing in', async () => {
    const res = await fetch('/api/accounts')
    expect(res.status).toBe(401)
  })

  it('answers a malformed sign-in request with 400, not a crash', async () => {
    const res = await fetch('/api/auth/login', { method: 'POST', body: 'not json' })
    expect(res.status).toBe(400)
    expect(session.signedIn).toBe(false)
  })
})

describe('the demo accounts', () => {
  it('are exactly admin and demo, and hold only salted hashes', () => {
    expect(DEMO_ACCOUNTS.map((a) => a.id)).toEqual(['admin', 'demo'])
    for (const a of DEMO_ACCOUNTS) {
      expect(a.salt).toMatch(/^[0-9a-f]{32}$/)
      expect(a.hash).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(new Set(DEMO_ACCOUNTS.map((a) => a.salt)).size).toBe(2)
    expect(new Set(DEMO_ACCOUNTS.map((a) => a.hash)).size).toBe(2)
  })

  it('make the same hash in the browser as the documented Node command does', async () => {
    // Made once with: node -e "console.log(require('crypto').pbkdf2Sync(PASSWORD, Buffer.from(SALT, 'hex'), 120000, 32, 'sha256').toString('hex'))"
    expect(await hashPassword('a test password', '00112233445566778899aabbccddeeff')).toBe('e104549bba08415809405931c8e22ee3ec6f97986ba64242247d7cdb4b3e18ee')
  })
})
