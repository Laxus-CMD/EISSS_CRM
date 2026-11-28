import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Params } from '../access/scope.ts'
import { accountNames, requireBillableAccount } from '../core/accounts/service.ts'
import { audit } from '../core/audit/audit.ts'
import { dealNames, requireDealOfAccount } from '../core/deals/service.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { isoDate, line, uuid, version } from '../validation.ts'
import { getMapping, lockKeys, mappingsFor, NS_MAPPING, NS_TAX, ratesFor } from './config.ts'
import { postJournal, reverseJournalForVoid } from './ledger.ts'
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

export const DOCUMENT_STATUSES = ['draft', 'awaiting_approval', 'approved', 'posted', 'voided'] as const
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number]

/** One definition of status, used for the column and for the list filter, so they always agree. */
export const statusSql = `(CASE WHEN voided_at IS NOT NULL THEN 'voided' WHEN journal_id IS NOT NULL THEN 'posted'
  WHEN approver IS NOT NULL THEN 'approved' WHEN kind IN ('bill','receipt','payment') THEN 'awaiting_approval' ELSE 'draft' END)`

/**
 * isSample is a scalar subquery, not a join, so FOR UPDATE OF accounting_documents locks the
 * document row only. settledMinor is what live receipts or bill payments have applied to a posted
 * invoice or bill.
 */
/** What live receipts or bill payments have applied to the document in the outer query. */
const settledSql = `(SELECT coalesce(sum(s.total_minor), 0) FROM accounting_documents s
     WHERE s.entity_id = accounting_documents.entity_id AND s.journal_id IS NOT NULL AND s.voided_at IS NULL
       AND s.payload->>'appliesTo' = accounting_documents.id::text)`

const summaryColumns = `id, entity_id AS "entityId", kind, ${statusSql} AS status, account_id AS "accountId", deal_id AS "dealId",
 to_char(entry_on, 'YYYY-MM-DD') AS "entryOn", to_char(due_on, 'YYYY-MM-DD') AS "dueOn", payload->>'memo' AS memo,
 payload->>'appliesTo' AS "appliesTo", creator, approver, journal_id AS "journalId", number::text,
 net_minor::text AS "netMinor", tax_minor::text AS "taxMinor", total_minor::text AS "totalMinor",
 mapping_id AS "mappingId", tax_rate_id AS "taxRateId", currency, version, created_at AS "createdAt",
 voided_at AS "voidedAt", voided_by AS "voidedBy", void_journal_id AS "voidJournalId", void_reason AS "voidReason",
 (SELECT e.is_sample FROM legal_entities e WHERE e.id = accounting_documents.entity_id) AS "isSample",
 CASE WHEN journal_id IS NOT NULL AND voided_at IS NULL AND kind IN ('invoice','bill') THEN
   (${settledSql})::text END AS "settledMinor"`
export const columns = `${summaryColumns}, payload`

export interface DocumentSummary {
  id: string; entityId: string; kind: DocumentInput['kind']; status: DocumentStatus; accountId: string; dealId: string | null
  entryOn: string; dueOn: string | null; memo: string; appliesTo: string | null
  creator: string; approver: string | null; journalId: string | null; number: string | null
  netMinor: string; taxMinor: string; totalMinor: string; mappingId: string; taxRateId: string | null; currency: string
  version: number; createdAt: string
  voidedAt: string | null; voidedBy: string | null; voidJournalId: string | null; voidReason: string | null
  isSample: boolean; settledMinor: string | null
  accountName?: string | null; dealName?: string | null
}
export interface DocumentRow extends DocumentSummary { payload: DocumentInput }

export interface DocumentFilter {
  kind?: DocumentInput['kind']; status?: DocumentStatus; account?: string; open?: boolean; limit: number; offset: number
}

/** The WHERE clause of the list and of its count. Parameter $1 is the entity. */
function documentWhere(p: Params, entityId: string, f: Omit<DocumentFilter, 'limit' | 'offset'>): string {
  return [
    `entity_id = ${p.add(entityId)}`,
    ...(f.kind ? [`kind = ${p.add(f.kind)}`] : []),
    ...(f.status ? [`${statusSql} = ${p.add(f.status)}`] : []),
    ...(f.account ? [`account_id = ${p.add(f.account)}`] : []),
    // Posted, not voided, and not fully settled: the same live-settlement rule posting uses.
    ...(f.open ? [`journal_id IS NOT NULL AND voided_at IS NULL AND kind IN ('invoice','bill') AND total_minor > ${settledSql}`] : []),
  ].join(' AND ')
}

export async function requireEntity(t: Queryable, entityId: string) {
  const { rows } = await t.query('SELECT 1 FROM legal_entities WHERE id = $1', [entityId])
  if (!rows.length) throw notFound('legal entity')
}

/** Adds account and deal names. One batch query each, under the actor's row scope. A name the actor may not see is null. */
export async function withNames<T extends DocumentSummary>(t: Queryable, actor: Actor, docs: T[]): Promise<T[]> {
  const [accounts, deals] = await Promise.all([
    accountNames(t, actor, docs.map((d) => d.accountId)),
    dealNames(t, actor, docs.flatMap((d) => (d.dealId ? [d.dealId] : []))),
  ])
  return docs.map((d) => ({ ...d, accountName: accounts.get(d.accountId) ?? null, dealName: d.dealId ? deals.get(d.dealId) ?? null : null }))
}

/** A page of documents without their items. Newest first. */
export async function listDocuments(t: Queryable, actor: Actor, entityId: string, f: DocumentFilter) {
  await requireEntity(t, entityId)
  const p = new Params()
  const where = documentWhere(p, entityId, f)
  const { rows } = await t.query<DocumentSummary>(
    `SELECT ${summaryColumns} FROM accounting_documents WHERE ${where}
      ORDER BY entry_on DESC, created_at DESC, id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  const c = new Params()
  const { rows: [count] } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM accounting_documents WHERE ${documentWhere(c, entityId, f)}`, c.values)
  return { documents: await withNames(t, actor, rows), total: count!.n }
}

/** One document with its items and names, for the API. */
export async function documentDetail(t: Queryable, actor: Actor, entityId: string, id: string): Promise<DocumentRow> {
  await requireEntity(t, entityId)
  return (await withNames(t, actor, [await readDocument(t, entityId, id)]))[0]!
}

export async function readDocument(t: Queryable, entityId: string, id: string, lock = false): Promise<DocumentRow> {
  const { rows: [doc] } = await t.query<DocumentRow>(
    `SELECT ${columns} FROM accounting_documents WHERE entity_id=$1 AND id=$2 ${lock ? 'FOR UPDATE OF accounting_documents' : ''}`, [entityId, id])
  if (!doc) throw notFound('document')
  return doc
}

export interface DocumentState { status: DocumentStatus; number: string | null; totalMinor: string }

/**
 * For other modules: the live state of documents in one entity, in one query. A document that
 * does not exist in the entity is missing from the answer. Read only, no row scope: callers pass
 * ids they already hold through their own links.
 */
export async function documentStates(t: Queryable, entityId: string, ids: string[]): Promise<Map<string, DocumentState>> {
  if (!ids.length) return new Map()
  const { rows } = await t.query<{ id: string; status: DocumentStatus; number: string | null; totalMinor: string }>(
    `SELECT id, ${statusSql} AS status, number::text AS number, total_minor::text AS "totalMinor"
       FROM accounting_documents WHERE entity_id = $1 AND id = ANY($2::uuid[])`, [entityId, [...new Set(ids)]])
  return new Map(rows.map(r => [r.id, { status: r.status, number: r.number, totalMinor: r.totalMinor }]))
}

/**
 * For other modules: the id of the document this user created in this entity with this request ID,
 * or null. Lets a caller tell a retry from a new request before it creates anything.
 */
export async function documentIdForRequest(t: Queryable, entityId: string, creator: string, requestId: string): Promise<string | null> {
  const { rows } = await t.query<{ id: string }>('SELECT id FROM accounting_documents WHERE entity_id = $1 AND creator = $2 AND request_id = $3', [entityId, creator, requestId])
  return rows[0]?.id ?? null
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
    changes: {
      kind: [null, body.kind], totalMinor: [null, String(net + tax)], mappingId: [null, mapping.id], taxRateId: [null, rateId],
      accountId: [null, body.accountId], dealId: [null, body.dealId ?? null], entryOn: [null, body.entryOn], appliesTo: [null, body.appliesTo ?? null],
    },
  })
  return { created: true, document: await readDocument(t, entityId, doc!.id) }
}

export async function approveDocument(t: Queryable, actor: Actor, entityId: string, id: string, version: number, ip?: string) {
  if (!actor.caps.accountingClose) throw forbidden()
  const doc = await readDocument(t, entityId, id, true)
  if (doc.status === 'voided') throw new HttpError(409, 'This document is voided.')
  if (doc.version !== version) throw new HttpError(409, 'Document version changed.')
  if (doc.creator === actor.userId) throw forbidden()
  if (!approvalKinds.has(doc.kind) || doc.approver) throw new HttpError(409, 'Document does not need approval.')
  await t.query('UPDATE accounting_documents SET approver=$2, version=version+1 WHERE id=$1', [id, actor.userId])
  await audit(t, {
    action: 'document.approved', actorId: actor.userId, targetType: 'document', targetId: id, ip,
    changes: { kind: doc.kind, totalMinor: doc.totalMinor, accountId: doc.accountId, status: [doc.status, 'approved'] },
  })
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
  if (doc.status === 'voided') throw new HttpError(409, 'This document is voided.')
  if (doc.journalId) return doc
  if (doc.version !== version) throw new HttpError(409, 'Document version changed.')
  if (approvalKinds.has(doc.kind) && !doc.approver) throw new HttpError(409, 'Independent approval required.')
  const appliesTo = doc.payload.appliesTo
  if (appliesTo) {
    const target = await readDocument(t, entityId, appliesTo, true)
    if (target.status === 'voided') throw new HttpError(409, 'The target document is voided.')
    if (!target.journalId || target.kind !== (doc.kind === 'receipt' ? 'invoice' : 'bill')
      || target.accountId !== doc.accountId || target.entryOn > doc.entryOn) {
      throw new HttpError(409, 'Choose a posted matching document for this account and date.')
    }
    const reversed = await t.query('SELECT id FROM journal_entries WHERE entity_id=$1 AND reverses_id=$2', [entityId, target.journalId])
    if (reversed.rows.length) throw new HttpError(409, 'The target posting has been reversed.')
    const { rows: [used] } = await t.query<{ amount: string }>(
      `SELECT COALESCE(sum(total_minor),0)::text AS amount FROM accounting_documents
        WHERE entity_id=$1 AND journal_id IS NOT NULL AND voided_at IS NULL AND payload->>'appliesTo'=$2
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
    changes: {
      number: [null, counter!.last_number], journalId: [null, journal.id], kind: doc.kind, totalMinor: doc.totalMinor,
      status: [doc.status, 'posted'],
    },
  })
  return readDocument(t, entityId, id)
}

export const voidInput = z.strictObject({
  requestId: documentId, version, voidOn: isoDate, reason: line(500, 'Reason').min(1),
})
export type VoidInput = z.infer<typeof voidInput>

/**
 * Voids a document. It keeps its row and number. A draft or approved document that was never
 * posted just gets the void columns. A posted one is reversed in full by a journal dated voidOn.
 * Lock order: the document, the settlement query (its own statement), the journal. The number
 * counter is never touched, so a number is not reused. A retry of the same void returns the
 * voided document.
 */
export async function voidDocument(t: Queryable, actor: Actor, entityId: string, id: string, input: VoidInput, today: string, ip?: string) {
  if (!actor.caps.journalPost && !actor.caps.accountingClose) throw forbidden()
  const doc = await readDocument(t, entityId, id, true)
  if (doc.status === 'voided') {
    let same = doc.voidedBy === actor.userId && doc.voidReason === input.reason && doc.version === input.version + 1
    if (same && doc.voidJournalId) {
      const { rows } = await t.query(
        'SELECT 1 FROM journal_entries WHERE entity_id=$1 AND id=$2 AND request_id=$3 AND created_by=$4 AND entry_on=$5::date',
        [entityId, doc.voidJournalId, input.requestId, actor.userId, input.voidOn])
      same = rows.length > 0
    }
    if (!same) throw new HttpError(409, 'This document is already voided.')
    return readDocument(t, entityId, id)
  }
  if (doc.version !== input.version) throw new HttpError(409, 'Document version changed.')
  let voidJournalId: string | null = null
  if (doc.journalId) {
    if (!actor.caps.accountingClose) throw forbidden()
    if (input.voidOn > today) {
      throw new HttpError(400, 'Check the highlighted fields.', { fields: { voidOn: `The void date cannot be after today, ${today}.` } })
    }
    if (input.voidOn < doc.entryOn) {
      throw new HttpError(400, 'Check the highlighted fields.', { fields: { voidOn: `The void date cannot be before the document date, ${doc.entryOn}.` } })
    }
    if (doc.kind === 'invoice' || doc.kind === 'bill') {
      const { rows: live } = await t.query(
        `SELECT 1 FROM accounting_documents WHERE entity_id=$1 AND journal_id IS NOT NULL AND voided_at IS NULL
            AND payload->>'appliesTo'=$2 LIMIT 1`, [entityId, id])
      if (live.length) throw new HttpError(409, 'Void the receipt or bill payment first.')
    }
    const memo = `Void ${doc.kind} ${doc.number}: ${input.reason}`.slice(0, 500)
    const { journal } = await reverseJournalForVoid(t, actor, entityId, doc.journalId, { requestId: input.requestId, entryOn: input.voidOn, memo }, ip)
    voidJournalId = journal.id
  }
  await t.query(
    'UPDATE accounting_documents SET voided_at=now(), voided_by=$2, void_journal_id=$3, void_reason=$4, version=version+1 WHERE id=$1',
    [id, actor.userId, voidJournalId, input.reason])
  await audit(t, {
    action: 'document.voided', actorId: actor.userId, targetType: 'document', targetId: id, ip,
    changes: {
      status: [doc.status, 'voided'], number: doc.number, journalId: doc.journalId, voidJournalId, kind: doc.kind,
      totalMinor: doc.totalMinor, voidOn: input.voidOn, reason: input.reason,
    },
  })
  return readDocument(t, entityId, id)
}

export interface DocumentCost {
  entityId: string
  kind: DocumentInput['kind']
  /** Before tax. Tax is never part of a cost. */
  netMinor: string
  status: DocumentStatus
  number: string | null
  entryOn: string
  /** Counts as a cost as of the date: posted, dated on or before it, and not voided on or before it. The aging rule. */
  live: boolean
  isSample: boolean
}

/**
 * For other modules: kind, net, status and the live flag of documents as of a date, in one read-only query.
 * "Live" is the rule of aging (reports.ts liveSql): posted, entry date on or before the date, and not gone,
 * where gone means voided with a void journal dated on or before the date. A document that does not exist is
 * missing from the answer. No row scope: callers pass ids they already hold through their own links.
 */
export async function costByDocument(t: Queryable, ids: string[], through: string): Promise<Map<string, DocumentCost>> {
  if (!ids.length) return new Map()
  const { rows } = await t.query<DocumentCost & { id: string }>(
    `SELECT id, entity_id AS "entityId", kind, net_minor::text AS "netMinor", ${statusSql} AS status, number::text AS number,
            to_char(entry_on, 'YYYY-MM-DD') AS "entryOn",
            (journal_id IS NOT NULL AND entry_on <= $2::date AND NOT (voided_at IS NOT NULL AND coalesce(
               (SELECT v.entry_on FROM journal_entries v WHERE (v.entity_id, v.id) = (accounting_documents.entity_id, accounting_documents.void_journal_id)) <= $2::date, false))) AS live,
            (SELECT e.is_sample FROM legal_entities e WHERE e.id = accounting_documents.entity_id) AS "isSample"
       FROM accounting_documents WHERE id = ANY($1::uuid[])`,
    [[...new Set(ids)], through])
  return new Map(rows.map(({ id, ...r }) => [id, r]))
}
