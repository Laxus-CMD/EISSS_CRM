// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashToken } from '../sessions.ts'
import { client, ORIGIN, PASSWORD, person, startHarness, type Harness } from '../test/harness.ts'

let h: Harness
beforeAll(async () => {
  h = await startHarness()
})
afterAll(() => h.close())

describe('signing in', () => {
  it('starts a session in an HttpOnly cookie and stores only its hash', async () => {
    const p = await person(h, ['sales_rep'], { signIn: false })
    const res = await p.as.post('/auth/login', { email: p.email.toUpperCase(), password: PASSWORD })
    expect(res.status).toBe(200)
    expect(res.json.roles).toEqual(['sales_rep'])
    expect(res.json.caps.accountsRead).toBe('own')
    const cookie = res.setCookie!
    expect(cookie).toMatch(/^sid=/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    expect(cookie).toMatch(/Path=\//)
    const token = p.as.cookie.split('=')[1]!
    const { rows } = await h.db.query<{ id: string }>('SELECT id FROM sessions WHERE user_id = $1', [p.userId])
    expect(rows.map((r) => r.id)).toEqual([hashToken(token)])
    expect(JSON.stringify(rows)).not.toContain(token)
  })

  it('gives the same answer for an unknown email, a wrong password and a disabled user', async () => {
    const p = await person(h, ['employee'], { signIn: false })
    await h.db.query('UPDATE users SET is_active = false, disabled_at = now() WHERE id = $1', [p.userId])
    const c = client(h)
    const answers = await Promise.all([
      c.post('/auth/login', { email: 'nobody@harness.test', password: PASSWORD }),
      c.post('/auth/login', { email: p.email, password: 'Wrong-password-123' }),
      c.post('/auth/login', { email: p.email, password: PASSWORD }),
    ])
    for (const a of answers) expect([a.status, a.json.error]).toEqual([401, 'Incorrect email or password.'])
  })

  it('rejects unknown fields and bad input', async () => {
    const c = client(h)
    expect((await c.post('/auth/login', { email: 'a@b.test', password: 'x', role: 'admin' })).status).toBe(400)
    expect((await c.post('/auth/login', { email: 'not-an-email', password: 'x' })).json.fields.email).toBeTruthy()
  })

  it('logs sign-ins and failures without passwords or the typed email', async () => {
    const p = await person(h, ['employee'])
    await client(h).post('/auth/login', { email: p.email, password: 'Wrong-password-123' })
    const { rows } = await h.db.query<{ action: string; changes: unknown }>(
      "SELECT action, changes FROM audit_log WHERE target_id = $1 AND action LIKE 'auth.%' ORDER BY id",
      [p.userId],
    )
    expect(rows.map((r) => r.action)).toEqual(['auth.signed_in', 'auth.sign_in_failed'])
    const all = JSON.stringify(rows)
    expect(all).not.toContain(PASSWORD)
    expect(all).not.toContain('Wrong-password-123')
    expect(all).not.toContain(p.email)
  })
})

describe('signed-in requests', () => {
  it('need a session', async () => {
    expect((await client(h).get('/auth/me')).status).toBe(401)
    expect((await client(h).get('/admin/users')).status).toBe(401)
  })

  it('end at sign-out, and the old token stops working', async () => {
    const p = await person(h, ['employee'])
    const stolen = p.as.cookie
    expect((await p.as.post('/auth/logout')).status).toBe(204)
    const other = client(h)
    other.cookie = stolen
    expect((await other.get('/auth/me')).status).toBe(401)
  })

  it('end everywhere with sign out on all devices', async () => {
    const p = await person(h, ['employee'])
    const second = client(h)
    await second.post('/auth/login', { email: p.email, password: PASSWORD })
    expect((await p.as.post('/auth/logout-all')).status).toBe(204)
    expect((await second.get('/auth/me')).status).toBe(401)
  })

  it('end when idle for too long, and after the absolute limit', async () => {
    const p = await person(h, ['employee'])
    const token = p.as.cookie.split('=')[1]!
    await h.db.query("UPDATE sessions SET last_seen_at = now() - interval '9 hours' WHERE id = $1", [hashToken(token)])
    expect((await p.as.get('/auth/me')).status).toBe(401)

    const q = await person(h, ['employee'])
    await h.db.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [q.userId])
    expect((await q.as.get('/auth/me')).status).toBe(401)
  })

  it('stop at once when the user is disabled, even with a live session', async () => {
    const p = await person(h, ['sales_rep'])
    await h.db.query('UPDATE users SET is_active = false, disabled_at = now() WHERE id = $1', [p.userId])
    expect((await p.as.get('/auth/me')).status).toBe(401)
  })

  it('use the current roles on every request, not the ones from sign-in', async () => {
    const p = await person(h, ['sales_rep'])
    expect((await p.as.get('/auth/me')).json.caps.accountsRead).toBe('own')
    await h.db.query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'leadership'", [p.userId])
    expect((await p.as.get('/auth/me')).json.caps.accountsRead).toBe('all')
    await h.db.query('DELETE FROM user_roles WHERE user_id = $1', [p.userId])
    const me = await p.as.get('/auth/me')
    expect(me.json.roles).toEqual([])
    expect(me.json.caps.accountsRead).toBe('none')
  })
})

describe('cross-site protection', () => {
  it('refuses state changes from another origin, cross-site fetches and non-JSON bodies', async () => {
    const p = await person(h, ['employee'])
    expect((await p.as.call('POST', '/auth/logout-all', {}, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await p.as.call('POST', '/auth/logout-all', {}, { origin: '', 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await p.as.call('POST', '/auth/logout-all', 'a=1', { 'content-type': 'application/x-www-form-urlencoded' })).status).toBe(415)
    // Still signed in: none of those did anything.
    expect((await p.as.get('/auth/me')).status).toBe(200)
  })

  it('sends strict headers and never caches', async () => {
    const res = await client(h).call('GET', '/health', undefined, { origin: ORIGIN })
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(res.headers.get('x-powered-by')).toBeNull()
  })
})

describe('changing your password', () => {
  it('needs the current one and signs out other devices', async () => {
    const p = await person(h, ['employee'])
    const other = client(h)
    await other.post('/auth/login', { email: p.email, password: PASSWORD })
    expect((await p.as.post('/auth/password', { currentPassword: 'nope', newPassword: 'A-new-password-42' })).status).toBe(400)
    expect((await p.as.post('/auth/password', { currentPassword: PASSWORD, newPassword: 'A-new-password-42' })).status).toBe(204)
    expect((await p.as.get('/auth/me')).status).toBe(200)
    expect((await other.get('/auth/me')).status).toBe(401)
  })
})
