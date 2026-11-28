import type { Queryable } from '../db.ts'
import { forbidden, HttpError, notFound } from '../http.ts'
import type { Actor } from '../sessions.ts'
import { audit, diff } from '../core/audit/audit.ts'
import { conflict, setClause } from '../core/versioned.ts'
import { lockStockItems } from './locks.ts'

/**
 * Items: goods and services. Stock rules arrive with slice 4.4. Money is whole centavos and
 * quantities are thousandths sent as text, so nothing passes through floating point.
 */

export type ItemKind = 'goods' | 'service'

export interface ItemRecord {
  id: string
  sku: string
  name: string
  description: string | null
  kind: ItemKind
  uom: string
  tracksStock: boolean
  salePriceMinor: number | null
  /** Thousandths of a unit, as text. */
  reorderLevelMilli: string | null
  currency: 'PHP'
  isSample: boolean
  /** Stock movements exist, so the unit and stock tracking are locked. */
  hasMovements: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

interface Row {
  id: string
  sku: string
  name: string
  description: string | null
  kind: ItemKind
  uom: string
  tracks_stock: boolean
  sale_price_minor: string | null
  reorder_level_milli: string | null
  is_sample: boolean
  has_movements: boolean
  version: number
  archived_at: Date | null
  created_at: Date
  updated_at: Date
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

const toRecord = (r: Row, actor: Actor): ItemRecord => ({
  id: r.id,
  sku: r.sku,
  name: r.name,
  description: r.description,
  kind: r.kind,
  uom: r.uom,
  tracksStock: r.tracks_stock,
  salePriceMinor: r.sale_price_minor === null ? null : Number(r.sale_price_minor),
  reorderLevelMilli: r.reorder_level_milli,
  currency: 'PHP',
  isSample: r.is_sample,
  hasMovements: r.has_movements,
  version: r.version,
  archivedAt: iso(r.archived_at),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
  canEdit: actor.caps.itemsWrite,
})

const SELECT = `SELECT i.id, i.sku, i.name, i.description, i.kind, i.uom, i.tracks_stock, i.sale_price_minor::text AS sale_price_minor,
                       i.reorder_level_milli::text AS reorder_level_milli, i.is_sample, EXISTS (SELECT 1 FROM stock_movements m WHERE m.item_id = i.id) AS has_movements, i.version, i.archived_at, i.created_at, i.updated_at
                  FROM items i`

export interface ItemFilter {
  pattern: string | null
  kind?: ItemKind
  archived: boolean
  limit: number
  offset: number
}

/** Items are company-wide, so the only row rules are the filters. Also behind the count. */
function where(f: Omit<ItemFilter, 'limit' | 'offset'>, add: (v: unknown) => string): string {
  return [
    f.archived ? 'i.archived_at IS NOT NULL' : 'i.archived_at IS NULL',
    ...(f.kind ? [`i.kind = ${add(f.kind)}`] : []),
    ...(f.pattern ? [`(i.sku ILIKE ${add(f.pattern)} OR i.name ILIKE ${add(f.pattern)})`] : []),
  ].join(' AND ')
}

export async function listItems(t: Queryable, actor: Actor, f: ItemFilter) {
  if (!actor.caps.itemsRead) throw forbidden()
  const values: unknown[] = []
  const add = (v: unknown) => (values.push(v), `$${values.length}`)
  const w = where(f, add)
  const { rows } = await t.query<Row>(`${SELECT} WHERE ${w} ORDER BY lower(i.sku), i.id LIMIT ${add(f.limit)} OFFSET ${add(f.offset)}`, values)
  const cv: unknown[] = []
  const cw = where(f, (v) => (cv.push(v), `$${cv.length}`))
  const { rows: c } = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM items i WHERE ${cw}`, cv)
  return { items: rows.map((r) => toRecord(r, actor)), total: c[0]!.n }
}

export async function getItem(t: Queryable, actor: Actor, id: string, opts: { lock?: boolean } = {}): Promise<ItemRecord> {
  if (!actor.caps.itemsRead) throw forbidden()
  const { rows } = await t.query<Row>(`${SELECT} WHERE i.id = $1${opts.lock ? ' FOR UPDATE OF i' : ''}`, [id])
  if (!rows[0]) throw notFound('item')
  return toRecord(rows[0], actor)
}

export interface ItemInput {
  sku: string
  name: string
  description: string | null
  kind: ItemKind
  uom: string
  tracksStock: boolean
  salePriceMinor: number | null
  reorderLevelMilli: string | null
}

const COLUMNS = {
  sku: 'sku',
  name: 'name',
  description: 'description',
  kind: 'kind',
  uom: 'uom',
  tracksStock: 'tracks_stock',
  salePriceMinor: 'sale_price_minor',
  reorderLevelMilli: 'reorder_level_milli',
}
const FIELDS = Object.keys(COLUMNS) as (keyof ItemInput)[]

const fieldError = (field: string, message: string) => new HttpError(400, 'Check the highlighted fields.', { fields: { [field]: message } })
const LOCKED = 'This item has stock movements, so its unit and stock tracking can no longer change.'
const SKU_TAKEN = 'That SKU is already used. SKUs are unique ignoring case, and archived items keep theirs.'

function assertStockRule(kind: ItemKind, tracksStock: boolean) {
  if (tracksStock && kind !== 'goods') throw fieldError('tracksStock', 'Only goods can track stock.')
}

async function assertSkuFree(t: Queryable, sku: string, exceptId?: string) {
  const { rows } = await t.query('SELECT 1 FROM items WHERE lower(sku) = lower($1) AND ($2::uuid IS NULL OR id <> $2)', [sku, exceptId ?? null])
  if (rows.length) throw fieldError('sku', SKU_TAKEN)
}

const isUniqueViolation = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === '23505'

export async function createItem(t: Queryable, actor: Actor, input: ItemInput, ip?: string): Promise<ItemRecord> {
  if (!actor.caps.itemsWrite) throw forbidden()
  assertStockRule(input.kind, input.tracksStock)
  await assertSkuFree(t, input.sku)
  let id: string
  try {
    const { rows } = await t.query<{ id: string }>(
      `INSERT INTO items (sku, name, description, kind, uom, tracks_stock, sale_price_minor, reorder_level_milli, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [input.sku, input.name, input.description, input.kind, input.uom, input.tracksStock, input.salePriceMinor, input.reorderLevelMilli, actor.userId],
    )
    id = rows[0]!.id
  } catch (e) {
    if (isUniqueViolation(e)) throw fieldError('sku', SKU_TAKEN)
    throw e
  }
  const changes: Record<string, unknown> = {}
  for (const f of FIELDS) changes[f] = [null, input[f]]
  await audit(t, { action: 'item.created', actorId: actor.userId, targetType: 'item', targetId: id, changes, ip })
  return getItem(t, actor, id)
}

export async function updateItem(t: Queryable, actor: Actor, id: string, version: number, patch: Partial<ItemInput>, ip?: string) {
  if (!actor.caps.itemsWrite) throw forbidden()
  // Lock order: the item's stock lock first, then its row. A movement takes them in the same order.
  if (patch.tracksStock !== undefined || patch.uom !== undefined) await lockStockItems(t, [id])
  const before = await getItem(t, actor, id, { lock: true })
  if (before.archivedAt) throw new HttpError(400, 'This item is archived. Restore it first.')
  if (before.version !== version) throw conflict(before, 'item')
  const merged = { kind: patch.kind ?? before.kind, tracksStock: patch.tracksStock ?? before.tracksStock }
  assertStockRule(merged.kind, merged.tracksStock)
  if (before.hasMovements) {
    if (patch.tracksStock !== undefined && patch.tracksStock !== before.tracksStock) throw fieldError('tracksStock', LOCKED)
    if (patch.uom !== undefined && patch.uom !== before.uom) throw fieldError('uom', LOCKED)
  }
  if (patch.sku !== undefined && patch.sku.toLowerCase() !== before.sku.toLowerCase()) await assertSkuFree(t, patch.sku, id)
  const changes = diff(before as unknown as ItemInput, patch, FIELDS)
  const { sql, params } = setClause(patch, COLUMNS)
  let rows: unknown[]
  try {
    rows = (await t.query(`UPDATE items SET ${sql} WHERE id = $1 AND version = $2 RETURNING id`, [id, version, ...params])).rows
  } catch (e) {
    if (isUniqueViolation(e)) throw fieldError('sku', SKU_TAKEN)
    throw e
  }
  if (!rows[0]) throw conflict(await getItem(t, actor, id), 'item')
  await audit(t, { action: 'item.updated', actorId: actor.userId, targetType: 'item', targetId: id, changes, ip })
  return getItem(t, actor, id)
}

/** Archive hides an item from lists. Restore brings it back. Both are versioned. */
export async function setItemArchived(t: Queryable, actor: Actor, id: string, version: number, archived: boolean, ip?: string) {
  if (!actor.caps.itemsWrite) throw forbidden()
  const before = await getItem(t, actor, id, { lock: true })
  if (Boolean(before.archivedAt) === archived) {
    if (before.version !== version) throw conflict(before, 'item')
    return before
  }
  const { rows } = await t.query(
    `UPDATE items SET archived_at = ${archived ? 'now()' : 'NULL'}, archived_by = ${archived ? '$3' : 'NULL'},
            version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 RETURNING id`,
    archived ? [id, version, actor.userId] : [id, version],
  )
  if (!rows[0]) throw conflict(await getItem(t, actor, id), 'item')
  await audit(t, {
    action: archived ? 'item.archived' : 'item.restored',
    actorId: actor.userId,
    targetType: 'item',
    targetId: id,
    changes: { sku: before.sku },
    ip,
  })
  return getItem(t, actor, id)
}
