import { describe, expect, it } from 'vitest'
import { AMBIGUOUS, PROVINCES, TERRITORY_IDS } from '@/features/territory/geo/assignments'
import { GEO } from '@/features/territory/geo/territories.generated'
import { selectionFromSlug, slugOf, TERRITORIES, type Snapshot } from '@/features/territory/model'
import { fmtM, makeScale } from '@/features/territory/scales'
import { fitCamera } from '@/features/territory/camera'
import { attainmentCheck, deriveView } from '@/features/territory/view'
import { parseRoute } from '@/lib/route'

// Invented figures only. The company's real snapshot must never appear in this repository.
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  id: 's',
  periodLabel: 'Test period',
  basis: 'Test basis',
  unit: 'PHP million',
  source: 'Test',
  asOf: null,
  synthetic: true,
  rows: [
    { territory: 'TL1', targetM: 100, actualM: 80, reportedPct: 80 },
    { territory: 'TL2', targetM: 40, actualM: 44, reportedPct: 110 },
    { territory: 'TL3', targetM: 30, actualM: 19, reportedPct: 61 },
  ],
  nationwide: { targetM: 170, actualM: 143, reportedPct: 84 },
  ...over,
})

describe('generated geography', () => {
  it('has exactly three unified territories, each with real drawing data and a label point inside the canvas', () => {
    expect(Object.keys(GEO.territories).sort()).toEqual([...TERRITORY_IDS])
    for (const id of TERRITORY_IDS) {
      const t = GEO.territories[id]
      expect(t.d.length).toBeGreaterThan(2000)
      expect(t.d.startsWith('M')).toBe(true)
      expect(t.centroid[0]).toBeGreaterThan(0)
      expect(t.centroid[0]).toBeLessThan(GEO.width)
      expect(t.centroid[1]).toBeLessThan(GEO.height)
      expect(t.islands).toBeGreaterThan(10)
    }
  })

  it('stays within its size budget, so it does not weigh down the page', () => {
    const chars = TERRITORY_IDS.reduce((s, id) => s + GEO.territories[id].d.length, 0)
    expect(chars).toBeLessThan(70_000)
  })

  it('places Luzon north of Visayas north of Mindanao', () => {
    expect(GEO.territories.TL1.centroid[1]).toBeLessThan(GEO.territories.TL2.centroid[1])
    expect(GEO.territories.TL2.centroid[1]).toBeLessThan(GEO.territories.TL3.centroid[1])
  })

  it('carries its provenance and the attribution the licence requires', () => {
    expect(GEO.provenance.licence).toContain('CC BY 3.0 IGO')
    expect(GEO.provenance.attribution).toContain('geoBoundaries')
    expect(GEO.provenance.sourceSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(GEO.provenance.provinces).toBe(87)
  })

  it('assigns every province to exactly one territory and says the assignment is unconfirmed', () => {
    const all = TERRITORY_IDS.flatMap((id) => PROVINCES[id])
    expect(all).toHaveLength(87)
    expect(new Set(all).size).toBe(87)
    expect(AMBIGUOUS.every((p) => all.includes(p))).toBe(true)
    expect(GEO.provenance.assignmentNote).toMatch(/not confirmed/i)
  })
})

describe('selection and the URL', () => {
  it('maps slugs to territories and back', () => {
    expect(TERRITORIES.map((t) => slugOf(t.id))).toEqual(['luzon', 'visayas', 'mindanao'])
    expect(slugOf('all')).toBeUndefined()
    expect(selectionFromSlug('visayas')).toEqual({ selection: 'TL2', known: true })
    expect(selectionFromSlug(undefined)).toEqual({ selection: 'all', known: true })
  })

  it('treats an unknown slug as nationwide and says it was not recognised', () => {
    expect(selectionFromSlug('atlantis')).toEqual({ selection: 'all', known: false })
  })

  it('reads the territory out of a route hash', () => {
    expect(parseRoute('#/territory/luzon')).toEqual({ page: 'territory', tab: 'luzon' })
    expect(parseRoute('#/territory')).toEqual({ page: 'territory' })
  })

  it('looks at the whole country for nationwide and closer for a territory', () => {
    expect(fitCamera('all').k).toBe(1)
    expect(fitCamera('TL2').k).toBeGreaterThan(fitCamera('TL1').k)
    expect(fitCamera('TL3').k).toBeGreaterThan(1)
  })
})

describe('attainmentCheck', () => {
  it('finds no discrepancy when reported and calculated agree', () => {
    const c = attainmentCheck(80, 100, 80)
    expect(c).toMatchObject({ computedPct: 80, discrepancy: false })
  })

  it('flags a reported figure that differs from the rounded figures, and says whether rounding could explain it', () => {
    const c = attainmentCheck(19, 30, 61)
    expect(c.computedPct).toBe(63)
    expect(c.discrepancy).toBe(true)
    expect(c.withinRounding).toBe(true)
    expect(attainmentCheck(19, 30, 50).withinRounding).toBe(false)
  })

  it('uses exact rounding bounds, with both figures rounded, and is not generous by whole points', () => {
    // 19 of 30 could truly be 18.5 of 30.5 up to 19.5 of 29.5: about 60.7% to 66.1%.
    expect(attainmentCheck(19, 30, 61).withinRounding).toBe(true)
    expect(attainmentCheck(19, 30, 68).withinRounding).toBe(false)
    expect(attainmentCheck(19, 30, 61).withinRounding).toBe(true)
    expect(attainmentCheck(19, 30, 60).withinRounding).toBe(false)
    expect(attainmentCheck(19, 30, 59).withinRounding).toBe(false)
  })

  it('does not invent attainment where there is no target', () => {
    expect(attainmentCheck(5, 0, null)).toMatchObject({ computedPct: null, discrepancy: false })
  })
})

describe('deriveView', () => {
  it('uses each territory’s own row, and the reported figure as the one shown', () => {
    const v = deriveView(snap(), 'TL3', 'attainment')
    expect(v.focus.id).toBe('TL3')
    expect(v.focus.attainmentPct).toBe(61)
    expect(v.focus.attainmentSource).toBe('reported')
    expect(v.focus.check.computedPct).toBe(63)
    expect(v.focus.remainingM).toBe(11)
  })

  it('shows the nationwide line as reported for nationwide, and never splits it across territories', () => {
    const v = deriveView(snap(), 'all', 'actual')
    expect(v.focus.actualM).toBe(143)
    expect(v.focus.attainmentPct).toBe(84)
    expect(v.rows.reduce((s, r) => s + r.actualM, 0)).toBe(143)
  })

  it('calculates contribution from the rows against the nationwide actual', () => {
    const v = deriveView(snap(), 'all', 'actual')
    expect(v.rows[0]!.contributionPct).toBeCloseTo((80 / 143) * 100, 5)
  })

  it('always carries an unassigned bucket, zero when the report places everything', () => {
    expect(deriveView(snap(), 'all', 'actual').unassigned).toEqual({ targetM: 0, actualM: 0 })
    const withUnassigned = snap({ rows: [...snap().rows, { territory: 'unassigned', targetM: 0, actualM: 7, reportedPct: null }], nationwide: { targetM: 170, actualM: 150, reportedPct: null } })
    expect(deriveView(withUnassigned, 'all', 'actual').unassigned.actualM).toBe(7)
  })

  it('flags territory rows that do not add up to the nationwide line, rather than adjusting either', () => {
    expect(deriveView(snap(), 'all', 'actual').nationwide.sumsMatchReport).toBe(true)
    const off = deriveView(snap({ nationwide: { targetM: 170, actualM: 999, reportedPct: 84 } }), 'all', 'actual')
    expect(off.nationwide.sumsMatchReport).toBe(false)
    expect(off.focus.actualM).toBe(999)
  })

  it('marks a territory missing from the snapshot as not present, so its zero is never shown as a figure', () => {
    const v = deriveView(snap({ rows: [{ territory: 'TL1', targetM: 100, actualM: 80, reportedPct: 80 }] }), 'TL2', 'actual')
    expect(v.focus.present).toBe(false)
    expect(v.rows.map((r) => r.present)).toEqual([true, false, false])
  })

  it('compares decimal totals with a tolerance, not exact equality', () => {
    const s = snap({ rows: [{ territory: 'TL1', targetM: 100.1, actualM: 80.2, reportedPct: 80 }, { territory: 'TL2', targetM: 40.2, actualM: 44.4, reportedPct: 110 }, { territory: 'TL3', targetM: 29.7, actualM: 18.4, reportedPct: 62 }], nationwide: { targetM: 170, actualM: 143, reportedPct: 84 } })
    expect(deriveView(s, 'all', 'actual').nationwide.sumsMatchReport).toBe(true)
  })

  it('has no value for a territory missing from the snapshot, and no invented zero attainment', () => {
    const v = deriveView(snap({ rows: [{ territory: 'TL1', targetM: 100, actualM: 80, reportedPct: 80 }] }), 'TL2', 'attainment')
    expect(v.focus.attainmentPct).toBeNull()
    expect(v.values.TL2).toBeNull()
  })
})

describe('colour scales', () => {
  it('colours attainment on a diverging scale and says what its centre means', () => {
    const s = makeScale('attainment', [80, 110, 61])
    expect(s.legend.kind).toBe('diverging')
    expect(s.legend.ticks.map((t) => t.label)).toEqual(['60% or less', '100% target', '140% or more'])
    expect(s.fill(80)).not.toBe(s.fill(110))
    // No figures is drawn hatched, so it cannot be read as a territory exactly on target.
    expect(s.fill(null)).toBe('url(#terr-nodata)')
    expect(s.fill(null)).not.toBe(s.fill(100))
    expect(makeScale('attainment', [80, null]).legend.showNoData).toBe(true)
    expect(makeScale('attainment', [80, 110, 61]).legend.showNoData).toBe(false)
  })

  it('keeps volume apart from performance in the legend', () => {
    const s = makeScale('actual', [80, 44, 19])
    expect(s.legend.kind).toBe('sequential')
    expect(s.legend.note).toMatch(/not necessarily better/i)
    expect(s.legend.ticks.map((t) => t.label)).toEqual([fmtM(19), fmtM(80)])
  })

  it('copes with equal or missing values without NaN', () => {
    const s = makeScale('target', [50, 50, null])
    expect(s.fill(50)).not.toContain('NaN')
    expect(makeScale('actual', [null, null]).legend.ticks).toEqual([])
  })
})
