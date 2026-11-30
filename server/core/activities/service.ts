import { DAYS_AFTER_TODAY_IN_WEEK, dayNumber, type DueGroup } from '../../../shared/due.ts'
import { accountsEditable, accountsVisible, leadsEditable, leadsVisible, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import { loadActor, type Actor } from '../../sessions.ts'
import { getAccount } from '../accounts/service.ts'
import { audit } from '../audit/audit.ts'
import { getContact } from '../contacts/service.ts'
import { getDeal } from '../deals/service.ts'
import { getLead } from '../leads/service.ts'
import { conflict, setClause } from '../versioned.ts'

/**
 * Calls, emails, meetings, notes and tasks. One with a due date is a follow-up until it is done.
 * Each belongs to a lead, or to an account (with an optional contact or deal on it), and follows
 * that record's row rules. The person it is assigned to can always see and close it.
 */

export type ActivityKind = 'call' | 'email' | 'meeting' | 'note' | 'task'

export interface ActivityRecord {
  id: string
  kind: ActivityKind
  subject: string
  notes: string | null
  lead: { id: string; name: string } | null
  account: { id: string; name: string } | null
  contact: { id: string; name: string } | null
  deal: { id: string; name: string } | null
  dueOn: string | null
  assignedTo: { id: string; name: string }
  /** Who logged it. Null only for a record whose author was never kept. */
  createdBy: { id: string; name: string } | null
  doneAt: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  canEdit: boolean
  canComplete: boolean
}

interface Row {
  id: string
  kind: ActivityKind
  subject: string
  notes: string | null
  lead_id: string | null
  lead_name: string | null
  account_id: string | null
  account_name: string | null
  contact_id: string | null
  contact_name: string | null
  deal_id: string | null
  deal_name: string | null
  due_on: string | null
  assigned_to: string
  assignee_name: string
  created_by: string | null
  creator_name: string | null
  done_at: Date | null
  is_sample: boolean
  version: number
  archived_at: Date | null
  created_at: Date
  can_edit: boolean
  can_complete: boolean
}

const ref = (id: string | null, name: string | null) => (id ? { id, name: name! } : null)

const toRecord = (r: Row): ActivityRecord => ({
  id: r.id,
  kind: r.kind,
  subject: r.subject,
  notes: r.notes,
  lead: ref(r.lead_id, r.lead_name),
  account: ref(r.account_id, r.account_name),
  contact: ref(r.contact_id, r.contact_name),
  deal: ref(r.deal_id, r.deal_name),
  dueOn: r.due_on,
  assignedTo: { id: r.assigned_to, name: r.assignee_name },
  createdBy: ref(r.created_by, r.creator_name),
  doneAt: r.done_at ? new Date(r.done_at).toISOString() : null,
  isSample: r.is_sample,
  version: r.version,
  archivedAt: r.archived_at ? new Date(r.archived_at).toISOString() : null,
  createdAt: new Date(r.created_at).toISOString(),
  canEdit: r.can_edit,
  canComplete: r.can_complete,
})

/** Visible: through its lead or account. */
function visible(actor: Actor, p: Params): string {
  return `((x.lead_id IS NOT NULL AND ${leadsVisible(actor, p)}) OR (x.account_id IS NOT NULL AND ${accountsVisible(actor, p)}))`
}
/** Editable: by whoever can edit its lead or account. */
function editable(actor: Actor, p: Params): string {
  return `((x.lead_id IS NOT NULL AND ${leadsEditable(actor, p)}) OR (x.account_id IS NOT NULL AND ${accountsEditable(actor, p)}))`
}

const FROM = `FROM activities x
  LEFT JOIN leads l ON l.id = x.lead_id
  LEFT JOIN accounts a ON a.id = x.account_id`

const select = (actor: Actor, p: Params) => `
  SELECT x.id, x.kind, x.subject, x.notes, x.lead_id, l.full_name AS lead_name, x.account_id, a.name AS account_name,
         c.id AS contact_id, c.full_name AS contact_name, d.id AS deal_id, d.name AS deal_name,
         to_char(x.due_on, 'YYYY-MM-DD') AS due_on, x.assigned_to, u.name AS assignee_name, x.created_by, cu.name AS creator_name, x.done_at,
         x.is_sample, x.version, x.archived_at, x.created_at,
         ${editable(actor, p)} AS can_edit,
         x.assigned_to = ${p.add(actor.userId)} AS can_complete
    ${FROM}
    LEFT JOIN contacts c ON c.id = x.contact_id AND c.account_id = x.account_id
    LEFT JOIN deals d ON d.id = x.deal_id AND d.account_id = x.account_id
    JOIN users u ON u.id = x.assigned_to
    LEFT JOIN users cu ON cu.id = x.created_by`

export interface ActivityFilter {
  leadId?: string
  accountId?: string
  dealId?: string
  /** Only open follow-ups assigned to the actor. */
  mine?: boolean
  open?: boolean
  limit: number
}

export function activityWhere(actor: Actor, p: Params, f: Omit<ActivityFilter, 'limit'>): string {
  return [
    visible(actor, p),
    'x.archived_at IS NULL',
    ...(f.leadId ? [`x.lead_id = ${p.add(f.leadId)}`] : []),
    ...(f.accountId ? [`x.account_id = ${p.add(f.accountId)}`] : []),
    ...(f.dealId ? [`EXISTS (SELECT 1 FROM deals linked WHERE linked.id = ${p.add(f.dealId)} AND linked.id = x.deal_id AND linked.account_id = x.account_id)`] : []),
    ...(f.mine ? [`x.assigned_to = ${p.add(actor.userId)}`] : []),
    ...(f.open ? ['x.done_at IS NULL AND x.due_on IS NOT NULL'] : []),
  ].join(' AND ')
}

export async function listActivities(t: Queryable, actor: Actor, f: ActivityFilter) {
  const p = new Params()
  const s = select(actor, p)
  const where = activityWhere(actor, p, f)
  const { rows } = await t.query<Row>(
    `${s} WHERE ${where} ORDER BY x.done_at IS NOT NULL, x.due_on NULLS LAST, x.created_at DESC LIMIT ${p.add(f.limit)}`,
    p.values,
  )
  const c = new Params()
  const { rows: n } = await t.query<{ n: number }>(`SELECT count(*)::int AS n ${FROM} WHERE ${activityWhere(actor, c, f)}`, c.values)
  return { activities: rows.map(toRecord), total: n[0]!.n }
}

export async function getActivity(t: Queryable, actor: Actor, id: string): Promise<ActivityRecord> {
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${select(actor, p)} WHERE x.id = $1 AND ${visible(actor, p)}`, p.values)
  if (!rows[0]) throw notFound('activity')
  return toRecord(rows[0])
}

export interface ActivityInput {
  kind: ActivityKind
  subject: string
  notes: string | null
  leadId: string | null
  accountId: string | null
  contactId: string | null
  dealId: string | null
  dueOn: string | null
  assignedTo?: string
}

/** Checks the parent records and that the assignee can see them. */
async function checkLinks(t: Queryable, actor: Actor, input: Pick<ActivityInput, 'leadId' | 'accountId' | 'contactId' | 'dealId'> & { assignedTo: string }) {
  if (Boolean(input.leadId) === Boolean(input.accountId)) {
    throw new HttpError(400, 'Check the highlighted fields.', { fields: { accountId: 'Link it to a lead or to an account.' } })
  }
  if (input.leadId) {
    const lead = await getLead(t, actor, input.leadId)
    if (!lead.canEdit) throw forbidden()
    if (input.contactId || input.dealId) throw new HttpError(400, 'A lead has no contacts or deals yet.')
  } else {
    const account = await getAccount(t, actor, input.accountId!)
    if (!account.canEdit) throw forbidden()
    // Coordinate with account moves on the same child rows.
    if (input.contactId) await t.query('SELECT id FROM contacts WHERE id = $1 FOR SHARE', [input.contactId])
    if (input.dealId) await t.query('SELECT id FROM deals WHERE id = $1 FOR SHARE', [input.dealId])
    if (input.contactId && (await getContact(t, actor, input.contactId)).account.id !== account.id) {
      throw new HttpError(400, 'Check the highlighted fields.', { fields: { contactId: 'That contact is on another account.' } })
    }
    if (input.dealId && (await getDeal(t, actor, input.dealId)).account.id !== account.id) {
      throw new HttpError(400, 'Check the highlighted fields.', { fields: { dealId: 'That deal is on another account.' } })
    }
  }
  if (input.assignedTo !== actor.userId) {
    // The assignee must be able to see what they are asked to follow up.
    const assignee = await loadActor(t, input.assignedTo)
    if (!assignee) throw new HttpError(400, 'Check the highlighted fields.', { fields: { assignedTo: 'Pick an active person.' } })
    try {
      if (input.leadId) await getLead(t, assignee, input.leadId)
      else await getAccount(t, assignee, input.accountId!)
    } catch {
      throw new HttpError(400, 'Check the highlighted fields.', { fields: { assignedTo: 'They cannot see this record.' } })
    }
  }
}

/** Notes and subjects can name people outside the company, so the log keeps which fields changed. */
function changes(before: ActivityRecord | null, patch: Partial<ActivityInput>) {
  const out: Record<string, unknown> = {}
  if (patch.subject !== undefined && patch.subject !== before?.subject) out.subject = 'changed'
  if (patch.notes !== undefined && (patch.notes ?? null) !== (before?.notes ?? null)) out.notes = 'changed'
  if (patch.dueOn !== undefined && (patch.dueOn ?? null) !== (before?.dueOn ?? null)) out.dueOn = [before?.dueOn ?? null, patch.dueOn ?? null]
  if (patch.kind !== undefined && patch.kind !== before?.kind) out.kind = [before?.kind ?? null, patch.kind]
  if (patch.assignedTo !== undefined && patch.assignedTo !== before?.assignedTo.id) out.assignedTo = [before?.assignedTo.id ?? null, patch.assignedTo]
  return out
}

export async function createActivity(t: Queryable, actor: Actor, input: ActivityInput, ip?: string): Promise<ActivityRecord> {
  const assignedTo = input.assignedTo ?? actor.userId
  await checkLinks(t, actor, { ...input, assignedTo })
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO activities (kind, subject, notes, lead_id, account_id, contact_id, deal_id, due_on, assigned_to, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [input.kind, input.subject, input.notes, input.leadId, input.accountId, input.contactId, input.dealId, input.dueOn, assignedTo, actor.userId],
  )
  const id = rows[0]!.id
  await audit(t, { action: 'activity.created', actorId: actor.userId, targetType: 'activity', targetId: id, changes: changes(null, { ...input, assignedTo }), ip })
  return getActivity(t, actor, id)
}

const COLUMNS = { kind: 'kind', subject: 'subject', notes: 'notes', dueOn: 'due_on', assignedTo: 'assigned_to', contactId: 'contact_id', dealId: 'deal_id' }

export async function updateActivity(t: Queryable, actor: Actor, id: string, version: number, patch: Partial<ActivityInput>, ip?: string) {
  const before = await getActivity(t, actor, id)
  if (!before.canEdit) throw forbidden()
  if (patch.assignedTo !== undefined || patch.contactId !== undefined || patch.dealId !== undefined) {
    await checkLinks(t, actor, {
      leadId: before.lead?.id ?? null,
      accountId: before.account?.id ?? null,
      contactId: patch.contactId !== undefined ? patch.contactId : (before.contact?.id ?? null),
      dealId: patch.dealId !== undefined ? patch.dealId : (before.deal?.id ?? null),
      assignedTo: patch.assignedTo ?? before.assignedTo.id,
    })
  }
  const fields = { ...patch }
  delete fields.leadId
  delete fields.accountId
  const { sql, params } = setClause(fields, COLUMNS)
  const { rows } = await t.query(`UPDATE activities SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])
  if (!rows[0]) throw conflict(await getActivity(t, actor, id), 'activity')
  await audit(t, { action: 'activity.updated', actorId: actor.userId, targetType: 'activity', targetId: id, changes: changes(before, patch), ip })
  return getActivity(t, actor, id)
}

/** Done and not done. Versioned, so Undo from an old tab cannot reopen something closed since. */
export async function setDone(t: Queryable, actor: Actor, id: string, version: number, done: boolean, ip?: string) {
  const before = await getActivity(t, actor, id)
  if (!before.canEdit && !before.canComplete) throw forbidden()
  const { rows } = await t.query(
    `UPDATE activities SET done_at = ${done ? 'now()' : 'NULL'}, done_by = ${done ? '$3' : 'NULL'}, version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 RETURNING id`,
    done ? [id, version, actor.userId] : [id, version],
  )
  if (!rows[0]) throw conflict(await getActivity(t, actor, id), 'activity')
  await audit(t, { action: done ? 'activity.done' : 'activity.reopened', actorId: actor.userId, targetType: 'activity', targetId: id, ip })
  return getActivity(t, actor, id)
}

export async function setActivityArchived(t: Queryable, actor: Actor, id: string, version: number, ip?: string) {
  const before = await getActivity(t, actor, id)
  if (!before.canEdit) throw forbidden()
  const { rows } = await t.query(
    'UPDATE activities SET archived_at = now(), archived_by = $3, version = version + 1, updated_at = now() WHERE id = $1 AND version = $2 RETURNING id',
    [id, version, actor.userId],
  )
  if (!rows[0]) throw conflict(await getActivity(t, actor, id), 'activity')
  await audit(t, { action: 'activity.archived', actorId: actor.userId, targetType: 'activity', targetId: id, ip })
}

/** Open follow-ups assigned to the actor that they can still see, for Overview's due work. */
export async function myFollowUps(t: Queryable, actor: Actor, now: Date, timeZone: string, limit: number) {
  const today = new Date(dayNumber(now, timeZone) * 86_400_000).toISOString().slice(0, 10)
  const p = new Params([today])
  const selection = select(actor, p)
  const where = activityWhere(actor, p, { mine: true, open: true })
  const { rows } = await t.query<Row & { overdue: number; today: number; this_week: number; later: number }>(
    `SELECT matched.*,
            count(*) FILTER (WHERE due_on::date < $1::date) OVER ()::int AS overdue,
            count(*) FILTER (WHERE due_on::date = $1::date) OVER ()::int AS today,
            count(*) FILTER (WHERE due_on::date BETWEEN $1::date + 1 AND $1::date + ${DAYS_AFTER_TODAY_IN_WEEK}) OVER ()::int AS this_week,
            count(*) FILTER (WHERE due_on::date > $1::date + ${DAYS_AFTER_TODAY_IN_WEEK}) OVER ()::int AS later
       FROM (${selection} WHERE ${where}) matched
      ORDER BY due_on, created_at DESC, id
      LIMIT ${p.add(limit)}`,
    p.values,
  )
  const r = rows[0]
  const counts: Record<DueGroup, number> = { overdue: r?.overdue ?? 0, today: r?.today ?? 0, 'this-week': r?.this_week ?? 0, later: r?.later ?? 0 }
  return { activities: rows.map(toRecord), counts, total: counts.overdue + counts.today + counts['this-week'] + counts.later }
}

/**
 * When a contact or deal moves to another account, its activities on the old account lose that link.
 * Contacts and deals call this instead of writing to activities themselves, so each change is audited.
 */
export async function unlinkMovedActivities(t: Queryable, actorId: string, link: 'contact' | 'deal', linkId: string, newAccountId: string, ip?: string) {
  const column = link === 'contact' ? 'contact_id' : 'deal_id'
  const { rows } = await t.query<{ id: string }>(
    `UPDATE activities SET ${column} = NULL, version = version + 1, updated_at = now() WHERE ${column} = $1 AND account_id <> $2 RETURNING id`,
    [linkId, newAccountId],
  )
  for (const r of rows) {
    await audit(t, { action: 'activity.unlinked', actorId, targetType: 'activity', targetId: r.id, changes: { [link === 'contact' ? 'contactId' : 'dealId']: [linkId, null] }, ip })
  }
}
