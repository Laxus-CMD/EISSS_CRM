/**
 * Roles and what they allow, as pure data and pure functions. The server enforces these on every
 * request (server/access/). The app reads the same answers from /api/auth/me only to hide what
 * someone cannot use. Hiding is never the security.
 */

export const ROLES = [
  'employee',
  'sales_rep',
  'sales_manager',
  'director',
  'finance_staff',
  'finance_approver',
  'operations',
  'hr',
  'leadership',
  'admin',
] as const
export type Role = (typeof ROLES)[number]

export const ROLE_INFO: Record<Role, { label: string; summary: string }> = {
  employee: { label: 'Employee', summary: 'Own profile. Own leave comes in Phase 5.' },
  sales_rep: { label: 'Sales rep', summary: 'Leads, accounts and deals they own, with contacts and activities. Sees invoice status for their own accounts and reads items.' },
  sales_manager: { label: 'Sales manager', summary: 'Everything owned by them or their reporting tree. Imports CSV for the team and manages deal stages.' },
  director: { label: 'Director', summary: 'Sees every account and reassigns owners company-wide.' },
  finance_staff: { label: 'Finance staff', summary: 'Reads every account. Creates money records from Phase 3.' },
  finance_approver: { label: 'Finance approver', summary: 'Reads every account. Approves, closes and adds periods. Edits the chart of accounts and tax rates.' },
  operations: { label: 'Operations', summary: 'Reads every account. Manages items and supplier accounts. Orders and stock come later in Phase 4.' },
  hr: { label: 'HR', summary: 'Employee records and departments.' },
  leadership: { label: 'Leadership', summary: 'Reads company-wide records. Never edits.' },
  admin: { label: 'Admin', summary: 'Users, roles, the audit log, deal stages and CSV imports. Reads no business data unless another role gives it.' },
}

export const isRole = (v: unknown): v is Role => (ROLES as readonly unknown[]).includes(v)

/** How far a right reaches. Ordered from least to most. */
export const SCOPES = ['none', 'own', 'team', 'all'] as const
export type Scope = (typeof SCOPES)[number]
const widest = (a: Scope, b: Scope): Scope => (SCOPES.indexOf(a) >= SCOPES.indexOf(b) ? a : b)

export type EmployeeScope = 'self' | 'tree' | 'all'

export interface Capabilities {
  /** Accounts, their contacts, Customer 360, and their search hits and counts. */
  accountsRead: Scope
  /** Create, edit, archive and restore accounts and their contacts. */
  accountsWrite: Scope
  /** Give an account to another owner. "team" means only to people in your team. */
  accountsReassign: Scope
  employeesRead: EmployeeScope
  /** Create and edit employee records and departments. */
  employeesWrite: boolean
  /** Set an employee's manager and which login belongs to them. */
  employeesLink: boolean
  usersAdmin: boolean
  auditRead: boolean
  /** Rename, reorder, add and archive deal stages. */
  stagesManage: boolean
  /** CSV import of accounts and contacts, and whose rows it may create. Never wider than this. */
  importScope: Scope
  accountingRead: boolean
  journalPost: boolean
  /** Reverse journals, close periods and add the next period. */
  accountingClose: boolean
  /** Edit the chart of accounts and tax rates. Reading them follows accountingRead. */
  accountingConfig: boolean
  /**
   * See invoices, receipts and balances of accounts, on Customer 360 and in Overview collections.
   * It has no scope of its own: the rows follow accountsRead (own, team or all).
   */
  receivablesRead: boolean
  /** Phase 4. Read items (and stock on hand later). */
  itemsRead: boolean
  /** Create, edit, archive and restore items. */
  itemsWrite: boolean
  /** Reserved for slice 4.4: stock movements. */
  stockWrite: boolean
  /** Create and edit supplier-only accounts, and their contacts. Never customers. */
  suppliersWrite: boolean
  /** Reserved for slices 4.2 to 4.5. No route uses these yet. */
  salesRead: boolean
  salesWrite: boolean
  purchasingRead: boolean
  purchasingWrite: boolean
  purchasingApprove: boolean
  projectsRead: boolean
  projectsWrite: boolean
  /**
   * Company-wide sales reporting by territory: targets, booked sales and reporting snapshots. It has
   * no scope of its own and works only together with accountsRead "all", so a total can never
   * cover rows the person may not read. Someone with a narrower account scope sees only their own
   * scope, labelled as such.
   */
  territoryRead: boolean
  /** Set sales targets and import reporting snapshots. Never reads them: that is territoryRead. */
  targetsWrite: boolean
}

/** The Phase 4 flags. Each is a plain boolean that adds up by "any role gives it". */
const OPERATIONS_FLAGS = [
  'itemsRead', 'itemsWrite', 'stockWrite', 'suppliersWrite', 'salesRead', 'salesWrite',
  'purchasingRead', 'purchasingWrite', 'purchasingApprove', 'projectsRead', 'projectsWrite',
] as const satisfies readonly (keyof Capabilities)[]

/** The territory reporting flags. Plain booleans that add up by "any role gives it". */
const REPORTING_FLAGS = ['territoryRead', 'targetsWrite'] as const satisfies readonly (keyof Capabilities)[]

/** The Territory Intelligence page: territory reporting, over every account. */
export const canSeeTerritory = (c: Capabilities) => c.territoryRead && c.accountsRead === 'all'

/** Any operations read right. Shows the Operations page in the menu. */
export const canSeeOperations = (c: Capabilities) => c.itemsRead || c.salesRead || c.purchasingRead || c.projectsRead || c.suppliersWrite

const NONE: Capabilities = {
  accountsRead: 'none',
  accountsWrite: 'none',
  accountsReassign: 'none',
  employeesRead: 'self',
  employeesWrite: false,
  employeesLink: false,
  usersAdmin: false,
  auditRead: false,
  stagesManage: false,
  importScope: 'none',
  accountingRead: false,
  journalPost: false,
  accountingClose: false,
  accountingConfig: false,
  receivablesRead: false,
  itemsRead: false,
  itemsWrite: false,
  stockWrite: false,
  suppliersWrite: false,
  salesRead: false,
  salesWrite: false,
  purchasingRead: false,
  purchasingWrite: false,
  purchasingApprove: false,
  projectsRead: false,
  projectsWrite: false,
  territoryRead: false,
  targetsWrite: false,
}

/** What each role adds on its own. */
const GRANTS: Record<Role, Partial<Capabilities>> = {
  employee: {},
  sales_rep: { accountsRead: 'own', accountsWrite: 'own', receivablesRead: true, itemsRead: true, salesRead: true, salesWrite: true },
  sales_manager: { accountsRead: 'team', accountsWrite: 'team', accountsReassign: 'team', stagesManage: true, importScope: 'team', receivablesRead: true, itemsRead: true, salesRead: true, salesWrite: true },
  director: { accountsRead: 'all', accountsReassign: 'all', stagesManage: true, receivablesRead: true, itemsRead: true, salesRead: true, purchasingRead: true, purchasingApprove: true, projectsRead: true, territoryRead: true },
  finance_staff: { accountsRead: 'all', accountingRead: true, journalPost: true, receivablesRead: true, itemsRead: true, salesRead: true, purchasingRead: true, projectsRead: true },
  finance_approver: { accountsRead: 'all', accountingRead: true, accountingClose: true, accountingConfig: true, receivablesRead: true, itemsRead: true, salesRead: true, purchasingRead: true, purchasingApprove: true, projectsRead: true, territoryRead: true },
  operations: { accountsRead: 'all', itemsRead: true, itemsWrite: true, stockWrite: true, suppliersWrite: true, salesRead: true, purchasingRead: true, purchasingWrite: true, projectsRead: true, projectsWrite: true },
  hr: { employeesRead: 'all', employeesWrite: true },
  leadership: { accountsRead: 'all', employeesRead: 'all', accountingRead: true, receivablesRead: true, itemsRead: true, salesRead: true, purchasingRead: true, projectsRead: true, territoryRead: true },
  admin: { usersAdmin: true, auditRead: true, employeesRead: 'all', employeesLink: true, stagesManage: true, importScope: 'all', targetsWrite: true },
}

const EMPLOYEE_ORDER: EmployeeScope[] = ['self', 'tree', 'all']

/**
 * Several roles add up: each right is the widest any role gives. Anyone with direct reports also
 * sees their reporting tree.
 */
export function capabilities(roles: readonly Role[], hasReports: boolean): Capabilities {
  const caps = { ...NONE }
  for (const role of roles) {
    const g = GRANTS[role]
    if (g.accountsRead) caps.accountsRead = widest(caps.accountsRead, g.accountsRead)
    if (g.accountsWrite) caps.accountsWrite = widest(caps.accountsWrite, g.accountsWrite)
    if (g.accountsReassign) caps.accountsReassign = widest(caps.accountsReassign, g.accountsReassign)
    if (g.employeesRead && EMPLOYEE_ORDER.indexOf(g.employeesRead) > EMPLOYEE_ORDER.indexOf(caps.employeesRead)) {
      caps.employeesRead = g.employeesRead
    }
    caps.employeesWrite ||= Boolean(g.employeesWrite)
    caps.employeesLink ||= Boolean(g.employeesLink)
    caps.usersAdmin ||= Boolean(g.usersAdmin)
    caps.auditRead ||= Boolean(g.auditRead)
    caps.stagesManage ||= Boolean(g.stagesManage)
    if (g.importScope) caps.importScope = widest(caps.importScope, g.importScope)
    caps.accountingRead ||= Boolean(g.accountingRead)
    caps.journalPost ||= Boolean(g.journalPost)
    caps.accountingClose ||= Boolean(g.accountingClose)
    caps.accountingConfig ||= Boolean(g.accountingConfig)
    caps.receivablesRead ||= Boolean(g.receivablesRead)
    for (const k of OPERATIONS_FLAGS) caps[k] ||= Boolean(g[k])
    for (const k of REPORTING_FLAGS) caps[k] ||= Boolean(g[k])
  }
  if (hasReports && caps.employeesRead === 'self') caps.employeesRead = 'tree'
  return caps
}
