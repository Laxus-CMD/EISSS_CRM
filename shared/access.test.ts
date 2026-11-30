import { describe, expect, it } from 'vitest'
import { canSeeOperations, canSeeTerritory, capabilities, ROLES } from './access.ts'

describe('capabilities', () => {
  it('gives nothing beyond your own profile with no role', () => {
    expect(capabilities([], false)).toMatchObject({ accountsRead: 'none', accountsWrite: 'none', employeesRead: 'self', usersAdmin: false })
  })

  it('keeps admins away from business data', () => {
    const c = capabilities(['admin'], false)
    expect(c.accountsRead).toBe('none')
    expect(c.accountsWrite).toBe('none')
    expect(c.employeesWrite).toBe(false)
    expect(c.usersAdmin).toBe(true)
  })

  it('takes the widest right when roles combine', () => {
    const c = capabilities(['sales_rep', 'leadership'], false)
    expect(c.accountsRead).toBe('all')
    // Leadership reads company-wide but its write right stays the rep's own.
    expect(c.accountsWrite).toBe('own')
  })

  it('lets the director reassign everywhere but not edit', () => {
    const c = capabilities(['director'], false)
    expect([c.accountsRead, c.accountsReassign, c.accountsWrite]).toEqual(['all', 'all', 'none'])
  })

  it('never lets leadership change anything', () => {
    const c = capabilities(['leadership'], true)
    expect([c.accountsWrite, c.accountsReassign, c.employeesWrite, c.employeesLink]).toEqual(['none', 'none', false, false])
  })

  it('shows managers their reporting tree', () => {
    expect(capabilities(['employee'], true).employeesRead).toBe('tree')
    expect(capabilities(['hr'], true).employeesRead).toBe('all')
  })

  it('grants receivablesRead to sales, finance, director and leadership only', () => {
    const allowed = ['sales_rep', 'sales_manager', 'director', 'finance_staff', 'finance_approver', 'leadership']
    for (const r of ROLES) expect([r, capabilities([r], false).receivablesRead]).toEqual([r, allowed.includes(r)])
    expect(capabilities([], false).receivablesRead).toBe(false)
    // Roles add up, and the right has no scope of its own.
    expect(capabilities(['operations', 'sales_rep'], false)).toMatchObject({ receivablesRead: true, accountsRead: 'all' })
    expect(capabilities(['sales_rep'], false)).toMatchObject({ receivablesRead: true, accountsRead: 'own' })
  })

  it('knows every role', () => {
    for (const r of ROLES) expect(() => capabilities([r], false)).not.toThrow()
  })
})

describe('Phase 4 operations capabilities', () => {
  const FLAGS = [
    'itemsRead', 'itemsWrite', 'stockWrite', 'suppliersWrite', 'salesRead', 'salesWrite',
    'purchasingRead', 'purchasingWrite', 'purchasingApprove', 'projectsRead', 'projectsWrite',
  ] as const
  const MATRIX: Record<(typeof FLAGS)[number], string[]> = {
    itemsRead: ['sales_rep', 'sales_manager', 'director', 'operations', 'finance_staff', 'finance_approver', 'leadership'],
    itemsWrite: ['operations'],
    stockWrite: ['operations'],
    suppliersWrite: ['operations'],
    salesRead: ['sales_rep', 'sales_manager', 'director', 'operations', 'finance_staff', 'finance_approver', 'leadership'],
    salesWrite: ['sales_rep', 'sales_manager'],
    purchasingRead: ['operations', 'finance_staff', 'finance_approver', 'leadership', 'director'],
    purchasingWrite: ['operations'],
    purchasingApprove: ['finance_approver', 'director'],
    projectsRead: ['operations', 'finance_staff', 'finance_approver', 'director', 'leadership'],
    projectsWrite: ['operations'],
  }

  it('gives every flag to exactly the roles in the design table', () => {
    for (const flag of FLAGS) {
      for (const r of ROLES) expect([flag, r, capabilities([r], false)[flag]]).toEqual([flag, r, MATRIX[flag].includes(r)])
    }
  })

  it('gives nothing to no role, and flags add up across roles', () => {
    for (const flag of FLAGS) expect(capabilities([], false)[flag]).toBe(false)
    expect(capabilities(['sales_rep', 'operations'], false)).toMatchObject({ salesWrite: true, itemsWrite: true, accountsWrite: 'own' })
    expect(capabilities(['finance_staff', 'director'], false)).toMatchObject({ purchasingApprove: true, journalPost: true })
  })

  it('shows the Operations page to every role with an operations read right', () => {
    const seen = ROLES.filter((r) => canSeeOperations(capabilities([r], false)))
    expect(seen).toEqual(['sales_rep', 'sales_manager', 'director', 'finance_staff', 'finance_approver', 'operations', 'leadership'])
    expect(canSeeOperations(capabilities([], false))).toBe(false)
  })

  it('never lets operations edit sales accounts', () => {
    expect(capabilities(['operations'], false)).toMatchObject({ accountsRead: 'all', accountsWrite: 'none', accountsReassign: 'none', suppliersWrite: true })
  })
})

describe('territory reporting capabilities', () => {
  it('gives territoryRead to the roles trusted with company-wide sales, and targetsWrite only to admin', () => {
    const read = ROLES.filter((r) => capabilities([r], false).territoryRead)
    expect(read).toEqual(['director', 'finance_approver', 'leadership'])
    const write = ROLES.filter((r) => capabilities([r], false).targetsWrite)
    expect(write).toEqual(['admin'])
  })

  it('gives nothing to nobody, and the flags add up across roles', () => {
    expect(capabilities([], false)).toMatchObject({ territoryRead: false, targetsWrite: false })
    expect(capabilities(['sales_rep', 'leadership'], false)).toMatchObject({ territoryRead: true, accountsRead: 'all' })
  })

  it('shows the territory page only where the figures can cover every account', () => {
    // territoryRead without company-wide account reading is not enough: a total must not cross a scope.
    expect(canSeeTerritory({ ...capabilities(['leadership'], false), accountsRead: 'own' })).toBe(false)
    expect(canSeeTerritory(capabilities(['leadership'], false))).toBe(true)
    expect(canSeeTerritory(capabilities(['director'], false))).toBe(true)
    // Operations and finance staff read every account but are not given territory reporting.
    expect(canSeeTerritory(capabilities(['operations'], false))).toBe(false)
    expect(canSeeTerritory(capabilities(['finance_staff'], false))).toBe(false)
    // Admin may set targets but reads no business data, so the page is not offered.
    expect(canSeeTerritory(capabilities(['admin'], false))).toBe(false)
  })
})
