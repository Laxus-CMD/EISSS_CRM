import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/Button'

/**
 * Previous and Next for a list read one page at a time. It says which rows are on screen and how
 * many there are in all, and renders nothing when everything fits on one page.
 */
export function Pager({ page, pageSize, total, onPage, busy = false }: { page: number; pageSize: number; total: number; onPage: (page: number) => void; busy?: boolean }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="num text-[13px] text-muted">
        Showing {from.toLocaleString()} to {to.toLocaleString()} of {total.toLocaleString()}
      </p>
      <div className="flex items-center gap-2">
        <span className="num text-[13px] text-muted">
          Page {page} of {pages}
        </span>
        <Button onClick={() => onPage(page - 1)} disabled={busy || page <= 1}>
          <ChevronLeft className="size-4" aria-hidden="true" />
          Previous
        </Button>
        <Button onClick={() => onPage(page + 1)} disabled={busy || page >= pages}>
          Next
          <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  )
}
