import type { Scope } from '../../../shared/access.ts'
import { accountsEditable, accountsManageable, accountsVisible, ownerIn, Params } from '../../access/scope.ts'
import type { Queryable } from '../../db.ts'
import { forbidden, HttpError, notFound } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { audit, diff } from '../audit/audit.ts'
import { conflict, setClause } from '../versioned.ts'

/**
 * Accounts: customer and supplier companies. Other modules reach accounts only through these
 * functions, never by writing the table.
 */

export interface AccountRecord {
  id: string
  name: string
  isCustomer: boolean
  isSupplier: boolean
  owner: { id: string; name: string; isActive: boolean }
  phone: string | null
  email: string | null
  website: string | null
  notes: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  /** Open (not archived) contacts. */
  contactCount: number
  /** What this actor may do with it, worked out by the same rules the API enforces. */
  /** Edit as sales: the rule deals, activities and leads use. Never true for supplier-only work by operations. */
  canEdit: boolean
  /** Edit, archive and restore in the accounts module, with contacts. Adds supplier-only accounts for suppliersWrite. */
  canManage: boolean
  canReassign: boolean
}

interface Row {
  id: string
  name: string
  is_customer: boolean
  is_supplier: boolean
  owner_id: string
  owner_name: string
  owner_active: boolean
  phone: string | null
  email: string | null
  website: string | null
  notes: string | null
  is_sample: boolean
  version: number
  archived_at: Date | null
  created_at: Date
  updated_at: Date
  contact_count: number
  can_edit: boolean
  can_manage: boolean
  can_reassign: boolean
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

const toRecord = (r: Row): AccountRecord => ({
  id: r.id,
  name: r.name,
  isCustomer: r.is_customer,
  isSupplier: r.is_supplier,
  owner: { id: r.owner_id, name: r.owner_name, isActive: r.owner_active },
  phone: r.phone,
  email: r.email,
  website: r.website,
  notes: r.notes,
  isSample: r.is_sample,
  version: r.version,
  archivedAt: iso(r.archived_at),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
  contactCount: r.contact_count,
  canEdit: r.can_edit,
  canManage: r.can_manage,
  canReassign: r.can_reassign,
})

/** The SELECT for accounts, with the actor's rights worked out per row. */
function selectAccounts(actor: Actor, p: Params): string {
  return `SELECT a.id, a.name, a.is_customer, a.is_supplier, a.owner_id, o.name AS owner_name, o.is_active AS owner_active,
                 a.phone, a.email, a.website, a.notes, a.is_sample, a.version, a.archived_at, a.created_at, a.updated_at,
                 (SELECT count(*)::int FROM contacts c WHERE c.account_id = a.id AND c.archived_at IS NULL) AS contact_count,
                 (${accountsEditable(actor, p)}) AS can_edit,
                 (${accountsManageable(actor, p)}) AS can_manage,
                 (${ownerIn(actor.caps.accountsReassign, actor, p, 'a.owner_id')}) AS can_reassign
            FROM accounts a JOIN users o ON o.id = a.owner_id`
}

export type AccountKind = 'customer' | 'supplier'

export interface AccountFilter {
  pattern: string | null
  kind?: AccountKind
  archived: boolean
  ownerId?: string
  limit: number
  offset: number
}

/** The WHERE clause of an account list. Also used for counts, so both always agree. */
export function accountWhere(actor: Actor, p: Params, f: Omit<AccountFilter, 'limit' | 'offset'>): string {
  return [
    accountsVisible(actor, p),
    f.archived ? 'a.archived_at IS NOT NULL' : 'a.archived_at IS NULL',
    ...(f.pattern ? [`(a.name ILIKE ${p.add(f.pattern)} OR a.email ILIKE ${p.add(f.pattern)})`] : []),
    ...(f.kind === 'customer' ? ['a.is_customer'] : f.kind === 'supplier' ? ['a.is_supplier'] : []),
    ...(f.ownerId ? [`a.owner_id = ${p.add(f.ownerId)}`] : []),
  ].join(' AND ')
}

export async function countAccounts(t: Queryable, actor: Actor, f: Omit<AccountFilter, 'limit' | 'offset'>): Promise<number> {
  const p = new Params()
  const { rows } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM accounts a WHERE ${accountWhere(actor, p, f)}`, p.values)
  return rows[0]!.n
}

export async function listAccounts(t: Queryable, actor: Actor, f: AccountFilter) {
  const p = new Params()
  const select = selectAccounts(actor, p)
  const where = accountWhere(actor, p, f)
  const { rows } = await t.query<Row>(
    `${select} WHERE ${where} ORDER BY lower(a.name), a.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`,
    p.values,
  )
  return { accounts: rows.map(toRecord), total: await countAccounts(t, actor, f) }
}

/**
 * One account, if the actor may see it. Out-of-scope and missing look the same (404), so the
 * answer never tells anyone an account exists.
 */
export async function getAccount(t: Queryable, actor: Actor, id: string, opts: { lock?: boolean } = {}): Promise<AccountRecord> {
  if (opts.lock) await t.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [id])
  const p = new Params([id])
  const { rows } = await t.query<Row>(`${selectAccounts(actor, p)} WHERE a.id = $1 AND ${accountsVisible(actor, p)}`, p.values)
  if (!rows[0]) throw notFound('account')
  return toRecord(rows[0])
}

/** For other modules (contacts now; deals, invoices and orders later): the account, only if the actor may edit it. */
export async function requireEditableAccount(t: Queryable, actor: Actor, id: string): Promise<AccountRecord> {
  const a = await getAccount(t, actor, id)
  if (!a.canEdit) throw forbidden()
  return a
}

/** For contacts: the account, only if the actor may manage it (sales edit rights, or suppliersWrite on a supplier-only account). */
export async function requireManageableAccount(t: Queryable, actor: Actor, id: string): Promise<AccountRecord> {
  const a = await getAccount(t, actor, id)
  if (!a.canManage) throw forbidden()
  return a
}

/**
 * For accounting: the account a document is for, if the actor may see it (404 otherwise), it is
 * open and it is the right side (a customer for invoices and receipts, a supplier for the rest).
 * Accounting never reads the accounts table itself.
 */
export async function requireBillableAccount(t: Queryable, actor: Actor, id: string, side: AccountKind): Promise<AccountRecord> {
  const a = await getAccount(t, actor, id)
  if (a.archivedAt) throw new HttpError(400, 'Check the highlighted fields.', { fields: { accountId: 'This account is archived. Restore it first.' } })
  if (side === 'customer' ? !a.isCustomer : !a.isSupplier) {
    throw new HttpError(400, 'Check the highlighted fields.', { fields: { accountId: `This document needs an account marked as a ${side}.` } })
  }
  return a
}

/**
 * For accounting: the names of accounts, in one query. An account the actor may not see (or that
 * does not exist) is missing from the answer, so callers show no name rather than leak one.
 */
export async function accountNames(t: Queryable, actor: Actor, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const p = new Params([[...new Set(ids)]])
  const { rows } = await t.query<{ id: string; name: string }>(
    `SELECT a.id, a.name FROM accounts a WHERE a.id = ANY($1::uuid[]) AND ${accountsVisible(actor, p)}`, p.values)
  return new Map(rows.map((r) => [r.id, r.name]))
}

/**
 * For accounting: the ids of every account the actor may see, archived ones included (they can
 * still owe money). null means the scope is all, so callers need no filter.
 */
export async function accountIdsInScope(t: Queryable, actor: Actor): Promise<string[] | null> {
  if (actor.caps.accountsRead === 'all') return null
  const p = new Params()
  const { rows } = await t.query<{ id: string }>(`SELECT a.id FROM accounts a WHERE ${accountsVisible(actor, p)} ORDER BY a.id`, p.values)
  return rows.map((r) => r.id)
}

/** Owners must be active users who work accounts. A supplier-only account may also be owned by operations. */
const OWNER_ROLES = ['sales_rep', 'sales_manager', 'director']
async function ownerHoldsRole(t: Queryable, userId: string, roles: string[]): Promise<boolean> {
  const { rows } = await t.query(
    'SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND r.key = ANY($2::text[])',
    [userId, roles],
  )
  return rows.length > 0
}

export type OwnerKind = 'sales' | 'supplier'
const ownerRoles = (kind: OwnerKind) => (kind === 'supplier' ? [...OWNER_ROLES, 'operations'] : OWNER_ROLES)

/** Who this actor may make the owner of an account: within their reassign or write scope. */
export async function ownerCandidates(t: Queryable, actor: Actor, kind: OwnerKind = 'sales') {
  const scope = actor.caps.accountsReassign !== 'none' ? actor.caps.accountsReassign : actor.caps.accountsWrite
  if (scope === 'none') return []
  const p = new Params()
  const { rows } = await t.query<{ id: string; name: string; email: string }>(
    `SELECT u.id, u.name, u.email FROM users u
      WHERE u.is_active
        AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.key = ANY(${p.add(ownerRoles(kind))}::text[]))
        AND ${ownerIn(scope, actor, p, 'u.id')}
      ORDER BY lower(u.name), u.id`,
    p.values,
  )
  return rows
}

export async function assertOwnerAllowed(t: Queryable, actor: Actor, ownerId: string, scope: Scope, kind: OwnerKind = 'sales') {
  const p = new Params([ownerId])
  const { rows } = await t.query<{ ok: boolean }>(
    `SELECT (${ownerIn(scope, actor, p, 'u.id')}) AS ok FROM users u
      WHERE u.id = $1 AND u.is_active
        AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.key = ANY(${p.add(ownerRoles(kind))}::text[]))`,
    p.values,
  )
  if (!rows[0]) throw new HttpError(400, 'Check the highlighted fields.', { fields: { ownerId: 'Pick an active person who works accounts.' } })
  if (!rows[0].ok) throw new HttpError(403, 'You can only give accounts to people in your team.', { fields: { ownerId: 'Not in your team.' } })
}

export interface AccountInput {
  name: string
  isCustomer: boolean
  isSupplier: boolean
  ownerId?: string
  phone: string | null
  email: string | null
  website: string | null
  notes: string | null
}

const isSupplierOnly = (a: { isCustomer: boolean; isSupplier: boolean }) => a.isSupplier && !a.isCustomer

const COLUMNS = {
  name: 'name',
  isCustomer: 'is_customer',
  isSupplier: 'is_supplier',
  ownerId: 'owner_id',
  phone: 'phone',
  email: 'email',
  website: 'website',
  notes: 'notes',
}

/** Account fields are company data, so values are logged, except free-text notes. */
function auditChanges(before: AccountRecord, patch: Partial<AccountInput>) {
  const flat = { ...before, ownerId: before.owner.id }
  const out: Record<string, unknown> = diff(flat, patch, ['name', 'isCustomer', 'isSupplier', 'ownerId', 'phone', 'email', 'website'])
  if (patch.notes !== undefined && (patch.notes ?? null) !== before.notes) out.notes = 'changed'
  return out
}

export async function createAccount(t: Queryable, actor: Actor, input: AccountInput, ip?: string): Promise<AccountRecord> {
  // A rep's write scope is "own", so their new accounts are always their own. Managers may pick
  // anyone in their team.
  // Operations has no sales write scope, so it may only add supplier-only accounts it owns.
  let scope = actor.caps.accountsWrite
  if (scope === 'none' && actor.caps.suppliersWrite) {
    if (!isSupplierOnly(input)) throw new HttpError(403, 'Operations can only add supplier accounts.', { fields: { isCustomer: 'Operations can only add suppliers.' } })
    scope = 'own'
  }
  const id = await insertAccount(t, actor, input, scope, ip)
  return getAccount(t, actor, id)
}

/**
 * Inserts an account whose owner falls in `scope`, and logs it. createAccount passes the actor's
 * write scope. The CSV import passes their import scope, which for an admin is "all" even though
 * an admin cannot read accounts. It returns only the id, never the record.
 */
export async function insertAccount(t: Queryable, actor: Actor, input: AccountInput, scope: Scope, ip?: string, source?: 'import'): Promise<string> {
  if (scope === 'none') throw forbidden()
  const ownerId = input.ownerId ?? actor.userId
  await assertOwnerAllowed(t, actor, ownerId, scope, isSupplierOnly(input) ? 'supplier' : 'sales')
  const { rows } = await t.query<{ id: string }>(
    `INSERT INTO accounts (name, is_customer, is_supplier, owner_id, phone, email, website, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [input.name, input.isCustomer, input.isSupplier, ownerId, input.phone, input.email, input.website, input.notes, actor.userId],
  )
  const id = rows[0]!.id
  await audit(t, {
    action: 'account.created',
    actorId: actor.userId,
    targetType: 'account',
    targetId: id,
    changes: { name: [null, input.name], ownerId: [null, ownerId], isCustomer: [null, input.isCustomer], isSupplier: [null, input.isSupplier], ...(source ? { source } : {}) },
    ip,
  })
  return id
}

export async function updateAccount(t: Queryable, actor: Actor, id: string, version: number, patch: Partial<AccountInput>, ip?: string) {
  const before = await getAccount(t, actor, id)
  const { ownerId, ...fields } = patch
  const changingOwner = ownerId !== undefined && ownerId !== before.owner.id
  const changingFields = Object.values(fields).some((v) => v !== undefined)
  if (changingFields && !before.canManage) throw forbidden()
  const merged = { isCustomer: before.isCustomer, isSupplier: before.isSupplier, ...fields }
  if (!merged.isCustomer && !merged.isSupplier) {
    throw new HttpError(400, 'Check the highlighted fields.', { fields: { isCustomer: 'An account is a customer, a supplier or both.' } })
  }
  // Someone who can manage this account only through suppliersWrite keeps it supplier-only.
  if (changingFields && !before.canEdit && !isSupplierOnly(merged)) {
    throw new HttpError(403, 'Operations can only keep supplier accounts. Customers belong to sales.', { fields: { isCustomer: 'Operations cannot add the customer flag.' } })
  }
  // The owner rule follows the account as it will be, not as it was.
  const kind: OwnerKind = isSupplierOnly(merged) ? 'supplier' : 'sales'
  if (changingOwner) {
    if (!before.canReassign) throw new HttpError(403, 'Your roles do not allow giving this account to someone else.')
    await assertOwnerAllowed(t, actor, ownerId, actor.caps.accountsReassign, kind)
  } else if (kind === 'sales' && isSupplierOnly(before) && !(await ownerHoldsRole(t, before.owner.id, OWNER_ROLES))) {
    // A supplier-only account owned by operations cannot become a customer account without a sales owner.
    throw new HttpError(400, 'Check the highlighted fields.', { fields: { ownerId: 'Give this account to a sales owner when it becomes a customer.' } })
  }
  const { sql, params } = setClause({ ...fields, ...(changingOwner ? { ownerId } : {}) }, COLUMNS)
  const { rows } = await t.query(`UPDATE accounts SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])
  if (!rows[0]) throw conflict(await getAccount(t, actor, id), 'account')
  await audit(t, {
    action: changingOwner && !changingFields ? 'account.reassigned' : 'account.updated',
    actorId: actor.userId,
    targetType: 'account',
    targetId: id,
    changes: auditChanges(before, patch),
    ip,
  })
  return getAccount(t, actor, id)
}

/** Archive hides an account from lists and search. Restore brings it back. Both are versioned. */
export async function setArchived(t: Queryable, actor: Actor, id: string, version: number, archived: boolean, ip?: string) {
  const before = await getAccount(t, actor, id)
  if (!before.canManage) throw forbidden()
  if (Boolean(before.archivedAt) === archived) {
    if (before.version !== version) throw conflict(before, 'account')
    return before
  }
  const { rows } = await t.query(
    `UPDATE accounts SET archived_at = ${archived ? 'now()' : 'NULL'}, archived_by = ${archived ? '$3' : 'NULL'},
            version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 RETURNING id`,
    archived ? [id, version, actor.userId] : [id, version],
  )
  if (!rows[0]) throw conflict(await getAccount(t, actor, id), 'account')
  await audit(t, { action: archived ? 'account.archived' : 'account.restored', actorId: actor.userId, targetType: 'account', targetId: id, ip })
  return getAccount(t, actor, id)
}
