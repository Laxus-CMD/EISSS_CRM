import { audit, diff } from '../core/audit/audit.ts'
import { conflict } from '../core/versioned.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import type { DocumentKind, RoundingMode, RoundingScope, TaxSide } from './posting.ts'

/**
 * The chart of accounts, tax rates and posting mappings for one entity. All are editable settings,
 * never guessed. Rules that keep posted history true:
 * - An account with posted journal lines keeps its code and classification. Its name may change.
 *   An unclassified account may be classified once, so reports can use it.
 * - A tax rate or posting mapping that a document pinned is never edited in place. A change is a
 *   new dated row, and it must start after the latest document already pinned to that code or kind.
 */

export type Classification = 'asset' | 'liability' | 'equity' | 'income' | 'expense'
export interface AccountInput { code: string; name: string; classification: Classification }
export interface TaxRateInput {
  code: string
  startsOn: string
  basisPoints: number
  /** Both null means rounding is not configured yet. Such a rate cannot be used on a document. */
  roundingScope: RoundingScope | null
  roundingMode: RoundingMode | null
}
export interface MappingInput {
  kind: DocumentKind
  startsOn: string
  debitAccountId: string
  creditAccountId: string
  taxAccountId: string | null
  taxSide: TaxSide | null
}

export interface AccountRow extends AccountInput { id: string; version: number; hasPostings: boolean }
export interface TaxRateRow extends TaxRateInput { id: string; version: number; inUse: boolean }
export interface MappingRow extends MappingInput { id: string; version: number; inUse: boolean }

const accountColumns = `a.id, a.code, a.name, a.classification, a.version,
  EXISTS (SELECT 1 FROM journal_lines l WHERE l.entity_id = a.entity_id AND l.account_id = a.id) AS "hasPostings"`

// A document pins the rate and mapping it was created with.
const rateUsed = 'EXISTS (SELECT 1 FROM accounting_documents d WHERE d.entity_id = r.entity_id AND d.tax_rate_id = r.id)'
const rateColumns = `r.id, r.code, to_char(r.starts_on, 'YYYY-MM-DD') AS "startsOn", r.basis_points AS "basisPoints",
  r.rounding_scope AS "roundingScope", r.rounding_mode AS "roundingMode", r.version, ${rateUsed} AS "inUse"`
const mappingUsed = 'EXISTS (SELECT 1 FROM accounting_documents d WHERE d.entity_id = m.entity_id AND d.mapping_id = m.id)'
const mappingColumns = `m.id, m.kind, to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn", m.debit_account_id AS "debitAccountId",
  m.credit_account_id AS "creditAccountId", m.tax_account_id AS "taxAccountId", m.tax_side AS "taxSide", m.version,
  ${mappingUsed} AS "inUse"`

/**
 * Advisory lock namespaces (the two-argument form). Document creation and config edits for the
 * same kind or tax code take the same lock, so neither misses a row the other is adding.
 */
export const NS_MAPPING = 30201
export const NS_TAX = 30202

/**
 * Takes the locks for several keys in order of their lock hash, so two callers never wait on each other
 * in a cycle, even when two keys hash the same.
 */
export async function lockKeys(t: Queryable, namespace: number, entityId: string, keys: readonly string[]): Promise<void> {
  const names = [...new Set(keys)].map((key) => `${entityId}:${key}`)
  const { rows } = await t.query<{ h: number }>('SELECT DISTINCT hashtext(k) AS h FROM unnest($1::text[]) k ORDER BY 1', [names])
  for (const { h } of rows) await t.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [namespace, h])
}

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

/** Every dated row of one tax code. Call after taking the tax lock, as its own statement, so it sees fresh rows. */
export async function ratesFor(t: Queryable, entityId: string, code: string): Promise<TaxRateRow[]> {
  const { rows } = await t.query<TaxRateRow>(`SELECT ${rateColumns} FROM accounting_tax_rates r WHERE r.entity_id = $1 AND r.code = $2`, [entityId, code])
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

/** Refuses a row that would start on or before a document already pinned to its code or kind. */
function assertStartsAfter(startsOn: string, latest: string | null, what: string) {
  if (latest && startsOn <= latest) {
    throw new HttpError(409, `Documents dated up to ${latest} already use this ${what}. A new row must start after ${latest}.`)
  }
}

async function latestDocumentForCode(t: Queryable, entityId: string, code: string): Promise<string | null> {
  const { rows: [row] } = await t.query<{ latest: string | null }>(
    `SELECT to_char(max(d.entry_on), 'YYYY-MM-DD') AS latest FROM accounting_documents d
       JOIN accounting_tax_rates r ON r.entity_id = d.entity_id AND r.id = d.tax_rate_id
      WHERE d.entity_id = $1 AND r.code = $2`, [entityId, code],
  )
  return row?.latest ?? null
}

async function latestDocumentForKind(t: Queryable, entityId: string, kind: string): Promise<string | null> {
  const { rows: [row] } = await t.query<{ latest: string | null }>(
    `SELECT to_char(max(entry_on), 'YYYY-MM-DD') AS latest FROM accounting_documents WHERE entity_id = $1 AND kind = $2`, [entityId, kind],
  )
  return row?.latest ?? null
}

const sameRate = 'A rate with this code already starts on that date.'
const rateFields = ['code', 'startsOn', 'basisPoints', 'roundingScope', 'roundingMode'] as const

export async function createTaxRate(t: Queryable, actor: Actor, entityId: string, input: TaxRateInput, ip?: string): Promise<TaxRateRow> {
  need(actor)
  // The tax lock first, then fresh reads, so a document being created for this code is either seen or sees this row.
  await lockKeys(t, NS_TAX, entityId, [input.code])
  assertStartsAfter(input.startsOn, await latestDocumentForCode(t, entityId, input.code), 'tax code')
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO accounting_tax_rates (entity_id, code, starts_on, basis_points, rounding_scope, rounding_mode)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [entityId, input.code, input.startsOn, input.basisPoints, input.roundingScope, input.roundingMode],
    )
    id = rows[0]!.id
  } catch (err) {
    throw duplicate(err, sameRate)
  }
  await audit(t, {
    action: 'accounting.tax_rate_created', actorId: actor.userId, targetType: 'accounting_tax_rate', targetId: id, ip,
    changes: Object.fromEntries(rateFields.map((f) => [f, [null, input[f]]])),
  })
  return getTaxRate(t, entityId, id)
}

export async function updateTaxRate(t: Queryable, actor: Actor, entityId: string, id: string, version: number, input: TaxRateInput, ip?: string): Promise<TaxRateRow> {
  need(actor)
  // Tax locks first (old and new code, sorted), then the row, then fresh reads.
  const { rows: [peek] } = await t.query<{ code: string }>('SELECT code FROM accounting_tax_rates WHERE entity_id = $1 AND id = $2', [entityId, id])
  if (!peek) throw notFound('tax rate')
  await lockKeys(t, NS_TAX, entityId, [peek.code, input.code])
  const before = await getTaxRate(t, entityId, id, true)
  if (before.version !== version || before.code !== peek.code) throw conflict(before, 'tax rate')
  if (before.inUse) throw new HttpError(409, 'Documents already use this rate, so it cannot be edited. Add a new row with the date the change starts.')
  assertStartsAfter(input.startsOn, await latestDocumentForCode(t, entityId, input.code), 'tax code')
  const changes = diff(before, input, rateFields)
  try {
    await t.query(
      `UPDATE accounting_tax_rates SET code = $3, starts_on = $4, basis_points = $5, rounding_scope = $6, rounding_mode = $7, version = version + 1
        WHERE entity_id = $1 AND id = $2`,
      [entityId, id, input.code, input.startsOn, input.basisPoints, input.roundingScope, input.roundingMode],
    )
  } catch (err) {
    throw duplicate(err, sameRate)
  }
  await audit(t, { action: 'accounting.tax_rate_updated', actorId: actor.userId, targetType: 'accounting_tax_rate', targetId: id, changes, ip })
  return getTaxRate(t, entityId, id)
}

export async function listMappings(t: Queryable, entityId: string): Promise<MappingRow[]> {
  const { rows } = await t.query<MappingRow>(
    `SELECT ${mappingColumns} FROM accounting_posting_mappings m WHERE m.entity_id = $1 ORDER BY m.kind, m.starts_on, m.id`, [entityId],
  )
  return rows
}

/** Every dated mapping of one kind. Call after taking the mapping lock, as its own statement. */
export async function mappingsFor(t: Queryable, entityId: string, kind: string): Promise<MappingRow[]> {
  const { rows } = await t.query<MappingRow>(`SELECT ${mappingColumns} FROM accounting_posting_mappings m WHERE m.entity_id = $1 AND m.kind = $2`, [entityId, kind])
  return rows
}

export async function getMapping(t: Queryable, entityId: string, id: string, lock = false): Promise<MappingRow> {
  if (lock) await t.query('SELECT 1 FROM accounting_posting_mappings WHERE entity_id = $1 AND id = $2 FOR UPDATE', [entityId, id])
  const { rows } = await t.query<MappingRow>(
    `SELECT ${mappingColumns} FROM accounting_posting_mappings m WHERE m.entity_id = $1 AND m.id = $2`, [entityId, id],
  )
  if (!rows[0]) throw notFound('posting mapping')
  return rows[0]
}

const sameMapping = 'A mapping for this document kind already starts on that date.'
const mappingFields = ['kind', 'startsOn', 'debitAccountId', 'creditAccountId', 'taxAccountId', 'taxSide'] as const

async function assertMappingAccounts(t: Queryable, entityId: string, input: MappingInput) {
  const ids = [...new Set([input.debitAccountId, input.creditAccountId, input.taxAccountId].filter((v): v is string => Boolean(v)))]
  const { rows } = await t.query('SELECT id FROM accounting_accounts WHERE entity_id = $1 AND id = ANY($2::uuid[])', [entityId, ids])
  if (rows.length !== ids.length) throw new HttpError(400, 'Every mapping account must belong to this entity.')
}

export async function createMapping(t: Queryable, actor: Actor, entityId: string, input: MappingInput, ip?: string): Promise<MappingRow> {
  need(actor)
  await lockKeys(t, NS_MAPPING, entityId, [input.kind])
  assertStartsAfter(input.startsOn, await latestDocumentForKind(t, entityId, input.kind), 'document kind')
  await assertMappingAccounts(t, entityId, input)
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO accounting_posting_mappings (entity_id, kind, starts_on, debit_account_id, credit_account_id, tax_account_id, tax_side)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [entityId, input.kind, input.startsOn, input.debitAccountId, input.creditAccountId, input.taxAccountId, input.taxSide],
    )
    id = rows[0]!.id
  } catch (err) {
    throw duplicate(err, sameMapping)
  }
  await audit(t, {
    action: 'accounting.mapping_created', actorId: actor.userId, targetType: 'accounting_posting_mapping', targetId: id, ip,
    changes: Object.fromEntries(mappingFields.map((f) => [f, [null, input[f]]])),
  })
  return getMapping(t, entityId, id)
}

export async function updateMapping(t: Queryable, actor: Actor, entityId: string, id: string, version: number, input: MappingInput, ip?: string): Promise<MappingRow> {
  need(actor)
  // Mapping locks first (old and new kind, sorted), then the row, then fresh reads.
  const { rows: [peek] } = await t.query<{ kind: string }>('SELECT kind FROM accounting_posting_mappings WHERE entity_id = $1 AND id = $2', [entityId, id])
  if (!peek) throw notFound('posting mapping')
  await lockKeys(t, NS_MAPPING, entityId, [peek.kind, input.kind])
  const before = await getMapping(t, entityId, id, true)
  if (before.version !== version || before.kind !== peek.kind) throw conflict(before, 'posting mapping')
  if (before.inUse) throw new HttpError(409, 'Documents already use this mapping, so it cannot be edited. Add a new dated row with the date the change starts.')
  assertStartsAfter(input.startsOn, await latestDocumentForKind(t, entityId, input.kind), 'document kind')
  await assertMappingAccounts(t, entityId, input)
  const changes = diff(before, input, mappingFields)
  try {
    await t.query(
      `UPDATE accounting_posting_mappings SET kind = $3, starts_on = $4, debit_account_id = $5, credit_account_id = $6,
              tax_account_id = $7, tax_side = $8, version = version + 1
        WHERE entity_id = $1 AND id = $2`,
      [entityId, id, input.kind, input.startsOn, input.debitAccountId, input.creditAccountId, input.taxAccountId, input.taxSide],
    )
  } catch (err) {
    throw duplicate(err, sameMapping)
  }
  await audit(t, { action: 'accounting.mapping_updated', actorId: actor.userId, targetType: 'accounting_posting_mapping', targetId: id, changes, ip })
  return getMapping(t, entityId, id)
}
