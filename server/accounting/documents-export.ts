import { audit } from '../core/audit/audit.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { accountNames } from '../core/accounts/service.ts'
import { columns, readDocument, requireEntity, type DocumentRow } from './documents.ts'

/**
 * Structured invoice export. A stand-in for the tax office format, which is not confirmed, so
 * every export says it is not official. Numbers are exact: centavos as text plus a peso string.
 * No creator, approver or internal mapping ids leave the server. Each export writes its audit
 * entry in the same transaction as the read, so a failed audit fails the request.
 */

export const EXPORT_FORMAT = 'eisss-invoice-export-v0'
export const EXPORT_NOTICE = 'Not the official tax office format. The tax office format is not confirmed yet.'
export const SYNTHETIC_NOTICE = 'Synthetic data, not valid for official use.'
export const EXPORT_CAP = 1000
export const EXPORT_ITEM_CAP = 20_000

export type ExportFormat = 'json' | 'csv'

/** Centavos as text to pesos as text, for any non-negative whole number. */
export const pesos = (minor: string) => {
  const p = minor.replace(/^0+(?=d)/, '').padStart(3, '0')
  return `${p.slice(0, -2)}.${p.slice(-2)}`
}

interface ExportDocument {
  number: string | null; kind: string; status: string; voided: boolean; entryOn: string; dueOn: string | null
  party: { accountId: string; name: string | null }; memo: string
  items: { description: string; netMinor: string; net: string }[]
  netMinor: string; net: string; taxCode: string | null; taxRateBasisPoints: number | null; taxMinor: string; tax: string
  totalMinor: string; total: string; currency: string; journalId: string | null
  void: { voidedAt: string; voidJournalId: string | null; reason: string | null } | null
}

export interface InvoiceExport {
  format: typeof EXPORT_FORMAT; official: false; notice: string; syntheticNotice: string | null
  entity: { id: string; name: string; isSample: boolean }; currency: 'PHP'; count: number; documents: ExportDocument[]
}

async function build(t: Queryable, actor: Actor, entityId: string, rows: DocumentRow[]): Promise<InvoiceExport> {
  const names = await accountNames(t, actor, rows.map((d) => d.accountId))
  const named = rows.map((d) => ({ ...d, accountName: names.get(d.accountId) ?? null }))
  const rateIds = [...new Set(named.flatMap((d) => (d.taxRateId ? [d.taxRateId] : [])))]
  const rates = new Map<string, number>()
  if (rateIds.length) {
    const { rows: r } = await t.query<{ id: string; basisPoints: number }>(
      'SELECT id, basis_points AS "basisPoints" FROM accounting_tax_rates WHERE entity_id = $1 AND id = ANY($2::uuid[])', [entityId, rateIds])
    for (const x of r) rates.set(x.id, x.basisPoints)
  }
  const { rows: [entity] } = await t.query<{ name: string; isSample: boolean }>('SELECT name, is_sample AS "isSample" FROM legal_entities WHERE id = $1', [entityId])
  const documents = named.map((d): ExportDocument => ({
    number: d.number, kind: d.kind, status: d.status, voided: d.status === 'voided', entryOn: d.entryOn, dueOn: d.dueOn,
    party: { accountId: d.accountId, name: d.accountName ?? null }, memo: d.memo,
    items: d.payload.items.map((i) => ({ description: i.description, netMinor: i.netMinor, net: pesos(i.netMinor) })),
    netMinor: d.netMinor, net: pesos(d.netMinor), taxCode: d.payload.taxCode ?? null,
    taxRateBasisPoints: d.taxRateId ? rates.get(d.taxRateId) ?? null : null, taxMinor: d.taxMinor, tax: pesos(d.taxMinor),
    totalMinor: d.totalMinor, total: pesos(d.totalMinor), currency: d.currency, journalId: d.journalId,
    void: d.voidedAt ? { voidedAt: new Date(d.voidedAt).toISOString(), voidJournalId: d.voidJournalId, reason: d.voidReason } : null,
  }))
  return {
    format: EXPORT_FORMAT, official: false, notice: EXPORT_NOTICE, syntheticNotice: entity!.isSample ? SYNTHETIC_NOTICE : null,
    entity: { id: entityId, name: entity!.name, isSample: entity!.isSample }, currency: 'PHP', count: documents.length, documents,
  }
}

/** One posted or voided invoice. A draft, or a voided one that never posted, has nothing to export. */
export async function exportInvoice(t: Queryable, actor: Actor, entityId: string, id: string, format: ExportFormat, ip?: string) {
  if (!actor.caps.accountingRead) throw forbidden()
  await requireEntity(t, entityId)
  const doc = await readDocument(t, entityId, id)
  if (doc.kind !== 'invoice') throw new HttpError(409, 'Only invoices can be exported.')
  if (!doc.journalId) throw new HttpError(409, 'Only a posted invoice can be exported.')
  const out = await build(t, actor, entityId, [doc])
  await audit(t, {
    action: 'document.exported', actorId: actor.userId, targetType: 'document', targetId: id, ip,
    changes: { format, count: 1, entityId },
  })
  return out
}

export interface BatchFilter { kind: 'invoice'; from?: string; through?: string }

/** Posted and voided invoices dated in the range, in list order, up to the document and item row caps. */
export async function exportInvoices(
  t: Queryable, actor: Actor, entityId: string, f: BatchFilter, format: ExportFormat, ip?: string, cap = EXPORT_CAP, itemCap = EXPORT_ITEM_CAP,
) {
  if (!actor.caps.accountingRead) throw forbidden()
  await requireEntity(t, entityId)
  const values: unknown[] = [entityId, f.kind]
  // A voided invoice keeps its number, so including it explains every gap in the numbers.
  const where = ['entity_id = $1', 'kind = $2', 'journal_id IS NOT NULL']
  if (f.from) where.push(`entry_on >= $${values.push(f.from)}`)
  if (f.through) where.push(`entry_on <= $${values.push(f.through)}`)
  const ordered = `FROM accounting_documents WHERE ${where.join(' AND ')} ORDER BY entry_on DESC, created_at DESC, id LIMIT ${cap + 1}`
  // Ids and item counts only, so a refusal never loads the documents.
  const { rows: probe } = await t.query<{ items: number }>(`SELECT jsonb_array_length(payload->'items') AS items ${ordered}`, values)
  if (probe.length > cap) throw new HttpError(400, `This range has more than ${cap} documents. An export holds at most ${cap}. Narrow the dates.`)
  if (probe.reduce((n, r) => n + r.items, 0) > itemCap) {
    throw new HttpError(400, `This range has more than ${itemCap} item rows. Narrow the dates.`)
  }
  const { rows } = await t.query<DocumentRow>(`SELECT ${columns} ${ordered}`, values)
  const out = await build(t, actor, entityId, rows)
  await audit(t, {
    action: 'document.exported', actorId: actor.userId, targetType: 'documents', ip,
    changes: { format, count: out.count, entityId, kind: f.kind, from: f.from ?? null, through: f.through ?? null },
  })
  return out
}

/** Quotes a cell. A cell a spreadsheet could read as a formula gets an apostrophe in front. */
export function csvCell(value: string | number | boolean | null): string {
  let s = value === null ? '' : String(value)
  if (/^[\s ]*[=+\-@\t\r\n]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

const HEAD = [
  'notice', 'format', 'official', 'entity', 'entity_is_sample', 'document_number', 'kind', 'status', 'voided', 'entry_on', 'due_on',
  'party_account_id', 'party_name', 'memo', 'item_no', 'item_description', 'item_net_minor', 'item_net', 'net_minor', 'net',
  'tax_code', 'tax_rate_basis_points', 'tax_minor', 'tax', 'total_minor', 'total', 'currency', 'journal_id',
  'voided_at', 'void_journal_id', 'void_reason',
]

/**
 * CSV: UTF-8 with a byte order mark so Excel reads it right, CRLF line ends, one row per item.
 * The notice is the first column of every row, so it survives sorting, filtering and copying.
 */
export function toCsv(x: InvoiceExport): string {
  const notice = x.syntheticNotice ? `${x.notice} ${x.syntheticNotice}` : x.notice
  const lines = [HEAD.map(csvCell).join(',')]
  for (const d of x.documents) {
    d.items.forEach((item, i) => {
      lines.push([
        notice, x.format, x.official, x.entity.name, x.entity.isSample, d.number, d.kind, d.status, d.voided, d.entryOn, d.dueOn,
        d.party.accountId, d.party.name, d.memo, i + 1, item.description, item.netMinor, item.net, d.netMinor, d.net,
        d.taxCode, d.taxRateBasisPoints, d.taxMinor, d.tax, d.totalMinor, d.total, d.currency, d.journalId,
        d.void?.voidedAt ?? null, d.void?.voidJournalId ?? null, d.void?.reason ?? null,
      ].map(csvCell).join(','))
    })
  }
  return `﻿${lines.join('\r\n')}\r\n`
}
