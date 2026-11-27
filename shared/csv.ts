/**
 * A small CSV reader (RFC 4180): commas, double-quoted fields with "" for a quote, line breaks
 * inside quotes, CRLF or LF, and a leading byte order mark. No library needed for this much.
 */

export type CsvResult = { ok: true; rows: string[][] } | { ok: false; error: string }

export function parseCsv(text: string, maxRows = 5000): CsvResult {
  const s = text.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = 0
  const endRow = () => {
    row.push(field)
    field = ''
    // Skip lines with nothing in them at all.
    if (!(row.length === 1 && row[0] === '')) rows.push(row)
    row = []
  }
  while (i < s.length) {
    const c = s[i]!
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        quoted = false
        i++
        continue
      }
      field += c
      i++
      continue
    }
    if (c === '"') {
      if (field !== '') return { ok: false, error: `Line ${rows.length + 1}: a quote can only start a field.` }
      quoted = true
    } else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      endRow()
      if (rows.length > maxRows + 1) return { ok: false, error: `The file has more than ${maxRows} rows. Split it up.` }
    } else {
      field += c
    }
    i++
  }
  if (quoted) return { ok: false, error: 'A quoted field is never closed.' }
  if (field !== '' || row.length) endRow()
  return { ok: true, rows }
}

/** Header names, trimmed and lower-cased, with spaces as underscores: "Account Name" → "account_name". */
export const headerKey = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_')
