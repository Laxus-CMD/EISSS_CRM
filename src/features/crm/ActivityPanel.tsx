import { DUE_GROUPS, dueGroup } from '@shared/due'
import { Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { CheckButton } from '@/components/ui/CheckButton'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { ApiError } from '@/lib/api'
import { useCompanyTimeZone } from '@/lib/useCompanyTimeZone'
import { useLoad } from '@/lib/useLoad'
import { useNow } from '@/lib/useNow'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { useSaveStore } from '@/store/useSaveStore'
import { useUiStore } from '@/store/useUiStore'
import { ACTIVITY_KIND, crmApi, type Activity, type ActivityKind } from './api'

type Parent = { leadId: string } | { accountId: string; dealId?: string }

const GROUP_TONE = { overdue: 'bad', today: 'warn', 'this-week': 'accent', later: 'neutral' } as const

function NewActivityDialog({ parent, onClose, onSaved }: { parent: Parent; onClose: () => void; onSaved: (a: Activity) => void }) {
  const [kind, setKind] = useState<ActivityKind>('task')
  const [subject, setSubject] = useState('')
  const [notes, setNotes] = useState('')
  const [dueOn, setDueOn] = useState('')
  const save = useVersionedSave<Activity>('activity:new', 'New activity')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const body = {
      kind,
      subject,
      notes,
      dueOn: dueOn || null,
      leadId: 'leadId' in parent ? parent.leadId : null,
      accountId: 'accountId' in parent ? parent.accountId : null,
      dealId: 'dealId' in parent ? (parent.dealId ?? null) : null,
      contactId: null,
    }
    const result = await save.run(async () => (await crmApi.createActivity(body)).activity)
    if (result) onSaved(result)
  }
  return (
    <Dialog title="Add activity" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Kind">
            <Select value={kind} onChange={(e) => setKind(e.target.value as ActivityKind)}>
              {Object.entries(ACTIVITY_KIND).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Label>
          <Label label="Follow up by (optional)">
            <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
            {fieldError(save.error, 'dueOn') ? <span className="text-xs font-normal text-bad">{fieldError(save.error, 'dueOn')}</span> : null}
          </Label>
        </div>
        <Label label="Subject">
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} aria-invalid={fieldError(save.error, 'subject') ? true : undefined} />
          {fieldError(save.error, 'subject') ? <span className="text-xs font-normal text-bad">{fieldError(save.error, 'subject')}</span> : null}
        </Label>
        <Label label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy || !subject.trim()}>
            Add activity
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Activities and follow-ups on one lead, account or deal. Marking done offers Undo. */
export function ActivityPanel({ parent, canAdd, title = 'Activities and follow-ups' }: { parent: Parent; canAdd: boolean; title?: string }) {
  const key = 'leadId' in parent ? `lead:${parent.leadId}` : `account:${parent.accountId}:${parent.dealId ?? ''}`
  const list = useLoad(
    () => crmApi.activities('leadId' in parent ? { lead: parent.leadId } : parent.dealId ? { deal: parent.dealId } : { account: parent.accountId }),
    `activities:${key}`,
  )
  const [adding, setAdding] = useState(false)
  const track = useSaveStore((s) => s.track)
  const showToast = useUiStore((s) => s.showToast)
  const now = useNow(60_000)
  const tz = useCompanyTimeZone()

  const toggle = async (a: Activity) => {
    const closing = !a.doneAt
    try {
      const { activity } = await track(`activity:${a.id}`, a.subject, () => (closing ? crmApi.done(a.id, a.version) : crmApi.reopen(a.id, a.version)))
      list.reload()
      showToast({
        message: closing ? `Done: ${a.subject}` : `Reopened: ${a.subject}`,
        undo: () =>
          void track(`activity:${a.id}`, a.subject, () => (closing ? crmApi.reopen(activity.id, activity.version) : crmApi.done(activity.id, activity.version))).then(
            () => list.reload(),
            (err: unknown) => showToast({ message: `Could not undo: ${err instanceof ApiError ? err.message : 'unknown error'}` }),
          ),
      })
    } catch (err) {
      showToast({ message: `Nothing changed: ${err instanceof ApiError ? err.message : 'unknown error'}` })
      list.reload()
    }
  }

  return (
    <Card>
      <CardHeader
        title={title}
        meta={list.state === 'ready' ? `${list.data.total} total` : undefined}
        actions={
          canAdd ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" aria-hidden="true" />
              Add
            </Button>
          ) : null
        }
      />
      {list.state === 'loading' ? <Loading label="Loading activities" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.activities.length === 0 ? (
          <EmptyState title="No activities yet">{canAdd ? 'Log a call or set a follow-up with Add.' : null}</EmptyState>
        ) : (
          <ul className="m-0 grid list-none gap-px p-0">
            {list.data.activities.map((a) => {
              const group = a.dueOn && !a.doneAt && tz ? dueGroup(a.dueOn, now, tz) : null
              return (
                <li key={a.id} className="flex items-start gap-3 rounded-xl px-2 py-2 hover:bg-fill">
                  {a.dueOn && (a.canEdit || a.canComplete) ? (
                    <CheckButton checked={Boolean(a.doneAt)} onChange={() => void toggle(a)} label={a.doneAt ? `Reopen ${a.subject}` : `Mark ${a.subject} done`} />
                  ) : (
                    <span className="size-[22px] shrink-0" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate font-medium ${a.doneAt ? 'text-muted line-through' : ''}`}>{a.subject}</span>
                    <span className="block truncate text-xs text-muted">
                      {[ACTIVITY_KIND[a.kind], a.deal?.name, a.dueOn ? `Due ${a.dueOn}` : null, a.assignedTo.name].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {group ? <Pill tone={GROUP_TONE[group]}>{DUE_GROUPS.find((g) => g.id === group)!.label}</Pill> : null}
                  {a.doneAt ? <Pill tone="good">Done</Pill> : null}
                  {a.isSample ? <SampleBadge /> : null}
                </li>
              )
            })}
          </ul>
        )
      ) : null}
      {adding ? (
        <NewActivityDialog
          parent={parent}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false)
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
