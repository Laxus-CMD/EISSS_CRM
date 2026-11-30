import type { MetricId } from '@/features/territory/model'

/** Millions of pesos, as reported: a figure and the letter M. */
export const fmtM = (n: number): string => `₱${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}M`
export const fmtPct = (n: number | null): string => (n === null ? 'n/a' : `${Math.round(n)}%`)

const SURFACE = 'var(--bg-surface)'
/** Land with no data, and the neutral middle of a diverging scale. */
const FAINT = `color-mix(in srgb, var(--text-primary) 8%, ${SURFACE})`
/** Hatched, so a territory with no figures cannot be read as one exactly on target. The pattern is defined in the map. */
export const NO_DATA_FILL = 'url(#terr-nodata)'
const LAND = `color-mix(in srgb, var(--text-primary) 14%, ${SURFACE})`
const LOW = `color-mix(in srgb, var(--status-warn) 50%, ${SURFACE})`
const HIGH = `color-mix(in srgb, var(--color-chart) 74%, ${SURFACE})`
const mix = (a: string, b: string, pctOfA: number) => `color-mix(in srgb, ${a} ${Math.round(Math.min(Math.max(pctOfA, 0), 100))}%, ${b})`

export interface Legend {
  kind: 'diverging' | 'sequential'
  title: string
  /** Some territory has no value, so the legend explains the hatching. */
  showNoData: boolean
  /** A CSS gradient, left to right. */
  gradient: string
  /** Labelled positions along the bar, 0 to 1. */
  ticks: { at: number; label: string }[]
  note: string
}

export interface ColourScale {
  fill: (value: number | null) => string
  legend: Legend
}

/** Attainment spans 60% to 140% with its centre at 100% (target met). */
const ATT_LO = 60
const ATT_HI = 140

/**
 * Colour for the chosen measure. Attainment is diverging, centred on meeting the target, so it
 * reads as a result against a goal. The rest are sequential on one hue, spanning the values shown,
 * so a bigger number is darker without implying it is better. The legend is built from the same
 * numbers as the fills, so it cannot disagree with the map.
 */
export function makeScale(metric: MetricId, values: (number | null)[], format: (n: number) => string = fmtM): ColourScale {
  if (metric === 'attainment') {
    return {
      fill: (v) => {
        if (v === null) return NO_DATA_FILL
        if (v <= 100) return mix(LOW, LAND, ((100 - Math.max(v, ATT_LO)) / (100 - ATT_LO)) * 100)
        return mix(HIGH, LAND, ((Math.min(v, ATT_HI) - 100) / (ATT_HI - 100)) * 100)
      },
      legend: {
        kind: 'diverging',
        showNoData: values.some((v) => v === null),
        title: 'Attainment against target',
        gradient: `linear-gradient(90deg, ${LOW}, ${LAND} 50%, ${HIGH})`,
        ticks: [
          { at: 0, label: `${ATT_LO}% or less` },
          { at: 0.5, label: '100% target' },
          { at: 1, label: `${ATT_HI}% or more` },
        ],
        note: 'Warm is below target, blue is above. Not a measure of volume.',
      },
    }
  }
  const defined = values.filter((v): v is number => v !== null && Number.isFinite(v))
  const lo = Math.min(...defined)
  const hi = Math.max(...defined)
  const t = (v: number) => (hi > lo ? (v - lo) / (hi - lo) : 0.5)
  const at = (u: number) => mix(`color-mix(in srgb, var(--color-chart) 76%, ${SURFACE})`, FAINT, 18 + u * 82)
  const title = metric === 'actual' ? 'Actual sales' : metric === 'target' ? 'Sales target' : 'Remaining target'
  return {
    fill: (v) => (v === null || !Number.isFinite(v) ? NO_DATA_FILL : at(t(v))),
    legend: {
      kind: 'sequential',
      showNoData: values.some((v) => v === null),
      title,
      gradient: `linear-gradient(90deg, ${at(0)}, ${at(1)})`,
      ticks: defined.length ? [{ at: 0, label: format(lo) }, { at: 1, label: format(hi) }] : [],
      note: metric === 'actual' ? 'Volume only: a darker territory sold more, not necessarily better against its target.' : 'Scale spans the territories shown.',
    },
  }
}
