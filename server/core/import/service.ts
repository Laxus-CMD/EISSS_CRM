import { z } from 'zod'
import { headerKey, parseCsv } from '../../../shared/csv.ts'
import { accountsVisible, Params } from '../../access/scope.ts'
import type { Db, Queryable } from '../../db.ts'
import { forbidden, HttpError } from '../../http.ts'
import type { Actor } from '../../sessions.ts'
import { email, fieldErrors, line, multiline, optionalEmail, optionalLine, personName, phone, website } from '../../validation.ts'
import { insertAccount } from '../accounts/service.ts'
import { audit } from '../audit/audit.ts'
import { insertContact } from '../contacts/service.ts'

/**
 * CSV import of accounts and contacts. One row is an account, with an optional contact. Rows with
 * the same account name make one account with several contacts. All or nothing: a preview runs
 * the real import inside a transaction that is always rolled back, and the real import commits
 * only when every row is fine.
 */

export const COLUMNS = [
  'account_name',
  'type',
  'owner_email',
  'phone',
  'email',
  'website',
  'notes',
  'contact_name',
  'contact_title',
  'contact_email',
  'contact_phone',
] as const

export const MAX_ROWS = 2000

export interface RowResult {
  /** The line in the file, counting the header as line 1. */
  line: number
  accountName: string
  outcome: 'new-account' | 'same-account' | 'error'
  contact: boolean
  errors: string[]
}

export interface ImportResult {
  dryRun: boolean
  ok: boolean
  rows: RowResult[]
  accounts: number
  contacts: number
  /** Problems with the file itself, before any row. */
  fileErrors: string[]
}

const rowSchema = z.object({
  account_name: line(160, 'Account name').min(1, 'Account name is empty.'),
  type: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v === '' ? 'customer' : v))
    .pipe(z.enum(['customer', 'supplier', 'both'], { error: 'Type must be customer, supplier or both.' })),
  owner_email: z.union([z.literal(''), email]),
  phone,
  email: optionalEmail,
  website,
  notes: multiline(4000, 'Notes'),
  contact_name: z.union([z.literal(''), personName]),
  contact_title: optionalLine(120, 'Contact title'),
  contact_email: optionalEmail,
  contact_phone: phone,
})

class Rollback extends Error {}

export async function importAccounts(db: Db, actor: Actor, csv: string, dryRun: boolean, ip?: string): Promise<ImportResult> {
  const scope = actor.caps.importScope
  if (scope === 'none') throw forbidden()
  const result: ImportResult = { dryRun, ok: false, rows: [], accounts: 0, contacts: 0, fileErrors: [] }

  const parsed = parseCsv(csv, MAX_ROWS)
  if (!parsed.ok) return { ...result, fileErrors: [parsed.error] }
  const [header, ...data] = parsed.rows
  if (!header || !data.length) return { ...result, fileErrors: ['The file has no rows under the header.'] }
  const keys = header.map(headerKey)
  const unknown = keys.filter((k) => k && !(COLUMNS as readonly string[]).includes(k))
  if (unknown.length) result.fileErrors.push(`Unknown columns: ${unknown.join(', ')}. Use: ${COLUMNS.join(', ')}.`)
  if (!keys.includes('account_name')) result.fileErrors.push('The file needs an account_name column.')
  if (new Set(keys).size !== keys.length) result.fileErrors.push('A column appears twice.')
  if (result.fileErrors.length) return result

  try {
    await db.tx(async (t) => {
      const accountIds = new Map<string, { id: string; line: number; fields: string }>()
      for (const [i, cells] of data.entries()) {
        const lineNo = i + 2
        const raw: Record<string, string> = Object.fromEntries(COLUMNS.map((c) => [c, '']))
        keys.forEach((k, j) => (raw[k] = cells[j] ?? ''))
        const row: RowResult = { line: lineNo, accountName: raw.account_name!.trim(), outcome: 'error', contact: false, errors: [] }
        result.rows.push(row)
        if (cells.length > keys.length) row.errors.push('This row has more cells than the header.')

        const check = rowSchema.safeParse(raw)
        if (!check.success) {
          row.errors.push(...Object.entries(fieldErrors(check.error)).map(([k, m]) => `${k}: ${m}`))
          continue
        }
        const r = check.data
        const key = r.account_name.toLowerCase()
        const accountFields = JSON.stringify([r.type, r.owner_email.toLowerCase(), r.phone, r.email, r.website, r.notes])
        const seen = accountIds.get(key)
        let accountId: string
        if (seen) {
          // Later rows for the same account only add contacts. Their account cells must match or be empty.
          const blank = JSON.stringify(['customer', '', null, null, null, null])
          if (accountFields !== seen.fields && accountFields !== blank) {
            row.errors.push(`The account details differ from line ${seen.line} for the same account name.`)
            continue
          }
          accountId = seen.id
          row.outcome = 'same-account'
        } else {
          const dup = await existingAccount(t, actor, r.account_name)
          if (dup) {
            row.errors.push('An open account with this name already exists. Add contacts to it in the app instead.')
            continue
          }
          const ownerId = await resolveOwner(t, actor, r.owner_email)
          if (!ownerId) {
            row.errors.push(r.owner_email ? 'No active user has that owner_email.' : 'owner_email is needed: you cannot own accounts yourself.')
            continue
          }
          // A savepoint, so one refused row does not end the transaction for the rows after it.
          await t.query('SAVEPOINT row')
          try {
            const input = {
              name: r.account_name,
              isCustomer: r.type !== 'supplier',
              isSupplier: r.type !== 'customer',
              ownerId,
              phone: r.phone,
              email: r.email,
              website: r.website,
              notes: r.notes,
            }
            accountId = await insertAccount(t, actor, input, scope, ip, 'import')
            await t.query('RELEASE SAVEPOINT row')
          } catch (err) {
            await t.query('ROLLBACK TO SAVEPOINT row')
            row.errors.push(err instanceof HttpError ? (Object.values(err.fields ?? {})[0] ?? err.message) : 'The database refused this row.')
            continue
          }
          accountIds.set(key, { id: accountId, line: lineNo, fields: accountFields })
          row.outcome = 'new-account'
          result.accounts++
        }
        if (r.contact_name) {
          await insertContact(t, actor, { accountId, fullName: r.contact_name, jobTitle: r.contact_title, email: r.contact_email, phone: r.contact_phone }, ip, 'import')
          row.contact = true
          result.contacts++
        } else if (r.contact_title || r.contact_email || r.contact_phone) {
          row.errors.push('contact_name is empty but other contact cells are filled.')
          row.outcome = 'error'
        }
      }
      result.ok = result.rows.every((r) => r.errors.length === 0)
      if (!result.ok || dryRun) throw new Rollback()
      await audit(t, {
        action: 'import.accounts',
        actorId: actor.userId,
        targetType: 'import',
        changes: { rows: data.length, accounts: result.accounts, contacts: result.contacts },
        ip,
      })
    })
  } catch (err) {
    if (!(err instanceof Rollback)) throw err
  }
  // A preview says what would happen. A refused import says nothing was saved.
  if (!result.ok) {
    result.accounts = 0
    result.contacts = 0
  }
  return result
}

/**
 * A duplicate check inside the importer's own reach. For a sales manager, accounts in other teams
 * are not checked, so the import never reveals which companies other teams have. Admins check all.
 */
async function existingAccount(t: Queryable, actor: Actor, name: string): Promise<boolean> {
  const p = new Params([name])
  const where = actor.caps.importScope === 'all' ? 'true' : accountsVisible(actor, p)
  const { rows } = await t.query(`SELECT 1 FROM accounts a WHERE lower(a.name) = lower($1) AND a.archived_at IS NULL AND ${where} LIMIT 1`, p.values)
  return rows.length > 0
}

async function resolveOwner(t: Queryable, actor: Actor, ownerEmail: string): Promise<string | null> {
  if (!ownerEmail) return actor.caps.accountsWrite === 'none' ? null : actor.userId
  const { rows } = await t.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1) AND is_active', [ownerEmail])
  return rows[0]?.id ?? null
}

/** An empty template with the right header row. */
export const TEMPLATE = `${COLUMNS.join(',')}\n`

