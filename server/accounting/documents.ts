import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { requireBillableAccount } from '../core/accounts/service.ts'
import { audit } from '../core/audit/audit.ts'
import { requireDealOfAccount } from '../core/deals/service.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { isoDate, line, uuid } from '../validation.ts'
import { getMapping, lockKeys, mappingsFor, NS_MAPPING, NS_TAX, ratesFor } from './config.ts'
import { postJournal } from './ledger.ts'
import { buildJournal, effective, MAX_MINOR, partySide, taxFor } from './posting.ts'

/**
 * Documents: invoices, receipts, bills, expenses and bill payments (kind "payment").
 * The client sends only items (description and net) and an optional tax code. The server works out
 * tax from the rate in effect on the document date and the journal from the posting mapping, and
 * pins both rows on the document. Posting reads only the pinned rows.
 */

export const documentId = uuid.transform(id => id.toLowerCase())
const minor = z.string().regex(/^(0|[1-9][0-9]{0,18})$/).refine(n => BigInt(n) <= MAX_MINOR)
export const documentInput = z.strictObject({
  requestId: documentId, kind: z.enum(['invoice', 'bill', 'expense', 'receipt', 'payment']),
  accountId: documentId, dealId: documentId.optional(), appliesTo: documentId.optional(),
  entryOn: isoDate, dueOn: isoDate.optional(), memo: line(500, 'Memo').min(1),
  /** One tax code per document. Omitted means untaxed. */
  taxCode: line(40, 'Tax code').min(1).optional(),
  items: z.array(z.strictObject({ description: line(200, 'Description').min(1), netMinor: minor })).min(1).max(100),
})
export type DocumentInput = z.infer<typeof documentInput>

const columns = `id, entity_id AS "entityId", kind, account_id AS "accountId", deal_id AS "dealId",
 to_char(entry_on, 'YYYY-MM-DD') AS "entryOn", creator, approver, journal_id AS "journalId", number::text,
 net_minor::text AS "netMinor", tax_minor::text AS "taxMinor", total_minor::text AS "totalMinor",
 mapping_id AS "mappingId", tax_rate_id AS "taxRateId", currency, version, payload, true AS "isSample"`

export interface DocumentRow {
  id: string; kind: DocumentInput['kind']; accountId: string; entryOn: string
  creator: string; approver: string | null; journalId: string | null; number: string | null
  netMinor: string; taxMinor: string; totalMinor: string; mappingId: string; taxRateId: string | null
  version: number; payload: DocumentInput
}

export async function listDocuments(t: Queryable, entityId: string): Promise<DocumentRow[]> {
  const { rows } = await t.query<DocumentRow>(`SELECT ${columns} FROM accounting_documents WHERE entity_id=$1 ORDER BY entry_on DESC, id`, [entityId])
  return rows
}

export async function readDocument(t: Queryable, entityId: string, id: string, lock = false): Promise<DocumentRow> {
  const { rows: [doc] } = await t.query<DocumentRow>(
    `SELECT ${columns} FROM accounting_documents WHERE entity_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [entityId, id])
  if (!doc) throw notFound('document')
  return doc
}

const settlementKinds = new Set(['receipt', 'payment'])
const approvalKinds = new Set(['bill', 'receipt', 'payment'])

/** Shape rules that need no database. Returns the item nets. */
function checkShape(body: DocumentInput): bigint[] {
  const settlement = settlementKinds.has(body.kind)
  if (settlement !== Boolean(body.appliesTo) || (body.dealId && body.kind !== 'invoice')) {
    throw new HttpError(400, 'Specify a matching invoice or bill for each settlement. Only invoices may reference deals.')
  }
  // Tax on receipts and bill payments waits for the accountant (build plan open questions).
  if (settlement && body.taxCode) throw new HttpError(400, 'Receipts and bill payments carry no tax code yet.')
  const nets = body.items.map(item => BigInt(item.netMinor))
  const net = nets.reduce((a, b) => a + b, 0n)
  if (net <= 0n || net > MAX_MINOR) throw new HttpError(400, 'The items need a positive net total.')
  return nets
}

const noSetup = (message: string) => new HttpError(409, message)

/**
 * Creates a draft document. Lock order: the request key, the idempotency lookup, the CRM checks,
 * the mapping lock, the tax lock, then fresh reads of the mapping and rate. Anything missing is
 * refused before a row, a number or an audit entry is written.
 */
export async function createDocument(t: Queryable, actor: Actor, entityId: string, body: DocumentInput, ip?: string) {
  if (!actor.caps.journalPost) throw forbidden()
  const nets = checkShape(body)
  const { rows: entity } = await t.query('SELECT id FROM legal_entities WHERE id=$1 AND is_sample', [entityId])
  if (!entity.length) throw notFound('synthetic entity')

  const key = [entityId, actor.userId, body.requestId]
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key.join(':')])
  const { rows: [prior] } = await t.query<{ id: string; same: boolean }>(
    'SELECT id, payload=$4::jsonb AS same FROM accounting_documents WHERE entity_id=$1 AND creator=$2 AND request_id=$3',
    [...key, JSON.stringify(body)])
  if (prior) {
    if (!prior.same) throw new HttpError(409, 'Request ID already used for another document.')
    return { created: false, document: await readDocument(t, entityId, prior.id) }
  }

  await requireBillableAccount(t, actor, body.accountId, partySide(body.kind))
  if (body.dealId) await requireDealOfAccount(t, actor, body.dealId, body.accountId)

  await lockKeys(t, NS_MAPPING, entityId, [body.kind])
  if (body.taxCode) await lockKeys(t, NS_TAX, entityId, [body.taxCode])
  // Separate statements after the locks, so rows committed while we waited are seen.
  const mapping = effective(await mappingsFor(t, entityId, body.kind), body.entryOn)
  if (!mapping) throw noSetup(`No posting mapping for this document kind on ${body.entryOn}. A finance approver adds one under Posting mappings.`)
  let tax = 0n
  let rateId: string | null = null
  if (body.taxCode) {
    const rate = effective(await ratesFor(t, entityId, body.taxCode), body.entryOn)
    if (!rate) throw noSetup(`No tax rate with this code is in effect on ${body.entryOn}.`)
    if (!rate.roundingScope || !rate.roundingMode) throw noSetup('This tax rate has no rounding set. A finance approver sets it before documents can use the rate.')
    tax = taxFor(nets, rate.basisPoints, rate.roundingScope, rate.roundingMode)
    rateId = rate.id
  }
  const net = nets.reduce((a, b) => a + b, 0n)
  // Proves the pinned mapping can post this document (a taxed document needs a tax account).
  buildJournal(mapping, net, tax)

  const { rows: [doc] } = await t.query<{ id: string }>(
    `INSERT INTO accounting_documents (entity_id, creator, request_id, kind, account_id, deal_id, entry_on, due_on,
       net_minor, tax_minor, total_minor, mapping_id, tax_rate_id, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [...key, body.kind, body.accountId, body.dealId ?? null, body.entryOn, body.dueOn ?? null,
      String(net), String(tax), String(net + tax), mapping.id, rateId, JSON.stringify(body)])
  await audit(t, {
    action: 'document.created', actorId: actor.userId, targetType: 'document', targetId: doc!.id, ip,
    changes: { kind: [null, body.kind], totalMinor: [null, String(net + tax)], mappingId: [null, mapping.id], taxRateId: [null, rateId] },
  })
  return { created: true, document: await readDocument(t, entityId, doc!.id) }
}

export async function approveDocument(t: Queryable, actor: Actor, entityId: string, id: string, version: number, ip?: string) {
  if (!actor.caps.accountingClose) throw forbidden()
  const doc = await readDocument(t, entityId, id, true)
  if (doc.version !== version) throw new HttpError(409, 'Document version changed.')
  if (doc.creator === actor.userId) throw forbidden()
  if (!approvalKinds.has(doc.kind) || doc.approver) throw new HttpError(409, 'Document does not need approval.')
  await t.query('UPDATE accounting_documents SET approver=$2, version=version+1 WHERE id=$1', [id, actor.userId])
  await audit(t, { action: 'document.approved', actorId: actor.userId, targetType: 'document', targetId: id, ip })
  return readDocument(t, entityId, id)
}

/**
 * Posts a document from its pinned mapping and amounts. Order: the document FOR UPDATE, the
 * settlement target, then the journal (period FOR SHARE, accounts KEY SHARE), and the number
 * counter last, so a failure never leaves a gap. A retry after posting returns the same document.
 */
export async function postDocument(t: Queryable, actor: Actor, entityId: string, id: string, version: number, ip?: string) {
  if (!actor.caps.journalPost) throw forbidden()
  const doc = await readDocument(t, entityId, id, true)
  if (doc.journalId) return doc
  if (doc.version !== version) throw new HttpError(409, 'Document version changed.')
  if (approvalKinds.has(doc.kind) && !doc.approver) throw new HttpError(409, 'Independent approval required.')
  const appliesTo = doc.payload.appliesTo
  if (appliesTo) {
    const target = await readDocument(t, entityId, appliesTo, true)
    if (!target.journalId || target.kind !== (doc.kind === 'receipt' ? 'invoice' : 'bill')
      || target.accountId !== doc.accountId || target.entryOn > doc.entryOn) {
      throw new HttpError(409, 'Choose a posted matching document for this account and date.')
    }
    const reversed = await t.query('SELECT id FROM journal_entries WHERE entity_id=$1 AND reverses_id=$2', [entityId, target.journalId])
    if (reversed.rows.length) throw new HttpError(409, 'The target posting has been reversed.')
    const { rows: [used] } = await t.query<{ amount: string }>(
      `SELECT COALESCE(sum(total_minor),0)::text AS amount FROM accounting_documents
        WHERE entity_id=$1 AND journal_id IS NOT NULL AND payload->>'appliesTo'=$2
          AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reverses_id=accounting_documents.journal_id)`, [entityId, target.id])
    if (BigInt(used!.amount) + BigInt(doc.totalMinor) > BigInt(target.totalMinor)) throw new HttpError(409, 'Allocation exceeds balance.')
  }
  const mapping = await getMapping(t, entityId, doc.mappingId)
  const lines = buildJournal(mapping, BigInt(doc.netMinor), BigInt(doc.taxMinor))
  const { journal } = await postJournal(t, actor, entityId, { requestId: randomUUID(), entryOn: doc.entryOn, memo: doc.payload.memo, lines }, ip)
  const { rows: [counter] } = await t.query<{ last_number: string }>(
    `INSERT INTO accounting_document_counters VALUES ($1,$2,1) ON CONFLICT (entity_id,kind)
     DO UPDATE SET last_number=accounting_document_counters.last_number+1 RETURNING last_number::text`, [entityId, doc.kind])
  await t.query('UPDATE accounting_documents SET journal_id=$2, number=$3, version=version+1 WHERE id=$1', [id, journal.id, counter!.last_number])
  await audit(t, {
    action: 'document.posted', actorId: actor.userId, targetType: 'document', targetId: id, ip,
    changes: { number: [null, counter!.last_number], journalId: [null, journal.id] },
  })
  return readDocument(t, entityId, id)
}
