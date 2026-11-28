import { capabilities, type Role } from '@shared/access'
import { vi } from 'vitest'

type Reply = { status?: number; json?: unknown }
/** A handler may return a promise, so a test can hold a reply back and look at the loading state. */
type Handler = (body: unknown, url: URL) => Reply | Promise<Reply>

/** A stand-in for the API in UI tests: routes by "METHOD /path". Unknown routes answer 404. */
export function fakeApi(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body: unknown }[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    const path = url.pathname.replace(/^\/api/, '')
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ')
      return m === method && new RegExp(`^${p!.replace(/:[a-z]+/g, '[^/]+')}$`).test(path)
    })
    const out = key ? await routes[key]!(body, url) : { status: 404, json: { error: 'Not found.' } }
    return new Response(out.json === undefined ? null : JSON.stringify(out.json), { status: out.status ?? 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls }
}

export function meFor(roles: Role[], hasReports = false, name = 'Test Person') {
  return {
    user: { id: '00000000-0000-4000-8000-000000000001', email: 'me@harness.test', name },
    roles,
    employeeId: null,
    hasReports,
    caps: capabilities(roles, hasReports),
  }
}

/** A document as the list returns it. Override only what a test cares about. */
export function documentFixture(over: Record<string, unknown> = {}) {
  return {
    id: 'd0000000-0000-4000-8000-000000000001', kind: 'invoice', status: 'draft', accountId: 'c1', accountName: 'Fixture customer',
    dealId: null, dealName: null, entryOn: '2026-11-10', dueOn: null, memo: 'Fixture invoice', appliesTo: null,
    creator: '00000000-0000-4000-8000-000000000001', approver: null, journalId: null, number: null,
    netMinor: '100000', taxMinor: '0', totalMinor: '100000', version: 1, voidedAt: null, voidJournalId: null, voidReason: null,
    isSample: true, settledMinor: null, ...over,
  }
}
