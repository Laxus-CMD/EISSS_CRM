// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { IconButton } from '@/components/ui/Button'
import { closeOnPress, useModalFocus } from '@/components/ui/useModalFocus'

interface DialogProps {
  title: string
  onClose: () => void
  children: ReactNode
  /** "drawer" slides in from the right. */
  variant?: 'modal' | 'drawer'
  wide?: boolean
}

/** Modal or side drawer. Traps focus, closes on Escape or a click outside, and returns focus on close. */
export function Dialog({ title, onClose, children, variant = 'modal', wide = false }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const onKeyDown = useModalFocus(panel, onClose)

  const drawer = variant === 'drawer'
  return (
    <div
      className={cn('fixed inset-0 z-50 flex', drawer ? 'justify-end' : 'items-center justify-center p-4')}
      onKeyDown={onKeyDown}
    >
      <div
        className="absolute inset-0 animate-[fade-in_var(--dur-menu)_var(--ease-out)] bg-black/30 dark:bg-black/60"
        onMouseDown={closeOnPress(onClose)}
        aria-hidden="true"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'relative max-h-full overflow-y-auto border border-line bg-raised p-6 shadow-pop outline-none dark:border-line-strong',
          drawer
            ? 'h-full w-full max-w-[420px] animate-[slide-in_var(--dur-panel)_var(--ease-out)] rounded-l-2xl max-sm:rounded-none'
            : 'w-full animate-[pop-in_var(--dur-panel)_var(--ease-out)] rounded-[14px]',
          !drawer && (wide ? 'max-w-[640px]' : 'max-w-[480px]'),
        )}
      >
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-[16px] font-medium tracking-[-0.015em]">
            {title}
          </h2>
          <IconButton label="Close" onClick={onClose} className="bg-interactive">
            <X className="size-[18px]" aria-hidden="true" />
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  )
}
