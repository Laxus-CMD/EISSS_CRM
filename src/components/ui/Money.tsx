import { formatMinorText, formatPeso } from '@shared/money'

/**
 * An amount, or a clear "No amount" when there is none. Never a made-up zero. Ledger amounts come
 * as text, since they can pass the largest safe number.
 */
export function Money({ minor, className }: { minor: number | string | null; className?: string }) {
  if (minor === null) return <span className={`text-faint ${className ?? ''}`}>No amount</span>
  return <span className={`num ${className ?? ''}`}>{typeof minor === 'string' ? formatMinorText(minor) : formatPeso(minor)}</span>
}

/** A total with what it covers: "₱12,500.00 across 3 deals (1 more has no amount)". */
export function Total({ totalMinor, deals, withAmount }: { totalMinor: number; deals: number; withAmount: number }) {
  const missing = deals - withAmount
  if (deals === 0) return <span className="text-muted">No deals</span>
  return (
    <span>
      <span className="num font-semibold">{withAmount ? formatPeso(totalMinor) : 'No amounts yet'}</span>
      <span className="text-xs text-muted">
        {' '}
        across {withAmount === 1 ? '1 deal' : `${withAmount} deals`}
        {missing ? ` (${missing === 1 ? '1 more has' : `${missing} more have`} no amount)` : ''}
      </span>
    </span>
  )
}
