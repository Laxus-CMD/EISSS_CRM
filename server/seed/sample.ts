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

/** [full name, company, source, status, owner email] */
const LEADS: [string, string, string, 'new' | 'working' | 'disqualified', string][] = [
  ['Noor Halvorsen', 'Tidewater Ferries', 'Trade fair', 'new', 'sales.rep@eisss.test'],
  ['Benedikt Sato', 'Orchid Lane Clinics', 'Referral', 'working', 'sales.rep@eisss.test'],
  ['Marisol Achebe', 'Cobalt Ridge Mining', 'Website form', 'working', 'sales.manager@eisss.test'],
  ['Teodor Lindqvist', 'Pinecone Schools', 'Cold call', 'disqualified', 'sales.rep.east@eisss.test'],
]

/** [deal name, account name, stage name, amount in centavos or null, close in days, owner email] */
const DEALS: [string, string, string, number | null, number | null, string][] = [
  ['Harbor dredging supplies', 'Bluefin Marine Supply', 'Qualify', 48_000_000, 30, 'sales.rep@eisss.test'],
  ['Studio fit-out', 'Copperleaf Studios', 'Proposal', 12_500_000, 14, 'sales.rep@eisss.test'],
  ['Site safety kits', 'Granite Peak Builders', 'Negotiation', null, 7, 'sales.manager@eisss.test'],
  ['Cold room expansion', 'Lanternfish Foods', 'Proposal', 31_000_000, 21, 'sales.rep.east@eisss.test'],
  ['Annual linen contract', 'Saffron Lane Hotels', 'Won', 22_000_000, null, 'sales.rep.east@eisss.test'],
  ['Hull coating trial', 'Bluefin Marine Supply', 'Lost', 3_500_000, null, 'sales.rep@eisss.test'],
]

/** Sample leads, deals and follow-ups. Runs once: if a sample deal exists, it does nothing. */
export async function seedCrmSample(db: Db, log: (msg: string) => void = () => {}): Promise<void> {
  const { rows: done } = await db.query('SELECT 1 FROM deals WHERE is_sample LIMIT 1')
  if (done.length) {
    log('Sample CRM data is already there. Nothing changed.')
    return
  }
  await db.tx(async (t) => {
    for (const [fullName, company, source, status, owner] of LEADS) {
      const ownerId = await userId(t, owner)
      if (!ownerId) continue
      const { rows } = await t.query<{ id: string }>(
        `INSERT INTO leads (full_name, company_name, source, status, owner_id, email, is_sample, disqualify_reason)
         VALUES ($1, $2, $3, $4, $5, $6, true, $7) RETURNING id`,
        [fullName, company, source, status, ownerId, `${fullName.split(' ')[0]!.toLowerCase()}@lead.example`, status === 'disqualified' ? 'No budget this year' : null],
      )
      if (status !== 'disqualified') {
        await t.query(
          `INSERT INTO activities (kind, subject, lead_id, due_on, assigned_to, is_sample) VALUES ('call', $1, $2, current_date + $3::int, $4, true)`,
          [`Intro call with ${fullName.split(' ')[0]}`, rows[0]!.id, status === 'new' ? 1 : -2, ownerId],
        )
      }
    }
    const stage = async (name: string) => (await t.query<{ id: string; kind: string }>('SELECT id, kind FROM deal_stages WHERE name = $1', [name])).rows[0]
    for (const [name, accountName, stageName, amount, closeIn, owner] of DEALS) {
      const ownerId = await userId(t, owner)
      const s = await stage(stageName)
      const { rows: acc } = await t.query<{ id: string }>('SELECT id FROM accounts WHERE name = $1 AND is_sample', [accountName])
      if (!ownerId || !s || !acc[0]) continue
      const { rows } = await t.query<{ id: string }>(
        `INSERT INTO deals (account_id, name, owner_id, stage_id, amount_minor, expected_close_on, closed_at, lost_reason, is_sample)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::int IS NULL THEN NULL ELSE current_date + $6::int END, ${s.kind === 'open' ? 'NULL' : 'now()'}, $7, true) RETURNING id`,
        [acc[0].id, name, ownerId, s.id, amount, closeIn, s.kind === 'lost' ? 'Chose a cheaper supplier' : null],
      )
      if (s.kind === 'open') {
        await t.query(
          `INSERT INTO activities (kind, subject, account_id, deal_id, due_on, assigned_to, is_sample) VALUES ('task', $1, $2, $3, current_date + $4::int, $5, true)`,
          [`Send update on ${name}`, acc[0].id, rows[0]!.id, Math.min(closeIn ?? 5, 5) - 2, ownerId],
        )
      }
    }
    await audit(t, { action: 'seed.sample_created', actorId: null, changes: { leads: LEADS.length, deals: DEALS.length } })
  })
  log(`Seeded ${LEADS.length} sample leads and ${DEALS.length} sample deals with follow-ups.`)
}
