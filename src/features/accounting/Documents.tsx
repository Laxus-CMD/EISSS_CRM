import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Input, Label, Select } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { ApiError } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { useAuthStore } from '@/store/useAuthStore'
import { DocumentCreateDialog } from './DocumentCreateDialog'
import { DocumentDetailDialog } from './DocumentDetailDialog'
import { DocumentPagination } from './DocumentPagination'
import { DocumentVoidDialog } from './DocumentVoidDialog'
import { ExportControls } from './ExportControls'
import { DOCUMENT_PAGE_SIZE, documentsApi, STATUS_LABELS, STATUS_TONES, type DocumentFilter, type DocumentStatus, type DocumentSummary } from './documentsApi'
import { KIND_LABELS, type DocumentKind } from './kinds'


interface Account { id: string; code: string; name: string }
interface Conflict { message: string; attempted: string; current: DocumentSummary | null }

/** Documents: invoices, receipts, bills, expenses and bill payments, from draft to posted or voided. */
export function Documents({ path, sample, accounts }: { path: string; sample: boolean; accounts: Account[] }) {
  const caps = useAuthStore((s) => s.me?.caps)
  const meId = useAuthStore((s) => s.me?.user.id)
  const [kind, setKind] = useState<DocumentKind | ''>('')
  const [status, setStatus] = useState<DocumentStatus | ''>('')
  const [offset, setOffset] = useState(0)
  const [from, setFrom] = useState('')
  const [through, setThrough] = useState('')
  const filter: DocumentFilter = { kind: kind || undefined, status: status || undefined, offset }
  const list = useLoad(() => documentsApi.list(path, filter), `${path}:${kind}:${status}:${offset}`)
  // After a reload, a page that no longer exists (the last row on it was voided) falls back to the last page.
  const total = list.state === 'ready' ? list.data.total : 0
  const emptyPage = list.state === 'ready' && list.data.documents.length === 0
  if (emptyPage && total > 0 && offset >= total) setOffset(Math.floor((total - 1) / DOCUMENT_PAGE_SIZE) * DOCUMENT_PAGE_SIZE)
  const [creating, setCreating] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)
  const [voiding, setVoiding] = useState<DocumentSummary | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<Conflict | null>(null)

  const act = async (d: DocumentSummary, name: 'approve' | 'post', attempted: string) => {
    setBusy(d.id)
    setError('')
    setConflict(null)
    try {
      await documentsApi[name](path, d)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const now = await documentsApi.get(path, d.id).then((r) => r.document, () => null)
        setConflict({ message: e.message, attempted, current: now })
      } else setError(e instanceof ApiError ? e.message : 'Could not save.')
    } finally {
      setBusy(null)
      list.reload()
    }
  }

  const canApprove = (d: DocumentSummary) => d.status === 'awaiting_approval' && Boolean(caps?.accountingClose) && d.creator !== meId
  const canPost = (d: DocumentSummary) => (d.status === 'draft' || d.status === 'approved') && Boolean(caps?.journalPost)
  const canVoid = (d: DocumentSummary) =>
    d.status !== 'voided' && (d.status === 'posted' ? Boolean(caps?.accountingClose) : Boolean(caps?.journalPost || caps?.accountingClose))
  const label = (d: DocumentSummary) => `${KIND_LABELS[d.kind]} ${d.number ?? 'draft'}`
  const change = (fn: () => void) => {
    fn()
    setOffset(0)
  }

  return (
    <Card>
      <CardHeader
        title="Documents"
        meta={sample ? <SampleBadge /> : undefined}
        actions={
          sample && caps?.journalPost ? (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              <Plus className="size-3.5" aria-hidden="true" />
              New document
            </Button>
          ) : null
        }
      />
      <p className="mb-3 text-[13px] text-muted">
        The server works out tax and the journal. A voided document keeps its number and shows as Voided.
        {sample ? ' These are test documents, not valid for official use.' : ''}
      </p>
      <div className="mb-3 flex flex-wrap gap-3">
        <Label label="Type">
          <Select value={kind} onChange={(e) => change(() => setKind(e.target.value as DocumentKind | ''))} className="w-44">
            <option value="">All types</option>
            {(Object.keys(KIND_LABELS) as DocumentKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </Select>
        </Label>
        <Label label="Status">
          <Select value={status} onChange={(e) => change(() => setStatus(e.target.value as DocumentStatus | ''))} className="w-44">
            <option value="">All statuses</option>
            {(Object.keys(STATUS_LABELS) as DocumentStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
          </Select>
        </Label>
      </div>
      {caps?.accountingRead ? (
        <div className="mb-3 flex flex-wrap items-end gap-3 rounded-xl border border-line px-3.5 py-3">
          <Label label="Export from">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          </Label>
          <Label label="Export through">
            <Input type="date" value={through} onChange={(e) => setThrough(e.target.value)} className="w-40" />
          </Label>
          <ExportControls url={`${path}/documents/export`} label="Export posted invoices" extra={{ kind: 'invoice', from, through }} />
        </div>
      ) : null}
      {error ? <p role="alert" className="mb-3 rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">{error}</p> : null}
      {conflict ? (
        <div className="mb-3">
          <ConflictNote
            message={conflict.message}
            fields={[{ label: 'Status', theirs: conflict.current ? STATUS_LABELS[conflict.current.status] : 'Unknown', mine: conflict.attempted }]}
          />
        </div>
      ) : null}
      {list.state === 'loading' ? <Loading label="Loading documents" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' && list.data.total === 0 ? (
        <EmptyState title={kind || status ? 'No documents match these filters' : 'No documents yet'}>
          {sample && caps?.journalPost && !kind && !status ? 'Use New document to make a test invoice, bill, receipt, expense or bill payment.' : undefined}
        </EmptyState>
      ) : null}
      {list.state === 'ready' && list.data.total > 0 ? (
        <>
          {list.data.documents.length > 0 ? <div className="overflow-x-auto">
            <table className="dt min-w-[760px]">
              <caption className="sr-only">Documents</caption>
              <thead>
                <tr>
                  <th scope="col">Number</th>
                  <th scope="col">Type</th>
                  <th scope="col">Memo</th>
                  <th scope="col">Account</th>
                  <th scope="col">Date</th>
                  <th scope="col" className="r">Total</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="r">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.data.documents.map((d) => (
                  <tr key={d.id}>
                    <td className="num">
                      <button
                        type="button"
                        className="cursor-pointer text-accent hover:underline"
                        onClick={() => setDetail(d.id)}
                        aria-label={`Open ${KIND_LABELS[d.kind]} ${d.number ?? 'not numbered'}: ${d.memo}`}
                      >
                        {d.number ?? 'Not numbered'}
                      </button>
                    </td>
                    <td>{KIND_LABELS[d.kind]}</td>
                    <td className="max-w-64 truncate">{d.memo}</td>
                    <td>{d.accountName ?? <span className="text-faint">Not shown</span>}</td>
                    <td className="num">{d.entryOn}</td>
                    <td className="r"><Money minor={d.totalMinor} /></td>
                    <td><Pill tone={STATUS_TONES[d.status]}>{STATUS_LABELS[d.status]}</Pill></td>
                    <td className="r">
                      <div className="flex justify-end gap-1.5">
                        {canApprove(d) ? <Button size="sm" aria-label={`Approve ${label(d)}`} disabled={busy === d.id} onClick={() => void act(d, 'approve', 'Approved')}>Approve</Button> : null}
                        {canPost(d) ? <Button size="sm" aria-label={`Post ${label(d)}`} disabled={busy === d.id} onClick={() => void act(d, 'post', 'Posted')}>Post</Button> : null}
                        {canVoid(d) ? <Button size="sm" variant="danger" aria-label={`Void ${label(d)}`} disabled={busy === d.id} onClick={() => setVoiding(d)}>Void</Button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div> : null}
          <DocumentPagination offset={offset} count={list.data.documents.length} total={list.data.total} onChange={setOffset} />
        </>
      ) : null}
      {creating ? (
        <DocumentCreateDialog
          path={path}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false)
            list.reload()
          }}
        />
      ) : null}
      {detail ? <DocumentDetailDialog path={path} id={detail} accounts={accounts} onClose={() => setDetail(null)} /> : null}
      {voiding ? (
        <DocumentVoidDialog
          path={path}
          doc={voiding}
          onClose={() => setVoiding(null)}
          onVoided={() => {
            setVoiding(null)
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
