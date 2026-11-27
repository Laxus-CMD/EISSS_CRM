// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import type { ReactNode } from 'react'

/** A compact page title. The work, not the heading, takes the space. */
export function PageHeader({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[20px] leading-tight font-semibold tracking-[-0.015em]">{title}</h1>
        {subtitle ? <div className="mt-0.5 text-[13px] text-muted">{subtitle}</div> : null}
        {children}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}
