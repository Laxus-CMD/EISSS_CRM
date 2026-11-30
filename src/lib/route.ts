// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { useEffect, useState } from 'react'

export const PAGES = ['overview', 'leads', 'deals', 'accounts', 'employees', 'accounting', 'operations', 'territory', 'admin'] as const
export type Page = (typeof PAGES)[number]

/** Where the app is. Kept in the URL hash, so refresh, back and links all work. */
export interface Route {
  page: Page
  /** A record on that page, like #/accounts/<id>. */
  id?: string
  /** A sub-view, like #/admin/audit. */
  tab?: string
}

const ID = /^[0-9a-f-]{36}$/

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  const page = (PAGES as readonly string[]).includes(parts[0] ?? '') ? (parts[0] as Page) : 'overview'
  const rest = parts.slice(1)
  const id = rest.find((p) => ID.test(p))
  const tab = rest.find((p) => /^[a-z-]{1,30}$/.test(p))
  return { page, ...(id ? { id } : {}), ...(tab ? { tab } : {}) }
}

export function routeHref({ page, id, tab }: Route): string {
  return `#/${[page, id, tab].filter(Boolean).join('/')}`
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

export function navigate(route: Route): void {
  const href = routeHref(route)
  if (window.location.hash !== href) window.location.hash = href
}
