/**
 * Rating rules for pursuits. They never guess: with no configured rule, or a missing input, the
 * answer is "unclassified". A missing margin is not a low margin and a missing amount is not a low
 * tier. The thresholds are business configuration held in classification_config, never in code.
 */
export type Rating = 'high' | 'medium' | 'low' | 'unclassified'
export const RATINGS: readonly Rating[] = ['high', 'medium', 'low', 'unclassified']

/** Profitability of a product line, from its expected margin in basis points. */
export interface ProfitabilityRule {
  highMinBp: number
  mediumMinBp: number
}

/** Customer amount tier. Only the pursuit's own amount is supported; other bases wait for the owner. */
export interface TierRule {
  basis: 'pursuit_amount'
  highMinMinor: number
  mediumMinMinor: number
}

/** Thresholds compare against whole basis points and whole centavos, so they must be whole numbers. */
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null)

/** A usable rule, or null when it is missing, malformed or contradictory. Null means unclassified. */
export function parseProfitability(value: unknown): ProfitabilityRule | null {
  const v = (value ?? {}) as Record<string, unknown>
  const high = num(v.highMinBp)
  const medium = num(v.mediumMinBp)
  return high !== null && medium !== null && high >= medium ? { highMinBp: high, mediumMinBp: medium } : null
}

export function parseTier(value: unknown): TierRule | null {
  const v = (value ?? {}) as Record<string, unknown>
  const high = num(v.highMinMinor)
  const medium = num(v.mediumMinMinor)
  // Cumulative customer sales need a reporting period the owner has not chosen: until then, unclassified.
  return v.basis === 'pursuit_amount' && high !== null && medium !== null && high >= medium && medium >= 0 ? { basis: 'pursuit_amount', highMinMinor: high, mediumMinMinor: medium } : null
}

export function rateMargin(bp: number | null, rule: ProfitabilityRule | null): Rating {
  if (bp === null || rule === null) return 'unclassified'
  return bp >= rule.highMinBp ? 'high' : bp >= rule.mediumMinBp ? 'medium' : 'low'
}

export function rateTier(amountMinor: number | null, rule: TierRule | null): Rating {
  if (amountMinor === null || rule === null) return 'unclassified'
  return amountMinor >= rule.highMinMinor ? 'high' : amountMinor >= rule.mediumMinMinor ? 'medium' : 'low'
}
