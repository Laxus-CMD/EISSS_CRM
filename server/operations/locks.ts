import type { Queryable } from '../db.ts'

/**
 * Advisory lock namespace for stock (the two-argument form). The key is hashtext of the item id as
 * text, the same expression migration 015's insert trigger uses, so a direct write and the service
 * serialize on one lock per item.
 */
export const NS_STOCK = 30203

/**
 * Takes the stock lock of each item in order of its lock hash, so two callers never wait on each other
 * in a cycle, even when two ids hash the same. Lock order: this comes before any item row lock.
 */
export async function lockStockItems(t: Queryable, itemIds: readonly string[]): Promise<void> {
  const names = [...new Set(itemIds.map((id) => id.toLowerCase()))]
  const { rows } = await t.query<{ h: number }>('SELECT DISTINCT hashtext(k) AS h FROM unnest($1::text[]) k ORDER BY 1', [names])
  for (const { h } of rows) await t.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [NS_STOCK, h])
}
