// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { Building2 } from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'
import { ThemesButton, ThemeSegmented, ThemeToggleButton } from '@/app/ThemeToggle'
import { SaveStatusLine } from '@/app/SaveStatusLine'
import { cn } from '@/lib/cn'
import { routeHref, type Page } from '@/lib/route'

export interface MenuItem {
  page: Page
  label: string
  short: string
  icon: ComponentType<{ className?: string }>
}

/**
 * Desktop: a full-height translucent sidebar.
 * Below lg: a header with search, and the menu becomes a bottom tab bar.
 * One tree on purpose, so search and links exist once in the page.
 */
export function Sidebar({
  page,
  menu,
  search,
  account,
}: {
  page: Page
  menu: MenuItem[]
  search?: ReactNode
  /** The signed-in person and their sign-out control. */
  account?: ReactNode
}) {
  return (
    <aside
      aria-label="Sidebar"
      // The blur lives on ::before so the aside never becomes the containing block for the fixed tab bar.
      className="relative z-30 flex min-w-0 flex-col gap-4 px-4 pt-[max(16px,env(safe-area-inset-top))] pb-1 before:absolute before:inset-0 before:-z-10 before:content-[''] lg:sticky lg:top-0 lg:h-svh lg:gap-6 lg:border-r lg:border-line lg:px-3 lg:pt-5 lg:pb-3 lg:before:bg-sidebar lg:before:backdrop-blur-2xl"
    >
      <div className="flex items-center gap-2.5 lg:px-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-accent-fill text-on-accent shadow-thumb">
          <Building2 className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="flex-1 text-[15px] font-semibold tracking-[-0.01em]">EISSS CRM</span>
        <ThemesButton />
        <ThemeToggleButton className="lg:hidden" />
      </div>

      {search}

      <nav
        aria-label="Main menu"
        className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:border-t max-lg:border-line max-lg:bg-sidebar max-lg:pb-[env(safe-area-inset-bottom)] max-lg:backdrop-blur-2xl max-lg:backdrop-saturate-150"
      >
        <ul className="m-0 flex list-none p-0 lg:flex-col lg:gap-px">
          {menu.map(({ page: p, label, short, icon: Icon }) => {
            const active = page === p
            return (
              <li key={p} className="max-lg:flex-1">
                <a
                  href={routeHref({ page: p })}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center transition-colors duration-150',
                    // Tab bar
                    'max-lg:h-[58px] max-lg:flex-col max-lg:justify-center max-lg:gap-1 max-lg:text-[10px] max-lg:font-medium',
                    active ? 'max-lg:text-accent' : 'max-lg:text-faint',
                    // Sidebar list
                    'lg:h-8 lg:gap-2.5 lg:rounded-lg lg:px-2 lg:text-[13.5px]',
                    active ? 'lg:bg-fill-strong lg:font-medium lg:text-ink' : 'lg:text-ink/80 lg:hover:bg-fill',
                  )}
                >
                  <Icon className="size-[22px] shrink-0 lg:size-[17px] lg:text-accent" />
                  <span className="lg:hidden">{short}</span>
                  <span className="truncate max-lg:hidden">{label}</span>
                </a>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="flex-1 max-lg:hidden" />

      <div className="flex flex-col gap-2.5 border-t border-line px-1 pt-3 max-lg:hidden">
        <ThemeSegmented />
        <div className="flex flex-col gap-1.5 text-xs text-muted">
          {account}
          <span className="min-w-0 pl-0.5">
            <SaveStatusLine />
          </span>
        </div>
      </div>
      {/* Phones and tablets: the save status and account stay visible above the content. */}
      <div className="flex items-center justify-between gap-2 text-xs text-muted lg:hidden">
        <SaveStatusLine />
        {account}
      </div>
    </aside>
  )
}
