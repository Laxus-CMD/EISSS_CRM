import { AlertTriangle, Hammer, Inbox, RotateCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'

/**
 * The three ways a section can have nothing to show. They must never look alike:
 * "empty" is a real answer, "error" means we do not know, "not built" means a later phase.
 */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-[10px] border border-dashed border-line-strong px-4 py-3.5 text-[13px]" data-state="empty">
      <Inbox className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" />
      <div>
        <p className="font-medium">{title}</p>
        {children ? <p className="mt-0.5 text-[13px] text-muted">{children}</p> : null}
      </div>
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-start gap-3 rounded-[10px] border border-bad/35 bg-bad-soft px-4 py-3.5 text-[13px]" data-state="error">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden="true" />
      <div className="min-w-48 flex-1">
        <p className="font-medium text-bad">Could not load</p>
        <p className="mt-0.5 text-[13px] text-muted">{message} No numbers are shown, so nothing here is a guess.</p>
      </div>
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          <RotateCw className="size-3.5" aria-hidden="true" />
          Try again
        </Button>
      ) : null}
    </div>
  )
}

export function NotBuiltState({ title, phase, children }: { title: string; phase: number; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg bg-fill px-3.5 py-3 text-[13px]" data-state="not-built">
      <Hammer className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" />
      <div>
        <p className="font-medium">
          {title} <span className="font-normal text-muted">· Not built yet (Phase {phase})</span>
        </p>
        {children ? <p className="mt-0.5 text-[13px] text-muted">{children}</p> : null}
      </div>
    </div>
  )
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="py-2">
      <p className="text-[13px] text-muted" role="status">
        {label}…
      </p>
      {/* A quiet placeholder, still while reduced motion is on. */}
      <div aria-hidden="true" className="mt-3 flex flex-col gap-2">
        <span className="block h-3 w-2/3 rounded bg-chart-track motion-safe:animate-pulse" />
        <span className="block h-3 w-1/2 rounded bg-chart-track motion-safe:animate-pulse" />
      </div>
    </div>
  )
}
