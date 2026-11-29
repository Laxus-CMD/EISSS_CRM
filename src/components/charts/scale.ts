/** A "nice" top of scale and four equal steps, so gridlines fall on round numbers. */
export function niceScale(max: number, steps = 4): { top: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { top: 1, ticks: [0, 0.25, 0.5, 0.75, 1] }
  const raw = max / steps
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const top = step * steps
  return { top, ticks: Array.from({ length: steps + 1 }, (_, i) => step * i) }
}

const UNITS: [number, string][] = [
  [1_000_000_000, 'B'],
  [1_000_000, 'M'],
  [1_000, 'K'],
]
const trim = (n: number) => String(Math.round(n * 10) / 10).replace(/\.0$/, '')

/** Compact pesos for an axis or a narrow label: ₱0, ₱250K, ₱1.2M. Input is centavos. */
export function compactPeso(minor: number): string {
  if (!Number.isFinite(minor)) return '₱0'
  const sign = minor < 0 ? '-' : ''
  const p = Math.abs(minor) / 100
  for (let i = 0; i < UNITS.length; i++) {
    const [d, s] = UNITS[i]!
    if (p < d) continue
    // 999,950 would round to "1000K": show it in the next unit up instead.
    if (Math.round((p / d) * 10) / 10 >= 1000 && i > 0) {
      const [d2, s2] = UNITS[i - 1]!
      return `${sign}₱${trim(p / d2)}${s2}`
    }
    return `${sign}₱${trim(p / d)}${s}`
  }
  return `${sign}₱${Math.round(p * 100) / 100}`
}

/** Lightness steps of the one chart hue, shared by the donut and its legend so they cannot drift. */
export const DONUT_STEPS = [96, 72, 54, 40, 30, 22]
