import { z } from 'zod'
import { Params } from '../access/scope.ts'
import { costByDocument, readDocument, type DocumentCost } from '../accounting/documents.ts'
import { accountNames, getAccount } from '../core/accounts/service.ts'
import { audit, diff } from '../core/audit/audit.ts'
import { conflict, setClause } from '../core/versioned.ts'
import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { amountMinor, isoDate, line, multiline, uuid, version } from '../validation.ts'

/**
 * Projects: a code, a budget and the cost tagged to them. The budget is whole centavos and NULL means no
 * budget set, which is never zero. Only an active project takes a new purchase order link or document tag.
 * Documents are tagged while they are unposted bills or expenses (a database trigger enforces it). Actuals
 * come from accounting's costByDocument and are shown only to people with accountingRead: for anyone else the
 * keys are absent, never zero. Lock order for a tag: the document FOR UPDATE, then the project FOR SHARE.
 */

export const PROJECT_STATUSES = ['active', 'on_hold', 'closed'] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]
/** About this many tagged documents are read for one project's actuals. A tag past it is refused. */
export const MAX_PROJECT_DOCUMENTS = 5000

const uuidLower = uuid.transform((v) => v.toLowerCase())

export const projectFields = {
  code: line(40, 'Code')
    .min(1, 'Enter a project code.')
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'A code uses letters, digits and . _ / - only.'),
  name: line(160, 'Name').min(1, 'Enter the project name.'),
  accountId: uuidLower.nullable(),
  status: z.enum(PROJECT_STATUSES),
  startsOn: isoDate.nullable(),
  endsOn: isoDate.nullable(),
  budgetMinor: amountMinor,
  memo: multiline(2000, 'Memo'),
}
export const projectCreateInput = z.strictObject({
  ...projectFields,
  accountId: projectFields.accountId.default(null),
  status: projectFields.status.default('active'),
  startsOn: projectFields.startsOn.default(null),
  endsOn: projectFields.endsOn.default(null),
  budgetMinor: projectFields.budgetMinor.default(null),
  memo: projectFields.memo.default(null),
})
export type ProjectInput = z.infer<typeof projectCreateInput>
export const projectUpdateInput = z
  .strictObject({
    version,
    code: projectFields.code.optional(),
    name: projectFields.name.optional(),
    accountId: projectFields.accountId.optional(),
    status: projectFields.status.optional(),
    startsOn: projectFields.startsOn.optional(),
    endsOn: projectFields.endsOn.optional(),
    budgetMinor: projectFields.budgetMinor.optional(),
    memo: projectFields.memo.optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
export const tagInput = z.strictObject({ entityId: uuidLower, documentId: uuidLower })

export interface ProjectRecord {
  id: string
  code: string
  name: string
  account: { id: string; name: string | null } | null
  status: ProjectStatus
  startsOn: string | null
  endsOn: string | null
  /** Whole centavos. Null means no budget set, which is not zero. */
  budgetMinor: number | null
  currency: 'PHP'
  memo: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  /** The actor holds projectsWrite. */
  canEdit: boolean
}

interface Row {
  id: string
  code: string
  name: string
  account_id: string | null
  status: ProjectStatus
  starts_on: string | null
  ends_on: string | null
  budget_minor: string | null
  memo: string | null
  is_sample: boolean
  version: number
  archived_at: Date | null
  created_at: Date
  updated_at: Date
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)
const SELECT = `SELECT p.id, p.code, p.name, p.account_id, p.status, to_char(p.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(p.ends_on, 'YYYY-MM-DD') AS ends_on,
                       p.budget_minor::text AS budget_minor, p.memo, p.is_sample, p.version, p.archived_at, p.created_at, p.updated_at
                  FROM projects p`

const toRecord = (actor: Actor, r: Row, names: Map<string, string>): ProjectRecord => ({
  id: r.id,
  code: r.code,
  name: r.name,
  account: r.account_id ? { id: r.account_id, name: names.get(r.account_id) ?? null } : null,
  status: r.status,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  budgetMinor: r.budget_minor === null ? null : Number(r.budget_minor),
  currency: 'PHP',
  memo: r.memo,
  isSample: r.is_sample,
  version: r.version,
  archivedAt: iso(r.archived_at),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
  canEdit: actor.caps.projectsWrite,
})

export interface ProjectFilter {
  status?: ProjectStatus
  pattern: string | null
  archived: boolean
  limit: number
  offset: number
}

/** The WHERE of the list and of its count. Projects are company-wide: the filters are the only row rules. */
function where(p: Params, f: Omit<ProjectFilter, 'limit' | 'offset'>): string {
  return [
    f.archived ? 'p.archived_at IS NOT NULL' : 'p.archived_at IS NULL',
    ...(f.status ? [`p.status = ${p.add(f.status)}`] : []),
    ...(f.pattern ? [`(p.code ILIKE ${p.add(f.pattern)} OR p.name ILIKE ${p.add(f.pattern)})`] : []),
  ].join(' AND ')
}

export async function listProjects(t: Queryable, actor: Actor, f: ProjectFilter) {
  if (!actor.caps.projectsRead) throw forbidden()
  const p = new Params()
  const w = where(p, f)
  const { rows } = await t.query<Row>(`${SELECT} WHERE ${w} ORDER BY lower(p.code), p.id LIMIT ${p.add(f.limit)} OFFSET ${p.add(f.offset)}`, p.values)
  const c = new Params()
  const { rows: count } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM projects p WHERE ${where(c, f)}`, c.values)
  const names = await accountNames(t, actor, rows.flatMap((r) => (r.account_id ? [r.account_id] : [])))
  return { projects: rows.map((r) => toRecord(actor, r, names)), total: count[0]!.n }
}

export async function getProject(t: Queryable, actor: Actor, id: string, opts: { lock?: boolean } = {}): Promise<ProjectRecord> {
  if (!actor.caps.projectsRead) throw forbidden()
  if (opts.lock) {
    const { rows: locked } = await t.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [id])
    if (!locked[0]) throw notFound('project')
  }
  const { rows } = await t.query<Row>(`${SELECT} WHERE p.id = $1`, [id])
  if (!rows[0]) throw notFound('project')
  const names = await accountNames(t, actor, rows[0].account_id ? [rows[0].account_id] : [])
  return toRecord(actor, rows[0], names)
}

const fieldError = (field: string, message: string) => new HttpError(400, 'Check the highlighted fields.', { fields: { [field]: message } })
const CODE_TAKEN = 'That code is already used. Codes are unique ignoring case, and archived projects keep theirs.'
const isUniqueViolation = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === '23505'

async function assertCodeFree(t: Queryable, code: string, exceptId?: string) {
  const { rows } = await t.query('SELECT 1 FROM projects WHERE lower(code) = lower($1) AND ($2::uuid IS NULL OR id <> $2)', [code, exceptId ?? null])
  if (rows.length) throw fieldError('code', CODE_TAKEN)
}

/** The project's account, through the CRM function: it must be visible and open. Returns whether it is a sample. */
async function checkAccount(t: Queryable, actor: Actor, accountId: string): Promise<boolean> {
  let account
  try {
    account = await getAccount(t, actor, accountId)
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) throw fieldError('accountId', 'Pick an account you can see.')
    throw e
  }
  if (account.archivedAt) throw fieldError('accountId', 'This account is archived. Restore it first.')
  return account.isSample
}

function checkDates(startsOn: string | null, endsOn: string | null) {
  if (startsOn && endsOn && endsOn < startsOn) throw fieldError('endsOn', 'The end date cannot be before the start date.')
}

export async function createProject(t: Queryable, actor: Actor, input: ProjectInput, ip?: string): Promise<ProjectRecord> {
  if (!actor.caps.projectsWrite) throw forbidden()
  checkDates(input.startsOn, input.endsOn)
  const isSample = input.accountId ? await checkAccount(t, actor, input.accountId) : false
  await assertCodeFree(t, input.code)
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO projects (code, name, account_id, status, starts_on, ends_on, budget_minor, memo, is_sample, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [input.code, input.name, input.accountId, input.status, input.startsOn, input.endsOn, input.budgetMinor, input.memo, isSample, actor.userId],
    )
    id = rows[0]!.id
  } catch (e) {
    if (isUniqueViolation(e)) throw fieldError('code', CODE_TAKEN)
    throw e
  }
  const changes: Record<string, unknown> = {}
  for (const f of FIELDS) changes[f] = [null, input[f]]
  await audit(t, { action: 'project.created', actorId: actor.userId, targetType: 'project', targetId: id, changes, ip })
  return getProject(t, actor, id)
}

const COLUMNS = {
  code: 'code',
  name: 'name',
  accountId: 'account_id',
  status: 'status',
  startsOn: 'starts_on',
  endsOn: 'ends_on',
  budgetMinor: 'budget_minor',
  memo: 'memo',
}
const FIELDS = Object.keys(COLUMNS) as (keyof ProjectInput)[]

/** The record in the shape of the input, so diff and the date checks compare like with like. */
const asInput = (r: ProjectRecord): ProjectInput => ({
  code: r.code, name: r.name, accountId: r.account?.id ?? null, status: r.status, startsOn: r.startsOn, endsOn: r.endsOn, budgetMinor: r.budgetMinor, memo: r.memo,
})

/**
 * Edits a project with a version check, on a row locked FOR UPDATE, so a close racing a tag has one order.
 * Closing is audited under its own action. A closed project can be reopened by a status change.
 */
export async function updateProject(t: Queryable, actor: Actor, id: string, v: number, patch: Partial<ProjectInput>, ip?: string) {
  if (!actor.caps.projectsWrite) throw forbidden()
  const before = await getProject(t, actor, id, { lock: true })
  if (before.version !== v) throw conflict(before, 'project')
  if (before.archivedAt) throw new HttpError(400, 'This project is archived. Restore it first.')
  const prior = asInput(before)
  checkDates(patch.startsOn !== undefined ? patch.startsOn : prior.startsOn, patch.endsOn !== undefined ? patch.endsOn : prior.endsOn)
  if (patch.accountId && patch.accountId !== prior.accountId) await checkAccount(t, actor, patch.accountId)
  if (patch.code !== undefined && patch.code.toLowerCase() !== prior.code.toLowerCase()) await assertCodeFree(t, patch.code, id)
  const changes = diff(prior, patch, FIELDS)
  const { sql, params } = setClause(patch, COLUMNS)
  let rows: unknown[]
  try {
    rows = (await t.query(`UPDATE projects SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, v, ...params])).rows
  } catch (e) {
    if (isUniqueViolation(e)) throw fieldError('code', CODE_TAKEN)
    throw e
  }
  if (!rows[0]) throw conflict(await getProject(t, actor, id), 'project')
  const closing = changes.status && patch.status === 'closed'
  const reopening = changes.status && before.status === 'closed'
  await audit(t, {
    action: closing ? 'project.closed' : reopening ? 'project.reopened' : 'project.updated',
    actorId: actor.userId,
    targetType: 'project',
    targetId: id,
    changes: { code: before.code, ...changes },
    ip,
  })
  return getProject(t, actor, id)
}

/** Archive hides a project from lists and stops new links and tags. Restore brings it back. Both are versioned. */
export async function setProjectArchived(t: Queryable, actor: Actor, id: string, v: number, archived: boolean, ip?: string) {
  if (!actor.caps.projectsWrite) throw forbidden()
  const before = await getProject(t, actor, id, { lock: true })
  if (Boolean(before.archivedAt) === archived) {
    if (before.version !== v) throw conflict(before, 'project')
    return before
  }
  const { rows } = await t.query(
    `UPDATE projects SET archived_at = ${archived ? 'now()' : 'NULL'}, archived_by = ${archived ? '$3' : 'NULL'}, version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 RETURNING id`,
    archived ? [id, v, actor.userId] : [id, v],
  )
  if (!rows[0]) throw conflict(await getProject(t, actor, id), 'project')
  await audit(t, { action: archived ? 'project.archived' : 'project.restored', actorId: actor.userId, targetType: 'project', targetId: id, changes: { code: before.code }, ip })
  return getProject(t, actor, id)
}

/**
 * A purchase order may link only to an active, unarchived project. Read FOR SHARE, after the caller's own
 * row lock, so a close waits for the link in flight or the link sees the close. Needs projectsRead.
 */
export async function requireLinkableProject(t: Queryable, actor: Actor, projectId: string): Promise<void> {
  if (!actor.caps.projectsRead) throw forbidden()
  const { rows } = await t.query<{ status: ProjectStatus; archived_at: Date | null }>('SELECT status, archived_at FROM projects WHERE id = $1 FOR SHARE', [projectId])
  if (!rows[0]) throw fieldError('projectId', 'Pick a project from the list.')
  if (rows[0].archived_at) throw fieldError('projectId', 'This project is archived.')
  if (rows[0].status !== 'active') throw fieldError('projectId', `Only an active project can take a new link. This one is ${rows[0].status === 'closed' ? 'closed' : 'on hold'}.`)
}

export interface DocumentTag {
  documentId: string
  project: { id: string; code: string; name: string; status: ProjectStatus }
  taggedAt: string
}

/** The project a document is tagged to, or null. Needs projectsRead. */
export async function getDocumentTag(t: Queryable, actor: Actor, documentId: string): Promise<DocumentTag | null> {
  if (!actor.caps.projectsRead) throw forbidden()
  const { rows } = await t.query<{ document_id: string; tagged_at: Date; id: string; code: string; name: string; status: ProjectStatus }>(
    `SELECT d.document_id, d.tagged_at, p.id, p.code, p.name, p.status
       FROM project_documents d JOIN projects p ON p.id = d.project_id WHERE d.document_id = $1`,
    [documentId],
  )
  const r = rows[0]
  return r ? { documentId: r.document_id, project: { id: r.id, code: r.code, name: r.name, status: r.status }, taggedAt: iso(r.tagged_at)! } : null
}

export interface TagInput {
  documentId: string
  entityId: string
  projectId: string
}

const UNPOSTED_ONLY = 'Only a bill or expense that is not posted or voided can be tagged to a project.'

/**
 * The shared tag write. The document must already be locked FOR UPDATE by the caller (readDocument with the
 * lock, or a document this transaction just created). Takes the project FOR UPDATE, so counting the tags and
 * inserting one cannot interleave with another tag of the same project, then checks the project is active (a
 * manual tag only), is idempotent for the same pair, refuses another project with 409, and inserts. The database
 * trigger checks the same document and project rules again, for any direct write. Deadlocks: a tag holds the
 * document, then the project. A close holds only the project. A PO link holds the PO, then the project FOR SHARE.
 * Nothing takes a document or PO lock while holding a project lock, so there is no cycle.
 */
async function writeTag(
  t: Queryable,
  actor: Actor,
  input: TagInput,
  doc: { kind: string; status: string; journalId: string | null; netMinor: string },
  source: 'manual' | 'po_receipt',
  ip?: string,
) {
  if (doc.kind !== 'bill' && doc.kind !== 'expense') throw new HttpError(409, UNPOSTED_ONLY)
  if (doc.status === 'voided' || doc.journalId) throw new HttpError(409, UNPOSTED_ONLY)
  const { rows: proj } = await t.query<{ code: string; status: ProjectStatus; archived_at: Date | null }>('SELECT code, status, archived_at FROM projects WHERE id = $1 FOR UPDATE', [input.projectId])
  if (!proj[0]) throw notFound('project')
  const { rows: prior } = await t.query<{ project_id: string }>('SELECT project_id FROM project_documents WHERE document_id = $1', [input.documentId])
  if (prior[0]) {
    if (prior[0].project_id === input.projectId) return { created: false }
    throw new HttpError(409, 'This document is already tagged to another project. A tag is never changed.')
  }
  // A bill made from a PO receipt is tagged whatever the project's status: the approved PO already committed the cost.
  if (source === 'manual' && (proj[0].archived_at || proj[0].status !== 'active')) throw new HttpError(409, 'Only an active project can take a new tag.')
  const { rows: n } = await t.query<{ n: number }>('SELECT count(*)::int AS n FROM project_documents WHERE project_id = $1', [input.projectId])
  if (n[0]!.n >= MAX_PROJECT_DOCUMENTS) throw new HttpError(409, `A project holds at most ${MAX_PROJECT_DOCUMENTS} tagged documents.`)
  try {
    await t.query('INSERT INTO project_documents (document_id, project_id, entity_id, tagged_by, source) VALUES ($1, $2, $3, $4, $5)', [input.documentId, input.projectId, input.entityId, actor.userId, source])
  } catch (e) {
    if (isUniqueViolation(e)) throw new HttpError(409, 'This document is already tagged to a project.')
    throw e
  }
  await audit(t, {
    action: 'project.document_tagged',
    actorId: actor.userId,
    targetType: 'project',
    targetId: input.projectId,
    ip,
    changes: { code: proj[0].code, documentId: [null, input.documentId], entityId: input.entityId, kind: doc.kind, netMinor: doc.netMinor, source },
  })
  return { created: true }
}

/** Role check before a body is read: 403 without journalPost and projectsRead, 404 for a missing project. */
export async function checkTaggable(t: Queryable, actor: Actor, projectId: string): Promise<void> {
  if (!actor.caps.journalPost || !actor.caps.projectsRead) throw forbidden()
  await getProject(t, actor, projectId)
}

/**
 * Tags an unposted bill or expense to an active project. Needs journalPost and projectsRead (finance staff).
 * Lock order: the document FOR UPDATE (accounting's readDocument), then the project FOR UPDATE. A post, a void
 * or a project close racing this one waits, so a tag never lands on a posted or voided document or a closed
 * project. The same pair twice is fine (created false). Another project is 409. A tag is never changed.
 */
export async function tagDocument(t: Queryable, actor: Actor, input: TagInput, ip?: string) {
  if (!actor.caps.journalPost || !actor.caps.projectsRead) throw forbidden()
  await getProject(t, actor, input.projectId)
  const doc = await readDocument(t, input.entityId, input.documentId, true)
  const out = await writeTag(t, actor, input, doc, 'manual', ip)
  return { created: out.created, tag: (await getDocumentTag(t, actor, input.documentId))! }
}

/**
 * Tags a bill this transaction just created, for billReceipt. The document is new, so this transaction holds its
 * row. The tag has source po_receipt and is written whatever the project's status (closed, on hold or archived):
 * an approved PO already committed the cost, so a receipt must never be stranded by a project status.
 */
export async function tagNewBill(t: Queryable, actor: Actor, input: TagInput, ip?: string) {
  const doc = await readDocument(t, input.entityId, input.documentId, true)
  await writeTag(t, actor, input, doc, 'po_receipt', ip)
}

export interface TaggedDocument {
  documentId: string
  entityId: string
  kind: 'bill' | 'expense'
  status: DocumentCost['status']
  number: string | null
  entryOn: string
  netMinor: string
  /** Counted in the actual as of today. */
  live: boolean
  taggedAt: string
}

export interface ProjectActuals {
  asOf: string
  budgetMinor: number | null
  /** Live posted bills and expenses, net of tax. Never includes pending documents. */
  actualMinor: string
  /** Budget minus actual. Absent when no budget is set. */
  varianceMinor?: string
  /** Tagged and not yet posted (draft, awaiting approval or approved), net of tax. Never inside the actual. */
  pending: { count: number; netMinor: string }
  /** Posted but dated after today, so not a cost yet. */
  scheduled: { count: number; netMinor: string }
  counts: { actual: number; pending: number; scheduled: number; voided: number; total: number }
  /** Any tagged document, or the project itself, belongs to a sample entity. */
  isSample: boolean
  documents: TaggedDocument[]
  totalDocuments: number
  /** More than MAX_PROJECT_DOCUMENTS tags exist, so every figure above covers only the first ones. Shown loudly. */
  truncated: boolean
}

export interface ProjectSummary {
  project: ProjectRecord
  /** Present only for people with accountingRead. For anyone else the key does not exist. */
  actuals?: ProjectActuals
}

/**
 * The project, and its actuals when the actor holds accountingRead. Without it the answer has no actuals key at
 * all, so absence never reads as zero. The cost query reads at most MAX_PROJECT_DOCUMENTS tags. The page of
 * documents is newest tag first.
 */
export async function projectSummary(t: Queryable, actor: Actor, id: string, today: string, page: { limit: number; offset: number }): Promise<ProjectSummary> {
  const project = await getProject(t, actor, id)
  if (!actor.caps.accountingRead) return { project }
  const { rows: allTags } = await t.query<{ document_id: string; entity_id: string; tagged_at: Date }>(
    'SELECT document_id, entity_id, tagged_at FROM project_documents WHERE project_id = $1 ORDER BY tagged_at DESC, document_id LIMIT $2',
    [id, MAX_PROJECT_DOCUMENTS + 1],
  )
  // The cap is kept by the tag path, so this only happens after a direct write. Say so instead of dropping tags quietly.
  const truncated = allTags.length > MAX_PROJECT_DOCUMENTS
  const tags = allTags.slice(0, MAX_PROJECT_DOCUMENTS)
  const costs = await costByDocument(t, tags.map((r) => r.document_id), today)
  let actual = 0n
  let pending = 0n
  let scheduled = 0n
  const counts = { actual: 0, pending: 0, scheduled: 0, voided: 0, total: tags.length }
  let sample = project.isSample
  const documents: TaggedDocument[] = []
  for (const tag of tags) {
    const c = costs.get(tag.document_id)
    if (!c) continue
    if (c.isSample) sample = true
    const net = BigInt(c.netMinor)
    if (c.live) {
      actual += net
      counts.actual += 1
    } else if (c.status === 'voided') {
      counts.voided += 1
    } else if (c.status === 'posted') {
      scheduled += net
      counts.scheduled += 1
    } else {
      pending += net
      counts.pending += 1
    }
    documents.push({
      documentId: tag.document_id,
      entityId: tag.entity_id,
      kind: c.kind as 'bill' | 'expense',
      status: c.status,
      number: c.number,
      entryOn: c.entryOn,
      netMinor: c.netMinor,
      live: c.live,
      taggedAt: iso(tag.tagged_at)!,
    })
  }
  const actuals: ProjectActuals = {
    asOf: today,
    budgetMinor: project.budgetMinor,
    actualMinor: actual.toString(),
    ...(project.budgetMinor === null ? {} : { varianceMinor: (BigInt(project.budgetMinor) - actual).toString() }),
    pending: { count: counts.pending, netMinor: pending.toString() },
    scheduled: { count: counts.scheduled, netMinor: scheduled.toString() },
    counts,
    isSample: sample,
    documents: documents.slice(page.offset, page.offset + page.limit),
    totalDocuments: documents.length,
    truncated,
  }
  return { project, actuals }
}
