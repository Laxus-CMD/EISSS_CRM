import { createHash } from 'node:crypto'
import { audit } from '../core/audit/audit.ts'
import { conflict } from '../core/versioned.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { dayNumber } from '../../shared/due.ts'

interface JournalLine {
  accountId: string
  debitMinor: string
  creditMinor: string
}

export interface JournalInput {
  requestId: string
  entryOn: string
  memo: string
  lines: JournalLine[]
}

interface EntryRow {
  id: string
  currency: string
  periodId: string
  requestHash: string
  entryOn: string
  memo: string
  reversesId: string | null
}

const entryColumns = `id, currency, period_id AS "periodId", request_hash AS "requestHash",
  to_char(entry_on, 'YYYY-MM-DD') AS "entryOn", memo, reverses_id AS "reversesId"`

export async function getJournal(t: Queryable, entityId: string, id: string) {
  const { rows } = await t.query<EntryRow>(
    `SELECT ${entryColumns} FROM journal_entries WHERE entity_id = $1 AND id = $2 AND sealed`, [entityId, id],
  )
  if (!rows[0]) throw notFound('journal entry')
  const { rows: lines } = await t.query<JournalLine>(
    `SELECT account_id AS "accountId", debit_minor::text AS "debitMinor", credit_minor::text AS "creditMinor"
       FROM journal_lines WHERE entity_id = $1 AND entry_id = $2 ORDER BY line_no`, [entityId, id],
  )
  const { requestHash: _, ...entry } = rows[0]
  return { ...entry, entityId, lines }
}

async function writeJournal(t: Queryable, actor: Actor, entityId: string, input: JournalInput, reversesId: string | null, ip?: string) {
  let debit = 0n
  let credit = 0n
  for (const line of input.lines) {
    const d = BigInt(line.debitMinor)
    const c = BigInt(line.creditMinor)
    if ((d > 0n) === (c > 0n) || d < 0n || c < 0n) throw new HttpError(400, 'Each line needs exactly one positive debit or credit.')
    debit += d
    credit += c
  }
  if (input.lines.length < 2 || debit === 0n || debit !== credit) throw new HttpError(400, 'Debits and credits must balance.')

  // Serialize identical request keys while allowing independent journals to post concurrently.
  const key = [entityId, actor.userId, input.requestId]
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key.join(':')])
  const requestHash = createHash('sha256').update(JSON.stringify([
    input.entryOn, input.memo, reversesId, input.lines.map((line) => [line.accountId, line.debitMinor, line.creditMinor]),
  ])).digest('hex')
  const { rows: [prior] } = await t.query<{ id: string; request_hash: string }>(
    'SELECT id, request_hash FROM journal_entries WHERE entity_id = $1 AND created_by = $2 AND request_id = $3', key,
  )
  if (prior) {
    if (prior.request_hash !== requestHash) throw new HttpError(409, 'That request ID already belongs to a different journal.')
    return { journal: await getJournal(t, entityId, prior.id), created: false }
  }

  const { rows: [period] } = await t.query<{ id: string; closed_at: Date | null }>(
    'SELECT id, closed_at FROM accounting_periods WHERE entity_id = $1 AND $2::date BETWEEN starts_on AND ends_on FOR SHARE',
    [entityId, input.entryOn],
  )
  if (!period || period.closed_at) throw new HttpError(409, 'Choose a posting date in an open accounting period.')
  const accounts = [...new Set(input.lines.map((line) => line.accountId))]
  const { rows: validAccounts } = await t.query('SELECT id FROM accounting_accounts WHERE entity_id = $1 AND id = ANY($2::uuid[]) FOR KEY SHARE', [entityId, accounts])
  if (validAccounts.length !== accounts.length) throw new HttpError(400, 'Every journal account must belong to this entity.')

  const { rows: [inserted] } = await t.query<{ id: string }>(
    `INSERT INTO journal_entries (entity_id, currency, period_id, entry_on, memo, request_id, request_hash, created_by, reverses_id)
     SELECT id, currency, $2, $3, $4, $5, $6, $7, $8 FROM legal_entities WHERE id = $1
     ON CONFLICT (entity_id, reverses_id) DO NOTHING RETURNING id`,
    [entityId, period.id, input.entryOn, input.memo, input.requestId, requestHash, actor.userId, reversesId],
  )
  if (!inserted) throw new HttpError(409, 'That journal already has a reversal.')
  await t.query(
    `INSERT INTO journal_lines (entity_id, entry_id, account_id, debit_minor, credit_minor, line_no)
     SELECT $1, $2, account, debit, credit, ord
       FROM unnest($3::uuid[], $4::bigint[], $5::bigint[]) WITH ORDINALITY AS l(account, debit, credit, ord)`,
    [entityId, inserted.id, input.lines.map((line) => line.accountId), input.lines.map((line) => line.debitMinor), input.lines.map((line) => line.creditMinor)],
  )
  await t.query('UPDATE journal_entries SET sealed = true WHERE entity_id = $1 AND id = $2', [entityId, inserted.id])
  await audit(t, { action: reversesId ? 'journal.reversed' : 'journal.posted', actorId: actor.userId, targetType: 'journal', targetId: inserted.id, changes: reversesId ? { reversesId } : undefined, ip })
  return { journal: await getJournal(t, entityId, inserted.id), created: true }
}

export function postJournal(t: Queryable, actor: Actor, entityId: string, input: JournalInput, ip?: string) {
  if (!actor.caps.journalPost) throw forbidden()
  return writeJournal(t, actor, entityId, input, null, ip)
}

/**
 * Reverses a journal in full. No role check and no document check: only voidDocument calls this
 * directly, after its own checks.
 */
export async function reverseJournalForVoid(t: Queryable, actor: Actor, entityId: string, id: string, input: Omit<JournalInput, 'lines'>, ip?: string) {
  const original = await getJournal(t, entityId, id)
  const lines = original.lines.map((line) => ({ accountId: line.accountId, debitMinor: line.creditMinor, creditMinor: line.debitMinor }))
  return writeJournal(t, actor, entityId, { ...input, lines }, id, ip)
}

/** The public reversal. A journal that belongs to a document changes only by voiding the document. */
export async function reverseJournal(t: Queryable, actor: Actor, entityId: string, id: string, input: Omit<JournalInput, 'lines'>, ip?: string) {
  if (!actor.caps.accountingClose) throw forbidden()
  const { rows } = await t.query(
    'SELECT 1 FROM accounting_documents WHERE entity_id = $1 AND (journal_id = $2 OR void_journal_id = $2)', [entityId, id],
  )
  if (rows.length) throw new HttpError(409, 'This journal belongs to a document. Void the document instead.')
  return reverseJournalForVoid(t, actor, entityId, id, input, ip)
}

export async function closePeriod(t: Queryable, actor: Actor, entityId: string, id: string, version: number, ip?: string) {
  if (!actor.caps.accountingClose) throw forbidden()
  const { rows: [period] } = await t.query<{ version: number; closed_at: Date | null }>(
    'SELECT version, closed_at FROM accounting_periods WHERE entity_id = $1 AND id = $2 FOR UPDATE', [entityId, id],
  )
  if (!period) throw notFound('accounting period')
  if (period.version !== version) throw conflict(period, 'period')
  if (period.closed_at) throw new HttpError(409, 'This period is already closed.')
  const { rows: [closed] } = await t.query(
    `UPDATE accounting_periods SET closed_at = now(), closed_by = $3, version = version + 1
      WHERE entity_id = $1 AND id = $2 RETURNING id, closed_at AS "closedAt", version`, [entityId, id, actor.userId],
  )
  await audit(t, { action: 'period.closed', actorId: actor.userId, targetType: 'accounting_period', targetId: id, ip })
  return closed
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)

/**
 * The period that comes next: the day after the latest period ends, through the end of that
 * calendar month. With no periods yet, the current calendar month in the company time zone.
 */
export async function nextPeriod(t: Queryable, entityId: string, now: Date, timeZone: string) {
  const { rows: [latest] } = await t.query<{ endsOn: string }>(
    'SELECT ends_on::text AS "endsOn" FROM accounting_periods WHERE entity_id = $1 ORDER BY ends_on DESC LIMIT 1', [entityId],
  )
  const start = latest ? new Date(Date.parse(`${latest.endsOn}T00:00:00Z`) + 86_400_000) : new Date(dayNumber(now, timeZone) * 86_400_000)
  if (!latest) start.setUTCDate(1)
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0))
  return { startsOn: isoDay(start), endsOn: isoDay(end) }
}

/**
 * Adds the next period. The caller names the start date it saw, so a double click or a stale
 * screen gets 409 instead of adding a second month.
 */
export async function addNextPeriod(t: Queryable, actor: Actor, entityId: string, startsOn: string, now: Date, timeZone: string, ip?: string) {
  if (!actor.caps.accountingClose) throw forbidden()
  const { rows: [entity] } = await t.query('SELECT id FROM legal_entities WHERE id = $1 FOR NO KEY UPDATE', [entityId])
  if (!entity) throw notFound('legal entity')
  const next = await nextPeriod(t, entityId, now, timeZone)
  if (next.startsOn !== startsOn) {
    throw new HttpError(409, `The next period now starts on ${next.startsOn}. Someone may have added a period already. Check the list, then try again.`, { current: next })
  }
  const { rows: [period] } = await t.query<{ id: string }>(
    `INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, $2, $3)
     RETURNING id, starts_on::text AS "startsOn", ends_on::text AS "endsOn", closed_at AS "closedAt", version`,
    [entityId, next.startsOn, next.endsOn],
  )
  await audit(t, {
    action: 'period.created', actorId: actor.userId, targetType: 'accounting_period', targetId: period!.id, ip,
    changes: { startsOn: [null, next.startsOn], endsOn: [null, next.endsOn] },
  })
  return period
}
