import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { ErrorState, Loading } from '@/components/ui/States'
import { pursuitsApi, type FeedItem, type FeedType } from '@/features/pursuits/api'
import { dateText } from '@/features/pursuits/text'
import { ApiError } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'

const LABEL: Record<FeedType, string> = {
  message: 'Message',
  stage_change: 'Stage change',
  system: 'System',
  call: 'Call',
  email: 'Email',
  meeting: 'Meeting',
  note: 'Note',
  task: 'Follow-up',
}

type Compose = 'message' | 'call' | 'meeting' | 'email' | 'note' | 'task'
const COMPOSE: { value: Compose; label: string }[] = [
  { value: 'message', label: 'Message to the team' },
  { value: 'call', label: 'Log a call' },
  { value: 'meeting', label: 'Log a meeting' },
  { value: 'email', label: 'Log an email' },
  { value: 'note', label: 'Note' },
  { value: 'task', label: 'Follow-up task' },
]

const stamp = (at: string) => (
  <time className="num text-faint" dateTime={at}>
    {new Date(at).toLocaleString()}
  </time>
)

function Item({ item, onDone, busy }: { item: FeedItem; onDone: (item: FeedItem) => void; busy: boolean }) {
  const who = item.actor?.name ?? 'Someone'
  const fromLead = item.origin === 'lead' ? <span className="ml-2 text-faint">from the lead</span> : null
  if (item.type === 'stage_change') {
    return (
      <li className="rounded-lg bg-fill/60 px-3 py-2 text-[12.5px] text-muted">
        <span className="font-medium text-ink">{who}</span> moved this from <b className="font-medium text-ink">{item.fromStage?.name ?? 'a stage'}</b> to <b className="font-medium text-ink">{item.toStage?.name ?? 'another stage'}</b>
        <span className="ml-2">{stamp(item.at)}</span>
      </li>
    )
  }
  if (item.type === 'system') {
    return (
      <li className="rounded-lg bg-fill/60 px-3 py-2 text-[12.5px] text-muted">
        <span className="font-medium text-ink">{item.body}</span> <span>By {who}.</span>
        <span className="ml-2">{stamp(item.at)}</span>
      </li>
    )
  }
  const open = item.task && !item.task.doneAt
  return (
    <li className="rounded-lg border border-line px-3 py-2">
      <p className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span>
          <span className="rounded-md bg-fill-strong px-1.5 py-0.5 text-[11px] text-muted">{LABEL[item.type]}</span> <span className="ml-1 font-medium text-ink">{who}</span>
          {fromLead}
        </span>
        {stamp(item.at)}
      </p>
      {item.subject ? <p className="mt-1 text-[13px] font-medium">{item.subject}</p> : null}
      {item.body ? <p className="mt-1 text-[13px] whitespace-pre-wrap">{item.body}</p> : null}
      {item.task ? (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>Owner {item.task.owner.name}</span>
          <span className="num">Due {dateText(item.task.dueOn)}</span>
          <span className={open ? 'text-warn' : 'text-good'}>{open ? 'Open' : 'Done'}</span>
          {open && item.task.canComplete ? (
            <Button size="sm" onClick={() => onDone(item)} disabled={busy} aria-label={`Mark done: ${item.subject}`}>
              Mark done
            </Button>
          ) : null}
        </p>
      ) : null}
    </li>
  )
}

/**
 * The pursuit's chronological activity feed: team messages, logged calls and meetings, follow-up
 * tasks, and what the CRM itself recorded (conversion, stage changes). A task here is the same
 * record the territory dashboard counts as an overdue or upcoming follow-up.
 */
export function Feed({ pursuitId, canPost, archived, onChanged }: { pursuitId: string; canPost: boolean; archived: boolean; onChanged: () => void }) {
  const [tick, setTick] = useState(0)
  const feed = useLoad(() => pursuitsApi.feed(pursuitId), `feed-${pursuitId}-${tick}`)
  const [kind, setKind] = useState<Compose>('message')
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = () => {
    setTick((t) => t + 1)
    onChanged()
  }
  const attempt = async (what: () => Promise<unknown>, after?: () => void) => {
    setBusy(true)
    setError(null)
    try {
      await what()
      after?.()
      refresh()
    } catch (err) {
      setError(err instanceof ApiError ? (Object.values(err.fields)[0] ?? err.message) : 'Could not save. Try again.')
      // Show what the server has now, so a stale item does not stay to fail again.
      setTick((t) => t + 1)
    } finally {
      setBusy(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (kind === 'message') {
      if (!text.trim()) return
      void attempt(() => pursuitsApi.post(pursuitId, text.trim()), () => setText(''))
      return
    }
    if (!subject.trim()) return setError('Add a subject.')
    if (kind === 'task' && !dueOn) return setError('Give the task a due date.')
    void attempt(
      () => pursuitsApi.log(pursuitId, { kind, subject: subject.trim(), notes: text.trim() || null, dueOn: dueOn || null }),
      () => {
        setSubject('')
        setText('')
        setDueOn('')
      },
    )
  }

  return (
    <div>
      {feed.state === 'loading' ? <Loading label="Loading activity" /> : null}
      {feed.state === 'error' ? <ErrorState message={feed.error} onRetry={feed.reload} /> : null}
      {feed.state === 'ready' ? (
        feed.data.feed.length ? (
          <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Activity feed">
            {feed.data.feed.map((i) => (
              <Item key={`${i.type}-${i.id}`} item={i} busy={busy} onDone={(it) => void attempt(() => pursuitsApi.markDone(it.id, it.task!.version))} />
            ))}
          </ol>
        ) : (
          <p className="text-[13px] text-muted">No activity yet. Post a message or log a call to start.</p>
        )
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
          {error}
        </p>
      ) : null}
      {canPost ? (
        <form onSubmit={submit} className="mt-3 flex flex-col gap-2" aria-label="Add to the feed">
          <Select aria-label="What to add" value={kind} onChange={(e) => { setKind(e.target.value as Compose); setError(null) }} className="h-8 w-fit text-[13px]">
            {COMPOSE.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
          {kind !== 'message' ? <Input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" maxLength={200} /> : null}
          <Textarea aria-label={kind === 'message' ? 'Message' : 'Details'} value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === 'message' ? 'Post an update for the team' : 'Details (optional)'} className="min-h-20" maxLength={4000} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {kind === 'task' ? (
              <label className="flex items-center gap-2 text-xs text-muted">
                Due
                <Input type="date" aria-label="Due date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className="h-8 w-40 text-[13px]" />
              </label>
            ) : (
              <span />
            )}
            <Button type="submit" variant="primary" disabled={busy || (kind === 'message' ? !text.trim() : !subject.trim())}>
              {kind === 'message' ? 'Post update' : kind === 'task' ? 'Add follow-up' : 'Log it'}
            </Button>
          </div>
        </form>
      ) : (
        <p className="mt-3 text-xs text-faint">{archived ? 'This pursuit is archived, so nothing can be added.' : 'You can read this feed. Only people who edit this customer can add to it.'}</p>
      )}
    </div>
  )
}
