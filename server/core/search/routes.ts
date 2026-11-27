import { Router } from 'express'
import { z } from 'zod'
import { Params } from '../../access/scope.ts'
import type { Db } from '../../db.ts'
import { actorOf, parse } from '../../http.ts'
import { likePattern } from '../../validation.ts'
import { accountWhere } from '../accounts/service.ts'
import { contactWhere } from '../contacts/service.ts'
import { employeeWhere } from '../employees/service.ts'

export type SearchKind = 'account' | 'contact' | 'employee' | 'user'

export interface SearchHit {
  kind: SearchKind
  id: string
  title: string
  subtitle: string
  /** For contacts: the account to open. */
  accountId?: string
  isSample?: boolean
}

const query = z.object({ q: z.string().trim().min(2, 'Type at least 2 characters.').max(100) })
const PER_KIND = 6

/**
 * Search across everything the person may see, with the same WHERE clauses as the lists. A kind
 * the person has no right to is not searched at all.
 */
export function searchRoutes(db: Db): Router {
  const router = Router()
  router.get('/', async (req, res) => {
    const actor = actorOf(req)
    const { q } = parse(query, req.query)
    const pattern = likePattern(q)
    const hits: SearchHit[] = []

    if (actor.caps.accountsRead !== 'none') {
      const p = new Params()
      const where = accountWhere(actor, p, { pattern, archived: false })
      const { rows } = await db.query<{ id: string; name: string; owner: string; is_customer: boolean; is_supplier: boolean; is_sample: boolean }>(
        `SELECT a.id, a.name, o.name AS owner, a.is_customer, a.is_supplier, a.is_sample
           FROM accounts a JOIN users o ON o.id = a.owner_id
          WHERE ${where} ORDER BY lower(a.name) LIMIT ${PER_KIND}`,
        p.values,
      )
      for (const r of rows) {
        const kind = r.is_customer && r.is_supplier ? 'Customer and supplier' : r.is_customer ? 'Customer' : 'Supplier'
        hits.push({ kind: 'account', id: r.id, title: r.name, subtitle: `${kind} · ${r.owner}`, isSample: r.is_sample })
      }

      const c = new Params()
      const cw = contactWhere(actor, c, { pattern, archived: false })
      const { rows: contacts } = await db.query<{ id: string; full_name: string; job_title: string | null; account_id: string; account_name: string; is_sample: boolean }>(
        `SELECT c.id, c.full_name, c.job_title, c.account_id, a.name AS account_name, c.is_sample
           FROM contacts c JOIN accounts a ON a.id = c.account_id
          WHERE ${cw} ORDER BY lower(c.full_name) LIMIT ${PER_KIND}`,
        c.values,
      )
      for (const r of contacts) {
        hits.push({ kind: 'contact', id: r.id, title: r.full_name, subtitle: [r.job_title, r.account_name].filter(Boolean).join(' · '), accountId: r.account_id, isSample: r.is_sample })
      }
    }

    const e = new Params()
    const ew = employeeWhere(actor, e, { pattern })
    const { rows: people } = await db.query<{ id: string; full_name: string; job_title: string | null; status: string; is_sample: boolean }>(
      `SELECT e.id, e.full_name, e.job_title, e.status, e.is_sample FROM employees e WHERE ${ew} ORDER BY e.status, lower(e.full_name) LIMIT ${PER_KIND}`,
      e.values,
    )
    for (const r of people) {
      hits.push({ kind: 'employee', id: r.id, title: r.full_name, subtitle: [r.job_title, r.status === 'inactive' ? 'Inactive' : null].filter(Boolean).join(' · ') || 'Employee', isSample: r.is_sample })
    }

    if (actor.caps.usersAdmin) {
      const { rows: users } = await db.query<{ id: string; name: string; email: string; is_active: boolean }>(
        `SELECT id, name, email, is_active FROM users WHERE name ILIKE $1 OR email ILIKE $1 ORDER BY lower(name) LIMIT ${PER_KIND}`,
        [pattern],
      )
      for (const r of users) hits.push({ kind: 'user', id: r.id, title: r.name, subtitle: `${r.email}${r.is_active ? '' : ' · Access off'}` })
    }

    res.json({ q, hits })
  })
  return router
}
