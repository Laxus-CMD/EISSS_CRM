import { Button } from '@/components/ui/Button'
import { DEAL_PAGE_SIZE } from './api'

export function DealPagination({ offset, count, total, onChange }: { offset: number; count: number; total: number; onChange: (offset: number) => void }) {
  if (offset === 0 && count >= total) return null
  return (
    <nav aria-label="Deal pages" className="my-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
      <span>{count ? `Showing ${offset + 1}–${offset + count} of ${total} deals` : 'No deals on this page'}</span>
      <div className="flex gap-2">
        <Button size="sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - DEAL_PAGE_SIZE))}>Previous</Button>
        <Button size="sm" disabled={offset + DEAL_PAGE_SIZE >= total} onClick={() => onChange(offset + DEAL_PAGE_SIZE)}>Next</Button>
      </div>
    </nav>
  )
}
