import { capabilities, type Role } from '@shared/access'
import { vi } from 'vitest'

type Handler = (body: unknown, url: URL) => { status?: number; json?: unknown }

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
    const out = key ? routes[key]!(body, url) : { status: 404, json: { error: 'Not found.' } }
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
