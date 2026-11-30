import { overviewApi } from '@/features/territory/live'
import { TERRITORIES } from '@/features/territory/model'
import { cn } from '@/lib/cn'
import { routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'

/**
 * The sidebar's list of territories under Territories: only the ones this person may open, as the
 * server says. A failed or empty answer shows no list rather than guessing at one. The territory
 * whose dashboard is open stays highlighted.
 */
export function TerritorySubnav({ route }: { route: Route }) {
  const access = useLoad(() => overviewApi.access(), 'territory-access')
  if (access.state !== 'ready') return null
  const allowed = new Set(access.data.territories.map((t) => t.id))
  const items = TERRITORIES.filter((t) => allowed.has(t.id))
  if (!items.length) return null
  return (
    <ul aria-label="Territories" className="m-0 mt-0.5 mb-1 flex list-none flex-col gap-0.5 p-0 pl-4">
      {items.map((t) => {
        const active = route.page === 'territory' && route.tab === t.slug
        return (
          <li key={t.id}>
            <a
              href={routeHref({ page: 'territory', tab: t.slug })}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex h-7 items-center rounded-md px-2.5 text-[12.5px] transition-[background-color,color] duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2',
                active ? 'bg-side-hover font-medium text-ink' : 'text-muted hover:bg-side-hover hover:text-ink',
              )}
            >
              {t.id} · {t.name}
            </a>
          </li>
        )
      })}
    </ul>
  )
}
