import { HttpError } from '../http.ts'

/**
 * Every editable record has a version. A save names the version it was made from, and the
 * UPDATE only matches that version and bumps it in the same statement, so two saves from the same
 * version can never both succeed.
 */

export function conflict(current: unknown, what = 'record'): HttpError {
  return new HttpError(
    409,
    `Someone else changed this ${what} after you opened it. Your edits are still in the form. Check their changes, then save again.`,
    { current },
  )
}

/**
 * Builds `SET a = $3, b = $4, version = version + 1, updated_at = now()` from a patch.
 * $1 is the id and $2 the expected version. Column names come from code, never from input.
 */
export function setClause(patch: Record<string, unknown>, columns: Record<string, string>): { sql: string; params: unknown[] } {
  const parts: string[] = []
  const params: unknown[] = []
  for (const [key, value] of Object.entries(patch)) {
    const column = columns[key]
    if (!column || value === undefined) continue
    params.push(value)
    parts.push(`${column} = $${params.length + 2}`)
  }
  parts.push('version = version + 1', 'updated_at = now()')
  return { sql: parts.join(', '), params }
}
