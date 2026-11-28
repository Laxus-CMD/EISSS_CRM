// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { Boxes } from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'
import { SaveStatusLine } from '@/app/SaveStatusLine'
import { ThemesButton, ThemeSegmented, ThemeToggleButton } from '@/app/ThemeToggle'
import { cn } from '@/lib/cn'
import { routeHref, type Page } from '@/lib/route'

export interface MenuItem {
  page: Page
  label: string
  short: string
  icon: ComponentType<{ className?: string }>
  /** Workspace holds the daily work; System holds administration. */
  group: 'workspace' | 'system'
}

const GROUPS: { id: MenuItem['group']; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'system', label: 'System' },
]

/**
 * Desktop: a compact sidebar one step darker than the canvas, following the theme (.side).
 * Below lg: a header with search, and the menu becomes a bottom tab bar.
 * One tree on purpose, so search and links exist once in the page.
 */
export function Sidebar({ page, menu, search, account }: { page: Page; menu: MenuItem[]; search?: ReactNode; account?: ReactNode }) {
  return (
    <aside
      aria-label="Sidebar"
      className="side relative z-30 flex min-w-0 flex-col gap-3 px-3 pt-[max(12px,env(safe-area-inset-top))] pb-2 lg:sticky lg:top-0 lg:h-svh lg:gap-5 lg:border-r lg:border-line lg:pt-4 lg:pb-3"
    >
      <div className="flex items-center gap-2.5 px-1.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-ink text-canvas">
          <Boxes className="size-4" aria-hidden="true" />
        </span>
        <span className="flex-1 text-[14px] font-semibold tracking-[-0.01em]">EISSS CRM</span>
        <ThemesButton />
        <ThemeToggleButton className="lg:hidden" />
      </div>

      {search}

      <nav aria-label="Main menu" className="side max-lg:fixed max-lg:flex max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:border-t max-lg:border-line max-lg:pb-[env(safe-area-inset-bottom)]">
        {GROUPS.map((g) => {
          const items = menu.filter((m) => m.group === g.id)
          if (!items.length) return null
          return (
            <div key={g.id} className="lg:mb-4 max-lg:contents">
              <h2 className="mb-1 px-2.5 text-[11px] font-medium tracking-[0.02em] text-faint max-lg:sr-only">{g.label}</h2>
              <ul className="m-0 flex list-none p-0 max-lg:contents lg:flex-col lg:gap-0.5">
                {items.map(({ page: p, label, short, icon: Icon }) => {
                  const active = page === p
                  return (
                    <li key={p} className="max-lg:min-w-0 max-lg:flex-1">
                      <a
                        href={routeHref({ page: p })}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex items-center rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2',
                          // Tab bar
                          'max-lg:h-[56px] max-lg:px-0.5 max-lg:flex-col max-lg:justify-center max-lg:gap-1 max-lg:rounded-none max-lg:text-[10px] max-lg:font-medium',
                          active ? 'max-lg:text-ink' : 'max-lg:text-faint',
                          // Sidebar list
                          'lg:h-8 lg:gap-2.5 lg:px-2.5 lg:text-[13px]',
                          active ? 'lg:bg-side-active lg:font-medium lg:text-ink' : 'lg:text-muted lg:hover:bg-side-hover lg:hover:text-ink',
                        )}
                      >
                        <Icon className="size-5 shrink-0 lg:size-4" />
                        <span className="max-w-full truncate max-lg:text-[9.5px] lg:hidden">{short}</span>
                        <span className="truncate max-lg:hidden">{label}</span>
                      </a>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </nav>

      <div className="flex-1 max-lg:hidden" />

      <div className="flex flex-col gap-2.5 border-t border-line px-1 pt-3 max-lg:hidden">
        <ThemeSegmented />
        <div className="flex flex-col gap-1 text-xs text-muted">
          {account}
          <span className="min-w-0 pl-0.5">
            <SaveStatusLine />
          </span>
        </div>
      </div>
      {/* Phones and tablets: the save status and account stay visible in the header. */}
      <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted lg:hidden">
        <SaveStatusLine />
        {account}
      </div>
    </aside>
  )
}
