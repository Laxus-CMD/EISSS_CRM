import { formatMinorText, formatPeso } from '@shared/money'

/**
 * A headline amount: the figure in full ink, the currency symbol and the centavos a step quieter,
 * so the pesos carry the eye. The text content is exactly what formatPeso or formatMinorText give.
 */
export function BigMoney({ minor }: { minor: number | string }) {
  const text = typeof minor === 'string' ? formatMinorText(minor) : formatPeso(minor)
  const m = /^(\D*)([\d,]+)(\.\d+)?$/.exec(text)
  if (!m) return <span className="num">{text}</span>
  return (
    <span className="num">
      <span className="text-[0.62em] font-normal text-faint">{m[1]}</span>
      {m[2]}
      {m[3] ? <span className="text-[0.62em] font-normal text-faint">{m[3]}</span> : null}
    </span>
  )
}
