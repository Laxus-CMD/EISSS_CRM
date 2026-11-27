import { Button } from '@/components/ui/Button'
import { DOCUMENT_PAGE_SIZE } from './documentsApi'

export function DocumentPagination({ offset, count, total, onChange }: { offset: number; count: number; total: number; onChange: (offset: number) => void }) {
  if (offset === 0 && count >= total) return null
  return (
    <nav aria-label="Document pages" className="my-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
      <span>{count ? `Showing ${offset + 1}–${offset + count} of ${total} documents` : 'No documents on this page'}</span>
      <div className="flex gap-2">
        <Button size="sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - DOCUMENT_PAGE_SIZE))}>Previous</Button>
        <Button size="sm" disabled={offset + DOCUMENT_PAGE_SIZE >= total} onClick={() => onChange(offset + DOCUMENT_PAGE_SIZE)}>Next</Button>
      </div>
    </nav>
  )
}
