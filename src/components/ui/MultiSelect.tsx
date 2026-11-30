import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/cn'

export interface MultiOption {
  value: string
  label: string
}

/**
 * A filter that takes several values. A button names the filter and what is chosen; it opens a
 * list of checkboxes. Escape or a click outside closes it. Nothing chosen means "any".
 */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  anyLabel = 'Any',
  className,
}: {
  label: string
  options: MultiOption[]
  value: string[]
  onChange: (value: string[]) => void
  anyLabel?: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        // The focused checkbox is about to go away: put focus back where it started.
        button.current?.focus()
      }
    }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const summary = value.length === 0 ? anyLabel : value.length === 1 ? (options.find((o) => o.value === value[0])?.label ?? '1 selected') : `${value.length} selected`
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])

  return (
    <div ref={box} className={cn('relative', className)}>
      <button
        type="button"
        ref={button}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg border bg-surface px-2.5 text-left text-[13px] transition-colors duration-[var(--dur-hover)] hover:border-line-strong dark:bg-interactive',
          value.length ? 'border-accent/50' : 'border-line',
        )}
      >
        <span className="shrink-0 text-faint">{label}</span>
        <span className={cn('min-w-0 flex-1 truncate', value.length ? 'text-ink' : 'text-muted')}>{summary}</span>
        <ChevronDown className="size-3.5 shrink-0 text-faint" aria-hidden="true" />
      </button>
      {open ? (
        <div role="group" aria-label={label} className="absolute z-30 mt-1 max-h-72 min-w-[14rem] overflow-auto rounded-xl bg-raised p-1.5 shadow-pop ring-1 ring-line-strong">
          {options.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] hover:bg-fill/60">
              <input type="checkbox" className="accent-[var(--color-accent-fill)]" checked={value.includes(o.value)} onChange={() => toggle(o.value)} />
              <span className="min-w-0 flex-1">{o.label}</span>
            </label>
          ))}
          {value.length ? (
            <button type="button" onClick={() => onChange([])} className="mt-1 w-full cursor-pointer rounded-lg px-2 py-1.5 text-left text-xs text-accent hover:bg-fill/60">
              Clear {label.toLowerCase()}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
