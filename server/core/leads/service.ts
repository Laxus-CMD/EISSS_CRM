import { leadsEditable, leadsVisible, ownerIn, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { assertOwnerAllowed, createAccount, requireEditableAccount, type AccountInput } from '../accounts/service.ts'
import { audit } from '../audit/audit.ts'
import { createContact, getContact } from '../contacts/service.ts'
import { createDeal } from '../deals/service.ts'
import { setAccountRegion } from '../pursuits/regions.ts'
import { addSystemEntry } from '../pursuits/events.ts'
import { conflict, setClause } from '../versioned.ts'

/**
 * Leads: people who might buy, before they are an account. Owned like accounts, with the same
 * scopes. Converting one creates (or picks) an account, a contact and optionally a deal, in one
 * transaction with the lead's own change.
 */

export type LeadStatus = 'new' | 'working' | 'converted' | 'disqualified'

export interface LeadRecord {
  id: string
  fullName: string
  companyName: string | null
  jobTitle: string | null
  email: string | null
  phone: string | null
  source: string | null
  notes: string | null
  status: LeadStatus
  disqualifyReason: string | null
  owner: { id: string; name: string; isActive: boolean }
  converted: { at: string; accountId: string; contactId: string | null; dealId: string | null } | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
  canReassign: boolean
}

interface Row {
  id: string
  full_name: string
  company_name: string | null
  job_title: string | null
  email: string | null
  phone: string | null
  source: string | null
  notes: string | null
  status: LeadStatus
  disqualify_reason: string | null
  owner_id: string
  owner_name: string
  owner_active: boolean
  converted_at: Date | null
  converted_account_id: string | null
  converted_contact_id: string | null
  converted_deal_id: string | null
  is_sample: boolean
  version: number
  archived_at: Date | null
  created_at: Date
  updated_at: Date
  can_edit: boolean
  can_reassign: boolean
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

const toRecord = (r: Row): LeadRecord => ({
  id: r.id,
  fullName: r.full_name,
  companyName: r.company_name,
  jobTitle: r.job_title,
  email: r.email,
  phone: r.phone,
  source: r.source,
  notes: r.notes,
  status: r.status,
  disqualifyReason: r.disqualify_reason,
  owner: { id: r.owner_id, name: r.owner_name, isActive: r.owner_active },
  converted: r.converted_at
    ? { at: iso(r.converted_at)!, accountId: r.converted_account_id!, contactId: r.converted_contact_id, dealId: r.converted_deal_id }
    : null,
  isSample: r.is_sample,
  version: r.version,
  archivedAt: iso(r.archived_at),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
  // Converted leads are history: they stay readable and stop changing.
  canEdit: r.can_edit && r.status !== 'converted',
  canReassign: r.can_reassign && r.status !== 'converted',
})

const select = (actor: Actor, p: Params) => `
  SELECT l.*, o.name AS owner_name, o.is_active AS owner_active,
         (${leadsEditable(actor, p)}) AS can_edit,
         (${ownerIn(actor.caps.accountsReassign, actor, p, 'l.owner_id')}) AS can_reassign
    FROM leads l JOIN users o ON o.id = l.owner_id`

export interface LeadFilter {
  pattern: string | null
  status?: LeadStatus | 'open'
  archived: boolean
  limit: number
  offset: number
}

export function leadWhere(actor: Actor, p: Params, f: Omit<LeadFilter, 'limit' | 'offset'>): string {
  return [
    leadsVisible(actor, p),
    f.archived ? 'l.archived_at IS NOT NULL' : 'l.archived_at IS NULL',
    ...(f.status === 'open' ? ["l.status IN ('new', 'working')"] : f.status ? [`l.status = ${p.add(f.status)}`] : []),
    ...(f.pattern ? [`(l.full_name ILIKE ${p.add(f.pattern)} OR l.company_name ILIKE ${p.add(f.pattern)} OR l.email ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

export async function countLeads(t: Queryable, actor: Actor, f: Omit<LeadFilter, 'limit' | 'offset'>): Promise<number> {
  const p = new Params()
  const { rows } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM leads l WHERE ${leadWhere(actor, p, f)}`, p.values)
  return rows[0]!.n
}

export async function listLeads(t: Queryable, actor: Actor, f: LeadFilter) {
  const p = new Params()
  const s = select(actor, p)
  const where = leadWhere(actor, p, f)
  const { rows } = await t.query<Row>(`${s} WHERE ${where} ORDER BY l.created_at DESC, l.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  return { leads: rows.map(toRecord), total: await countLeads(t, actor, f) }
}

export async function getLead(t: Queryable, actor: Actor, id: string): Promise<LeadRecord> {
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${select(actor, p)} WHERE l.id = $1 AND ${leadsVisible(actor, p)}`, p.values)
  if (!rows[0]) throw notFound('lead')
  return toRecord(rows[0])
}

/** For activities: the lead, only if the actor may see it. */
export const requireVisibleLead = getLead

export interface LeadInput {
  fullName: string
  companyName: string | null
  jobTitle: string | null
  email: string | null
  phone: string | null
  source: string | null
  notes: string | null
  ownerId?: string
  status: 'new' | 'working' | 'disqualified'
  disqualifyReason: string | null
}

const COLUMNS = {
  fullName: 'full_name',
  companyName: 'company_name',
  jobTitle: 'job_title',
  email: 'email',
  phone: 'phone',
  source: 'source',
  notes: 'notes',
  ownerId: 'owner_id',
  status: 'status',
  disqualifyReason: 'disqualify_reason',
}

/** Leads are people outside the company: the log keeps which fields changed, not the values. */
function changes(before: LeadRecord | null, patch: Partial<LeadInput>) {
  const out: Record<string, unknown> = {}
  for (const k of ['fullName', 'companyName', 'jobTitle', 'email', 'phone', 'notes'] as const) {
    if (patch[k] !== undefined && (before === null || (patch[k] ?? null) !== before[k])) out[k] = 'changed'
  }
  if (patch.status !== undefined && patch.status !== before?.status) out.status = [before?.status ?? null, patch.status]
  if (patch.source !== undefined && patch.source !== before?.source) out.source = [before?.source ?? null, patch.source]
  if (patch.ownerId !== undefined && patch.ownerId !== before?.owner.id) out.ownerId = [before?.owner.id ?? null, patch.ownerId]
  return out
}

export async function createLead(t: Queryable, actor: Actor, input: LeadInput, ip?: string): Promise<LeadRecord> {
  if (actor.caps.accountsWrite === 'none') throw forbidden()
  const ownerId = input.ownerId ?? actor.userId
  await assertOwnerAllowed(t, actor, ownerId, actor.caps.accountsWrite)
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO leads (full_name, company_name, job_title, email, phone, source, notes, owner_id, status, disqualify_reason, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [input.fullName, input.companyName, input.jobTitle, input.email, input.phone, input.source, input.notes, ownerId, input.status, input.status === 'disqualified' ? input.disqualifyReason : null, actor.userId],
  )
  const id = rows[0]!.id
  await audit(t, { action: 'lead.created', actorId: actor.userId, targetType: 'lead', targetId: id, changes: changes(null, { ...input, ownerId }), ip })
  return getLead(t, actor, id)
}

export async function updateLead(t: Queryable, actor: Actor, id: string, version: number, patch: Partial<LeadInput>, ip?: string) {
  const before = await getLead(t, actor, id)
  if (before.status === 'converted') throw new HttpError(400, 'This lead was converted. Edit the account or contact instead.')
  const { ownerId, ...fields } = patch
  const changingOwner = ownerId !== undefined && ownerId !== before.owner.id
  if (Object.values(fields).some((v) => v !== undefined) && !before.canEdit) throw forbidden()
  if (changingOwner) {
    if (!before.canReassign) throw new HttpError(403, 'Your roles do not allow giving this lead to someone else.')
    await assertOwnerAllowed(t, actor, ownerId, actor.caps.accountsReassign)
  }
  const status = fields.status ?? before.status
  if (status !== 'disqualified') fields.disqualifyReason = null
  const { sql, params } = setClause({ ...fields, ...(changingOwner ? { ownerId } : {}) }, COLUMNS)
  const { rows } = await t.query(`UPDATE leads SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])
  if (!rows[0]) throw conflict(await getLead(t, actor, id), 'lead')
  await audit(t, { action: changingOwner && !Object.keys(fields).length ? 'lead.reassigned' : 'lead.updated', actorId: actor.userId, targetType: 'lead', targetId: id, changes: changes(before, patch), ip })
  return getLead(t, actor, id)
}

export async function setLeadArchived(t: Queryable, actor: Actor, id: string, version: number, archived: boolean, ip?: string) {
  const before = await getLead(t, actor, id)
  // Converted leads are history and stay as they are.
  if (before.status === 'converted') throw new HttpError(400, 'A converted lead stays as a record of where the account came from.')
  if (!before.canEdit) throw forbidden()
  if (Boolean(before.archivedAt) === archived) {
    if (before.version !== version) throw conflict(before, 'lead')
    return before
  }
  const { rows } = await t.query(
    `UPDATE leads SET archived_at = ${archived ? 'now()' : 'NULL'}, archived_by = ${archived ? '$3' : 'NULL'}, version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 RETURNING id`,
    archived ? [id, version, actor.userId] : [id, version],
  )
  if (!rows[0]) throw conflict(await getLead(t, actor, id), 'lead')
  await audit(t, { action: archived ? 'lead.archived' : 'lead.restored', actorId: actor.userId, targetType: 'lead', targetId: id, ip })
  return getLead(t, actor, id)
}

export interface ConvertInput {
  version: number
  /** A new account from the lead's company, or one the actor can already edit. */
  account: { mode: 'new'; name: string; isCustomer: boolean; isSupplier: boolean } | { mode: 'existing'; accountId: string }
  createContact: boolean
  /** An existing contact on the chosen account, instead of creating one from the lead. */
  contactId?: string | null
  /** For a new account: where it is, which gives its territory. */
  regionId?: string | null
  /** Chosen by the screen once per attempt. A repeat of the same id after success returns the first result. */
  requestId?: string | null
  deal: { name: string; stageId: string; amountMinor: number | null; expectedCloseOn: string | null } | null
}

/**
 * Turns a lead into an account (new or existing), a contact and optionally a deal. Everything,
 * including the lead's own status change, commits together or not at all. A second convert from
 * the same version (a double click or a retry) gets a conflict and creates nothing.
 */
async function converted(t: Queryable, actor: Actor, id: string, replayed: boolean) {
  const lead = await getLead(t, actor, id)
  return { lead, accountId: lead.converted!.accountId, contactId: lead.converted!.contactId, dealId: lead.converted!.dealId, replayed }
}

export async function convertLead(t: Queryable, actor: Actor, id: string, input: ConvertInput, ip?: string) {
  const lead = await getLead(t, actor, id)
  if (lead.status === 'converted') return replayOrConflict(t, actor, lead, input)
  if (lead.archivedAt) throw new HttpError(400, 'Restore the lead before converting it.')
  if (!lead.canEdit) throw forbidden()
  // Claim the lead first, so a parallel convert stops here before it creates anything.
  const claimed = await t.query('UPDATE leads SET version = version + 1, updated_at = now() WHERE id = $1 AND version = $2 RETURNING id', [id, input.version])
  if (!claimed.rows[0]) {
    const now = await getLead(t, actor, id)
    if (now.status === 'converted') return replayOrConflict(t, actor, now, input)
    throw conflict(now, 'lead')
  }

  let accountId: string
  if (input.account.mode === 'existing') {
    const a = await requireEditableAccount(t, actor, input.account.accountId)
    if (a.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { accountId: 'That account is archived.' } })
    accountId = a.id
  } else {
    const account: AccountInput = {
      name: input.account.name,
      isCustomer: input.account.isCustomer,
      isSupplier: input.account.isSupplier,
      ownerId: lead.owner.id,
      phone: null,
      email: null,
      website: null,
      notes: lead.source ? `From lead (source: ${lead.source}).` : 'From a lead.',
    }
    const created = await createAccount(t, actor, account, ip)
    accountId = created.id
    if (input.regionId) await setAccountRegion(t, actor, accountId, created.version, input.regionId, ip)
  }
  let contactId: string | null = null
  if (input.contactId) {
    const c = await getContact(t, actor, input.contactId)
    if (c.account.id !== accountId) throw new HttpError(400, 'Check the highlighted fields.', { fields: { contactId: 'That contact is on another account.' } })
    contactId = c.id
  } else if (input.createContact) {
    contactId = (await createContact(t, actor, { accountId, fullName: lead.fullName, jobTitle: lead.jobTitle, email: lead.email, phone: lead.phone }, ip)).id
  }
  const dealId = input.deal
    ? (await createDeal(t, actor, { accountId, ownerId: lead.owner.id, ...input.deal, lostReason: null, sourceLeadId: id }, ip)).id
    : null
  if (dealId) await addSystemEntry(t, dealId, actor.userId, 'Converted from a lead.')

  try {
  await t.query(
    `UPDATE leads SET status = 'converted', converted_at = now(), converted_by = $5, convert_request_id = $6,
            converted_account_id = $2, converted_contact_id = $3, converted_deal_id = $4, disqualify_reason = NULL
      WHERE id = $1`,
    [id, accountId, contactId, dealId, actor.userId, input.requestId ?? null],
  )
  } catch (err) {
    // The same request id on another lead: never reuse an id for a different conversion.
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'That request id was already used for another conversion.')
    throw err
  }
  await audit(t, {
    action: 'lead.converted',
    actorId: actor.userId,
    targetType: 'lead',
    targetId: id,
    changes: { status: [lead.status, 'converted'], accountId: [null, accountId], contactId: [null, contactId], dealId: [null, dealId] },
    ip,
  })
  return { lead: await getLead(t, actor, id), accountId, contactId, dealId, replayed: false }
}

/** The same request repeated after success gets the first answer; anything else on a converted lead is a conflict. */
async function replayOrConflict(t: Queryable, actor: Actor, lead: { id: string }, input: ConvertInput) {
  if (input.requestId) {
    const { rows } = await t.query<{ same: boolean }>('SELECT (convert_request_id = $2 AND converted_by = $3) AS same FROM leads WHERE id = $1', [lead.id, input.requestId, actor.userId])
    if (rows[0]?.same) return converted(t, actor, lead.id, true)
  }
  throw conflict(await getLead(t, actor, lead.id), 'lead')
}
