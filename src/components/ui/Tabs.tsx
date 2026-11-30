// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { cn } from '@/lib/cn'

interface Option<T extends string> {
  value: T
  label: string
  count?: number
}

/**
 * A segmented tab strip. For a short switch between two or three views of the same data, like
 * Board / Table. Sections of a module are pages with their own address: use SectionNav.
 */
export function SegmentedTabs<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: T
  onChange: (value: T) => void
  options: Option<T>[]
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-fill-strong p-0.5"
    >
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'flex min-h-9 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-3.5 py-1.5 text-[14px] font-medium transition-[background-color,color,box-shadow] duration-[var(--dur-hover)]',
              active ? 'bg-thumb text-ink shadow-thumb' : 'text-muted hover:text-ink',
            )}
          >
            {o.label}
            {o.count !== undefined ? (
              <span className={cn('text-[11px]', active ? 'text-muted' : 'text-faint')}>{o.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/** Filter chip that toggles on and off. */
export function FilterChip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3.5 text-[14px] font-medium transition-colors duration-[var(--dur-hover)]',
        pressed
          ? 'border-transparent bg-ink text-canvas'
          : 'border-line text-muted hover:bg-fill hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

export interface SectionLink {
  key: string
  label: string
  href: string
  current: boolean
}

/**
 * The sections of a module as links. Each has its own address, so it can be bookmarked, opened in a
 * new tab and reached with Back. The current one is marked with aria-current, not as a selected tab.
 * A long list scrolls sideways instead of wrapping into rows.
 */
export function SectionNav({ label, items }: { label: string; items: SectionLink[] }) {
  return (
    <nav aria-label={label} className="rule -mx-1 flex gap-1 overflow-x-auto border-b px-1">
      {items.map((i) => (
        <a
          key={i.key}
          href={i.href}
          aria-current={i.current ? 'page' : undefined}
          className={cn(
            '-mb-px whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[14px] font-medium transition-colors duration-[var(--dur-hover)]',
            i.current ? 'border-accent text-ink' : 'border-transparent text-muted hover:border-line-strong hover:text-ink',
          )}
        >
          {i.label}
        </a>
      ))}
    </nav>
  )
}
