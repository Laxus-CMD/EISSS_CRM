import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import type { Db, Queryable } from '../db.ts'
import { actorOf, forbidden, HttpError, notFound, parse } from '../http.ts'
import { version } from '../validation.ts'
import { audit } from '../core/audit/audit.ts'
import { postJournal } from './ledger.ts'
import { documentId, documentInput, documentTotal } from './documents.ts'

const collection = '/entities/:entityId/documents'
const columns = `id, entity_id AS "entityId", creator, approver, journal_id AS "journalId",
 number::text, total_minor::text AS "totalMinor", currency, version, payload, true AS "isSample"`
interface Document {
  id: string; creator: string; approver: string | null; journalId: string | null
  totalMinor: string; version: number; payload: z.infer<typeof documentInput>
}
async function read(t: Queryable, entity: string, id: string, lock = false) {
  const { rows: [doc] } = await t.query<Document>(
    `SELECT ${columns} FROM accounting_documents WHERE entity_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [entity,id])
  if (!doc) throw notFound('document')
  return doc
}
export function documentsRouter(db: Db): Router {
  const router = Router()
  router.use(collection,(req,_res,next) => {
    if (!actorOf(req).caps.accountingRead) throw forbidden()
    next()
  })
  router.get(collection,async (req,res) => {
    const entity = parse(documentId,req.params.entityId)
    const { rows } = await db.query(`SELECT ${columns} FROM accounting_documents WHERE entity_id=$1 ORDER BY entry_on DESC,id`,[entity])
    res.json({ documents: rows })
  })
  router.get(collection+'/:id',async (req,res) => {
    res.json({ document: await read(db,parse(documentId,req.params.entityId),parse(documentId,req.params.id)) })
  })
  router.post(collection,async (req,res) => {
    const actor = actorOf(req)
    if (!actor.caps.journalPost) throw forbidden()
    const entity = parse(documentId,req.params.entityId)
    const body = parse(documentInput,req.body)
    const total = documentTotal(body)
    const result = await db.tx(async t => {
      const { rows } = await t.query('SELECT id FROM legal_entities WHERE id=$1 AND is_sample',[entity])
      if (!rows.length) throw notFound('synthetic entity')
      const key = [entity,actor.userId,body.requestId]
      await t.query('SELECT pg_advisory_xact_lock(hashtext($1))',[key.join(':')])
      const { rows: [prior] } = await t.query<{id:string; same:boolean}>(
        'SELECT id,payload=$4::jsonb AS same FROM accounting_documents WHERE entity_id=$1 AND creator=$2 AND request_id=$3',[...key,JSON.stringify(body)])
      if (prior) {
        if (!prior.same) throw new HttpError(409,'Request ID already used for another document.')
        return { status:200, document:await read(t,entity,prior.id) }
      }
      for (const item of body.items) {
        if (!item.tax) continue
        const rate = await t.query(
          `SELECT id FROM (SELECT * FROM accounting_tax_rates
             WHERE entity_id=$1 AND code=$2 AND starts_on <= $3 ORDER BY starts_on DESC LIMIT 1 FOR SHARE) effective
           WHERE starts_on=$4 AND basis_points=$5::numeric*100`,
          [entity,item.tax.label,body.entryOn,item.tax.effectiveOn,item.tax.ratePercent])
        if (!rate.rows.length) throw new HttpError(409,'Tax snapshot must match the effective configured rate.')
      }
      const party = await t.query('SELECT id FROM accounts WHERE id=$1 FOR KEY SHARE',[body.accountId])
      if (!party.rows.length) throw notFound('account')
      if (body.dealId) {
        const deal = await t.query('SELECT id FROM deals WHERE id=$1 AND account_id=$2 FOR SHARE',[body.dealId,body.accountId])
        if (!deal.rows.length) throw notFound('account deal')
      }
      const { rows:[doc] } = await t.query<Document>(
        `INSERT INTO accounting_documents(entity_id,creator,request_id,kind,account_id,deal_id,entry_on,due_on,total_minor,payload)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${columns}`,
        [...key,body.kind,body.accountId,body.dealId ?? null,body.entryOn,body.dueOn ?? null,total,JSON.stringify(body)])
      await audit(t,{action:'document.created',actorId:actor.userId,targetType:'document',targetId:doc!.id})
      return {status:201,document:doc}
    })
    res.status(result.status).json({document:result.document})
  })
  for (const action of ['approve','post'] as const) {
    router.post(collection+'/:id/'+action,async (req,res) => {
      const actor = actorOf(req)
      if (!(action === 'approve' ? actor.caps.accountingClose : actor.caps.journalPost)) throw forbidden()
      const entity = parse(documentId,req.params.entityId)
      const id = parse(documentId,req.params.id)
      const input = parse(z.strictObject({version}),req.body)
      const document = await db.tx(async t => {
        const doc = await read(t,entity,id,true)
        const body = doc.payload
        const needsApproval = ['bill','receipt','payment'].includes(body.kind)
        if (action === 'post' && doc.journalId) return doc
        if (doc.version !== input.version) throw new HttpError(409,'Document version changed.')
        if (action === 'approve') {
          if (doc.creator === actor.userId) throw forbidden()
          if (!needsApproval || doc.approver) throw new HttpError(409,'Document does not need approval.')
          await t.query('UPDATE accounting_documents SET approver=$2,version=version+1 WHERE id=$1',[id,actor.userId])
        } else {
          if (needsApproval && !doc.approver) throw new HttpError(409,'Independent approval required.')
          if (body.appliesTo) {
            const target = await read(t,entity,body.appliesTo,true)
            if (!target.journalId || target.payload.kind !== (body.kind === 'receipt' ? 'invoice':'bill')
              || target.payload.accountId !== body.accountId || target.payload.entryOn > body.entryOn)
              throw new HttpError(409,'Choose a posted matching document for this account and date.')
            const reversed = await t.query('SELECT id FROM journal_entries WHERE entity_id=$1 AND reverses_id=$2',[entity,target.journalId])
            if (reversed.rows.length) throw new HttpError(409,'The target posting has been reversed.')
            const {rows:[used]} = await t.query<{amount:string}>(
              `SELECT COALESCE(sum(total_minor),0)::text AS amount FROM accounting_documents
               WHERE entity_id=$1 AND journal_id IS NOT NULL AND payload->>'appliesTo'=$2 AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reverses_id=accounting_documents.journal_id)`,[entity,target.id])
            if (BigInt(used!.amount)+BigInt(doc.totalMinor)>BigInt(target.totalMinor)) throw new HttpError(409,'Allocation exceeds balance.')
          }
          const {journal} = await postJournal(t,actor,entity,{...body,requestId:randomUUID()},req.ip)
          const {rows:[counter]} = await t.query<{last_number:string}>(
            `INSERT INTO accounting_document_counters VALUES ($1,$2,1) ON CONFLICT(entity_id,kind)
             DO UPDATE SET last_number=accounting_document_counters.last_number+1 RETURNING last_number`,[entity,body.kind])
          await t.query('UPDATE accounting_documents SET journal_id=$2, number=$3, version=version+1 WHERE id=$1',[id,journal.id,counter!.last_number])
        }
        await audit(t,{action:action==='approve'?'document.approved':'document.posted',actorId:actor.userId,targetType:'document',targetId:id})
        return read(t,entity,id)
      })
      res.json({document})
    })
  }
  return router
}



