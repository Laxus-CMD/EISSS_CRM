// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { useEffect, useState } from 'react'

export const PAGES = ['overview', 'leads', 'deals', 'accounts', 'employees', 'accounting', 'operations', 'territory', 'pursuits', 'admin'] as const
export type Page = (typeof PAGES)[number]

/** Where the app is. Kept in the URL hash, so refresh, back and links all work. */
export interface Route {
  page: Page
  /** A record on that page, like #/accounts/<id>. */
  id?: string
  /** A sub-view, like #/admin/audit. */
  tab?: string
  /** Filters and view settings after a question mark, like #/pursuits?terr=TL1. Kept as written, without the question mark. */
  query?: string
}

const ID = /^[0-9a-f-]{36}$/

export function parseRoute(hash: string): Route {
  const [path = '', ...after] = hash.split('?')
  const query = after.join("?").slice(0, 2000)
  const parts = path.replace(/^#\/?/, '').split('/').filter(Boolean)
  const page = (PAGES as readonly string[]).includes(parts[0] ?? '') ? (parts[0] as Page) : 'overview'
  const rest = parts.slice(1)
  const id = rest.find((p) => ID.test(p))
  const tab = rest.find((p) => /^[a-z-]{1,30}$/.test(p))
  return { page, ...(id ? { id } : {}), ...(tab ? { tab } : {}), ...(query ? { query } : {}) }
}

export function routeHref({ page, id, tab, query }: Route): string {
  return `#/${[page, id, tab].filter(Boolean).join('/')}${query ? `?${query}` : ''}`
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

/**
 * Goes to a route. By default it adds a history entry, so Back returns to where you were. With
 * `replace` it rewrites the current entry instead, which is right for changes to filters and
 * views: Back then leaves the page rather than stepping through every filter that was tried.
 */
export function navigate(route: Route, opts: { replace?: boolean } = {}): void {
  const href = routeHref(route)
  if (window.location.hash === href) return
  if (opts.replace) {
    window.location.replace(href)
    // replace() changes the address, and browsers raise hashchange for it; this keeps tests and old engines in step.
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else window.location.hash = href
}
