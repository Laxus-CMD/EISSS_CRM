import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label } from '@/components/ui/Field'
import { ApiError } from '@/lib/api'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { documentsApi, STATUS_LABELS, todayIn, type DocumentSummary } from './documentsApi'
import { KIND_LABELS } from './kinds'

/** Void a document. A posted one is reversed by a journal on the date chosen here. Retrying keeps the same request ID. */
export function DocumentVoidDialog({ path, doc, onClose, onVoided }: { path: string; doc: DocumentSummary; onClose: () => void; onVoided: () => void }) {
  const tz = useCompanyTimeZone()
  const posted = doc.status === 'posted'
  const [requestId] = useState(() => crypto.randomUUID())
  const [date, setDate] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [current, setCurrent] = useState<DocumentSummary | null>(null)
  // The company's today until the person picks another day. Empty until the zone is known.
  const dateHint = error?.fields.voidOn ? 'void-date-error void-date-hint' : 'void-date-hint'
  const voidOn = date || todayIn(tz)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setCurrent(null)
    try {
      // A draft has no journal, so the date only has to be valid.
      await documentsApi.void(path, doc, { requestId, voidOn: voidOn || doc.entryOn, reason: reason.trim() })
      onVoided()
    } catch (err) {
      const apiError = err instanceof ApiError ? err : new ApiError(0, 'Could not void the document.')
      if (apiError.status === 409) setCurrent(await documentsApi.get(path, doc.id).then((r) => r.document, () => null))
      setError(apiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={`Void ${KIND_LABELS[doc.kind]} ${doc.number ?? ''}`.trim()} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <p className="text-[13px] text-muted">
          {posted
            ? 'The posting is reversed in full on the date below. The document keeps its number and shows as Voided.'
            : 'This document was never posted, so no journal is made. It stays in the list as Voided.'}
        </p>
        {error?.status === 409 ? (
          <ConflictNote
            message={error.message}
            fields={[
              { label: 'Status', theirs: current ? STATUS_LABELS[current.status] : 'Unknown', mine: 'Voided' },
              { label: 'Reason', theirs: current?.voidReason ?? '', mine: reason },
            ]}
          />
        ) : error ? (
          <p id="void-error" role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">{error.message}</p>
        ) : null}
        {posted ? (
          <div className="flex flex-col gap-1">
            <Label label="Void date">
              <Input type="date" value={voidOn} min={doc.entryOn} max={todayIn(tz) || undefined} aria-describedby={dateHint} aria-invalid={error?.fields.voidOn ? true : undefined} onChange={(e) => setDate(e.target.value)} />
            </Label>
            {error?.fields.voidOn ? <span id="void-date-error" role="alert" className="text-xs text-bad">{error.fields.voidOn}</span> : null}
            <span id="void-date-hint" className="text-xs text-faint">Must be in an open period, not before {doc.entryOn} and not after today.</span>
          </div>
        ) : null}
        <Label label="Reason">
          <Input value={reason} maxLength={500} aria-describedby={error && error.status !== 409 ? 'void-error' : undefined} aria-invalid={error?.fields.reason ? true : undefined} onChange={(e) => setReason(e.target.value)} />
          {error?.fields.reason ? <span className="text-xs font-normal text-bad">{error.fields.reason}</span> : null}
        </Label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="destructive" disabled={busy || !reason.trim() || (posted && !voidOn)}>
            {busy ? 'Voiding…' : 'Void document'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
