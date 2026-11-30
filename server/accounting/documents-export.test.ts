import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { capabilities, type Role } from '../../shared/access.ts'
import type { Queryable } from '../db.ts'
import type { Actor } from '../sessions.ts'
import { auditFor, ORIGIN, person, startHarness, type Harness, type Person } from '../test/harness.ts'
import { csvCell, exportInvoice, exportInvoices, EXPORT_NOTICE, pesos, SYNTHETIC_NOTICE } from './documents-export.ts'
import type { DocumentInput } from './documents.ts'

let h: Harness
let staff: Person
let approver: Person
let leader: Person
let ops: Person
let entity: string
let cfg: string
let docs: string
let customer: string
let posted: { id: string; number: string }
let voided: { id: string; number: string }

beforeAll(async () => {
  h = await startHarness()
  staff = await person(h, ['finance_staff'])
  approver = await person(h, ['finance_approver'])
  leader = await person(h, ['leadership'])
  ops = await person(h, ['operations'])
  const { rows: [e] } = await h.db.query<{ id: string }>("INSERT INTO legal_entities (name) VALUES ('Synthetic export entity') RETURNING id")
  entity = e!.id
  cfg = `/accounting/entities/${entity}`
  docs = `${cfg}/documents`
  await h.db.query("INSERT INTO accounting_periods (entity_id, starts_on, ends_on) VALUES ($1, '2026-01-01', '2026-01-31'), ($1, '2026-02-01', '2026-02-28')", [entity])
  const ids: Record<string, string> = {}
  for (const key of ['receivable', 'income', 'tax']) {
    ids[key] = (await h.db.query<{ id: string }>('INSERT INTO accounting_accounts (entity_id, code, name) VALUES ($1, $2, $3) RETURNING id', [entity, key.toUpperCase(), `Fixture ${key}`])).rows[0]!.id
  }
  expect((await approver.as.post(`${cfg}/posting-mappings`, {
    kind: 'invoice', startsOn: '2026-01-01', debitAccountId: ids.receivable, creditAccountId: ids.income, taxAccountId: ids.tax, taxSide: 'credit',
  })).status).toBe(201)
  expect((await approver.as.post(`${cfg}/tax-rates`, { code: 'SYN-VAT', startsOn: '2026-01-01', basisPoints: 1200, roundingScope: 'line', roundingMode: 'half_up' })).status).toBe(201)
  customer = (await h.db.query<{ id: string }>("INSERT INTO accounts (name, owner_id, is_customer) VALUES ('Synthetic customer', $1, true) RETURNING id", [staff.userId])).rows[0]!.id
  posted = await post(invoice({
    memo: 'Memo, "quoted" end', taxCode: 'SYN-VAT', dueOn: '2026-02-10',
    items: [{ description: '=SUM(A1)', netMinor: '1005' }, { description: '@cmd, "x"', netMinor: '5' }],
  }))
  voided = await post(invoice({ entryOn: '2026-01-12' }))
  const doc = (await staff.as.get(`${docs}/${voided.id}`)).json.document
  expect((await approver.as.post(`${docs}/${voided.id}/void`, { requestId: randomUUID(), version: doc.version, voidOn: '2026-01-20', reason: 'Synthetic mistake' })).status).toBe(200)
})

afterAll(async () => {
  await h?.close()
})

function invoice(extra: Partial<DocumentInput> = {}): DocumentInput {
  return { requestId: randomUUID(), kind: 'invoice', accountId: customer, entryOn: '2026-01-10', memo: 'Synthetic invoice', items: [{ description: 'Fixture item', netMinor: '1000' }], ...extra }
}

async function post(body: DocumentInput) {
  const created = (await staff.as.post(docs, body)).json.document
  const res = await staff.as.post(`${docs}/${created.id}/post`, { version: created.version })
  expect(res.status).toBe(200)
  return { id: created.id as string, number: res.json.document.number as string }
}

async function raw(p: Person, path: string) {
  const res = await fetch(h.base + path, { headers: { origin: ORIGIN, cookie: p.as.cookie } })
  return { status: res.status, headers: res.headers, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer()) }
}

const actorFor = (p: Person, roles: Role[], extra: Partial<Actor['caps']> = {}): Actor => ({
  userId: p.userId, email: p.email, name: 'Synthetic', roles, employeeId: p.employeeId, hasReports: false,
  caps: { ...capabilities(roles, false), ...extra },
})

describe('JSON export', () => {
  it('has exactly the whitelisted content, exact numbers and the not official labels', async () => {
    const res = await raw(leader, `${docs}/${posted.id}/export`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="laxus-invoice-export.json"')
    expect(res.headers.get('cache-control')).toMatch(/no-store/)
    const out = JSON.parse(res.text)
    expect(Object.keys(out).sort()).toEqual(['count', 'currency', 'documents', 'entity', 'format', 'notice', 'official', 'syntheticNotice'])
    expect(out).toMatchObject({
      format: 'laxus-invoice-export-v0', official: false, notice: EXPORT_NOTICE, syntheticNotice: SYNTHETIC_NOTICE, currency: 'PHP', count: 1,
      entity: { id: entity, name: 'Synthetic export entity', isSample: true },
    })
    const [d] = out.documents
    expect(Object.keys(d).sort()).toEqual([
      'currency', 'dueOn', 'entryOn', 'items', 'journalId', 'kind', 'memo', 'net', 'netMinor', 'number', 'party', 'status', 'tax', 'taxCode',
      'taxMinor', 'taxRateBasisPoints', 'total', 'totalMinor', 'void', 'voided',
    ])
    expect(d).toMatchObject({
      number: posted.number, kind: 'invoice', status: 'posted', voided: false, entryOn: '2026-01-10', dueOn: '2026-02-10',
      party: { accountId: customer, name: 'Synthetic customer' }, memo: 'Memo, "quoted" end',
      netMinor: '1010', net: '10.10', taxCode: 'SYN-VAT', taxRateBasisPoints: 1200, taxMinor: '122', tax: '1.22', totalMinor: '1132', total: '11.32',
      currency: 'PHP', void: null,
    })
    expect(d.items).toEqual([{ description: '=SUM(A1)', netMinor: '1005', net: '10.05' }, { description: '@cmd, "x"', netMinor: '5', net: '0.05' }])
    expect(d.journalId).toEqual(expect.any(String))
    expect(res.text).not.toMatch(/creator|approver|mappingId|taxRateId/)
  })

  it('exports a voided invoice with status voided and the void flag', async () => {
    const out = JSON.parse((await raw(staff, `${docs}/${voided.id}/export?format=json`)).text)
    expect(out.documents[0]).toMatchObject({ status: 'voided', voided: true, void: { reason: 'Synthetic mistake' } })
    expect(out.documents[0].void.voidJournalId).toEqual(expect.any(String))
  })

  it('refuses a draft, an unknown id, a non invoice and roles without accounting read', async () => {
    const draft = (await staff.as.post(docs, invoice())).json.document
    expect((await raw(staff, `${docs}/${draft.id}/export`)).status).toBe(409)
    expect((await raw(staff, `${docs}/${randomUUID()}/export`)).status).toBe(404)
    expect((await raw(staff, `${docs}/${posted.id}/export?format=xml`)).status).toBe(400)
    expect((await raw(ops, `${docs}/${posted.id}/export`)).status).toBe(403)
    expect((await raw(ops, `${docs}/export`)).status).toBe(403)
  })

  it('shows a null party name when the account is outside the reader scope', async () => {
    const actor = actorFor(leader, ['leadership'], { accountsRead: 'own' })
    const out = await h.db.tx((t) => exportInvoice(t, actor, entity, posted.id, 'json'))
    expect(out.documents[0]!.party).toEqual({ accountId: customer, name: null })
  })
})

describe('CSV export', () => {
  it('has a BOM, the notice on every row, quoting and formula protection', async () => {
    const res = await raw(approver, `${docs}/${posted.id}/export?format=csv`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/csv; charset=utf-8/)
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="laxus-invoice-export.csv"')
    expect(res.text.startsWith('﻿notice,format,')).toBe(true)
    const rows = res.text.slice(1).split('\r\n')
    expect(rows.at(-1)).toBe('')
    // The memo holds a quote, a comma and a newline, so the rows are read by a quote aware splitter.
    expect(res.text).toContain('"Memo, ""quoted"" end"')
    expect(res.text).toContain("'=SUM(A1)")
    expect(res.text).toContain(`"'@cmd, ""x"""`)
    expect(res.text.match(new RegExp(`${EXPORT_NOTICE.replace('.', '\\.')}`, 'g'))).toHaveLength(2)
    expect(res.text.match(new RegExp(SYNTHETIC_NOTICE.replace('.', '\\.').replace(',', ','), 'g'))).toHaveLength(2)
    expect(res.text).toContain(',laxus-invoice-export-v0,false,')
  })

  it('writes tiny and large amounts as exact pesos', () => {
    expect(['0', '5', '50', '100', '1005', '007', '12345678901234567890'].map(pesos)).toEqual(['0.00', '0.05', '0.50', '1.00', '10.05', '0.07', '123456789012345678.90'])
  })

  it('prefixes every formula starter and quotes only when needed', () => {
    for (const s of ['=1', '+1', '-1', '@a', '\tx', '\rx']) expect(csvCell(s).replace(/^"|"$/g, '').startsWith("'")).toBe(true)
    expect(csvCell('plain')).toBe('plain')
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('a\nb')).toBe('"a\nb"')
    expect(csvCell('  =1')).toBe("'  =1")
    expect(csvCell(' @x')).toBe("' @x")
    expect(csvCell(' plain')).toBe(' plain')
    expect(csvCell('"=1')).toBe('"""=1"')
    expect(csvCell(null)).toBe('')
    expect(csvCell(false)).toBe('false')
  })
})

describe('batch export', () => {
  it('exports posted and voided invoices, not drafts, in list order, filtered by date', async () => {
    const all = JSON.parse((await raw(staff, `${docs}/export?kind=invoice&format=json`)).text)
    expect(all.documents.map((d: { number: string }) => d.number)).toEqual([voided.number, posted.number])
    expect(all.documents.map((d: { status: string }) => d.status)).toEqual(['voided', 'posted'])
    const none = JSON.parse((await raw(staff, `${docs}/export?from=2026-02-01&through=2026-02-28`)).text)
    expect(none.count).toBe(0)
    const second = await post(invoice({ entryOn: '2026-01-15' }))
    const out = JSON.parse((await raw(staff, `${docs}/export?from=2026-01-11&through=2026-01-31`)).text)
    expect(out.documents.map((d: { number: string }) => d.number)).toEqual([second.number, voided.number])
    const both = JSON.parse((await raw(staff, `${docs}/export`)).text)
    expect(both.documents.map((d: { number: string }) => d.number)).toEqual([second.number, voided.number, posted.number])
    const csv = await raw(staff, `${docs}/export?format=csv`)
    expect(csv.headers.get('content-disposition')).toBe('attachment; filename="laxus-invoices-export.csv"')
    expect(csv.text.startsWith('﻿notice,')).toBe(true)
  })

  it('refuses bad filters and a range above the cap', async () => {
    expect((await raw(staff, `${docs}/export?kind=bill`)).status).toBe(400)
    expect((await raw(staff, `${docs}/export?from=2026-02-01&through=2026-01-01`)).status).toBe(400)
    expect((await raw(staff, `${docs}/export?from=nope`)).status).toBe(400)
    // The cap is a parameter of the service, so a small one proves the refusal without 1001 postings.
    const actor = actorFor(staff, ['finance_staff'])
    const err = await h.db.tx((t) => exportInvoices(t, actor, entity, { kind: 'invoice' }, 'json', undefined, 1)).catch((e: unknown) => e as { status: number; message: string })
    expect(err).toMatchObject({ status: 400, message: expect.stringMatching(/more than 1 documents/) })
    const items = await h.db.tx((t) => exportInvoices(t, actor, entity, { kind: 'invoice' }, 'json', undefined, 1000, 2)).catch((e: unknown) => e as { status: number; message: string })
    expect(items).toMatchObject({ status: 400, message: expect.stringMatching(/more than 2 item rows/) })
    
  })
})

describe('audit', () => {
  it('records a single and a batch export with format, count, entity and IP', async () => {
    await raw(staff, `${docs}/${voided.id}/export?format=csv`)
    const single = (await auditFor(h, voided.id)).filter((a) => a.action === 'document.exported')
    expect(single).toHaveLength(2)
    expect(single[1]!.changes).toEqual({ format: 'csv', count: 1, entityId: entity })
    await raw(approver, `${docs}/export?from=2026-01-01&through=2026-01-31&format=json`)
    const { rows } = await h.db.query<{ changes: Record<string, unknown>; ip: string | null; target_type: string; actor_id: string }>(
      "SELECT changes, ip, target_type, actor_id FROM audit_log WHERE action = 'document.exported' AND target_type = 'documents' ORDER BY id DESC LIMIT 1")
    expect(rows[0]).toMatchObject({ target_type: 'documents', actor_id: approver.userId })
    expect(rows[0]!.changes).toMatchObject({ format: 'json', entityId: entity, kind: 'invoice', from: '2026-01-01', through: '2026-01-31', count: 3 })
    expect(rows[0]!.ip).toMatch(/127\.0\.0\.1|::1/)
    const ip = (await h.db.query<{ ip: string | null }>("SELECT ip FROM audit_log WHERE action = 'document.exported' AND target_id = $1", [voided.id])).rows[0]!.ip
    expect(ip).toMatch(/127\.0\.0\.1|::1/)
  })

  it('fails the export when the audit write fails', async () => {
    const before = (await h.db.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action = 'document.exported'")).rows[0]!.n
    const failing = (t: Queryable): Queryable => ({
      ...t,
      query: ((sql: string, params?: unknown[]) => {
        if (/INSERT INTO audit_log/.test(sql)) return Promise.reject(new Error('audit down'))
        return t.query(sql, params)
      }) as Queryable['query'],
    })
    const actor = actorFor(staff, ['finance_staff'])
    await expect(h.db.tx((t) => exportInvoice(failing(t), actor, entity, posted.id, 'json'))).rejects.toThrow('audit down')
    const after = (await h.db.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action = 'document.exported'")).rows[0]!.n
    expect(after).toBe(before)
  })
})
