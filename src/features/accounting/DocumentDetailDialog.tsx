import { Button } from '@/components/ui/Button'
import { Pill } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { Money } from '@/components/ui/Money'
import { ErrorState, Loading } from '@/components/ui/States'
import { useLoad } from '@/lib/useLoad'
import { DocumentProject } from '@/features/operations/DocumentProject'
import { documentsApi, openBalance, STATUS_LABELS, STATUS_TONES } from './documentsApi'
import { ExportControls } from './ExportControls'
import { KIND_LABELS } from './kinds'

interface Account { id: string; code: string; name: string }

function JournalLines({ path, id, title, accounts }: { path: string; id: string; title: string; accounts: Account[] }) {
  const journal = useLoad(() => documentsApi.journal(path, id), `${path}:journal:${id}`)
  if (journal.state === 'loading') return <Loading label={`Loading ${title.toLowerCase()}`} />
  if (journal.state === 'error') return <ErrorState message={journal.error} onRetry={journal.reload} />
  const j = journal.data.journal
  return (
    <div>
      <h3 className="mb-1 text-[13px] font-semibold">{title}</h3>
      <p className="mb-1 text-[12.5px] text-muted">{j.entryOn} · {j.memo}</p>
      <table className="dt">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col" className="r">Debit</th>
            <th scope="col" className="r">Credit</th>
          </tr>
        </thead>
        <tbody>
          {j.lines.map((l, i) => (
            <tr key={i}>
              <td>{accounts.find((a) => a.id === l.accountId)?.name ?? l.accountId}</td>
              <td className="r">{l.debitMinor === '0' ? '-' : <Money minor={l.debitMinor} />}</td>
              <td className="r">{l.creditMinor === '0' ? '-' : <Money minor={l.creditMinor} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** One document: its items, totals, journal and, once voided, the reversal journal. */
export function DocumentDetailDialog({ path, id, accounts, onClose }: { path: string; id: string; accounts: Account[]; onClose: () => void }) {
  const doc = useLoad(() => documentsApi.get(path, id), `${path}:doc:${id}`)
  const d = doc.state === 'ready' ? doc.data.document : null
  const entityId = path.split('/').filter(Boolean).at(-1) ?? ''
  return (
    <Dialog title={d ? `${KIND_LABELS[d.kind]} ${d.number ?? '(not numbered)'}` : 'Document'} onClose={onClose} wide>
      {doc.state === 'loading' ? <Loading label="Loading document" /> : null}
      {doc.state === 'error' ? <ErrorState message={doc.error} onRetry={doc.reload} /> : null}
      {d ? (
        <div className="flex flex-col gap-4 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={STATUS_TONES[d.status]}>{STATUS_LABELS[d.status]}</Pill>
            <span className="text-muted">{d.accountName ?? 'Account not shown'}{d.dealName ? ` · Deal: ${d.dealName}` : ''}</span>
          </div>
          <p>{d.memo}</p>
          {entityId && (d.kind === 'bill' || d.kind === 'expense') ? <DocumentProject entityId={entityId} doc={d} /> : null}
          <p className="text-muted">Dated {d.entryOn}{d.dueOn ? ` · Due ${d.dueOn}` : ''}</p>
          {d.settledMinor !== null && d.status === 'posted' ? (
            <p className="text-muted">Applied so far <Money minor={d.settledMinor} />. Open balance <Money minor={openBalance(d)} />.</p>
          ) : null}
          <table className="dt">
            <caption className="sr-only">Items</caption>
            <thead>
              <tr>
                <th scope="col">Description</th>
                <th scope="col" className="r">Net</th>
              </tr>
            </thead>
            <tbody>
              {d.payload.items.map((item, i) => (
                <tr key={i}>
                  <td>{item.description}</td>
                  <td className="r"><Money minor={item.netMinor} /></td>
                </tr>
              ))}
              <tr><td>Tax{d.payload.taxCode ? ` (${d.payload.taxCode})` : ''}</td><td className="r"><Money minor={d.taxMinor} /></td></tr>
              <tr><td className="font-medium">Total</td><td className="r font-medium"><Money minor={d.totalMinor} /></td></tr>
            </tbody>
          </table>
          {d.kind === 'invoice' && d.journalId ? <ExportControls url={`${path}/documents/${d.id}/export`} label="Export invoice" /> : null}
          {d.journalId ? <JournalLines path={path} id={d.journalId} title="Journal" accounts={accounts} /> : null}
          {d.status === 'voided' ? (
            <div className="rounded-xl border border-bad/30 bg-bad/5 px-3.5 py-3">
              <p className="font-medium text-bad">Voided</p>
              <p className="text-muted">Reason: {d.voidReason}</p>
              {d.voidJournalId ? <div className="mt-3"><JournalLines path={path} id={d.voidJournalId} title="Reversal journal" accounts={accounts} /></div> : <p className="text-muted">Never posted, so there is no journal.</p>}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  )
}
