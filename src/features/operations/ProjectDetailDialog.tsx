import { formatMinorText } from '@shared/money'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { Money } from '@/components/ui/Money'
import { ErrorState, Loading } from '@/components/ui/States'
import { STATUS_LABELS, STATUS_TONES } from '@/features/accounting/documentsApi'
import { ApiError } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { projectsApi, TAGGED_PAGE_SIZE, type Project } from './api'
import { ProjectDialog } from './ProjectDialog'
import { ProjectStatusPill } from './ProjectStatusPill'
import { TagDocumentDialog } from './TagDocumentDialog'

/**
 * One project: its fields, and for people who can read Accounting the budget against actual cost. Actual counts
 * live posted bills and expenses, net of tax, as of today. Pending documents are listed apart and never added in.
 * Without Accounting access the actual section does not exist, so nothing reads as zero.
 */
export function ProjectDetailDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (message?: string) => void }) {
  const caps = useCaps()
  const [offset, setOffset] = useState(0)
  const [rev, setRev] = useState(0)
  const [editing, setEditing] = useState(false)
  const [tagging, setTagging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useLoad(() => projectsApi.summary(id, offset), `project:${id}:${offset}:${rev}`)
  const data = load.state === 'ready' ? load.data : null
  const project = data?.project
  const actuals = data?.actuals
  const refresh = () => setRev((r) => r + 1)

  const toggleArchive = async (p: Project) => {
    setBusy(true)
    setError('')
    try {
      await (p.archivedAt ? projectsApi.restore(p.id, p.version) : projectsApi.archive(p.id, p.version))
      onChanged(`${p.archivedAt ? 'Restored' : 'Archived'} project ${p.code}.`)
      refresh()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  if (editing && project) {
    return (
      <ProjectDialog
        project={project}
        onClose={() => setEditing(false)}
        onSaved={(p) => {
          setEditing(false)
          onChanged(`Saved project ${p.code}.`)
          refresh()
        }}
      />
    )
  }
  if (tagging && project) {
    return (
      <TagDocumentDialog
        project={project}
        onClose={() => setTagging(false)}
        onTagged={() => {
          setTagging(false)
          onChanged(`Tagged a document to project ${project.code}.`)
          setOffset(0)
          refresh()
        }}
      />
    )
  }

  const canTag = Boolean(project && caps?.journalPost && caps.projectsRead && caps.accountingRead && project.status === 'active' && !project.archivedAt)
  const over = actuals?.varianceMinor !== undefined && actuals.varianceMinor.startsWith('-')

  return (
    <Dialog title={project ? `Project ${project.code}` : 'Project'} onClose={onClose} wide>
      {load.state === 'loading' && !data ? <Loading label="Loading project" /> : null}
      {load.state === 'error' ? <ErrorState message={load.error} onRetry={load.reload} /> : null}
      {project ? (
        <div className="flex flex-col gap-4">
          {error ? (
            <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
              {error}
            </p>
          ) : null}
          <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Name</dt>
              <dd>{project.name}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Status</dt>
              <dd className="flex items-center gap-1.5">
                <ProjectStatusPill status={project.status} />
                {project.archivedAt ? <Pill tone="neutral">Archived</Pill> : null}
                {project.isSample || actuals?.isSample ? <SampleBadge /> : null}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Account</dt>
              <dd>{project.account ? (project.account.name ?? 'Account') : <span className="text-faint">None</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Dates</dt>
              <dd>{project.startsOn || project.endsOn ? `${project.startsOn ?? 'No start'} to ${project.endsOn ?? 'no end'}` : <span className="text-faint">No dates</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Budget</dt>
              <dd>{project.budgetMinor === null ? <span className="text-faint">No budget set</span> : <Money minor={project.budgetMinor} />}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Memo</dt>
              <dd className="whitespace-pre-wrap">{project.memo ?? <span className="text-faint">None</span>}</dd>
            </div>
          </dl>
          {actuals ? (
            <section aria-label="Budget and actual cost" className="rounded-xl border border-line px-3.5 py-3">
              <h3 className="mb-2 text-[13px] font-semibold">Cost so far, as of {actuals.asOf}</h3>
              {actuals.truncated ? (
                <p role="alert" className="mb-2 rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
                  Truncated: this project has more tagged documents than can be added up, so these figures are incomplete. Do not rely on them.
                </p>
              ) : null}
              <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted">Actual (posted bills and expenses, before tax)</dt>
                  <dd className="font-semibold" data-testid="project-actual">
                    {formatMinorText(actuals.actualMinor)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Variance (budget minus actual)</dt>
                  <dd className={over ? 'font-semibold text-bad' : 'font-semibold'} data-testid="project-variance">
                    {actuals.varianceMinor === undefined ? <span className="font-normal text-faint">No budget set</span> : `${formatMinorText(actuals.varianceMinor)}${over ? ' over budget' : ''}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Pending, not in the actual yet</dt>
                  <dd data-testid="project-pending">
                    {formatMinorText(actuals.pending.netMinor)} in {actuals.pending.count === 1 ? '1 document' : `${actuals.pending.count} documents`}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Posted but dated later</dt>
                  <dd>
                    {formatMinorText(actuals.scheduled.netMinor)} in {actuals.scheduled.count === 1 ? '1 document' : `${actuals.scheduled.count} documents`}
                  </dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-muted">
                Tax, receipts and bill payments are never costs. Voided documents ({actuals.counts.voided}) are left out.
              </p>
              <h3 className="mt-4 mb-1 text-[13px] font-semibold">Tagged documents ({actuals.totalDocuments})</h3>
              {actuals.documents.length === 0 ? (
                <p className="text-[13px] text-muted">Nothing is tagged to this project yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="dt min-w-[560px]">
                    <caption className="sr-only">Tagged documents</caption>
                    <thead>
                      <tr>
                        <th scope="col">Document</th>
                        <th scope="col">Date</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="r">
                          Net
                        </th>
                        <th scope="col" className="r">
                          In actual
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {actuals.documents.map((d) => (
                        <tr key={d.documentId}>
                          <td>
                            <a className="text-accent underline" href={`#/accounting/${d.entityId}/documents`}>
                              {d.kind === 'bill' ? 'Bill' : 'Expense'} {d.number ?? '(not numbered)'}
                            </a>
                          </td>
                          <td className="num">{d.entryOn}</td>
                          <td>
                            <Pill tone={STATUS_TONES[d.status]}>{STATUS_LABELS[d.status]}</Pill>
                          </td>
                          <td className="r">
                            <Money minor={d.netMinor} />
                          </td>
                          <td className="r">{d.live ? 'Yes' : 'No'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {actuals.totalDocuments > TAGGED_PAGE_SIZE ? (
                <div className="mt-3 flex justify-between">
                  <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - TAGGED_PAGE_SIZE))}>
                    Previous
                  </Button>
                  <Button size="sm" disabled={offset + TAGGED_PAGE_SIZE >= actuals.totalDocuments} onClick={() => setOffset((o) => o + TAGGED_PAGE_SIZE)}>
                    Next
                  </Button>
                </div>
              ) : null}
            </section>
          ) : (
            <p role="note" className="rounded-xl border border-line px-3.5 py-2.5 text-[13px] text-muted">
              Actual costs are shown to people who can read Accounting.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {canTag ? <Button onClick={() => setTagging(true)}>Tag a document</Button> : null}
            {project.canEdit && !project.archivedAt ? <Button onClick={() => setEditing(true)}>Edit project</Button> : null}
            {project.canEdit ? (
              <Button disabled={busy} onClick={() => void toggleArchive(project)}>
                {project.archivedAt ? 'Restore' : 'Archive'}
              </Button>
            ) : null}
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
