import type { Scope } from '../../shared/access.ts'
import type { Actor } from '../sessions.ts'

/**
 * Row rules as SQL. Lists, detail lookups, search and Overview counts all build their WHERE
 * clause from these, so no screen can count or show something another screen would hide.
 */

/** Collects query parameters and hands back their placeholders. */
export class Params {
  readonly values: unknown[]
  constructor(start: unknown[] = []) {
    this.values = [...start]
  }
  add(v: unknown): string {
    this.values.push(v)
    return `$${this.values.length}`
  }
}

/** The users in the actor's team: themselves, plus every login linked to someone below them. */
export function teamUsers(actor: Actor, p: Params): string {
  if (!actor.employeeId) return `SELECT ${p.add(actor.userId)}::uuid`
  return `SELECT ${p.add(actor.userId)}::uuid
          UNION SELECT e.user_id FROM employees e
           WHERE e.user_id IS NOT NULL AND e.id IN (SELECT id FROM employee_subtree(${p.add(actor.employeeId)}))`
}

/** Accounts whose owner falls in `scope` for this actor. `ownerCol` is the owner column to test. */
export function ownerIn(scope: Scope, actor: Actor, p: Params, ownerCol: string): string {
  switch (scope) {
    case 'all':
      return 'true'
    case 'none':
      return 'false'
    case 'own':
      return `${ownerCol} = ${p.add(actor.userId)}`
    case 'team':
      return `${ownerCol} IN (${teamUsers(actor, p)})`
  }
}

/** Accounts the actor may see. Contacts use the same rule through their account. */
export const accountsVisible = (actor: Actor, p: Params, a = 'a') => ownerIn(actor.caps.accountsRead, actor, p, `${a}.owner_id`)
/** Accounts the actor may edit, archive and restore, with their contacts. */
export const accountsEditable = (actor: Actor, p: Params, a = 'a') => ownerIn(actor.caps.accountsWrite, actor, p, `${a}.owner_id`)

/** Supplier-only accounts: the supplier flag set and the customer flag not set. */
export const supplierOnly = (a = 'a') => `(${a}.is_supplier AND NOT ${a}.is_customer)`

/**
 * Accounts the actor may manage in the accounts module (edit, archive, restore, and their
 * contacts): what they may edit as sales, plus supplier-only accounts for `suppliersWrite`. This is
 * the one edit rule for accounts and contacts. Deals, activities and leads keep
 * `accountsEditable`, so operations never gains a way to work deals on a supplier.
 */
export const accountsManageable = (actor: Actor, p: Params, a = 'a') =>
  actor.caps.suppliersWrite ? `(${accountsEditable(actor, p, a)} OR ${supplierOnly(a)})` : accountsEditable(actor, p, a)

/** Employee records the actor may see. */
export function employeesVisible(actor: Actor, p: Params, e = 'e'): string {
  switch (actor.caps.employeesRead) {
    case 'all':
      return 'true'
    case 'tree':
      if (!actor.employeeId) return `${e}.user_id = ${p.add(actor.userId)}`
      return `(${e}.id = ${p.add(actor.employeeId)} OR ${e}.id IN (SELECT id FROM employee_subtree(${p.add(actor.employeeId)})))`
    case 'self':
      return `${e}.user_id = ${p.add(actor.userId)}`
  }
}

/** Leads carry their own owner and use the same scope words as accounts. */
export const leadsVisible = (actor: Actor, p: Params, l = 'l') => ownerIn(actor.caps.accountsRead, actor, p, `${l}.owner_id`)
export const leadsEditable = (actor: Actor, p: Params, l = 'l') => ownerIn(actor.caps.accountsWrite, actor, p, `${l}.owner_id`)
