import { audit, diff } from '../core/audit/audit.ts'
import { conflict } from '../core/versioned.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'

/**
 * The chart of accounts and tax rates for one entity. Both are editable settings, never guessed.
 * Rules that keep posted history true:
 * - An account with posted journal lines keeps its code and classification. Its name may change.
 *   An unclassified account may be classified once, so reports can use it.
 * - A tax rate that a document used is never edited in place. A change is a new dated row.
 */

export type Classification = 'asset' | 'liability' | 'equity' | 'income' | 'expense'
export interface AccountInput { code: string; name: string; classification: Classification }
export interface TaxRateInput { code: string; startsOn: string; basisPoints: number }

export interface AccountRow extends AccountInput { id: string; version: number; hasPostings: boolean }
export interface TaxRateRow extends TaxRateInput { id: string; version: number; inUse: boolean }

const accountColumns = `a.id, a.code, a.name, a.classification, a.version,
  EXISTS (SELECT 1 FROM journal_lines l WHERE l.entity_id = a.entity_id AND l.account_id = a.id) AS "hasPostings"`

// A document keeps a snapshot of the rate it used: its code (label) and start date.
const rateUsed = `EXISTS (SELECT 1 FROM accounting_documents d, jsonb_array_elements(d.payload->'items') item
   WHERE d.entity_id = r.entity_id AND item->'tax'->>'label' = r.code AND item->'tax'->>'effectiveOn' = r.starts_on::text)`
const rateColumns = `r.id, r.code, r.starts_on::text AS "startsOn", r.basis_points AS "basisPoints", r.version, ${rateUsed} AS "inUse"`

const need = (actor: Actor) => {
  if (!actor.caps.accountingConfig) throw forbidden()
}

const duplicate = (err: unknown, message: string) =>
  (err as { code?: string }).code === '23505' ? new HttpError(409, message) : err

export async function listAccounts(t: Queryable, entityId: string): Promise<AccountRow[]> {
  const { rows } = await t.query<AccountRow>(`SELECT ${accountColumns} FROM accounting_accounts a WHERE a.entity_id = $1 ORDER BY a.code, a.id`, [entityId])
  return rows
}

async function getAccount(t: Queryable, entityId: string, id: string, lock = false): Promise<AccountRow> {
  // Lock first, then read in a second statement. Under READ COMMITTED the second statement gets a fresh
  // snapshot, so postings committed while we waited for the lock are counted.
  if (lock) await t.query('SELECT 1 FROM accounting_accounts WHERE entity_id = $1 AND id = $2 FOR UPDATE', [entityId, id])
  const { rows } = await t.query<AccountRow>(
    `SELECT ${accountColumns} FROM accounting_accounts a WHERE a.entity_id = $1 AND a.id = $2`, [entityId, id],
  )
  if (!rows[0]) throw notFound('account')
  return rows[0]
}

export async function createAccount(t: Queryable, actor: Actor, entityId: string, input: AccountInput, ip?: string): Promise<AccountRow> {
  need(actor)
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      'INSERT INTO accounting_accounts (entity_id, code, name, classification) VALUES ($1, $2, $3, $4) RETURNING id',
      [entityId, input.code, input.name, input.classification],
    )
    id = rows[0]!.id
  } catch (err) {
    throw duplicate(err, 'Another account already has this code.')
  }
  await audit(t, {
    action: 'accounting.account_created', actorId: actor.userId, targetType: 'accounting_account', targetId: id, ip,
    changes: { code: [null, input.code], name: [null, input.name], classification: [null, input.classification] },
  })
  return getAccount(t, entityId, id)
}

export async function updateAccount(t: Queryable, actor: Actor, entityId: string, id: string, version: number, input: AccountInput, ip?: string): Promise<AccountRow> {
  need(actor)
  // The lock waits for any posting that holds this account, and the read after it sees that posting.
  const before = await getAccount(t, entityId, id, true)
  if (before.version !== version) throw conflict(before, 'account')
  const classificationChanged = before.classification !== null && before.classification !== input.classification
  if (before.hasPostings && (before.code !== input.code || classificationChanged)) {
    throw new HttpError(409, 'This account has posted journal lines, so its code and classification cannot change. You can still change its name.')
  }
  const changes = diff(before, input, ['code', 'name', 'classification'])
  try {
    await t.query(
      `UPDATE accounting_accounts SET code = $3, name = $4, classification = $5, version = version + 1
        WHERE entity_id = $1 AND id = $2`, [entityId, id, input.code, input.name, input.classification],
    )
  } catch (err) {
    throw duplicate(err, 'Another account already has this code.')
  }
  await audit(t, { action: 'accounting.account_updated', actorId: actor.userId, targetType: 'accounting_account', targetId: id, changes, ip })
  return getAccount(t, entityId, id)
}

export async function listTaxRates(t: Queryable, entityId: string): Promise<TaxRateRow[]> {
  const { rows } = await t.query<TaxRateRow>(`SELECT ${rateColumns} FROM accounting_tax_rates r WHERE r.entity_id = $1 ORDER BY r.code, r.starts_on, r.id`, [entityId])
  return rows
}

async function getTaxRate(t: Queryable, entityId: string, id: string, lock = false): Promise<TaxRateRow> {
  // Same pattern as getAccount: lock, then read with a fresh snapshot so a document committed meanwhile counts.
  if (lock) await t.query('SELECT 1 FROM accounting_tax_rates WHERE entity_id = $1 AND id = $2 FOR UPDATE', [entityId, id])
  const { rows } = await t.query<TaxRateRow>(
    `SELECT ${rateColumns} FROM accounting_tax_rates r WHERE r.entity_id = $1 AND r.id = $2`, [entityId, id],
  )
  if (!rows[0]) throw notFound('tax rate')
  return rows[0]
}

const sameRate = 'A rate with this code already starts on that date.'

export async function createTaxRate(t: Queryable, actor: Actor, entityId: string, input: TaxRateInput, ip?: string): Promise<TaxRateRow> {
  need(actor)
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      'INSERT INTO accounting_tax_rates (entity_id, code, starts_on, basis_points) VALUES ($1, $2, $3, $4) RETURNING id',
      [entityId, input.code, input.startsOn, input.basisPoints],
    )
    id = rows[0]!.id
  } catch (err) {
    throw duplicate(err, sameRate)
  }
  await audit(t, {
    action: 'accounting.tax_rate_created', actorId: actor.userId, targetType: 'accounting_tax_rate', targetId: id, ip,
    changes: { code: [null, input.code], startsOn: [null, input.startsOn], basisPoints: [null, input.basisPoints] },
  })
  return getTaxRate(t, entityId, id)
}

export async function updateTaxRate(t: Queryable, actor: Actor, entityId: string, id: string, version: number, input: TaxRateInput, ip?: string): Promise<TaxRateRow> {
  need(actor)
  const before = await getTaxRate(t, entityId, id, true)
  if (before.version !== version) throw conflict(before, 'tax rate')
  if (before.inUse) throw new HttpError(409, 'Documents already use this rate, so it cannot be edited. Add a new row with the date the change starts.')
  const changes = diff(before, input, ['code', 'startsOn', 'basisPoints'])
  try {
    await t.query(
      `UPDATE accounting_tax_rates SET code = $3, starts_on = $4, basis_points = $5, version = version + 1
        WHERE entity_id = $1 AND id = $2`, [entityId, id, input.code, input.startsOn, input.basisPoints],
    )
  } catch (err) {
    throw duplicate(err, sameRate)
  }
  await audit(t, { action: 'accounting.tax_rate_updated', actorId: actor.userId, targetType: 'accounting_tax_rate', targetId: id, changes, ip })
  return getTaxRate(t, entityId, id)
}
