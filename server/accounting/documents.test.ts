import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { it, expect } from 'vitest'
import { startHarness, person, client } from '../test/harness.ts'
import { loadSession, errorHandler } from '../http.ts'
import { documentsRouter } from './documents-routes.ts'

it('approves bills independently, posts once, and rejects excessive settlement atomically',async () => {
  const h = await startHarness()
  const app = express()
  app.use(express.json(),loadSession(h.db,h.config),documentsRouter(h.db),errorHandler(console.error))
  const server = app.listen(0)
  try {
    const staff = await person(h,['finance_staff','finance_approver'])
    const other = await person(h,['finance_approver'])
    const endpoint = {...h,base:'http://127.0.0.1:'+(server.address() as AddressInfo).port}
    const maker = client(endpoint), checker = client(endpoint)
    maker.cookie = staff.as.cookie
    checker.cookie = other.as.cookie
    const entity = randomUUID(), account = randomUUID(), debit = randomUUID(), credit = randomUUID()
    await h.db.query("INSERT INTO legal_entities(id,name) VALUES ($1,'Sample')",[entity])
    await h.db.query("INSERT INTO accounts(id,name,owner_id) VALUES ($1,'Synthetic supplier',$2)",[account,staff.userId])
    await h.db.query("INSERT INTO accounting_periods(entity_id,starts_on,ends_on) VALUES ($1,'2026-01-01','2026-01-31')",[entity])
    await h.db.query("INSERT INTO accounting_accounts(id,entity_id,code,name) VALUES ($1,$3,'A','A'),($2,$3,'B','B')",[debit,credit,entity])
    const path = '/entities/'+entity+'/documents'
    const body = {requestId:randomUUID(),kind:'bill',accountId:account,entryOn:'2026-01-10',memo:'Synthetic',
      items:[{description:'Fixture',netMinor:'100'}],lines:[{accountId:debit,debitMinor:'100',creditMinor:'0'},
        {accountId:credit,debitMinor:'0',creditMinor:'100'}]}
    const created = await maker.post(path,body)
    expect(created.status).toBe(201)
    const id = created.json.document.id
    expect((await maker.post(path,body)).json.document.id).toBe(id)
    expect((await maker.post(path+'/'+id+'/approve',{version:1})).status).toBe(403)
    expect((await maker.post(path+'/'+id+'/post',{version:1})).status).toBe(409)
    expect((await checker.post(path+'/'+id+'/approve',{version:1})).status).toBe(200)
    const post = () => maker.post(path+'/'+id+'/post',{version:2})
    const posted = await post()
    expect(posted.json.document.number).toBe('1')
    expect((await post()).json.document).toEqual(posted.json.document)
    for (const expected of [200,409]) {
      const payment = await maker.post(path,{...body,requestId:randomUUID(),kind:'payment',appliesTo:id})
      const url = path+'/'+payment.json.document.id
      expect((await checker.post(url+'/approve',{version:1})).status).toBe(200)
      expect((await maker.post(url+'/post',{version:2})).status).toBe(expected)
    }
    expect((await h.db.query('SELECT id FROM journal_entries')).rows).toHaveLength(2)
  } finally {
    await new Promise<void>(resolve => server.close(()=>resolve()))
    await h.close()
  }
})
