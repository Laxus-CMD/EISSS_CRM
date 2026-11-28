import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Pill } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { documentsApi, STATUS_LABELS, STATUS_TONES, type DocumentStatus, type DocumentSummary } from '@/features/accounting/documentsApi'
import { ApiError, get } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { projectsApi, type Project } from './api'

type Kind = 'bill' | 'expense'
/** A bill waits for approval before it posts, an expense does not. Posted and voided documents cannot be tagged. */
const OPEN_STATUSES: Record<Kind, DocumentStatus[]> = { bill: ['awaiting_approval', 'approved'], expense: ['draft'] }
const KIND_LABEL: Record<Kind, string> = { bill: 'Bill', expense: 'Expense' }

interface EntityOption {
  id: string
  name: string
  isSample: boolean
}

/**
 * Tag an unposted bill or expense to a project. Finance picks the entity and kind, finds the document, and
 * confirms. A tag cannot be changed or removed afterwards, and it counts as cost only once the document is posted.
 */
export function TagDocumentDialog({ project, onClose, onTagged }: { project: Project; onClose: () => void; onTagged: () => void }) {
  const entities = useLoad(() => get<{ entities: EntityOption[] }>('/accounting/entities'), 'tag-entities')
  const [entityPick, setEntityPick] = useState('')
  const [kind, setKind] = useState<Kind>('bill')
  const [filter, setFilter] = useState('')
  const [chosen, setChosen] = useState<DocumentSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const entityId = entityPick || entities.data?.entities[0]?.id || ''
  const docs = useLoad(
    async () => {
      if (!entityId) return { documents: [] as DocumentSummary[] }
      const path = `/accounting/entities/${entityId}`
      const pages = await Promise.all(OPEN_STATUSES[kind].map((status) => documentsApi.list(path, { kind, status }, 100)))
      return { documents: pages.flatMap((p) => p.documents) }
    },
    `tag-docs:${entityId}:${kind}`,
  )
  const needle = filter.trim().toLowerCase()
  const rows = (docs.data?.documents ?? []).filter((d) => !needle || d.memo.toLowerCase().includes(needle) || (d.accountName ?? '').toLowerCase().includes(needle))

  const confirm = async () => {
    if (!chosen) return
    setBusy(true)
    setError('')
    try {
      await projectsApi.tag(project.id, { entityId, documentId: chosen.id })
      onTagged()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not tag the document.')
      setChosen(null)
      docs.reload()
    } finally {
      setBusy(false)
    }
  }

  if (chosen) {
    return (
      <Dialog title="Tag this document to the project?" onClose={() => setChosen(null)}>
        <div className="flex flex-col gap-4">
          <p className="text-[13px]">
            Tag {KIND_LABEL[kind].toLowerCase()} &quot;{chosen.memo}&quot; ({STATUS_LABELS[chosen.status]}) to project {project.code}? A tag cannot be changed or removed. It counts as cost only after the document is posted.
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setChosen(null)}>Back</Button>
            <Button variant="primary" disabled={busy} onClick={() => void confirm()}>
              {busy ? 'Tagging…' : 'Yes, tag it'}
            </Button>
          </div>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog title={`Tag a document to ${project.code}`} onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted">Only a bill or expense that is not posted or voided can be tagged. Receipts from goods receiving are tagged automatically when the purchase order has a project.</p>
        {error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-3">
          <Label label="Entity">
            <Select value={entityId} onChange={(e) => setEntityPick(e.target.value)} disabled={entities.state !== 'ready'}>
              {(entities.data?.entities ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                  {e.isSample ? ' (sample)' : ''}
                </option>
              ))}
            </Select>
          </Label>
          <Label label="Kind">
            <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="bill">Bill</option>
              <option value="expense">Expense</option>
            </Select>
          </Label>
          <Label label="Filter by memo or account">
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} />
          </Label>
        </div>
        {docs.state === 'loading' ? <Loading label="Loading documents" /> : null}
        {docs.state === 'error' ? <ErrorState message={docs.error} onRetry={docs.reload} /> : null}
        {docs.state === 'ready' ? (
          rows.length === 0 ? (
            <EmptyState title={`No unposted ${kind === 'bill' ? 'bills' : 'expenses'}`} />
          ) : (
            <div className="max-h-72 overflow-auto">
              <table className="dt min-w-[560px]">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Memo</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="r">
                      Net
                    </th>
                    <th scope="col" className="r">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.id}>
                      <td className="num">{d.entryOn}</td>
                      <td className="max-w-[16rem] truncate">{d.memo}</td>
                      <td>
                        <Pill tone={STATUS_TONES[d.status]}>{STATUS_LABELS[d.status]}</Pill>
                      </td>
                      <td className="r">
                        <Money minor={d.netMinor} />
                      </td>
                      <td className="r">
                        <Button size="sm" aria-label={`Tag ${KIND_LABEL[kind].toLowerCase()} ${d.memo}`} onClick={() => setChosen(d)}>
                          Tag
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
        <div className="flex justify-end">
          <Button onClick={onClose}>Close</Button>
        </div>
      </div>
    </Dialog>
  )
}
