import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { GROUPS, SIDEBAR_ID } from '@/app/shell'
import type { MenuItem } from '@/app/Sidebar'
import { IconButton } from '@/components/ui/Button'
import { useSidebarStore } from '@/store/useSidebarStore'

/**
 * The slim bar above the page on desktop: the sidebar toggle and a section-level breadcrumb.
 * It names where you are and never repeats the page heading, so it holds no entity names.
 */
export function AppHeader({ group, label }: { group: MenuItem['group']; label: string }) {
  const collapsed = useSidebarStore((s) => s.collapsed)
  const toggle = useSidebarStore((s) => s.toggle)
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose
  return (
    <div className="sticky top-0 z-20 -mx-8 mb-4 hidden h-12 items-center gap-3 border-b border-line bg-canvas/85 px-8 backdrop-blur-sm lg:flex">
      <IconButton label="Sidebar" aria-expanded={!collapsed} aria-controls={SIDEBAR_ID} onClick={toggle} className="size-7">
        <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </IconButton>
      <nav aria-label="Breadcrumb">
        <ol className="m-0 flex list-none items-center gap-2 p-0 text-[13px] text-faint">
          <li>EISSS</li>
          <li aria-hidden="true">/</li>
          <li>{GROUPS.find((g) => g.id === group)?.label}</li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="text-ink">
            {label}
          </li>
        </ol>
      </nav>
    </div>
  )
}
