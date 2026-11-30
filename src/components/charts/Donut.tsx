export interface DonutSegment {
  id: string
  label: string
  value: number
}

import { DONUT_STEPS } from '@/components/charts/scale'

/**
 * A part-to-whole ring for shares that really sum to a whole. Pure SVG on a fixed viewBox, so it
 * measures nothing. Draws nothing when the total is zero. Each arc has a <title> for hover.
 */
export function Donut({ segments, centerValue, centerLabel, label }: { segments: DonutSegment[]; centerValue: string; centerLabel: string; label: string }) {
  const parts = segments.map((s) => ({ ...s, v: Number.isFinite(s.value) && s.value > 0 ? s.value : 0 }))
  const total = parts.reduce((s, p) => s + p.v, 0)
  const R = 46
  const C = 2 * Math.PI * R
  const gap = parts.filter((p) => p.v > 0).length > 1 ? 3 : 0
  const starts = parts.map((_, i) => parts.slice(0, i).reduce((s, p) => s + (total > 0 ? (p.v / total) * C : 0), 0))
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label={label} className="block size-full">
      <circle cx="60" cy="60" r={R} fill="none" stroke="var(--color-chart-track)" strokeWidth="11" />
      {total > 0
        ? parts.map((p, i) => {
            if (p.v <= 0) return null
            const len = (p.v / total) * C
            return (
              <circle
                key={p.id}
                cx="60"
                cy="60"
                r={R}
                fill="none"
                strokeWidth="11"
                strokeLinecap="butt"
                stroke={`color-mix(in srgb, var(--color-chart) ${DONUT_STEPS[Math.min(i, DONUT_STEPS.length - 1)]}%, var(--bg-surface))`}
                strokeDasharray={`${Math.max(len - gap, 0.5)} ${C}`}
                strokeDashoffset={-starts[i]!}
                transform="rotate(-90 60 60)"
                className="donut-arc"
              >
                <title>{`${p.label}: ${p.v} (${Math.round((p.v / total) * 100)}%)`}</title>
              </circle>
            )
          })
        : null}
      <text x="60" y="58" textAnchor="middle" className="num fill-ink" style={{ fontSize: 22, fontWeight: 500, letterSpacing: '-0.03em' }}>
        {centerValue}
      </text>
      <text x="60" y="74" textAnchor="middle" className="fill-faint" style={{ fontSize: 9.5 }}>
        {centerLabel}
      </text>
    </svg>
  )
}
