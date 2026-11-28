import { unlinkMovedActivities } from '../activities/service.ts'
import { accountsManageable, accountsVisible, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { requireManageableAccount } from '../accounts/service.ts'
import { audit } from '../audit/audit.ts'
import { conflict, setClause } from '../versioned.ts'

/**
 * Contacts belong to one account and inherit its row rules: whoever can see the account sees its
 * contacts, and whoever can edit the account can edit them. Moving a contact needs edit rights on
 * both accounts.
 */

export interface ContactRecord {
  id: string
  account: { id: string; name: string; archived: boolean }
  fullName: string
  jobTitle: string | null
  email: string | null
  phone: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

interface Row {
  id: string
  account_id: string
  account_name: string
  account_archived: boolean
  full_name: string
  job_title: string | null
  email: string | null
  phone: string | null
  is_sample: boolean
  version: number
  archived_at: Date | null
  created_at: Date
  updated_at: Date
  can_edit: boolean
}

const toRecord = (r: Row): ContactRecord => ({
  id: r.id,
  account: { id: r.account_id, name: r.account_name, archived: r.account_archived },
  fullName: r.full_name,
  jobTitle: r.job_title,
  email: r.email,
  phone: r.phone,
  isSample: r.is_sample,
  version: r.version,
  archivedAt: r.archived_at ? new Date(r.archived_at).toISOString() : null,
  createdAt: new Date(r.created_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
  canEdit: r.can_edit,
})

const select = (actor: Actor, p: Params) => `
  SELECT c.id, c.account_id, a.name AS account_name, a.archived_at IS NOT NULL AS account_archived,
         c.full_name, c.job_title, c.email, c.phone, c.is_sample, c.version, c.archived_at, c.created_at, c.updated_at,
         (${accountsManageable(actor, p)}) AS can_edit
    FROM contacts c JOIN accounts a ON a.id = c.account_id`

export interface ContactFilter {
  pattern: string | null
  accountId?: string
  archived: boolean
  limit: number
  offset: number
}

/** The WHERE clause of a contact list. Also used for counts. */
export function contactWhere(actor: Actor, p: Params, f: Omit<ContactFilter, 'limit' | 'offset'>): string {
  return [
    accountsVisible(actor, p),
    // An archived account's contacts leave the open lists with it.
    f.archived ? 'c.archived_at IS NOT NULL' : 'c.archived_at IS NULL',
    ...(f.accountId ? [`c.account_id = ${p.add(f.accountId)}`] : f.archived ? [] : ['a.archived_at IS NULL']),
    ...(f.pattern ? [`(c.full_name ILIKE ${p.add(f.pattern)} OR c.email ILIKE ${p.add(f.pattern)} OR c.job_title ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

export async function countContacts(t: Queryable, actor: Actor, f: Omit<ContactFilter, 'limit' | 'offset'>): Promise<number> {
  const p = new Params()
  const { rows } = await t.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM contacts c JOIN accounts a ON a.id = c.account_id WHERE ${contactWhere(actor, p, f)}`,
    p.values,
  )
  return rows[0]!.n
}

export async function listContacts(t: Queryable, actor: Actor, f: ContactFilter) {
  const p = new Params()
  const s = select(actor, p)
  const where = contactWhere(actor, p, f)
  const { rows } = await t.query<Row>(`${s} WHERE ${where} ORDER BY lower(c.full_name), c.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  return { contacts: rows.map(toRecord), total: await countContacts(t, actor, f) }
}

export async function getContact(t: Queryable, actor: Actor, id: string): Promise<ContactRecord> {
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${select(actor, p)} WHERE c.id = $1 AND ${accountsVisible(actor, p)}`, p.values)
  if (!rows[0]) throw notFound('contact')
  return toRecord(rows[0])
}

export interface ContactInput {
  accountId: string
  fullName: string
  jobTitle: string | null
  email: string | null
  phone: string | null
}

const COLUMNS = { accountId: 'account_id', fullName: 'full_name', jobTitle: 'job_title', email: 'email', phone: 'phone' }

/** Contacts are people outside the company, so the log keeps which fields changed, not their values. */
function changedFields(before: ContactRecord | null, patch: Partial<ContactInput>) {
  const out: Record<string, unknown> = {}
  for (const k of ['fullName', 'jobTitle', 'email', 'phone'] as const) {
    if (patch[k] !== undefined && (before === null || (patch[k] ?? null) !== before[k])) out[k] = 'changed'
  }
  if (patch.accountId && before && patch.accountId !== before.account.id) out.accountId = [before.account.id, patch.accountId]
  return out
}

/**
 * Locks accounts FOR SHARE, in id order, so a concurrent flag flip or archive waits for this
 * transaction (or this one waits for it) and the edit check below sees the committed row.
 */
async function lockAccounts(t: Queryable, ids: (string | undefined)[]) {
  for (const id of [...new Set(ids.filter((x): x is string => Boolean(x)))].sort()) {
    await t.query('SELECT 1 FROM accounts WHERE id = $1 FOR SHARE', [id])
  }
}

async function openAccount(t: Queryable, actor: Actor, accountId: string) {
  await lockAccounts(t, [accountId])
  const account = await requireManageableAccount(t, actor, accountId)
  if (account.archivedAt) {
    throw new HttpError(400, 'Check the highlighted fields.', { fields: { accountId: 'That account is archived. Restore it first.' } })
  }
  return account
}

export async function createContact(t: Queryable, actor: Actor, input: ContactInput, ip?: string): Promise<ContactRecord> {
  await openAccount(t, actor, input.accountId)
  return getContact(t, actor, await insertContact(t, actor, input, ip))
}

/**
 * Inserts and logs a contact. Callers have already checked the account: createContact through the
 * actor's edit rights, the CSV import because it created that account in the same transaction.
 */
export async function insertContact(t: Queryable, actor: Actor, input: ContactInput, ip?: string, source?: 'import'): Promise<string> {
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO contacts (account_id, full_name, job_title, email, phone, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.accountId, input.fullName, input.jobTitle, input.email, input.phone, actor.userId],
  )
  const id = rows[0]!.id
  await audit(t, { action: 'contact.created', actorId: actor.userId, targetType: 'contact', targetId: id, changes: { accountId: [null, input.accountId], ...(source ? { source } : {}) }, ip })
  return id
}

export async function updateContact(t: Queryable, actor: Actor, id: string, version: number, patch: Partial<ContactInput>, ip?: string) {
  const { rows: current } = await t.query<{ account_id: string }>('SELECT account_id FROM contacts WHERE id = $1', [id])
  await lockAccounts(t, [current[0]?.account_id, patch.accountId])
  const before = await getContact(t, actor, id)
  if (!before.canEdit) throw forbidden()
  // Moving needs edit rights on the new account too, and it must be open.
  if (patch.accountId && patch.accountId !== before.account.id) await openAccount(t, actor, patch.accountId)
  const { sql, params } = setClause(patch, COLUMNS)
  const { rows } = await t.query(`UPDATE contacts SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])
  if (!rows[0]) throw conflict(await getContact(t, actor, id), 'contact')
  const moved = Boolean(patch.accountId && patch.accountId !== before.account.id)
  if (moved) {
    await unlinkMovedActivities(t, actor.userId, 'contact', id, patch.accountId!, ip)
  }
  await audit(t, { action: moved ? 'contact.moved' : 'contact.updated', actorId: actor.userId, targetType: 'contact', targetId: id, changes: changedFields(before, patch), ip })
  return getContact(t, actor, id)
}

export async function setContactArchived(t: Queryable, actor: Actor, id: string, version: number, archived: boolean, ip?: string) {
  const { rows: current } = await t.query<{ account_id: string }>('SELECT account_id FROM contacts WHERE id = $1', [id])
  await lockAccounts(t, [current[0]?.account_id])
  const before = await getContact(t, actor, id)
  if (!before.canEdit) throw forbidden()
  if (Boolean(before.archivedAt) === archived) {
    if (before.version !== version) throw conflict(before, 'contact')
    return before
  }
  if (!archived && before.account.archived) {
    throw new HttpError(400, 'The account is archived. Restore the account first.')
  }
  const { rows } = await t.query(
    `UPDATE contacts SET archived_at = ${archived ? 'now()' : 'NULL'}, archived_by = ${archived ? '$3' : 'NULL'},
            version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 RETURNING id`,
    archived ? [id, version, actor.userId] : [id, version],
  )
  if (!rows[0]) throw conflict(await getContact(t, actor, id), 'contact')
  await audit(t, { action: archived ? 'contact.archived' : 'contact.restored', actorId: actor.userId, targetType: 'contact', targetId: id, ip })
  return getContact(t, actor, id)
}
