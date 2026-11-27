// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { Search } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { SampleBadge } from '@/components/ui/Chip'
import { get, qs } from '@/lib/api'
import { cn } from '@/lib/cn'
import { navigate } from '@/lib/route'

export const SEARCH_INPUT_ID = 'global-search'

interface Hit {
  kind: 'account' | 'contact' | 'lead' | 'deal' | 'employee' | 'user'
  id: string
  title: string
  subtitle: string
  accountId?: string
  isSample?: boolean
}

const KIND_LABEL = { account: 'Account', contact: 'Contact', lead: 'Lead', deal: 'Deal', employee: 'Employee', user: 'User' } as const

type State = { q: string; status: 'idle' | 'loading' | 'ready' | 'error'; hits: Hit[]; error?: string }

/**
 * Searches everything the person may see. The server applies the same row rules as the lists, so
 * nothing outside their scope can appear here. Press / anywhere to jump here.
 */
export function SearchBox() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [result, setResult] = useState<State>({ q: '', status: 'idle', hits: [] })
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()
  const q = query.trim()

  // Debounced, and an answer for an older query is dropped.
  useEffect(() => {
    if (q.length < 2) return
    let live = true
    const timer = setTimeout(() => {
      setResult({ q, status: 'loading', hits: [] })
      get<{ hits: Hit[] }>(`/search${qs({ q })}`).then(
        (r) => live && setResult({ q, status: 'ready', hits: r.hits }),
        (err: unknown) => live && setResult({ q, status: 'error', hits: [], error: err instanceof Error ? err.message : 'Search failed.' }),
      )
    }, 200)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  // Press "/" anywhere outside a text field to jump here.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el?.matches('input, textarea, select, [contenteditable]') || document.querySelector('[role="dialog"]')) return
      e.preventDefault()
      document.getElementById(SEARCH_INPUT_ID)?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const current = result.q === q ? result : { q, status: q.length < 2 ? 'idle' : 'loading', hits: [] as Hit[] }
  const hits = current.hits

  const go = (hit: Hit | undefined) => {
    if (!hit) return
    setOpen(false)
    setQuery('')
    if (hit.kind === 'account') navigate({ page: 'accounts', id: hit.id })
    else if (hit.kind === 'contact' || hit.kind === 'deal') navigate({ page: 'accounts', id: hit.accountId! })
    else if (hit.kind === 'lead') navigate({ page: 'leads', id: hit.id })
    else if (hit.kind === 'employee') navigate({ page: 'employees', id: hit.id })
    else navigate({ page: 'admin' })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault()
      setOpen(true)
      setIndex((i) => (i + 1) % hits.length)
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault()
      setIndex((i) => (i - 1 + hits.length) % hits.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      go(hits[index])
    } else if (e.key === 'Escape') {
      setQuery('')
      setOpen(false)
      e.currentTarget.blur()
    }
  }

  const showList = open && q.length > 0
  return (
    <div ref={box} className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
      <input
        id={SEARCH_INPUT_ID}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && hits[index] ? `${listId}-${index}` : undefined}
        aria-autocomplete="list"
        aria-label="Search leads, deals, accounts, contacts and people"
        autoComplete="off"
        placeholder="Search…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="h-9 w-full rounded-[10px] border border-transparent bg-fill-strong pr-10 pl-9 text-sm transition-[border-color,box-shadow,background-color] duration-150 placeholder:text-faint focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/15 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded-[5px] border border-line-strong px-1.5 font-sans text-[11px] leading-[18px] text-faint lg:block">/</kbd>
      {showList ? (
        <div
          id={listId}
          role="listbox"
          aria-label="Search results"
          className="absolute inset-x-0 top-11 z-50 max-h-[380px] min-w-[300px] animate-[pop-in_160ms_var(--ease-apple)] overflow-auto rounded-xl border border-line bg-raised p-1.5 shadow-pop dark:border-line-strong"
        >
          {current.status === 'idle' ? <p className="p-3 text-[13px] text-muted">Type at least 2 characters.</p> : null}
          {current.status === 'loading' ? <p className="p-3 text-[13px] text-muted">Searching…</p> : null}
          {current.status === 'error' ? (
            <p role="alert" className="p-3 text-[13px] text-bad">
              Search failed: {'error' in current ? current.error : ''} Results are not shown, so nothing is missing on purpose.
            </p>
          ) : null}
          {current.status === 'ready' && hits.length === 0 ? <p className="p-3 text-[13px] text-muted">No matches you can open.</p> : null}
          {hits.map((h, i) => (
            <div
              key={`${h.kind}-${h.id}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === index}
              onMouseEnter={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go(h)}
              className={cn('flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left', i === index && 'bg-fill-strong')}
            >
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[13px] font-medium">{h.title}</b>
                <span className="block truncate text-xs text-muted">{h.subtitle}</span>
              </span>
              {h.isSample ? <SampleBadge /> : null}
              <span className="text-[11px] text-faint">{KIND_LABEL[h.kind]}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
