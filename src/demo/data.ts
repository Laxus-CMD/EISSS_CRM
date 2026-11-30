/**
 * Synthetic data for the read-only demo. Every name, number and address here is invented.
 * Dates are built from today, so due work and aging always look current. Only the demo build
 * loads this file (see src/main.tsx).
 */
import { todayIn } from '@shared/dates'
import type { Account, Contact } from '@/features/accounts/api'
import type { AuditEvent, UserRecord } from '@/features/admin/api'
import type { Activity, ActivityKind, Deal, Lead, Stage } from '@/features/crm/api'
import type { Department, Employee } from '@/features/employees/api'
import type { Item, PoLine, PoStatus, Project, PurchaseOrder, Quote, QuoteLine, QuoteStatus, Receipt, SalesOrder, StockMovement } from '@/features/operations/api'
import type { Role } from '@shared/access'
import type { ChartAccount, Classification, Mapping, TaxRate } from '@/features/accounting/Config'
import type { DocumentDetail } from '@/features/accounting/documentsApi'
import type { DocumentKind } from '@/features/accounting/kinds'

/** Must match scripts/demo.ts. The normal build must never contain it. */
export const DEMO_DATA_MARKER = 'laxus-demo-data-v1'
export const TIME_ZONE = 'Asia/Manila'

export const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

const KIND = { user: 1, employee: 2, dept: 3, account: 4, contact: 5, lead: 6, stage: 7, deal: 8, activity: 9, item: 10, quote: 11, entity: 12, ledger: 13, doc: 14, journal: 15, period: 16, rate: 17, mapping: 18, audit: 19, order: 20, po: 21, stock: 22, poline: 23, receipt: 24, project: 25 }
/** A UUID-shaped id, because the router only reads ids of that shape. */
const uid = (kind: keyof typeof KIND, n: number) => `${KIND[kind].toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

export interface Journal { id: string; entityId: string; memo: string; entryOn: string; lines: { accountId: string; debitMinor: string; creditMinor: string }[] }
export interface Entity { id: string; name: string; currency: string; isSample: boolean }
export interface Period { id: string; startsOn: string; endsOn: string; closedAt: string | null; version: number }
export type DemoDoc = DocumentDetail & { entityId: string }
export interface Demo {
  today: string
  me: { userId: string; employeeId: string }
  employees: Employee[]
  departments: Department[]
  users: UserRecord[]
  accounts: Account[]
  contacts: Contact[]
  stages: Stage[]
  deals: Deal[]
  leads: Lead[]
  activities: Activity[]
  entities: Entity[]
  charts: Record<string, ChartAccount[]>
  periods: Record<string, Period[]>
  taxRates: Record<string, TaxRate[]>
  mappings: Record<string, Mapping[]>
  journals: Journal[]
  documents: DemoDoc[]
  items: Item[]
  stockMovements: StockMovement[]
  quotes: Quote[]
  orders: SalesOrder[]
  purchaseOrders: PurchaseOrder[]
  receipts: Receipt[]
  projects: Project[]
  /** Which project each tagged bill or expense belongs to. */
  projectTags: { documentId: string; projectId: string; entityId: string; taggedAt: string }[]
  audit: AuditEvent[]
}

const PEOPLE: { name: string; title: string; dept: number; manager: number | null; roles: Role[] | null; active?: boolean }[] = [
  { name: 'Dana Reyes', title: 'Sales Manager', dept: 1, manager: 5, roles: ['sales_manager'] },
  { name: 'Marco Tan', title: 'Sales Representative', dept: 1, manager: 1, roles: ['sales_rep'] },
  { name: 'Lia Santos', title: 'Sales Representative', dept: 1, manager: 1, roles: ['sales_rep'] },
  { name: 'Ben Cruz', title: 'Finance Lead', dept: 2, manager: 5, roles: ['finance_approver'] },
  { name: 'Paolo Diaz', title: 'Managing Director', dept: 3, manager: null, roles: ['director'] },
  { name: 'Ivy Lim', title: 'Operations Coordinator', dept: 4, manager: 5, roles: ['operations'] },
  { name: 'Joel Ramos', title: 'HR Officer', dept: 5, manager: 5, roles: ['hr'] },
  { name: 'Nina Aquino', title: 'Warehouse Clerk', dept: 4, manager: 6, roles: null },
  { name: 'Rey Vergara', title: 'Former Sales Representative', dept: 1, manager: 1, roles: null, active: false },
]
const DEPARTMENTS = ['Sales', 'Finance', 'Executive', 'Operations', 'People']
const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')

const ACCOUNTS: { name: string; customer: boolean; supplier: boolean; owner: number; archived?: boolean }[] = [
  { name: 'Harbor Light Foods', customer: true, supplier: false, owner: 1 },
  { name: 'Mabini Textile Works', customer: true, supplier: false, owner: 2 },
  { name: 'Cebu Bay Hardware', customer: true, supplier: false, owner: 3 },
  { name: 'Luzon Pharma Supply', customer: true, supplier: false, owner: 1 },
  { name: 'Sampaguita Hotels', customer: true, supplier: false, owner: 2 },
  { name: 'Bulacan Poultry Coop', customer: true, supplier: false, owner: 3 },
  { name: 'Pasig River Logistics', customer: true, supplier: true, owner: 1 },
  { name: 'Davao Cacao Traders', customer: true, supplier: false, owner: 5 },
  { name: 'Visayas Packaging Co', customer: false, supplier: true, owner: 6 },
  { name: 'Northgate Office Supply', customer: false, supplier: true, owner: 6 },
  { name: 'Quezon Metal Fabricators', customer: false, supplier: true, owner: 6 },
  { name: 'Iloilo Print House', customer: false, supplier: true, owner: 6 },
  { name: 'Old Mill Bakery', customer: true, supplier: false, owner: 2, archived: true },
]
const CONTACTS: [account: number, name: string, title: string][] = [
  [1, 'Elena Fabros', 'Purchasing Head'], [1, 'Rico Dumlao', 'Plant Manager'], [2, 'Grace Ong', 'Owner'], [3, 'Jun Estrada', 'Store Manager'],
  [4, 'Dr. Alma Reyes', 'Procurement'], [5, 'Kyle Bautista', 'General Manager'], [5, 'Ruth Ocampo', 'Housekeeping Head'], [6, 'Nestor Pama', 'Cooperative Chair'],
  [7, 'Leah Mercado', 'Fleet Director'], [8, 'Franco Villar', 'Export Manager'], [9, 'Tina Garcia', 'Sales Lead'], [10, 'Mario Sy', 'Account Manager'],
  [11, 'Glenn Pineda', 'Shop Supervisor'], [12, 'Clara Yap', 'Owner'], [13, 'Aida Soriano', 'Owner'],
]
const STAGES: [name: string, kind: Stage['kind']][] = [['Qualified', 'open'], ['Proposal', 'open'], ['Negotiation', 'open'], ['Won', 'won'], ['Lost', 'lost']]
const DEALS: { name: string; account: number; stage: number; pesos: number | null; close: number; lost?: string }[] = [
  { name: 'Cold chain upgrade', account: 1, stage: 2, pesos: 850000, close: 30 },
  { name: 'Quarterly uniform order', account: 2, stage: 3, pesos: 420000, close: 12 },
  { name: 'Store fixtures', account: 3, stage: 1, pesos: 275000, close: 45 },
  { name: 'Pharmacy packaging', account: 4, stage: 2, pesos: 640000, close: 25 },
  { name: 'Banquet linens', account: 5, stage: 3, pesos: 380000, close: 9 },
  { name: 'Feed storage bins', account: 6, stage: 1, pesos: null, close: 60 },
  { name: 'Fleet decals', account: 7, stage: 4, pesos: 150000, close: -15 },
  { name: 'Cacao shipping crates', account: 8, stage: 2, pesos: 1200000, close: 40 },
  { name: 'Signage refresh', account: 3, stage: 4, pesos: 90000, close: -40 },
  { name: 'Bulk towels', account: 5, stage: 5, pesos: 210000, close: -20, lost: 'Went with a local mill' },
  { name: 'Warehouse racks', account: 7, stage: 1, pesos: 530000, close: 55 },
  { name: 'Cable ties contract', account: 2, stage: 4, pesos: 64000, close: -70 },
]
const LEADS: { name: string; company: string; title: string; status: Lead['status']; owner: number; source: string; reason?: string }[] = [
  { name: 'Carla Mendoza', company: 'Tarlac Rice Mills', title: 'Operations Head', status: 'new', owner: 2, source: 'Trade fair' },
  { name: 'Victor Uy', company: 'Subic Marine Services', title: 'Buyer', status: 'working', owner: 3, source: 'Referral' },
  { name: 'Hannah Go', company: 'Baguio Berry Farms', title: 'Owner', status: 'new', owner: 1, source: 'Website' },
  { name: 'Ramon Tiu', company: 'Cagayan Cold Storage', title: 'Manager', status: 'working', owner: 1, source: 'Cold call' },
  { name: 'Tessa Lopez', company: 'Bohol Resort Group', title: 'Procurement', status: 'disqualified', owner: 2, source: 'Website', reason: 'Budget not approved' },
  { name: 'Gil Navarro', company: 'Pasig River Logistics', title: 'Fleet Lead', status: 'converted', owner: 1, source: 'Referral' },
  { name: 'Mia Salazar', company: 'Albay Coconut Oil', title: 'Plant Manager', status: 'new', owner: 3, source: 'Trade fair' },
  { name: 'Oscar Dela Cruz', company: 'Laguna Steel Works', title: 'Engineer', status: 'working', owner: 2, source: 'Referral' },
]
type ActOn = { lead?: number; account?: number; deal?: number }
const ACTIVITIES: { kind: ActivityKind; subject: string; due: number | null; done?: boolean; who: number; on: ActOn; notes?: string }[] = [
  { kind: 'call', subject: 'Call about the cold chain quote', due: -3, who: 1, on: { account: 1, deal: 1 } },
  { kind: 'email', subject: 'Send revised uniform prices', due: -1, who: 2, on: { account: 2, deal: 2 } },
  { kind: 'meeting', subject: 'Site visit at the Cebu store', due: 0, who: 3, on: { account: 3, deal: 3 } },
  { kind: 'task', subject: 'Prepare the pharmacy packaging proposal', due: 2, who: 1, on: { account: 4, deal: 4 } },
  { kind: 'call', subject: 'Follow up the banquet linen terms', due: 4, who: 2, on: { account: 5, deal: 5 } },
  { kind: 'email', subject: 'Intro email to Tarlac Rice Mills', due: 1, who: 2, on: { lead: 1 } },
  { kind: 'call', subject: 'Qualify the Subic Marine request', due: -2, who: 3, on: { lead: 2 } },
  { kind: 'meeting', subject: 'Demo for Baguio Berry Farms', due: 8, who: 1, on: { lead: 3 } },
  { kind: 'task', subject: 'Send price list to Cagayan Cold Storage', due: 5, who: 1, on: { lead: 4 } },
  { kind: 'note', subject: 'Contract signed for fleet decals', due: null, done: true, who: 1, on: { account: 7, deal: 7 } },
  { kind: 'call', subject: 'Thank you call after delivery', due: -10, done: true, who: 3, on: { account: 3, deal: 9 } },
  { kind: 'meeting', subject: 'Quarterly review with Harbor Light Foods', due: 14, who: 1, on: { account: 1 } },
  { kind: 'task', subject: 'Check cacao crate specifications', due: 6, who: 5, on: { account: 8, deal: 8 } },
  { kind: 'email', subject: 'Ask about racking dimensions', due: 10, who: 1, on: { account: 7, deal: 11 } },
]

const ITEMS: { sku: string; name: string; kind: Item['kind']; uom: string; track: boolean; price: number | null; reorder: string | null; archived?: boolean }[] = [
  { sku: 'SKU-1001', name: 'Cold storage bin 60L', kind: 'goods', uom: 'pcs', track: true, price: 185000, reorder: '20000' },
  { sku: 'SKU-1002', name: 'Steel rack, 5 tier', kind: 'goods', uom: 'pcs', track: true, price: 950000, reorder: '5000' },
  { sku: 'SKU-1003', name: 'Pallet wrap roll', kind: 'goods', uom: 'roll', track: true, price: 42000, reorder: '100000' },
  { sku: 'SKU-1004', name: 'Barcode label pack', kind: 'goods', uom: 'pack', track: true, price: 12500, reorder: null },
  { sku: 'SKU-1005', name: 'Uniform shirt', kind: 'goods', uom: 'pcs', track: false, price: 65000, reorder: null },
  { sku: 'SRV-2001', name: 'Installation labor', kind: 'service', uom: 'hr', track: false, price: 150000, reorder: null },
  { sku: 'SRV-2002', name: 'Delivery', kind: 'service', uom: 'trip', track: false, price: 350000, reorder: null },
  { sku: 'SRV-2003', name: 'Maintenance plan', kind: 'service', uom: 'month', track: false, price: 500000, reorder: null },
  { sku: 'SKU-1006', name: 'Linen towel set', kind: 'goods', uom: 'set', track: false, price: 38000, reorder: null },
  { sku: 'SKU-0999', name: 'Retired carton box', kind: 'goods', uom: 'box', track: true, price: 9000, reorder: null, archived: true },
]
/** Stock movements per tracked item: item number, kind, signed thousandths, days ago, reason. Item 4 ends at zero, item 10 is archived and empty. */
const STOCK: [item: number, kind: StockMovement['kind'], milli: number, ago: number, reason: string | null][] = [
  [1, 'adjustment', 30000, 90, 'Opening count'], [1, 'receipt', 20000, 60, null], [1, 'issue', -15000, 20, 'Job 12 install'],
  [2, 'adjustment', 8000, 90, 'Opening count'], [2, 'issue', -5000, 30, 'Showroom floor'],
  [3, 'adjustment', 100000, 80, 'Opening count'], [3, 'issue', -60000, 25, 'Packing line'],
  [4, 'adjustment', 12000, 70, 'Opening count'], [4, 'issue', -12000, 10, 'Moved to branch'],
  [10, 'adjustment', 500, 200, 'Opening count'], [10, 'adjustment', -500, 150, 'Written off'],
]
const QUOTES: { number: string | null; status: QuoteStatus; account: number; deal: number | null; valid: number; memo: string; lines: [item: number, qtyUnits: number][] }[] = [
  { number: null, status: 'draft', account: 3, deal: 3, valid: 30, memo: 'Draft for the new store', lines: [[2, 2], [6, 8]] },
  { number: '2', status: 'sent', account: 1, deal: 1, valid: 14, memo: 'Cold chain bins and delivery', lines: [[1, 10], [7, 1]] },
  { number: '3', status: 'sent', account: 5, deal: 5, valid: -5, memo: 'Banquet linens', lines: [[9, 40]] },
  { number: '1', status: 'accepted', account: 2, deal: 2, valid: -20, memo: 'Uniform order', lines: [[5, 120], [7, 2]] },
  { number: '4', status: 'rejected', account: 4, deal: 4, valid: -30, memo: 'Packaging supplies', lines: [[3, 60], [4, 25]] },
  { number: '5', status: 'cancelled', account: 6, deal: null, valid: -45, memo: 'Withdrawn at the customer request', lines: [[2, 1]] },
]

const CHART: [code: string, name: string, cls: Classification][] = [
  ['1000', 'Cash and bank', 'asset'], ['1100', 'Accounts receivable', 'asset'], ['1200', 'Input VAT', 'asset'], ['2000', 'Accounts payable', 'liability'],
  ['2100', 'Output VAT', 'liability'], ['3000', 'Share capital', 'equity'], ['4000', 'Sales', 'income'], ['5000', 'Cost of goods sold', 'expense'], ['6000', 'Operating expenses', 'expense'],
]

interface DocSpec {
  kind: DocumentKind
  status: DemoDoc['status']
  account: number
  ago: number
  terms?: number
  pesos: number
  /** Number of the invoice or bill a receipt or payment settles. */
  applies?: string
  number?: string | null
  memo: string
  voided?: boolean
}
const E1_DOCS: DocSpec[] = [
  { kind: 'invoice', status: 'posted', account: 1, ago: 150, pesos: 100000, number: 'INV-0001', memo: 'Cold chain bins' },
  { kind: 'receipt', status: 'posted', account: 1, ago: 110, pesos: 112000, applies: 'INV-0001', number: 'REC-0001', memo: 'Payment received' },
  { kind: 'invoice', status: 'posted', account: 2, ago: 95, pesos: 80000, number: 'INV-0002', memo: 'Uniform order, first batch' },
  { kind: 'receipt', status: 'posted', account: 2, ago: 70, pesos: 40000, applies: 'INV-0002', number: 'REC-0002', memo: 'Partial payment' },
  { kind: 'invoice', status: 'posted', account: 3, ago: 70, pesos: 45000, number: 'INV-0003', memo: 'Store fixtures' },
  { kind: 'invoice', status: 'posted', account: 1, ago: 50, pesos: 120000, number: 'INV-0004', memo: 'Freezer shelving' },
  { kind: 'invoice', status: 'posted', account: 4, ago: 40, pesos: 60000, number: 'INV-0005', memo: 'Pharmacy packaging' },
  { kind: 'receipt', status: 'posted', account: 4, ago: 15, pesos: 30000, applies: 'INV-0005', number: 'REC-0003', memo: 'Partial payment' },
  { kind: 'invoice', status: 'posted', account: 5, ago: 20, pesos: 200000, number: 'INV-0006', memo: 'Banquet linens' },
  { kind: 'invoice', status: 'posted', account: 6, ago: 33, pesos: 35000, number: 'INV-0007', memo: 'Feed bins' },
  { kind: 'invoice', status: 'posted', account: 7, ago: 6, terms: 7, pesos: 90000, number: 'INV-0008', memo: 'Fleet decals' },
  { kind: 'invoice', status: 'posted', account: 2, ago: 30, pesos: 150000, number: 'INV-0009', memo: 'Uniform order, second batch' },
  { kind: 'invoice', status: 'posted', account: 8, ago: 100, pesos: 300000, number: 'INV-0010', memo: 'Cacao export crates' },
  { kind: 'invoice', status: 'posted', account: 3, ago: 140, pesos: 25000, number: 'INV-0011', memo: 'Signage' },
  { kind: 'invoice', status: 'voided', account: 4, ago: 25, pesos: 18000, number: 'INV-0012', memo: 'Billed in error', voided: true },
  { kind: 'invoice', status: 'draft', account: 5, ago: 1, pesos: 50000, number: null, memo: 'Draft: banquet follow-on' },
  { kind: 'invoice', status: 'awaiting_approval', account: 6, ago: 2, pesos: 70000, number: null, memo: 'Awaiting approval: feed bins phase 2' },
  { kind: 'bill', status: 'posted', account: 9, ago: 60, pesos: 60000, number: 'BILL-0001', memo: 'Packaging stock' },
  { kind: 'payment', status: 'posted', account: 9, ago: 35, pesos: 67200, applies: 'BILL-0001', number: 'PAY-0001', memo: 'Bill payment' },
  { kind: 'bill', status: 'posted', account: 10, ago: 35, pesos: 25000, number: 'BILL-0002', memo: 'Office supplies' },
  { kind: 'bill', status: 'posted', account: 11, ago: 14, pesos: 80000, number: 'BILL-0003', memo: 'Rack fabrication' },
  { kind: 'bill', status: 'posted', account: 12, ago: 75, pesos: 15000, number: 'BILL-0004', memo: 'Brochure printing' },
  { kind: 'payment', status: 'posted', account: 12, ago: 40, pesos: 8000, applies: 'BILL-0004', number: 'PAY-0002', memo: 'Partial bill payment' },
  { kind: 'expense', status: 'posted', account: 10, ago: 10, pesos: 4500, number: 'EXP-0001', memo: 'Courier fees' },
  { kind: 'bill', status: 'approved', account: 9, ago: 3, pesos: 22000, number: null, memo: 'Approved: packaging restock' },
]
const E2_DOCS: DocSpec[] = [
  { kind: 'invoice', status: 'posted', account: 7, ago: 45, pesos: 40000, number: 'INV-0001', memo: 'Consulting retainer' },
  { kind: 'invoice', status: 'posted', account: 5, ago: 12, pesos: 75000, number: 'INV-0002', memo: 'Training sessions' },
  { kind: 'bill', status: 'posted', account: 11, ago: 20, pesos: 30000, number: 'BILL-0001', memo: 'Equipment repair' },
]

/** Builds the whole demo world for a day. */
export function buildDemo(now: Date = new Date()): Demo {
  const today = todayIn(TIME_ZONE, now)
  const ago = (n: number) => addDays(today, -n)
  const at = (n: number) => `${ago(n)}T09:00:00.000Z`

  const departments: Department[] = DEPARTMENTS.map((name, i) => ({ id: uid('dept', i + 1), name, activeEmployees: 0, isSample: true, version: 1, archivedAt: null }))
  const employees: Employee[] = PEOPLE.map((p, i) => ({
    id: uid('employee', i + 1), fullName: p.name, workEmail: `${slug(p.name)}@demo.example`, jobTitle: p.title,
    department: { id: uid('dept', p.dept), name: DEPARTMENTS[p.dept - 1]! },
    manager: p.manager ? { id: uid('employee', p.manager), fullName: PEOPLE[p.manager - 1]!.name } : null,
    status: p.active === false ? 'inactive' : 'active',
    user: p.roles ? { id: uid('user', i + 1), email: `${slug(p.name)}@demo.example`, isActive: true } : null,
    directReports: PEOPLE.filter((q) => q.manager === i + 1 && q.active !== false).length,
    isSample: true, version: 1, createdAt: at(300), updatedAt: at(30),
  }))
  for (const d of departments) d.activeEmployees = employees.filter((e) => e.department?.id === d.id && e.status === 'active').length
  const users: UserRecord[] = PEOPLE.flatMap((p, i) =>
    p.roles ? [{ id: uid('user', i + 1), email: `${slug(p.name)}@demo.example`, name: p.name, isActive: true, roles: p.roles, lastLoginAt: at(i), createdAt: at(300), version: 1, employee: { id: uid('employee', i + 1), fullName: p.name } }] : [],
  )
  users.push({ id: uid('user', 20), email: 'sam.admin@demo.example', name: 'Sam Admin', isActive: true, roles: ['admin'], lastLoginAt: at(2), createdAt: at(300), version: 1, employee: null })
  const person = (n: number) => ({ id: uid('user', n), name: PEOPLE[n - 1]!.name, isActive: true })

  const accounts: Account[] = ACCOUNTS.map((a, i) => ({
    id: uid('account', i + 1), name: a.name, isCustomer: a.customer, isSupplier: a.supplier, owner: person(a.owner),
    phone: `+63 2 5550 ${String(100 + i)}`, email: `info@${slug(a.name)}.example`, website: `https://${slug(a.name)}.example`,
    notes: a.supplier && !a.customer ? 'Approved supplier.' : null, isSample: true, version: 1, archivedAt: a.archived ? at(60) : null,
    createdAt: at(200 - i), updatedAt: at(20), contactCount: CONTACTS.filter((c) => c[0] === i + 1).length, canEdit: true, canManage: true, canReassign: true,
  }))
  const contacts: Contact[] = CONTACTS.map(([acct, name, title], i) => ({
    id: uid('contact', i + 1), account: { id: uid('account', acct), name: ACCOUNTS[acct - 1]!.name, archived: Boolean(ACCOUNTS[acct - 1]!.archived) },
    fullName: name, jobTitle: title, email: `${slug(name)}@${slug(ACCOUNTS[acct - 1]!.name)}.example`, phone: `+63 917 555 ${String(1000 + i)}`,
    isSample: true, version: 1, archivedAt: null, createdAt: at(190), updatedAt: at(20), canEdit: true,
  }))

  const stages: Stage[] = STAGES.map(([name, kind], i) => ({
    id: uid('stage', i + 1), name, kind, position: i + 1, version: 1, archivedAt: null, openDeals: DEALS.filter((d) => d.stage === i + 1).length,
  }))
  const deals: Deal[] = DEALS.map((d, i) => {
    const st = STAGES[d.stage - 1]!
    return {
      id: uid('deal', i + 1), account: { id: uid('account', d.account), name: ACCOUNTS[d.account - 1]!.name }, name: d.name, owner: person(ACCOUNTS[d.account - 1]!.owner),
      stage: { id: uid('stage', d.stage), name: st[0], kind: st[1] }, amountMinor: d.pesos === null ? null : d.pesos * 100, currency: 'PHP',
      expectedCloseOn: st[1] === 'open' ? addDays(today, d.close) : null, closedAt: st[1] === 'open' ? null : at(-d.close), lostReason: d.lost ?? null,
      sourceLeadId: d.name === 'Fleet decals' ? uid('lead', 6) : null, isSample: true, version: 1, archivedAt: null, createdAt: at(120), updatedAt: at(5), canEdit: true,
    }
  })
  const leads: Lead[] = LEADS.map((l, i) => ({
    id: uid('lead', i + 1), fullName: l.name, companyName: l.company, jobTitle: l.title, email: `${slug(l.name)}@${slug(l.company)}.example`, phone: `+63 918 555 ${String(2000 + i)}`,
    source: l.source, notes: null, status: l.status, disqualifyReason: l.reason ?? null, owner: person(l.owner),
    converted: l.status === 'converted' ? { at: at(30), accountId: uid('account', 7), contactId: uid('contact', 9), dealId: uid('deal', 7) } : null,
    isSample: true, version: 1, archivedAt: null, createdAt: at(80 - i), updatedAt: at(10), canEdit: true, canReassign: true,
  }))
  const activities: Activity[] = ACTIVITIES.map((a, i) => ({
    id: uid('activity', i + 1), kind: a.kind, subject: a.subject, notes: null,
    lead: a.on.lead ? { id: uid('lead', a.on.lead), name: LEADS[a.on.lead - 1]!.name } : null,
    account: a.on.account ? { id: uid('account', a.on.account), name: ACCOUNTS[a.on.account - 1]!.name } : null,
    contact: null,
    deal: a.on.deal ? { id: uid('deal', a.on.deal), name: DEALS[a.on.deal - 1]!.name } : null,
    dueOn: a.due === null ? null : addDays(today, a.due), assignedTo: { id: uid('user', a.who), name: PEOPLE[a.who - 1]!.name },
    doneAt: a.done ? at(2) : null, isSample: true, version: 1, archivedAt: null, createdAt: at(15), canEdit: true, canComplete: true,
  }))

  // Accounting. Two legal entities, each with its own chart and ledger.
  const entities: Entity[] = [
    { id: uid('entity', 1), name: 'Demo Trading Corp', currency: 'PHP', isSample: false },
    { id: uid('entity', 2), name: 'Demo Services Inc', currency: 'PHP', isSample: true },
  ]
  const ledger = (e: number, code: string) => uid('ledger', e * 100 + CHART.findIndex((c) => c[0] === code) + 1)
  const charts: Record<string, ChartAccount[]> = {}
  const periods: Record<string, Period[]> = {}
  const taxRates: Record<string, TaxRate[]> = {}
  const mappings: Record<string, Mapping[]> = {}
  entities.forEach((ent, idx) => {
    const e = idx + 1
    charts[ent.id] = CHART.map(([code, name, cls], i) => ({ id: uid('ledger', e * 100 + i + 1), code, name, classification: cls, version: 1, hasPostings: true }))
    periods[ent.id] = Array.from({ length: 7 }, (_, k) => {
      const back = 6 - k
      const start = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back, 1))
      const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0))
      return { id: uid('period', e * 100 + k + 1), startsOn: start.toISOString().slice(0, 10), endsOn: end.toISOString().slice(0, 10), closedAt: back >= 2 ? at(back * 30 - 40) : null, version: 1 }
    })
    taxRates[ent.id] = [
      { id: uid('rate', e * 10 + 1), code: 'VAT12', startsOn: ago(400), basisPoints: 1200, version: 1, inUse: true, roundingScope: 'line', roundingMode: 'half_up' },
      { id: uid('rate', e * 10 + 2), code: 'ZERO', startsOn: ago(400), basisPoints: 0, version: 1, inUse: false, roundingScope: 'line', roundingMode: 'half_up' },
    ]
    const map = (n: number, kind: DocumentKind, dr: string, cr: string, tax: string | null, side: 'debit' | 'credit' | null): Mapping => ({
      id: uid('mapping', e * 10 + n), kind, startsOn: ago(400), debitAccountId: ledger(e, dr), creditAccountId: ledger(e, cr),
      taxAccountId: tax ? ledger(e, tax) : null, taxSide: side, version: 1, inUse: true,
    })
    mappings[ent.id] = [
      map(1, 'invoice', '1100', '4000', '2100', 'credit'), map(2, 'receipt', '1000', '1100', null, null), map(3, 'bill', '6000', '2000', '1200', 'debit'),
      map(4, 'expense', '6000', '1000', null, null), map(5, 'payment', '2000', '1000', null, null),
    ]
  })

  const journals: Journal[] = []
  const documents: DemoDoc[] = []
  let docSeq = 0
  let jSeq = 0
  const journal = (e: number, memo: string, entryOn: string, lines: [code: string, debit: bigint, credit: bigint][]): string => {
    const id = uid('journal', ++jSeq)
    journals.push({ id, entityId: entities[e - 1]!.id, memo, entryOn, lines: lines.map(([code, d, c]) => ({ accountId: ledger(e, code), debitMinor: String(d), creditMinor: String(c) })) })
    return id
  }
  journal(1, 'Opening capital', ago(170), [['1000', 500000000n, 0n], ['3000', 0n, 500000000n]])
  journal(1, 'Office rent for the month', ago(20), [['6000', 8500000n, 0n], ['1000', 0n, 8500000n]])
  journal(2, 'Opening capital', ago(170), [['1000', 150000000n, 0n], ['3000', 0n, 150000000n]])

  const build = (e: number, specs: DocSpec[]) => {
    const byNumber = new Map<string, DemoDoc>()
    for (const s of specs) {
      const net = BigInt(s.pesos) * 100n
      const settlement = s.kind === 'receipt' || s.kind === 'payment' || s.kind === 'expense'
      const tax = s.kind === 'invoice' || s.kind === 'bill' ? BigInt(s.pesos) * 12n : 0n
      const total = net + tax
      const entry = ago(s.ago)
      const posted = s.status === 'posted' || s.status === 'voided'
      const terms = s.terms ?? 30
      const linked = s.applies ? byNumber.get(s.applies) : undefined
      const lines: [string, bigint, bigint][] | null = !posted ? null
        : s.kind === 'invoice' ? [['1100', total, 0n], ['4000', 0n, net], ['2100', 0n, tax]]
        : s.kind === 'receipt' ? [['1000', total, 0n], ['1100', 0n, total]]
        : s.kind === 'bill' ? [['6000', net, 0n], ['1200', tax, 0n], ['2000', 0n, total]]
        : s.kind === 'payment' ? [['2000', total, 0n], ['1000', 0n, total]]
        : [['6000', total, 0n], ['1000', 0n, total]]
      const kindName = { invoice: 'Invoice', receipt: 'Receipt', bill: 'Bill', payment: 'Bill payment', expense: 'Expense' }[s.kind]
      const journalId = lines ? journal(e, `${kindName} ${s.number ?? ''}: ${s.memo}`.trim(), entry, lines.filter((l) => l[1] > 0n || l[2] > 0n)) : null
      const voidJournalId = lines && s.voided
        ? journal(e, `Void of ${s.number}`, ago(s.ago - 3), lines.filter((l) => l[1] > 0n || l[2] > 0n).map(([c, d, cr]): [string, bigint, bigint] => [c, cr, d]))
        : null
      const items = settlement ? [{ description: s.memo, netMinor: String(net) }]
        : [{ description: s.memo, netMinor: String((net * 7n) / 10n) }, { description: 'Handling and delivery', netMinor: String(net - (net * 7n) / 10n) }]
      const doc: DemoDoc = {
        id: uid('doc', e * 1000 + ++docSeq), entityId: entities[e - 1]!.id, kind: s.kind, status: s.status, accountId: uid('account', s.account), accountName: ACCOUNTS[s.account - 1]!.name,
        dealId: null, dealName: null, entryOn: entry, dueOn: settlement ? null : addDays(entry, terms), memo: s.memo, appliesTo: linked ? linked.id : null,
        creator: uid('user', 4), approver: posted || s.status === 'approved' ? uid('user', 5) : null, journalId, number: s.number ?? null,
        netMinor: String(net), taxMinor: String(tax), totalMinor: String(total), version: 1,
        voidedAt: s.voided ? at(s.ago - 3) : null, voidJournalId, voidReason: s.voided ? 'Entered in error' : null, isSample: entities[e - 1]!.isSample, settledMinor: null,
        payload: { items, ...(tax > 0n ? { taxCode: 'VAT12' } : {}) },
      }
      documents.push(doc)
      if (s.number) byNumber.set(s.number, doc)
    }
    for (const d of documents.filter((x) => x.entityId === entities[e - 1]!.id && x.status === 'posted' && (x.kind === 'invoice' || x.kind === 'bill'))) {
      const paid = documents
        .filter((r) => r.appliesTo === d.id && r.status === 'posted')
        .reduce((sum, r) => sum + BigInt(r.totalMinor), 0n)
      d.settledMinor = String(paid)
    }
  }
  build(1, E1_DOCS)
  build(2, E2_DOCS)

  // Projects: one active with a budget, one on hold with none, one closed. Tags point at bills and expenses.
  const PROJECTS: { code: string; name: string; status: Project['status']; account: number | null; budget: number | null; memo: string; tags: string[] }[] = [
    { code: 'PRJ-100', name: 'Store fit-out', status: 'active', account: 3, budget: 50000000, memo: 'Racking, fixtures and packaging for the new store.', tags: ['Rack fabrication', 'Courier fees', 'Approved: packaging restock'] },
    { code: 'PRJ-200', name: 'Packaging line trial', status: 'on_hold', account: null, budget: null, memo: 'Waiting on a decision about the supplier.', tags: ['Packaging stock'] },
    { code: 'PRJ-300', name: 'Brochure pilot', status: 'closed', account: 2, budget: 8000000, memo: 'Finished last quarter.', tags: ['Brochure printing'] },
  ]
  const projects: Project[] = PROJECTS.map((p, i) => ({
    id: uid('project', i + 1), code: p.code, name: p.name, account: p.account ? { id: uid('account', p.account), name: ACCOUNTS[p.account - 1]!.name } : null, status: p.status,
    startsOn: ago(120 - i * 20), endsOn: p.status === 'closed' ? ago(10) : null, budgetMinor: p.budget, currency: 'PHP', memo: p.memo, isSample: true, version: 1, archivedAt: null,
    createdAt: at(120), updatedAt: at(20), canEdit: false,
  }))
  const projectTags = PROJECTS.flatMap((p, i) =>
    p.tags.map((memo, n) => {
      const doc = documents.find((d) => (d.kind === 'bill' || d.kind === 'expense') && d.memo === memo)!
      return { documentId: doc.id, projectId: uid('project', i + 1), entityId: doc.entityId, taggedAt: at(50 - n) }
    }),
  )

  const items: Item[] = ITEMS.map((it, i) => ({
    id: uid('item', i + 1), sku: it.sku, name: it.name, description: null, kind: it.kind, uom: it.uom, tracksStock: it.track, salePriceMinor: it.price,
    reorderLevelMilli: it.reorder, currency: 'PHP', isSample: true, hasMovements: STOCK.some((m) => m[0] === i + 1), version: 1, archivedAt: it.archived ? at(40) : null, createdAt: at(250), updatedAt: at(30), canEdit: true,
  }))
  const stockMovements: StockMovement[] = STOCK.map(([itemNo, kind, milli, days, reason], i) => ({
    id: uid('stock', i + 1), itemId: uid('item', itemNo), kind, qtyDeltaMilli: String(milli), occurredOn: addDays(today, -days), reason, createdAt: at(days),
  }))
  const quotes: Quote[] = QUOTES.map((q, i) => {
    const lines: QuoteLine[] = q.lines.map(([itemNo, units], n) => {
      const it = ITEMS[itemNo - 1]!
      return {
        lineNo: n + 1, itemId: uid('item', itemNo), itemSku: it.sku, description: it.name, quantityMilli: String(units * 1000), unitPriceMinor: it.price ?? 0,
        lineTotalMinor: String(BigInt(units) * BigInt(it.price ?? 0)),
      }
    })
    const valid = addDays(today, q.valid)
    return {
      id: uid('quote', i + 1), number: q.number, status: q.status, expired: q.status === 'sent' && valid < today,
      account: { id: uid('account', q.account), name: ACCOUNTS[q.account - 1]!.name }, deal: q.deal ? { id: uid('deal', q.deal), name: DEALS[q.deal - 1]!.name } : null,
      validUntil: valid, memo: q.memo, lineCount: lines.length, totalMinor: String(lines.reduce((s, l) => s + BigInt(l.lineTotalMinor), 0n)),
      isSample: true, version: 1, createdAt: at(40 - i), updatedAt: at(10), canEdit: q.status === 'draft', orderId: null, lines,
    }
  })

  // Orders: one from the accepted quote, invoiced into a posted invoice, with the other states around it.
  const invoiceOf = (memo: string) => documents.find((d) => d.kind === 'invoice' && d.memo === memo)!
  const ORDERS: { number: string | null; status: SalesOrder['status']; account: number; deal: number | null; quote: number | null; memo: string; invoiceMemo?: string; lines: [item: number, qtyUnits: number][] }[] = [
    { number: null, status: 'draft', account: 3, deal: 3, quote: null, memo: 'Draft for the new store', lines: [[2, 2]] },
    { number: '1', status: 'confirmed', account: 2, deal: 2, quote: 4, memo: 'Uniform order', invoiceMemo: 'Uniform order, first batch', lines: [[5, 120], [7, 2]] },
    { number: '2', status: 'confirmed', account: 1, deal: 1, quote: null, memo: 'Freezer bins, ready to invoice', lines: [[1, 10]] },
    { number: '3', status: 'confirmed', account: 5, deal: 5, quote: null, memo: 'Banquet follow-on', invoiceMemo: 'Draft: banquet follow-on', lines: [[9, 20]] },
    { number: '4', status: 'confirmed', account: 4, deal: 4, quote: null, memo: 'Pharmacy packaging', invoiceMemo: 'Billed in error', lines: [[3, 10]] },
    { number: null, status: 'cancelled', account: 6, deal: null, quote: null, memo: 'Withdrawn before confirming', lines: [[2, 1]] },
  ]
  const orders: SalesOrder[] = ORDERS.map((o, i) => {
    const lines: QuoteLine[] = o.lines.map(([itemNo, units], n) => {
      const it = ITEMS[itemNo - 1]!
      return { lineNo: n + 1, itemId: uid('item', itemNo), itemSku: it.sku, description: it.name, quantityMilli: String(units * 1000), unitPriceMinor: it.price ?? 0, lineTotalMinor: String(BigInt(units) * BigInt(it.price ?? 0)) }
    })
    const doc = o.invoiceMemo ? invoiceOf(o.invoiceMemo) : null
    return {
      id: uid('order', i + 1), number: o.number, status: o.status,
      account: { id: uid('account', o.account), name: ACCOUNTS[o.account - 1]!.name }, deal: o.deal ? { id: uid('deal', o.deal), name: DEALS[o.deal - 1]!.name } : null,
      quote: o.quote ? { id: uid('quote', o.quote), number: QUOTES[o.quote - 1]!.number } : null,
      orderedOn: addDays(today, -12 + i), memo: o.memo, lineCount: lines.length, totalMinor: String(lines.reduce((t, l) => t + BigInt(l.lineTotalMinor), 0n)),
      invoice: doc ? { entityId: doc.entityId, documentId: doc.id, status: doc.status, number: doc.number, totalMinor: doc.totalMinor } : null,
      isSample: true, version: 1, createdAt: at(30 - i), updatedAt: at(8), canEdit: o.status === 'draft', canInvoice: o.status === 'confirmed' && !doc, lines,
    }
  })
  for (const o of orders) if (o.quote) quotes.find((x) => x.id === o.quote!.id)!.orderId = o.id

  // Purchase orders: made and submitted by Ivy (operations), decided by Ben or Paolo, one of each state.
  const POS: { number: string | null; status: PoStatus; supplier: number; project?: number; memo: string; reason?: string; decider?: number; lines: [item: number, qtyUnits: number][] }[] = [
    { number: null, status: 'draft', supplier: 9, memo: 'Carton restock, not yet submitted', lines: [[4, 40]] },
    { number: '1', status: 'submitted', supplier: 10, memo: 'Pallet wrap for the quarter', lines: [[3, 120]] },
    { number: '2', status: 'submitted', supplier: 11, memo: 'Freezer bin order', lines: [[1, 10], [2, 4]] },
    { number: '3', status: 'approved', supplier: 9, project: 1, memo: 'Barcode labels', decider: 4, lines: [[4, 200]] },
    { number: '4', status: 'rejected', supplier: 12, memo: 'Printed uniforms', decider: 5, reason: 'Price is above the agreed rate. Ask for a new quote.', lines: [[5, 60]] },
    { number: '5', status: 'cancelled', supplier: 7, memo: 'Replaced by a larger order', lines: [[2, 2]] },
  ]
  // Receipts: two partial deliveries against the approved barcode label order (number 3), the first with a bill.
  const RECEIPTS: { po: number; number: string; ago: number; units: number; ref: string | null; billMemo?: string }[] = [
    { po: 4, number: '1', ago: 6, units: 120, ref: 'SI-7781', billMemo: 'Approved: packaging restock' },
    { po: 4, number: '2', ago: 2, units: 60, ref: null },
  ]
  const receivedUnits = (po: number, lineNo: number) => (lineNo === 1 ? RECEIPTS.filter((r) => r.po === po).reduce((t, r) => t + r.units, 0) : 0)
  const purchaseOrders: PurchaseOrder[] = POS.map((p, i) => {
    const lines: PoLine[] = p.lines.map(([itemNo, units], n) => {
      const it = ITEMS[itemNo - 1]!
      const got = receivedUnits(i + 1, n + 1) * 1000
      return {
        id: uid('poline', (i + 1) * 10 + n + 1), lineNo: n + 1, itemId: uid('item', itemNo), itemSku: it.sku, description: it.name, quantityMilli: String(units * 1000), unitPriceMinor: it.price ?? 0,
        lineTotalMinor: String(BigInt(units) * BigInt(it.price ?? 0)), receivedMilli: String(got), remainingMilli: String(units * 1000 - got), tracksStock: it.track,
      }
    })
    const ordered = lines.reduce((t, l) => t + BigInt(l.quantityMilli), 0n)
    const got = lines.reduce((t, l) => t + BigInt(l.receivedMilli), 0n)
    const sent = p.status !== 'draft' && !(p.status === 'cancelled' && !p.number)
    return {
      id: uid('po', i + 1), number: p.number, status: p.status, supplier: { id: uid('account', p.supplier), name: ACCOUNTS[p.supplier - 1]!.name },
      project: p.project ? { id: uid('project', p.project), code: PROJECTS[p.project - 1]!.code, name: PROJECTS[p.project - 1]!.name } : null,
      orderedOn: addDays(today, -10 + i), expectedOn: addDays(today, 7 + i), memo: p.memo, lineCount: lines.length, totalMinor: String(lines.reduce((t, l) => t + BigInt(l.lineTotalMinor), 0n)),
      submittedBy: sent ? uid('user', 6) : null, submittedAt: sent ? at(9 - i) : null, decidedBy: p.decider ? uid('user', p.decider) : null, decidedAt: p.decider ? at(5) : null,
      receiving: p.status !== 'approved' ? null : got === 0n ? 'open' : got >= ordered ? 'received' : 'partial',
      rejectReason: p.reason ?? null, isSample: true, version: 1, createdBy: uid('user', 6), createdAt: at(12 - i), updatedAt: at(5), canEdit: false, canDecide: false, lines,
    }
  })

  const receipts: Receipt[] = RECEIPTS.map((r, i) => {
    const po = purchaseOrders[r.po - 1]!
    const l = po.lines![0]!
    const doc = r.billMemo ? documents.find((d) => d.kind === 'bill' && d.memo === r.billMemo)! : null
    const net = String(BigInt(r.units) * BigInt(l.unitPriceMinor))
    return {
      id: uid('receipt', i + 1), number: r.number, po: { id: po.id, number: po.number, supplier: po.supplier }, receivedOn: addDays(today, -r.ago), receivedBy: uid('user', 6), memo: null,
      supplierInvoiceRef: r.ref, totalMinor: net, isSample: true, version: doc ? 2 : 1, createdAt: at(r.ago), canBill: false,
      bill: doc ? { entityId: doc.entityId, documentId: doc.id, status: doc.status, number: doc.number, totalMinor: doc.totalMinor } : null,
      lines: [{ id: uid('receipt', 100 + i), lineNo: 1, poLineId: l.id, poLineNo: 1, itemId: l.itemId, itemSku: l.itemSku, description: l.description, quantityMilli: String(r.units * 1000), unitPriceMinor: l.unitPriceMinor, lineTotalMinor: net, stockIn: l.tracksStock }],
    }
  })

  const audit: AuditEvent[] = [
    ['user.created', 'user', uid('user', 20), { email: 'sam.admin@demo.example' }, 20],
    ['account.created', 'account', uid('account', 13), { name: 'Old Mill Bakery' }, 18],
    ['account.archived', 'account', uid('account', 13), {}, 12],
    ['deal.updated', 'deal', uid('deal', 2), { stage: 'Negotiation' }, 9],
    ['lead.converted', 'lead', uid('lead', 6), { account: 'Pasig River Logistics' }, 8],
    ['document.posted', 'document', uid('doc', 1001), { number: 'INV-0001' }, 7],
    ['journal.posted', 'journal', uid('journal', 2), { memo: 'Office rent for the month' }, 6],
    ['document.voided', 'document', uid('doc', 1015), { number: 'INV-0012', reason: 'Entered in error' }, 5],
    ['user.roles_changed', 'user', uid('user', 2), { roles: ['sales_rep'] }, 3],
    ['quote.sent', 'quote', uid('quote', 2), { number: '2' }, 2],
  ].map(([action, targetType, targetId, changes, d], i) => ({
    id: String(100 - i), occurredAt: at(d as number), action: action as string, targetType: targetType as string, targetId: targetId as string,
    changes: changes as Record<string, unknown>, ip: '203.0.113.7', actorId: uid('user', i % 2 ? 4 : 20), actorName: i % 2 ? 'Ben Cruz' : 'Sam Admin', actorEmail: i % 2 ? 'ben.cruz@demo.example' : 'sam.admin@demo.example',
  }))

  return { today, me: { userId: uid('user', 1), employeeId: uid('employee', 1) }, employees, departments, users, accounts, contacts, stages, deals, leads, activities, entities, charts, periods, taxRates, mappings, journals, documents, items, stockMovements, quotes, orders, purchaseOrders, receipts, projects, projectTags, audit }
}
