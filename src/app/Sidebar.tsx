// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { Boxes, ChevronRight, Search } from 'lucide-react'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { SaveStatusLine } from '@/app/SaveStatusLine'
import { GROUPS, SIDEBAR_ID } from '@/app/shell'
import { SEARCH_INPUT_ID } from '@/app/SearchBox'
import { ThemesButton, ThemeSegmented, ThemeToggleButton } from '@/app/ThemeToggle'
import { cn } from '@/lib/cn'
import { routeHref, type Page } from '@/lib/route'
import { useSidebarStore } from '@/store/useSidebarStore'

export interface MenuItem {
  page: Page
  label: string
  short: string
  icon: ComponentType<{ className?: string }>
  /** Workspace holds the daily work; System holds administration. */
  group: 'workspace' | 'system'
  /** A list shown under the item on the desktop sidebar, such as the territories under Territories. */
  sub?: ReactNode
}


/**
 * Desktop: a permanent sidebar on the shell tone, which collapses to an icon rail.
 * Below lg: a header with search, and the menu becomes a bottom tab bar.
 * One tree on purpose, so search and links exist once in the page.
 */
export function Sidebar({ page, menu, search, account }: { page: Page; menu: MenuItem[]; search?: ReactNode; account?: ReactNode }) {
  const collapsed = useSidebarStore((s) => s.collapsed)
  const setCollapsed = useSidebarStore((s) => s.setCollapsed)
  // Which lists under an item the person has opened or closed. Until they choose, the one for the current page is open.
  const [openSub, setOpenSub] = useState<Record<string, boolean>>({})

  // The "/" shortcut opens a collapsed sidebar so the search box it focuses is visible.
  useEffect(() => {
    if (!collapsed) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      // Below lg the search box is already showing, and the saved choice is a desktop one.
      if (window.matchMedia && !window.matchMedia('(min-width: 1024px)').matches) return
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || t?.closest('input, textarea, select, [contenteditable="true"]')) return
      setCollapsed(false)
      requestAnimationFrame(() => document.getElementById(SEARCH_INPUT_ID)?.focus())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [collapsed, setCollapsed])

  return (
    <aside
      id={SIDEBAR_ID}
      aria-label="Sidebar"
      data-collapsed={collapsed}
      className="side group/side relative z-30 flex min-w-0 flex-col gap-3 px-3 pt-[max(12px,env(safe-area-inset-top))] pb-2 lg:sticky lg:top-0 lg:h-svh lg:gap-5 lg:border-r lg:border-line lg:pt-4 lg:pb-3 lg:data-[collapsed=true]:px-2.5"
    >
      <div className="flex items-center gap-2.5 px-1.5 lg:group-data-[collapsed=true]/side:justify-center lg:group-data-[collapsed=true]/side:px-0">
        <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-line-strong bg-interactive text-ink">
          <Boxes className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </span>
        <span className="flex-1 text-[14px] font-medium tracking-[-0.01em] lg:group-data-[collapsed=true]/side:sr-only">LAXUS CRM</span>
        <ThemesButton className="lg:group-data-[collapsed=true]/side:hidden" />
        <ThemeToggleButton className="lg:hidden" />
      </div>

      <div className="lg:group-data-[collapsed=true]/side:hidden">{search}</div>
      <button
        type="button"
        aria-label="Search"
        title="Search"
        onClick={() => setCollapsed(false)}
        className="hidden size-8 cursor-pointer place-items-center self-center rounded-lg text-muted transition-colors duration-150 hover:bg-side-hover hover:text-ink lg:group-data-[collapsed=true]/side:grid"
      >
        <Search className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </button>

      <nav aria-label="Main menu" className="side max-lg:fixed max-lg:flex max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:border-t max-lg:border-line max-lg:pb-[env(safe-area-inset-bottom)]">
        {GROUPS.map((g) => {
          const items = menu.filter((m) => m.group === g.id)
          if (!items.length) return null
          return (
            <div key={g.id} className="lg:mb-4 max-lg:contents">
              <h2 className="mb-1 px-2.5 text-[12px] font-medium text-faint max-lg:sr-only lg:group-data-[collapsed=true]/side:sr-only">{g.label}</h2>
              <ul className="m-0 flex list-none p-0 max-lg:contents lg:flex-col lg:gap-0.5">
                {items.map(({ page: p, label, short, icon: Icon, sub }) => {
                  const active = page === p
                  const subOpen = openSub[p] ?? active
                  return (
                    <li key={p} className="relative max-lg:min-w-0 max-lg:flex-1">
                      <a
                        href={routeHref({ page: p })}
                        title={label}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex items-center rounded-lg transition-[background-color,color] duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2',
                          // Tab bar
                          'max-lg:h-[56px] max-lg:px-0.5 max-lg:flex-col max-lg:justify-center max-lg:gap-1 max-lg:rounded-none max-lg:text-[10px] max-lg:font-medium',
                          active ? 'max-lg:text-ink' : 'max-lg:text-faint',
                          // Sidebar list
                          'lg:h-8 lg:gap-2.5 lg:px-2.5 lg:text-[13px] lg:group-data-[collapsed=true]/side:justify-center lg:group-data-[collapsed=true]/side:px-0',
                          active
                            ? 'nav-active lg:font-medium lg:text-ink lg:before:absolute lg:before:top-2 lg:before:bottom-2 lg:before:-left-3 lg:before:w-[2px] lg:before:rounded-full lg:before:bg-accent lg:group-data-[collapsed=true]/side:before:-left-2.5'
                            : 'lg:text-muted lg:hover:bg-side-hover lg:hover:text-ink',
                        )}
                      >
                        <Icon className="size-5 shrink-0 lg:size-4" />
                        <span className="max-w-full truncate max-lg:text-[9px] max-lg:tracking-tight lg:hidden">{short}</span>
                        <span className="truncate max-lg:hidden lg:group-data-[collapsed=true]/side:sr-only">{label}</span>
                      </a>
                      {sub ? (
                        <>
                          <button
                            type="button"
                            aria-expanded={subOpen}
                            aria-label={`${subOpen ? 'Collapse' : 'Expand'} ${label}`}
                            onClick={() => setOpenSub((cur) => ({ ...cur, [p]: !subOpen }))}
                            className="absolute top-1 right-1 grid size-6 cursor-pointer place-items-center rounded-md text-faint hover:bg-side-hover hover:text-ink max-lg:hidden lg:group-data-[collapsed=true]/side:hidden"
                          >
                            <ChevronRight className={cn('size-3.5 transition-transform duration-150', subOpen && 'rotate-90')} aria-hidden="true" />
                          </button>
                          {subOpen ? <div className="max-lg:hidden lg:group-data-[collapsed=true]/side:hidden">{sub}</div> : null}
                        </>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </nav>

      <div className="flex-1 max-lg:hidden" />

      <div className="flex flex-col gap-2.5 border-t border-line px-1 pt-3 max-lg:hidden lg:group-data-[collapsed=true]/side:items-center lg:group-data-[collapsed=true]/side:px-0">
        <ThemeSegmented className="lg:group-data-[collapsed=true]/side:hidden" />
        <div className="hidden lg:group-data-[collapsed=true]/side:flex lg:group-data-[collapsed=true]/side:flex-col lg:group-data-[collapsed=true]/side:items-center lg:group-data-[collapsed=true]/side:gap-0.5">
          <ThemesButton />
          <ThemeToggleButton />
        </div>
        <div className="flex min-w-0 flex-col gap-1 text-xs text-muted lg:group-data-[collapsed=true]/side:items-center">
          {account}
          <span className="min-w-0 pl-0.5 lg:group-data-[collapsed=true]/side:pl-0">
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
