import type { Db } from '../db.ts'
import { audit } from '../core/audit/audit.ts'
import { dayNumber } from '../../shared/due.ts'

const SAMPLE_ENTITY = 'a0050000-0000-4000-8000-000000000001'

/** Synthetic chart entries and one explicitly dated sample period. Called by the development seed. */
export async function seedAccountingSample(db: Db, now: Date, timeZone: string) {
  const companyDay = new Date(dayNumber(now, timeZone) * 86_400_000)
  const year = companyDay.getUTCFullYear()
  const month = companyDay.getUTCMonth()
  const startsOn = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
  const endsOn = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10)
  await db.tx(async (t) => {
    const { rows: [sample] } = await t.query<{ is_sample: boolean }>('SELECT is_sample FROM legal_entities WHERE id = $1 FOR UPDATE', [SAMPLE_ENTITY])
    if (sample && !sample.is_sample) throw new Error('The sample entity ID is already in use.')
    if (!sample) {
      const { rows: inserted } = await t.query(
        "INSERT INTO legal_entities (id, name) VALUES ($1, 'Synthetic ledger fixture') ON CONFLICT DO NOTHING RETURNING id", [SAMPLE_ENTITY],
      )
      if (!inserted.length) throw new Error('The sample entity was created concurrently. Run the seed again.')
      await audit(t, { action: 'accounting.sample_seeded', actorId: null, targetType: 'legal_entity', targetId: SAMPLE_ENTITY })
    }
    await t.query(
      `INSERT INTO accounting_accounts (entity_id, code, name)
       VALUES ($1, 'SAMPLE-A', 'Fixture account A'), ($1, 'SAMPLE-B', 'Fixture account B'), ($1, 'SAMPLE-TAX', 'Fixture tax account')
       ON CONFLICT (entity_id, code) DO NOTHING`, [SAMPLE_ENTITY],
    )
    // A made-up rate so the tax rate screen has a row. It is not a real tax rate and its code says so.
    // Its rounding (per line, half up) is synthetic too. The real rounding is an open question.
    await t.query(
      `INSERT INTO accounting_tax_rates (entity_id, code, starts_on, basis_points, rounding_scope, rounding_mode)
       SELECT $1, 'SYNTHETIC-NOT-REAL', $2::date, 1234, 'line', 'half_up'
        WHERE NOT EXISTS (SELECT 1 FROM accounting_tax_rates WHERE entity_id = $1 AND code = 'SYNTHETIC-NOT-REAL')`, [SAMPLE_ENTITY, startsOn],
    )
    // Rows seeded before rounding existed get the same synthetic setting. Unused rows only.
    await t.query(
      `UPDATE accounting_tax_rates r SET rounding_scope = 'line', rounding_mode = 'half_up', version = version + 1
        WHERE r.entity_id = $1 AND r.code = 'SYNTHETIC-NOT-REAL' AND r.rounding_scope IS NULL
          AND NOT EXISTS (SELECT 1 FROM accounting_documents d WHERE d.entity_id = r.entity_id AND d.tax_rate_id = r.id)`, [SAMPLE_ENTITY],
    )
    // One synthetic mapping per document kind, between fixture accounts. Not real accounting treatment.
    await t.query(
      `INSERT INTO accounting_posting_mappings (entity_id, kind, starts_on, debit_account_id, credit_account_id, tax_account_id, tax_side)
       SELECT $1, k.kind, $2::date, dr.id, cr.id, tx.id, k.side
         FROM (VALUES ('invoice', 'A', 'B', 'credit'), ('receipt', 'A', 'B', NULL), ('bill', 'A', 'B', 'debit'),
                      ('expense', 'A', 'B', 'debit'), ('payment', 'A', 'B', NULL)) AS k(kind, dr, cr, side)
         JOIN accounting_accounts dr ON dr.entity_id = $1 AND dr.code = 'SAMPLE-' || k.dr
         JOIN accounting_accounts cr ON cr.entity_id = $1 AND cr.code = 'SAMPLE-' || k.cr
         LEFT JOIN accounting_accounts tx ON tx.entity_id = $1 AND tx.code = 'SAMPLE-TAX' AND k.side IS NOT NULL
        WHERE NOT EXISTS (SELECT 1 FROM accounting_posting_mappings m WHERE m.entity_id = $1 AND m.kind = k.kind)`, [SAMPLE_ENTITY, startsOn],
    )
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO accounting_periods (entity_id, starts_on, ends_on)
       SELECT $1, $2::date, $3::date WHERE NOT EXISTS (
         SELECT 1 FROM accounting_periods WHERE entity_id = $1 AND starts_on <= $3::date AND ends_on >= $2::date
       ) RETURNING id`, [SAMPLE_ENTITY, startsOn, endsOn],
    )
    if (rows[0]) await audit(t, { action: 'period.sample_seeded', actorId: null, targetType: 'accounting_period', targetId: rows[0].id })
  })
}
