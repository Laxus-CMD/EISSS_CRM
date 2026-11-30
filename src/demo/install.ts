/**
 * Demo mode. Answers /api from the browser, so a static host is enough. Loaded only when the
 * build sets VITE_DEMO (see src/main.tsx), so the normal build never contains any of it.
 */
import { authenticate } from './accounts'
import { createHandler, session, type Answer } from './handler'

let installed: ((method: string, url: URL) => Answer) | null = null

/** Replaces fetch for /api paths. Anything else goes to the real fetch. */
export function installDemo(): void {
  if (installed) return
  installed = createHandler()
  const real = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href, window.location.href)
    if (!url.pathname.startsWith('/api/')) return real(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (method === 'POST' && url.pathname === '/api/auth/login') return signIn(init?.body)
    const { status, json } = installed!(method, url)
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })
  }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/**
 * Signing in needs a real account. A wrong password and an unknown name get the same answer, as on
 * the real server. Success picks who the viewer is, then the handler answers as it always has.
 */
async function signIn(body: BodyInit | null | undefined): Promise<Response> {
  let email = ''
  let password = ''
  try {
    const parsed = JSON.parse(String(body ?? '{}')) as { email?: unknown; password?: unknown }
    email = typeof parsed.email === 'string' ? parsed.email : ''
    password = typeof parsed.password === 'string' ? parsed.password : ''
  } catch {
    return json(400, { error: 'Send an email and a password.' })
  }
  let account
  try {
    account = await authenticate(email, password)
  } catch (err) {
    return json(500, { error: err instanceof Error ? err.message : 'Sign-in failed.' })
  }
  if (!account) {
    session.signedIn = false
    session.account = null
    return json(401, { error: 'Incorrect email or password.' })
  }
  session.account = account
  session.persona = account.persona
  const { status, json: answer } = installed!('POST', new URL('/api/auth/login', window.location.href))
  return json(status, answer)
}
