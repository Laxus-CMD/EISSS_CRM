/**
 * Demo mode. Answers /api from the browser, so a static host is enough. Loaded only when the
 * build sets VITE_DEMO (see src/main.tsx), so the normal build never contains any of it.
 */
import { createHandler, type Answer } from './handler'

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
    const { status, json } = installed!(method, url)
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })
  }
}
