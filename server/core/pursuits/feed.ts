import { Params, accountsVisible } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { listActivities, createActivity, type ActivityKind, type ActivityRecord } from '../activities/service.ts'
import { getDeal } from '../deals/service.ts'
import { getLead } from '../leads/service.ts'
import { listThread, type ThreadEntry } from './service.ts'

/**
 * A pursuit's activity feed, chronological. It is a read over what the CRM already stores, not a
 * third store:
 *   thread entries      messages, stage changes and system events (conversion, links)
 *   activities          calls, meetings, emails, notes and tasks linked to the pursuit
 *   the lead's history  activities logged on the lead before it was converted, untouched
 * A task is an activity with a due date: its owner, due date and done state are the same ones the
 * territory dashboard counts as overdue and upcoming, so there is one definition of a follow-up.
 * Everything is read under the viewer's own account rules.
 */
export type FeedType = 'message' | 'stage_change' | 'system' | ActivityKind
export interface FeedItem {
  id: string
  type: FeedType
  /** Where it came from, so the screen can say "from the lead". */
  origin: 'pursuit' | 'lead'
  at: string
  actor: { id: string; name: string } | null
  body: string | null
  subject: string | null
  fromStage: { id: string; name: string } | null
  toStage: { id: string; name: string } | null
  /** Set for anything with a due date: a follow-up. */
  task: { owner: { id: string; name: string }; dueOn: string; doneAt: string | null; canComplete: boolean; version: number } | null
  /** Set on a customer's view: which pursuit this belongs to. */
  pursuit: { id: string; name: string } | null
}

const fromThread = (e: ThreadEntry, pursuit: FeedItem['pursuit']): FeedItem => ({
  id: e.id,
  type: e.kind === 'post' ? 'message' : e.kind,
  origin: 'pursuit',
  at: e.createdAt,
  actor: e.actor,
  body: e.body,
  subject: null,
  fromStage: e.fromStage,
  toStage: e.toStage,
  task: null,
  pursuit,
})

const fromActivity = (a: ActivityRecord, origin: FeedItem['origin'], pursuit: FeedItem['pursuit']): FeedItem => ({
  id: a.id,
  type: a.kind,
  origin,
  at: a.createdAt,
  actor: a.createdBy,
  body: a.notes,
  subject: a.subject,
  fromStage: null,
  toStage: null,
  // A lead's own follow-up is not one the territory dashboard counts (it counts customers' follow-ups), so it is shown as history, not as a task.
  task: a.dueOn && origin === 'pursuit' ? { owner: a.assignedTo, dueOn: a.dueOn, doneAt: a.doneAt, canComplete: a.canComplete, version: a.version } : null,
  pursuit,
})

const byTime = (a: FeedItem, b: FeedItem) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1)
export const FEED_PAGE = 300

/** Sample records are left out, as the dashboard leaves them out. At most FEED_PAGE activities per source are read (task order, not newest first): a pursuit with more is a known limit. */
export async function pursuitFeed(t: Queryable, actor: Actor, dealId: string, opts: { includeLead?: boolean } = {}): Promise<FeedItem[]> {
  const deal = await getDeal(t, actor, dealId)
  const own = { id: deal.id, name: deal.name }
  const items: FeedItem[] = []
  // The thread: messages and system events need salesRead, as quotes and orders do on the detail.
  // Stage changes are the pursuit's own history and follow the account rule alone.
  for (const e of await listThread(t, actor, dealId)) {
    if (e.kind === 'stage_change' || actor.caps.salesRead) items.push(fromThread(e, own))
  }
  for (const a of (await listActivities(t, actor, { dealId, limit: FEED_PAGE })).activities.filter((x) => !x.isSample)) items.push(fromActivity(a, 'pursuit', own))
  // What happened on the lead before conversion stays where it was, and shows here only to someone who may read the lead.
  if (deal.sourceLeadId && opts.includeLead !== false) {
    try {
      await getLead(t, actor, deal.sourceLeadId)
      for (const a of (await listActivities(t, actor, { leadId: deal.sourceLeadId, limit: FEED_PAGE })).activities.filter((x) => !x.isSample)) items.push(fromActivity(a, 'lead', own))
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 404) throw e
    }
  }
  return items.sort(byTime).slice(-FEED_PAGE)
}

export interface FeedPost {
  kind: ActivityKind
  subject: string
  notes: string | null
  dueOn: string | null
  assignedTo?: string
}

/** Logs a call, meeting, email, note or task on a pursuit. The account comes from the pursuit, never from the caller. */
export async function logOnPursuit(t: Queryable, actor: Actor, dealId: string, input: FeedPost, ip?: string): Promise<ActivityRecord> {
  const deal = await getDeal(t, actor, dealId)
  if (!deal.canEdit) throw forbidden()
  if (deal.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { subject: 'This pursuit is archived.' } })
  if (input.kind === 'task' && !input.dueOn) throw new HttpError(400, 'Check the highlighted fields.', { fields: { dueOn: 'Give the task a due date.' } })
  return createActivity(t, actor, { ...input, leadId: null, accountId: deal.account.id, contactId: null, dealId }, ip)
}

/**
 * The latest pursuit activity on one customer, for the customer's own page. A person sees it only
 * where they can read the customer (the same rule as the pursuit); messages and system events
 * additionally need salesRead.
 */
export async function customerPursuitFeed(t: Queryable, actor: Actor, accountId: string, limit = 50): Promise<FeedItem[]> {
  const p = new Params([accountId])
  const { rows } = await t.query<{ id: string }>(`SELECT d.id FROM deals d JOIN accounts a ON a.id = d.account_id WHERE a.id = $1 AND d.archived_at IS NULL AND ${accountsVisible(actor, p)} ORDER BY d.updated_at DESC LIMIT 20`, p.values)
  const all: FeedItem[] = []
  for (const r of rows) all.push(...(await pursuitFeed(t, actor, r.id, { includeLead: false })))
  return all.sort(byTime).slice(-limit).reverse()
}
