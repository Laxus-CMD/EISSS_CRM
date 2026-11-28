import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Label, Select } from '@/components/ui/Field'
import { ApiError } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { projectsApi } from './api'

/**
 * The Project row of an Accounting document. Shows the project a document is tagged to. People with journalPost
 * can tag an unposted bill or expense to an active project, after a confirmation. A tag cannot be changed.
 */
export function DocumentProject({ entityId, doc }: { entityId: string; doc: { id: string; kind: string; status: string } }) {
  const caps = useCaps()
  const allowed = Boolean(caps?.projectsRead)
  const taggable = Boolean(caps?.journalPost) && (doc.kind === 'bill' || doc.kind === 'expense') && doc.status !== 'posted' && doc.status !== 'voided'
  const [rev, setRev] = useState(0)
  const [asking, setAsking] = useState(false)
  const [pick, setPick] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tag = useLoad(() => (allowed ? projectsApi.tagOf(doc.id) : Promise.resolve({ tag: null })), `doc-tag:${doc.id}:${rev}`)
  const projects = useLoad(() => (allowed && asking ? projectsApi.list({ status: 'active', limit: 200 }) : Promise.resolve({ projects: [], total: 0 })), `doc-tag-projects:${asking}`)
  if (!allowed) return null
  const chosen = projects.data?.projects.find((p) => p.id === pick)

  const confirm = async () => {
    if (!chosen) return
    setBusy(true)
    setError('')
    try {
      await projectsApi.tag(chosen.id, { entityId, documentId: doc.id })
      setConfirming(false)
      setAsking(false)
      setPick('')
      setRev((r) => r + 1)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not tag the document.')
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  const current = tag.data?.tag
  return (
    <div className="text-[13px]">
      <span className="text-muted">Project: </span>
      {tag.state === 'loading' ? <span className="text-faint">Loading…</span> : null}
      {tag.state === 'error' ? <span className="text-faint">Could not load</span> : null}
      {tag.state === 'ready' && current ? (
        <a className="text-accent underline" href={`#/operations/projects/${current.project.id}`}>
          {current.project.code} {current.project.name}
        </a>
      ) : null}
      {tag.state === 'ready' && !current ? <span className="text-faint">None</span> : null}
      {tag.state === 'ready' && !current && taggable ? (
        <Button size="sm" className="ml-2" onClick={() => setAsking(true)}>
          Tag to a project
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-bad">
          {error}
        </p>
      ) : null}
      {asking && !confirming ? (
        <Dialog title="Tag to a project" onClose={() => setAsking(false)}>
          <div className="flex flex-col gap-4">
            <Label label="Project">
              <Select value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">{projects.state === 'loading' ? 'Loading projects' : 'Pick an active project'}</option>
                {(projects.data?.projects ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} {p.name}
                  </option>
                ))}
              </Select>
            </Label>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setAsking(false)}>Cancel</Button>
              <Button variant="primary" disabled={!chosen} onClick={() => setConfirming(true)}>
                Continue
              </Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      {confirming && chosen ? (
        <Dialog title="Tag this document to the project?" onClose={() => setConfirming(false)}>
          <div className="flex flex-col gap-4">
            <p>Tag this {doc.kind} to project {chosen.code}? A tag cannot be changed or removed. It counts as cost only after the document is posted.</p>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setConfirming(false)}>Back</Button>
              <Button variant="primary" disabled={busy} onClick={() => void confirm()}>
                {busy ? 'Tagging…' : 'Yes, tag it'}
              </Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
