import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, notFound, parse } from '../http.ts'
import { isoDate, line, uuid, version } from '../validation.ts'
import { audit } from '../core/audit/audit.ts'
import { conflict } from '../core/versioned.ts'
import { agingReport, ledgerReport, type AgingSource } from './reports.ts'

const account = z.strictObject({ code: line(40,'Code').min(1), name: line(160,'Name').min(1), classification: z.enum(['asset','liability','equity','income','expense']) })
const tax = z.strictObject({ code: line(40,'Code').min(1), startsOn: isoDate, basisPoints: z.number().int().min(0).max(10000) })
const kinds = z.enum(['general-ledger','trial-balance','balance-sheet','profit-and-loss','receivables-aging','payables-aging'])

export function reportRoutes(db: Db, agingSource?: AgingSource): Router {
  const router = Router()
  const base = '/entities/:entityId'
  router.param('entityId', async (req, _res, next, value: string) => {
    if (!actorOf(req).caps.accountingRead) throw forbidden()
    if (!(await db.query('SELECT id FROM legal_entities WHERE id=$1',[parse(uuid,value)])).rows.length) throw notFound('entity')
    next()
  })
  router.get(base + '/reports/:kind', async (req,res) => {
    const kind = parse(kinds,req.params.kind)
    const entity = parse(uuid, req.params.entityId)
    const { through, from } = parse(z.strictObject({ through: isoDate, from: isoDate.optional() }),req.query)
    if (from && (from > through || !['general-ledger','profit-and-loss'].includes(kind))) throw new HttpError(400,'Invalid start date for this report.')
    if (kind === 'receivables-aging' || kind === 'payables-aging') {
      if (!agingSource) throw new HttpError(503,'Document balances are unavailable.')
      res.json(agingReport(await agingSource(entity,kind,through),through))
    } else res.json(await ledgerReport(db,entity,kind,through,from))
  })
  for (const isChart of [true,false]) {
    const path = base + (isChart ? '/chart' : '/tax-rates')
    const table = isChart ? 'accounting_accounts' : 'accounting_tax_rates'
    const columns = isChart ? ['code','name','classification'] : ['code','starts_on','basis_points']
    const projection = isChart ? 'id,code,name,classification,version' : 'id,code,starts_on::text AS "startsOn",basis_points AS "basisPoints",version'
    router.get(path, async (req,res) => {
      parse(z.strictObject({}),req.query)
      res.json({ rows: (await db.query(`SELECT ${projection} FROM ${table} WHERE entity_id=$1 ORDER BY code,id`,[req.params.entityId])).rows })
    })
    for (const editing of [false,true]) {
      router[editing ? 'put' : 'post'](path + (editing ? '/:id' : ''),async (req,res) => {
        const actor = actorOf(req)
        if (!actor.caps.journalPost) throw forbidden()
        const input = isChart ? parse(editing ? account.extend({version}) : account,req.body) : parse(editing ? tax.extend({version}) : tax,req.body)
        const values = 'classification' in input ? [input.code,input.name,input.classification] : [input.code,input.startsOn,input.basisPoints]
        const entity = req.params.entityId
        try {
          const result = await db.tx(async t => {
            const id = editing ? parse(uuid,req.params.id) : undefined
            const sql = editing
              ? `UPDATE ${table} SET ${columns.map((c,i)=>c+'=$'+(i+2)).join(',')},version=version+1 WHERE entity_id=$1 AND id=$5 AND version=$6`
              : `INSERT INTO ${table}(entity_id,${columns.join(',')}) VALUES ($1,$2,$3,$4)`
            const params = editing ? [entity,...values,id,req.body.version] : [entity,...values]
            const row = (await t.query<{id:string}>(sql+' RETURNING '+projection,params)).rows[0]
            if (!row) {
              const current = (await t.query(`SELECT ${projection} FROM ${table} WHERE entity_id=$1 AND id=$2`,[entity,id])).rows[0]
              if (!current) throw notFound()
              throw conflict(current)
            }
            await audit(t,{actorId:actor.userId,action:editing?'accounting.configuration_updated':'accounting.configuration_created',targetType:table,targetId:row.id,ip:req.ip})
            return row
          })
          res.status(editing?200:201).json(result)
        } catch (err) {
          if ((err as {code?:string}).code === '23505') throw new HttpError(409,'That code already exists for this configuration.')
          throw err
        }
      })
    }
  }
  return router
}
