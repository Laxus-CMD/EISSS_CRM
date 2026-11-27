import { audit } from '../core/audit/audit.ts'
import type { Db, Queryable } from '../db.ts'

/**
 * Sample records for local development. Every row is is_sample = true and shows a "Sample" label in
 * the app. Names are invented, emails use reserved .test and .example domains. Runs once: if any
 * sample account exists, it does nothing.
 *
 *   Sample Leadership
 *   ├── Sample Director
 *   │   ├── Sample Sales Manager
 *   │   │   ├── Sample Sales Rep
 *   │   │   └── Sample Employee
 *   │   └── Sample Sales Rep East   (another team: the sales manager cannot see these accounts)
 *   ├── Sample Finance Staff, Sample Finance Approver
 *   ├── Sample Operations
 *   │   └── Sample Warehouse Lead    (no login)
 *   ├── Sample HR
 *   │   └── Sample Former Rep        (inactive, but the login is still on: an admin to-do)
 *   └── Sample Admin
 */

const DEPARTMENTS = ['Leadership', 'Sales', 'Finance', 'Operations', 'People']

/** email → [department, job title, manager email] */
const PEOPLE: Record<string, [string, string, string | null]> = {
  'leadership@eisss.test': ['Leadership', 'Managing Director', null],
  'director@eisss.test': ['Sales', 'Sales Director', 'leadership@eisss.test'],
  'sales.manager@eisss.test': ['Sales', 'Sales Manager', 'director@eisss.test'],
  'sales.rep@eisss.test': ['Sales', 'Account Executive', 'sales.manager@eisss.test'],
  'sales.rep.east@eisss.test': ['Sales', 'Account Executive', 'director@eisss.test'],
  'employee@eisss.test': ['Sales', 'Sales Coordinator', 'sales.manager@eisss.test'],
  'finance.staff@eisss.test': ['Finance', 'Accountant', 'leadership@eisss.test'],
  'finance.approver@eisss.test': ['Finance', 'Finance Manager', 'leadership@eisss.test'],
  'operations@eisss.test': ['Operations', 'Operations Manager', 'leadership@eisss.test'],
  'hr@eisss.test': ['People', 'HR Officer', 'leadership@eisss.test'],
  'admin@eisss.test': ['Leadership', 'Systems Administrator', 'leadership@eisss.test'],
}

/** [name, customer, supplier, owner email, phone, website, contacts] */
const ACCOUNTS: [string, boolean, boolean, string, string, string, [string, string][]][] = [
  ['Bluefin Marine Supply', true, false, 'sales.rep@eisss.test', '+1 555 0110', 'https://bluefin.example', [['Mara Quint', 'Purchasing Lead'], ['Theo Varga', 'Operations']]],
  ['Copperleaf Studios', true, false, 'sales.rep@eisss.test', '+1 555 0111', 'https://copperleaf.example', [['Ines Albano', 'Studio Manager']]],
  ['Granite Peak Builders', true, false, 'sales.manager@eisss.test', '+1 555 0112', 'https://granitepeak.example', [['Rolf Danner', 'Project Director']]],
  ['Lanternfish Foods', true, false, 'sales.rep.east@eisss.test', '+1 555 0113', 'https://lanternfish.example', [['Priya Moss', 'Buyer']]],
  ['Northgate Paper Mills', false, true, 'director@eisss.test', '+1 555 0114', 'https://northgate.example', [['Elsa Brandt', 'Account Manager']]],
  ['Saffron Lane Hotels', true, true, 'sales.rep.east@eisss.test', '+1 555 0115', 'https://saffronlane.example', []],
]

export const SAMPLE_EXTRA_USERS = [
  { email: 'sales.rep.east@eisss.test', name: 'Sample Sales Rep East', roles: ['employee', 'sales_rep'] },
  { email: 'former.rep@eisss.test', name: 'Sample Former Rep', roles: ['employee', 'sales_rep'] },
]

async function userId(t: Queryable, email: string): Promise<string | null> {
  const { rows } = await t.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1)', [email])
  return rows[0]?.id ?? null
}

export async function seedSample(db: Db, log: (msg: string) => void = () => {}): Promise<void> {
  const { rows: done } = await db.query('SELECT 1 FROM accounts WHERE is_sample LIMIT 1')
  if (done.length) {
    log('Sample data is already there. Nothing changed.')
    return
  }
  await db.tx(async (t) => {
    const dept: Record<string, string> = {}
    for (const name of DEPARTMENTS) {
      const { rows } = await t.query<{ id: string }>(
        `INSERT INTO departments (name, is_sample) VALUES ($1, true)
         ON CONFLICT (lower(name)) WHERE archived_at IS NULL DO UPDATE SET name = departments.name RETURNING id`,
        [name],
      )
      dept[name] = rows[0]!.id
    }

    const emp: Record<string, string> = {}
    const add = async (email: string, name: string, department: string, title: string, manager: string | null, status = 'active', withLogin = true) => {
      const uid = withLogin ? await userId(t, email) : null
      const { rows } = await t.query<{ id: string }>(
        `INSERT INTO employees (user_id, full_name, work_email, department_id, job_title, manager_id, status, is_sample)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true)
         ON CONFLICT (lower(work_email)) DO UPDATE SET work_email = employees.work_email RETURNING id`,
        [uid, name, email, dept[department], title, manager ? emp[manager] ?? null : null, status],
      )
      emp[email] = rows[0]!.id
    }
    // Managers first, so each manager already exists when their reports are added.
    const order = Object.entries(PEOPLE).sort(([, a], [, b]) => (a[2] === null ? -1 : b[2] === null ? 1 : 0))
    const pending = [...order]
    while (pending.length) {
      const i = pending.findIndex(([, p]) => p[2] === null || emp[p[2]] !== undefined)
      const [email, [department, title, manager]] = pending.splice(i, 1)[0]!
      const { rows } = await t.query<{ name: string }>('SELECT name FROM users WHERE lower(email) = lower($1)', [email])
      await add(email, rows[0]?.name ?? email, department, title, manager)
    }
    await add('warehouse.lead@eisss.test', 'Sample Warehouse Lead', 'Operations', 'Warehouse Lead', 'operations@eisss.test', 'active', false)
    await add('former.rep@eisss.test', 'Sample Former Rep', 'Sales', 'Account Executive', 'hr@eisss.test', 'inactive')

    for (const [name, isCustomer, isSupplier, owner, phone, website, contacts] of ACCOUNTS) {
      const ownerId = await userId(t, owner)
      if (!ownerId) continue
      const { rows } = await t.query<{ id: string }>(
        `INSERT INTO accounts (name, is_customer, is_supplier, owner_id, phone, website, notes, is_sample)
         VALUES ($1, $2, $3, $4, $5, $6, 'Sample account for local development.', true) RETURNING id`,
        [name, isCustomer, isSupplier, ownerId, phone, website],
      )
      const accountId = rows[0]!.id
      for (const [fullName, title] of contacts) {
        const handle = fullName.toLowerCase().replace(/[^a-z]+/g, '.')
        await t.query(
          `INSERT INTO contacts (account_id, full_name, job_title, email, is_sample) VALUES ($1, $2, $3, $4, true)`,
          [accountId, fullName, title, `${handle}@customer.example`],
        )
      }
    }
    await audit(t, { action: 'seed.sample_created', actorId: null, changes: { accounts: ACCOUNTS.length, departments: DEPARTMENTS.length } })
  })
  log(`Seeded ${DEPARTMENTS.length} sample departments, ${Object.keys(PEOPLE).length + 2} sample employees and ${ACCOUNTS.length} sample accounts.`)
}
