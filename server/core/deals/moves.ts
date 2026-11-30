import type { Queryable } from '../../db.ts'
import { HttpError } from '../../http.ts'

/**
 * The one place that decides whether a pursuit may enter a stage. Every route that changes a
 * stage (the board, the "Move to" control and the plain deal update) goes through it, so no screen
 * can bypass a rule. A refusal says what to fix and leaves the pursuit exactly as it was.
 *
 * The only rule today is the owner's entry requirement for PO, kept as configuration
 * (`po_requirements`: { stageId, requireCustomerPo }). Until it is set there is no extra rule.
 * Quota credit never depends on this: it comes only from a confirmed sales order and its customer
 * PO date.
 */
export interface MoveRule {
  stageId: string
  requireCustomerPo: boolean
}

export function parseMoveRule(value: unknown): MoveRule | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  return typeof v.stageId === 'string' && /^[0-9a-f-]{36}$/.test(v.stageId) && v.requireCustomerPo === true ? { stageId: v.stageId, requireCustomerPo: true } : null
}

/** `deal` is null for a pursuit being created: it cannot have a linked order yet. */
export async function assertMoveAllowed(t: Queryable, deal: { id: string; archivedAt: string | null } | null, toStageId: string): Promise<void> {
  const refuse = (message: string): never => {
    throw new HttpError(422, 'This move is not allowed.', { fields: { stageId: message } })
  }
  if (deal?.archivedAt) refuse('Restore this pursuit before moving it.')
  const { rows } = await t.query<{ value: unknown }>(`SELECT value FROM classification_config WHERE key = 'po_requirements'`)
  const rule = parseMoveRule(rows[0]?.value)
  if (rule && rule.stageId === toStageId && rule.requireCustomerPo) {
    const found = deal === null ? { rows: [] } : await t.query(
      `SELECT 1 FROM sales_orders o JOIN sales_order_customer_pos cp ON cp.order_id = o.id
        WHERE o.deal_id = $1 AND o.status <> 'cancelled' AND btrim(cp.customer_po_no) <> '' AND cp.customer_po_date IS NOT NULL LIMIT 1`,
      [deal.id],
    )
    if (!found.rows[0]) refuse('Link a sales order with a customer PO number and date to this pursuit before moving it to PO.')
  }
}
