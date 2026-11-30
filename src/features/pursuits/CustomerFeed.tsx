import { Card } from '@/components/ui/Card'
import { pursuitsApi, type FeedItem } from '@/features/pursuits/api'
import { dateText } from '@/features/pursuits/text'
import { routeHref } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'

const WORD: Record<FeedItem['type'], string> = {
  message: 'Message',
  stage_change: 'Stage change',
  system: 'System',
  call: 'Call',
  email: 'Email',
  meeting: 'Meeting',
  note: 'Note',
  task: 'Follow-up',
}

const line = (i: FeedItem) =>
  i.type === 'stage_change' ? `Moved from ${i.fromStage?.name} to ${i.toStage?.name}` : (i.subject ?? i.body ?? '')

/**
 * Recent activity on this customer's pursuits. The server returns it only to people who can read
 * the customer, so an empty list means there is nothing to show you, and a failure is shown as one.
 */
export function CustomerFeed({ accountId }: { accountId: string }) {
  const feed = useLoad(() => pursuitsApi.customerFeed(accountId), `customer-feed-${accountId}`)
  return (
    <Card aria-label="Pursuit activity" className="mt-5">
      <h2 className="mb-3 text-[15px] font-medium tracking-[-0.01em]">Pursuit activity</h2>
      {feed.state === 'loading' ? <p className="text-[13px] text-muted">Loading…</p> : null}
      {feed.state === 'error' ? <p role="alert" className="text-[13px] text-bad">Could not load pursuit activity.</p> : null}
      {feed.state === 'ready' && feed.data.feed.length === 0 ? <p className="text-[13px] text-muted">No pursuit activity yet.</p> : null}
      {feed.state === 'ready' && feed.data.feed.length ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Recent pursuit activity">
          {feed.data.feed.map((i) => (
            <li key={`${i.type}-${i.id}`} className="text-[13px]">
              <span className="rounded-md bg-fill-strong px-1.5 py-0.5 text-[11px] text-muted">{WORD[i.type]}</span>{' '}
              {i.pursuit ? (
                <a className="text-accent hover:underline" href={routeHref({ page: 'pursuits', id: i.pursuit.id })}>
                  {i.pursuit.name}
                </a>
              ) : null}{' '}
              <span>{line(i)}</span>
              <span className="num ml-2 text-xs text-faint">
                {i.actor?.name ?? 'Someone'} · {new Date(i.at).toLocaleDateString()}
                {i.task ? ` · due ${dateText(i.task.dueOn)}${i.task.doneAt ? ', done' : ''}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  )
}
