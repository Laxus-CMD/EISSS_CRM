import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ColumnChart, type Column } from '@/components/charts/ColumnChart'
import { Donut } from '@/components/charts/Donut'
import { compactPeso, niceScale } from '@/components/charts/scale'

const col = (over: Partial<Column> & { id: string; value: number }): Column => ({ label: over.id, valueLabel: String(over.value), ...over })

describe('niceScale', () => {
  it('puts gridlines on round numbers above the largest value', () => {
    const { top, ticks } = niceScale(2_690_000)
    expect(top).toBeGreaterThanOrEqual(2_690_000)
    expect(ticks).toHaveLength(5)
    expect(ticks[0]).toBe(0)
    expect(ticks[4]).toBe(top)
  })

  it('gives a usable scale for zero, negative and invalid input', () => {
    for (const v of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { top, ticks } = niceScale(v)
      expect(top).toBe(1)
      expect(ticks.every(Number.isFinite)).toBe(true)
    }
  })
})

describe('compactPeso', () => {
  it('shortens centavos to thousands, millions and billions', () => {
    expect(compactPeso(0)).toBe('₱0')
    expect(compactPeso(25_000_00)).toBe('₱25K')
    expect(compactPeso(1_200_000_00)).toBe('₱1.2M')
    expect(compactPeso(3_000_000_000_00)).toBe('₱3B')
    // Rounding must not print 1000K, nor sign-less or fractional-peso nonsense.
    expect(compactPeso(99_995_000)).toBe('₱1M')
    expect(compactPeso(-500_000)).toBe('-₱5K')
    expect(compactPeso(25)).toBe('₱0.25')
    expect(compactPeso(Number.NaN)).toBe('₱0')
  })
})

describe('ColumnChart', () => {
  it('scales bar height to the largest value and describes each column in words', () => {
    const { container } = render(
      <ColumnChart
        label="Pipeline"
        formatTick={(n) => String(n)}
        columns={[col({ id: 'a', label: 'Qualified', value: 50, valueLabel: '₱50', caption: '2 deals', detail: ['40% of open value'] }), col({ id: 'b', label: 'Proposal', value: 100, valueLabel: '₱100' })]}
      />,
    )
    expect(screen.getByRole('group', { name: 'Pipeline' })).toBeInTheDocument()
    expect(screen.getByLabelText('Qualified: ₱50, 2 deals. 40% of open value')).toBeInTheDocument()
    const heights = [...container.querySelectorAll<HTMLElement>('.bar-grow-y')].map((e) => parseFloat(e.style.height))
    expect(heights[1]).toBeGreaterThan(heights[0]!)
    expect(heights[0]! / heights[1]!).toBeCloseTo(0.5, 2)
  })

  it('draws flat bars and no NaN for zero, negative and invalid values', () => {
    const { container } = render(
      <ColumnChart label="Empty" formatTick={(n) => String(n)} columns={[col({ id: 'a', value: 0, valueLabel: 'none' }), col({ id: 'b', value: -3, valueLabel: 'negative' }), col({ id: 'c', value: Number.NaN, valueLabel: 'invalid' })]} />,
    )
    expect([...container.querySelectorAll<HTMLElement>('.bar-grow-y')].map((e) => e.style.height)).toEqual(['0%', '0%', '0%'])
    expect(container.innerHTML).not.toContain('NaN')
  })

  it('shows the exact figure and the short one, so neither depends on hover', () => {
    render(<ColumnChart label="L" formatTick={(n) => String(n)} columns={[col({ id: 'a', value: 1, valueLabel: '₱1,234.00', shortLabel: '₱1.2K' })]} />)
    expect(screen.getAllByText('₱1,234.00').length).toBeGreaterThan(0)
    expect(screen.getAllByText('₱1.2K').length).toBeGreaterThan(0)
  })

  it('exposes each column once, as a focusable image named by its full sentence, inside a plain list', () => {
    const { container } = render(<ColumnChart label="L" formatTick={(n) => String(n)} columns={[col({ id: 'a', value: 5, label: 'Alpha', valueLabel: '₱5' }), col({ id: 'b', value: 9, label: 'Beta', valueLabel: '₱9' })]} />)
    const imgs = screen.getAllByRole('img')
    expect(imgs).toHaveLength(2)
    expect(imgs.every((i) => i.getAttribute('tabindex') === '0')).toBe(true)
    expect(container.querySelectorAll('ul > li')).toHaveLength(2)
    expect(container.querySelector('li[tabindex], li[role]')).toBeNull()
  })

  it('lets a single column render without an edge-alignment error', () => {
    const { container } = render(<ColumnChart label="One" formatTick={(n) => String(n)} columns={[col({ id: 'a', value: 5 })]} />)
    expect(container.querySelectorAll('li')).toHaveLength(1)
  })
})

describe('Donut', () => {
  it('draws one arc per non-zero segment, with the total in the centre', () => {
    const { container } = render(
      <Donut label="Owners" centerValue="12" centerLabel="open accounts" segments={[{ id: 'a', label: 'Ivy', value: 8 }, { id: 'b', label: 'Dana', value: 4 }, { id: 'c', label: 'None', value: 0 }]} />,
    )
    expect(screen.getByRole('img', { name: 'Owners' })).toBeInTheDocument()
    expect(container.querySelectorAll('.donut-arc')).toHaveLength(2)
    expect(container.textContent).toContain('12')
  })

  it('draws no arcs and no NaN when the total is zero', () => {
    const { container } = render(<Donut label="Empty" centerValue="0" centerLabel="x" segments={[{ id: 'a', label: 'A', value: 0 }, { id: 'b', label: 'B', value: Number.NaN }]} />)
    expect(container.querySelectorAll('.donut-arc')).toHaveLength(0)
    expect(container.innerHTML).not.toContain('NaN')
  })
})
