// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** A panel: one step lighter than the canvas, a 1px border, 12px radius and almost no shadow. */
export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={cn('rounded-xl border border-line bg-surface p-4 sm:p-5', className)} {...props} />
}

export function CardHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 className="text-[13.5px] font-semibold tracking-[-0.005em]">{title}</h2>
      <div className="flex items-center gap-2">
        {meta ? <span className="text-xs text-muted tabular-nums">{meta}</span> : null}
        {actions}
      </div>
    </div>
  )
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="py-1.5 text-muted">{children}</p>
}
