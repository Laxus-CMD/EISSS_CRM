import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AgingBar } from '@/components/charts/AgingBar'
import { BarList } from '@/components/charts/BarList'

const zero = { overdue: '0', today: '0', 'this-week': '0', later: '0' }

describe('BarList', () => {
  it('prints the exact figure on every row and scales bars to the largest value', () => {
    const { container } = render(
      <BarList
        label="Pipeline"
        rows={[
          { id: 'a', label: 'Qualified', value: 50, valueLabel: '50', meta: '2 deals' },
          { id: 'b', label: 'Proposal', value: 100, valueLabel: '100' },
        ]}
      />,
    )
    expect(screen.getByRole('list', { name: 'Pipeline' })).toBeInTheDocument()
    expect(screen.getByText('2 deals')).toBeInTheDocument()
    const widths = [...container.querySelectorAll<HTMLElement>('.bar-grow')].map((e) => e.style.width)
    expect(widths).toEqual(['50%', '100%'])
  })

  it('draws no bar, and no NaN, when every value is zero or invalid', () => {
    const { container } = render(
      <BarList
        label="Empty"
        rows={[
          { id: 'a', label: 'A', value: 0, valueLabel: 'No amount' },
          { id: 'b', label: 'B', value: Number.NaN, valueLabel: 'No amount' },
        ]}
      />,
    )
    const widths = [...container.querySelectorAll<HTMLElement>('.bar-grow')].map((e) => e.style.width)
    expect(widths).toEqual(['0%', '0%'])
    expect(container.innerHTML).not.toContain('NaN')
  })

  it('links a row when it has an href', () => {
    render(<BarList label="L" rows={[{ id: 'a', label: 'Qualified', value: 1, valueLabel: '1', href: '#/deals' }]} />)
    expect(screen.getByRole('link', { name: /Qualified/ })).toHaveAttribute('href', '#/deals')
  })
})

describe('AgingBar', () => {
  it('draws nothing when there is no money', () => {
    const { container } = render(<AgingBar amountMinor={zero} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('draws one segment per non-zero due group, in proportion', () => {
    const { container } = render(<AgingBar amountMinor={{ ...zero, overdue: '300', later: '100' }} />)
    const segs = [...container.querySelectorAll<HTMLElement>('.bar-grow-x')]
    expect(segs.map((s) => s.style.flexGrow)).toEqual(['300', '100'])
  })

  it('ignores malformed amounts instead of rendering NaN', () => {
    const { container } = render(<AgingBar amountMinor={{ ...zero, overdue: 'abc', today: '50' }} />)
    expect(container.querySelectorAll('.bar-grow-x')).toHaveLength(1)
    expect(container.innerHTML).not.toContain('NaN')
  })
})
