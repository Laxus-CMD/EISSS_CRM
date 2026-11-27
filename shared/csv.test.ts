import { describe, expect, it } from 'vitest'
import { headerKey, parseCsv } from './csv.ts'

describe('CSV', () => {
  it('reads plain and quoted fields', () => {
    expect(parseCsv('a,b,c\n1,"two, too","say ""hi"""\n')).toEqual({ ok: true, rows: [['a', 'b', 'c'], ['1', 'two, too', 'say "hi"']] })
  })

  it('handles CRLF, a byte order mark, line breaks in quotes and blank lines', () => {
    expect(parseCsv('﻿a,b\r\n"line\none",x\r\n\r\nlast,')).toEqual({ ok: true, rows: [['a', 'b'], ['line\none', 'x'], ['last', '']] })
  })

  it('refuses broken quoting and very long files', () => {
    expect(parseCsv('a,"open').ok).toBe(false)
    expect(parseCsv('a,b"c"').ok).toBe(false)
    expect(parseCsv('h\n1\n2\n3\n', 2).ok).toBe(false)
  })

  it('normalizes headers', () => {
    expect(headerKey(' Account Name ')).toBe('account_name')
    expect(headerKey('contact-email')).toBe('contact_email')
  })
})
