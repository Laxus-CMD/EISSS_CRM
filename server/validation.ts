// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { z } from 'zod'
import { ROLES } from '../shared/access.ts'

/** Shared input rules. Every request body goes through a strict schema, so unknown keys are rejected. */

export const email = z.string().trim().toLowerCase().max(254, 'Email is too long.').pipe(z.email('Enter a valid email address.'))

// Letters, marks, numbers, spaces and common name punctuation. No control characters or markup.
const NAME = /^[\p{L}\p{M}\p{N} .,'’&()/-]+$/u

export const personName = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(80, 'Name must be 80 characters or fewer.')
  .regex(NAME, "Names can only use letters, numbers, spaces and . , ' & ( ) / -")

/** Free text on one line: no control characters, no angle brackets. */
export const line = (max: number, label = 'This') =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .regex(/^[^\p{Cc}<>]*$/u, `${label} cannot contain control characters or < >.`)

/** Optional text: an empty string means "clear it". */
export const optionalLine = (max: number, label?: string) =>
  line(max, label)
    .transform((v) => (v === '' ? null : v))
    .nullable()

/** Several lines of plain text. */
export const multiline = (max: number, label = 'This') =>
  z
    .string()
    .max(max, `${label} must be ${max} characters or fewer.`)
    // Line breaks and tabs are fine. Other control characters and < > are not.
    // oxlint-disable-next-line no-control-regex -- matching control characters is the point
    .regex(/^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u, `${label} cannot contain control characters or < >.`)
    .transform((v) => (v.trim() === '' ? null : v.trim()))
    .nullable()

export const optionalEmail = z
  .union([z.literal(''), email])
  .transform((v) => (v === '' ? null : v))
  .nullable()

export const phone = z
  .string()
  .trim()
  .max(40, 'Phone must be 40 characters or fewer.')
  .regex(/^[0-9+()\-. x]*$/, 'Phone can only use digits, spaces and + ( ) - . x')
  .transform((v) => (v === '' ? null : v))
  .nullable()

export const website = z
  .string()
  .trim()
  .max(200)
  .refine((v) => v === '' || /^https?:\/\/[^\s<>]+$/i.test(v), 'Start the website with http:// or https://')
  .transform((v) => (v === '' ? null : v))
  .nullable()

export const uuid = z.uuid('Unknown record.')
/** The version a save was made from. */
export const version = z.number({ error: 'Missing version.' }).int().min(1)

/** A few passwords that pass the length rule but are still guessed first. */
const COMMON = new Set([
  'password123', 'password1234', '1234567890', '12345678910', 'qwertyuiop', 'iloveyou123',
  'letmein1234', 'welcome1234', 'admin12345', 'qwerty12345', 'changeme123', 'company1234',
])

// NIST SP 800-63B: length over composition rules, a block list, and a generous maximum.
export const password = z
  .string()
  .min(12, 'Password must be at least 12 characters.')
  .max(128, 'Password must be 128 characters or fewer.')
  .refine((p) => !COMMON.has(p.toLowerCase()), 'That password is too common. Pick another.')
  .refine((p) => new Set(p).size >= 5, 'That password is too easy to guess. Pick another.')

export const loginBody = z.strictObject({
  email,
  // Only a length cap at sign-in, so a rule change never locks out old passwords.
  password: z.string().min(1, 'Enter your password.').max(128),
})

export const changePasswordBody = z.strictObject({
  currentPassword: z.string().min(1, 'Enter your current password.').max(128),
  newPassword: password,
})

export const role = z.enum(ROLES)
export const roleList = z.array(role).max(ROLES.length).transform((r) => [...new Set(r)])

export const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

/** Escapes LIKE wildcards so a search for "_" or "%" matches literally. */
export const likePattern = (q: string | undefined) => (q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null)

/** Turns a ZodError into `{ field: message }` for the client. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'form'
    out[key] ??= issue.message
  }
  return out
}

/** A calendar date as YYYY-MM-DD, or null. Checked to be a real day. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31.')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s)
  }, 'That date does not exist.')

/** Whole centavos. Null means no amount, which is not zero. */
export const amountMinor = z
  .number({ error: 'Send the amount as whole centavos.' })
  .int('Send the amount as whole centavos.')
  .min(0, 'Amounts cannot be negative.')
  .max(100_000_000_000_000, 'That amount is too large.')
  .nullable()
