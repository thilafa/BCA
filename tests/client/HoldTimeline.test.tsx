import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { HoldTimeline } from '../../src/client/components/route/HoldTimeline'
import { planView } from './bcaFixtures'

const stops = (): ReturnType<typeof planView>['stops'] => {
  const [a, b] = planView().stops
  return [
    { ...a!, loadPct: 0.5, flags: [] },
    { ...b!, loadPct: 0.95, flags: ['near-full'] },
    { ...b!, loadPct: 0.02, flags: ['near-empty'] }
  ]
}

describe('HoldTimeline', () => {
  it('renders one bar per stop with height proportional to loadPct', () => {
    render(<HoldTimeline stops={stops()} capacity={696} />)
    const bars = screen.getAllByTestId('hold-bar')
    expect(bars).toHaveLength(3)
    expect(bars[0]!.querySelector('.hold-fill')).toHaveStyle({ height: '50%' })
    expect(bars[1]!.querySelector('.hold-fill')).toHaveStyle({ height: '95%' })
  })

  it('draws each fill inside a fixed track with the stop number under it', () => {
    render(<HoldTimeline stops={stops()} capacity={696} />)
    screen.getAllByTestId('hold-bar').forEach((bar, i) => {
      const [track, index] = Array.from(bar.children)
      expect(track).toHaveClass('hold-track')
      expect(track!.querySelector('.hold-fill')).not.toBeNull()
      expect(index).toHaveClass('hold-index')
      expect(index).toHaveTextContent(String(i + 1))
    })
  })

  it('marks near-full and near-empty stops and clamps overfull loads', () => {
    const s = stops()
    s[0] = { ...s[0]!, loadPct: 1.4 }
    render(<HoldTimeline stops={s} capacity={696} />)
    const bars = screen.getAllByTestId('hold-bar')
    expect(bars[1]).toHaveClass('near-full')
    expect(bars[2]).toHaveClass('near-empty')
    expect(bars[0]!.querySelector('.hold-fill')).toHaveStyle({ height: '100%' })
  })

  it('NO SHIP SELECTED replaces the bars inside the section', () => {
    const { container } = render(<HoldTimeline stops={stops()} capacity={null} />)
    const section = container.querySelector('section[aria-label="Hold timeline"]')!
    expect(section.querySelector('ol')).toBeNull()
    const note = section.querySelector('p.hold-noship')
    expect(note).toHaveTextContent('NO SHIP SELECTED')
    expect(note).toHaveClass('label', 'amber')
    expect(screen.queryAllByTestId('hold-bar')).toHaveLength(0)
  })

  it('with no stops shows 4 empty placeholder bars', () => {
    render(<HoldTimeline stops={[]} capacity={696} />)
    const bars = screen.getAllByTestId('hold-bar-placeholder')
    expect(bars).toHaveLength(4)
    for (const bar of bars) {
      expect(bar).toHaveClass('hold-bar', 'placeholder')
      expect(bar.querySelector('.hold-fill')).toBeNull()
    }
    expect(screen.queryAllByTestId('hold-bar')).toHaveLength(0)
  })
})
