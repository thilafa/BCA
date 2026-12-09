import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { PlanStop } from '@core/plan/buildPlan'
import { StopList, type StopListProps } from '../../src/client/components/route/StopList'
import { LOCATIONS, line, planView } from './bcaFixtures'

// Polish 1 §7: the compact stop card — number (drag handle) | name, PICK | DROP, contract link | ▲ ▼

const renderList = (over: Partial<StopListProps> = {}) =>
  render(
    <StopList
      stops={planView().stops}
      locationById={new Map(LOCATIONS.map((l) => [l.id, l]))}
      nextIndex={0}
      onReorder={() => {}}
      onToggleElevator={() => {}}
      {...over}
    />
  )
const cards = (): HTMLElement[] => screen.getAllByRole('listitem').filter((li) => li.classList.contains('stop-card'))
const side = (card: HTMLElement, which: 'pick' | 'drop'): HTMLElement => card.querySelector<HTMLElement>(`.stop-side.${which}`)!

describe('stop card: PICK | DROP blocks', () => {
  it('shows the SCU and the box count of each side, and a muted — on a side where nothing moves', () => {
    renderList()
    const [pickup, dest] = cards()
    const pick = side(pickup!, 'pick')
    expect(within(pick).getByText('PICK')).toHaveClass('side-label')
    expect(pick.querySelector('.side-scu')).toHaveTextContent(/^64$/)
    expect(pick.querySelector('.side-scu')).not.toHaveClass('none')
    expect(pick.querySelector('.side-boxes')).toHaveTextContent(/^4 BOX$/)
    const drop = side(pickup!, 'drop')
    expect(within(drop).getByText('DROP')).toHaveClass('side-label')
    expect(drop.querySelector('.side-scu')).toHaveTextContent(/^—$/)
    expect(drop.querySelector('.side-scu')).toHaveClass('none')
    expect(drop.querySelector('.side-boxes')).toBeNull()
    // the destination stop: the other way round
    expect(side(dest!, 'pick').querySelector('.side-scu')).toHaveTextContent(/^—$/)
    expect(side(dest!, 'drop').querySelector('.side-scu')).toHaveTextContent(/^64$/)
    expect(side(dest!, 'drop').querySelector('.side-boxes')).toHaveTextContent(/^4 BOX$/)
  })

  it('counts boxes from the plan box split, not legs: two lines of 2 and 3 boxes are 5 BOX', () => {
    const [first] = planView().stops
    renderList({ stops: [{ ...first!, picks: [line({ boxes: [16, 16], scu: 32 }), line({ contractId: 'C2', boxes: [8, 8, 8], scu: 24 })] }] })
    expect(side(cards()[0]!, 'pick').querySelector('.side-scu')).toHaveTextContent(/^56$/)
    expect(side(cards()[0]!, 'pick').querySelector('.side-boxes')).toHaveTextContent(/^5 BOX$/)
  })

  it('tags a side EST in amber on its label line ("PICK · EST") only when an amount on it is an estimate', () => {
    const [first] = planView().stops
    renderList({ stops: [{ ...first!, picks: [line(), line({ legId: 'C1:0~p1', boxes: [8], scu: 8, estimated: true })], drops: [line({ objectiveId: 'C9:0' })] }] })
    const pick = side(cards()[0]!, 'pick')
    // the SCU shows the estimate
    expect(pick.querySelector('.side-scu')).toHaveTextContent(/^72$/)
    const est = within(pick).getByText('EST')
    expect(est).toHaveClass('side-est', 'amber')
    expect(est.closest('.side-label')).toHaveTextContent(/^PICK · EST$/)
    // the box line is just the count
    expect(pick.querySelector('.side-boxes')).toHaveTextContent(/^5 BOX$/)
    const drop = side(cards()[0]!, 'drop')
    expect(within(drop).queryByText('EST')).toBeNull()
    expect(drop.querySelector('.side-label')).toHaveTextContent(/^DROP$/)
  })

  it('shows no EST anywhere when every amount is known', () => {
    renderList()
    expect(screen.queryByText('EST')).toBeNull()
  })

  it('no longer shows the load after the stop over the capacity, nor leg counts', () => {
    const [a, b] = planView().stops
    renderList({ stops: [{ ...a!, loadAfter: 224, loadRange: { min: 224, max: 310 } }, b!] })
    const text = cards()
      .map((c) => c.textContent)
      .join(' ')
    expect(text).not.toMatch(/224/)
    expect(text).not.toMatch(/310/)
    expect(text).not.toMatch(/\/\s*(\d|—)/)
    expect(text).not.toMatch(/PICK \d|DROP \d/)
  })
})

describe('stop card: name and elevator on one line', () => {
  it('ellipsizes the name with the full text in its title, the small elevator icon right after it', () => {
    renderList()
    const title = cards()[0]!.querySelector('.stop-title')!
    const name = within(title as HTMLElement).getByText('Port Tressler')
    expect(name).toHaveClass('stop-name')
    expect(name).toHaveAttribute('title', 'Port Tressler')
    const badge = within(title as HTMLElement).getByRole('button', { name: 'EXTERNAL FREIGHT ELEVATOR' })
    expect(badge).toHaveClass('compact')
    expect(badge.querySelector('svg')).toHaveAttribute('width', '14')
  })

  it('the elevator still toggles its override', () => {
    const onToggleElevator = vi.fn()
    renderList({ onToggleElevator })
    fireEvent.keyDown(within(cards()[0]!).getByRole('button', { name: 'EXTERNAL FREIGHT ELEVATOR' }), { key: 'Enter' })
    expect(onToggleElevator).toHaveBeenCalledWith('tressler', true)
  })
})

describe('stop card: the contract link line', () => {
  const titles = (id: string): string => `TITLE ${id}`

  it('one contract: an underlined link with its title that opens the contract panel', () => {
    const onOpenContract = vi.fn()
    renderList({ contractTitle: titles, onOpenContract })
    const link = within(cards()[0]!).getByRole('button', { name: 'Open contract TITLE C1' })
    expect(link).toHaveClass('stop-link')
    expect(link).toHaveTextContent(/^TITLE C1$/)
    expect(link).toHaveAttribute('title', 'TITLE C1')
    fireEvent.click(link)
    expect(onOpenContract).toHaveBeenCalledWith('C1')
    expect(screen.queryByText(/CONTRACTS ›/)).toBeNull()
  })

  it('one contract that picks and drops at the same stop is still one contract link', () => {
    const [first] = planView().stops
    renderList({ stops: [{ ...first!, picks: [line({ objectiveId: 'C1:1' })], drops: [line()] }], contractTitle: titles, onOpenContract: () => {} })
    expect(within(cards()[0]!).getByRole('button', { name: 'Open contract TITLE C1' })).toHaveClass('stop-link')
    expect(screen.queryByText(/CONTRACTS ›/)).toBeNull()
  })

  it('several contracts: "N CONTRACTS ›" opens the chooser, and a contract there opens its panel', () => {
    const onOpenContract = vi.fn()
    const [first] = planView().stops
    renderList({
      stops: [{ ...first!, picks: [line({ contractId: 'C1' }), line({ contractId: 'C2' })], drops: [line({ contractId: 'C3' })] }],
      contractTitle: titles,
      onOpenContract
    })
    const more = screen.getByRole('button', { name: 'Show 3 contracts' })
    expect(more).toHaveClass('stop-link')
    expect(more).toHaveTextContent('3 CONTRACTS ›')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /^Open contract/ })).toBeNull()
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('button', { name: /^Open contract/ })).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Open contract TITLE C3' }))
    expect(onOpenContract).toHaveBeenCalledWith('C3')
    // a second tap closes it
    fireEvent.click(more)
    expect(screen.queryByRole('button', { name: /^Open contract/ })).toBeNull()
  })

  it('MAY NOT FIT sits on the link line in amber, only on the stop whose worst case does not fit', () => {
    const [a, b] = planView().stops
    renderList({ stops: [a!, { ...b!, mayNotFit: true }], contractTitle: titles, onOpenContract: () => {} })
    const [first, second] = cards()
    expect(within(first!).queryByText('MAY NOT FIT')).toBeNull()
    const chip = within(second!).getByText('MAY NOT FIT')
    expect(chip).toHaveClass('chip', 'amber')
    expect(chip.closest('.stop-links')).not.toBeNull()
  })

  it('NO MAP POSITION stays on the link line', () => {
    renderList({ unplaced: [2] })
    expect(within(cards()[1]!).getByText('NO MAP POSITION').closest('.stop-links')).not.toBeNull()
    expect(within(cards()[0]!).queryByText('NO MAP POSITION')).toBeNull()
  })
})

describe('stop card: reorder', () => {
  const three = (): PlanStop[] => {
    const [a, b] = planView().stops
    return [a!, b!, { ...a!, locationId: 'everus' }]
  }

  it('the large stop number is the drag handle (no separate ⠿ handle), dropped over another card it reorders', () => {
    const onReorder = vi.fn()
    renderList({ stops: three(), onReorder })
    cards().forEach((card, i) => {
      card.getBoundingClientRect = () => ({ top: i * 100, height: 100, bottom: i * 100 + 100, left: 0, right: 0, width: 0, x: 0, y: i * 100, toJSON: () => ({}) })
    })
    const handle = screen.getByRole('button', { name: 'Drag stop 1 to reorder' })
    expect(handle).toHaveClass('stop-number', 'touch-target')
    expect(handle).toHaveTextContent(/^1$/)
    expect(screen.queryByText('⠿')).toBeNull()
    fireEvent.pointerDown(handle, { pointerId: 1 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 250 })
    expect(cards()[0]).toHaveClass('dragging')
    expect(cards()[2]).toHaveClass('drop-target')
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 250 })
    expect(onReorder).toHaveBeenCalledWith(0, 2)
  })

  it('▲ and ▼ move a stop by one', () => {
    const onReorder = vi.fn()
    renderList({ stops: three(), onReorder })
    fireEvent.click(screen.getByRole('button', { name: 'Move stop 2 up' }))
    expect(onReorder).toHaveBeenLastCalledWith(1, 0)
    fireEvent.click(screen.getByRole('button', { name: 'Move stop 2 down' }))
    expect(onReorder).toHaveBeenLastCalledWith(1, 2)
    expect(screen.getByRole('button', { name: 'Move stop 1 up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move stop 3 down' })).toBeDisabled()
  })

  it('tapping the number does not select the stop on the map; tapping the card does', () => {
    const onSelect = vi.fn()
    renderList({ onSelect })
    fireEvent.click(screen.getByRole('button', { name: 'Drag stop 2 to reorder' }))
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.click(cards()[1]!.querySelector('.stop-sides')!)
    expect(onSelect).toHaveBeenCalledWith(1)
  })

  it('the stop name is a button that selects the stop, so a keyboard reaches it (no button inside a button)', () => {
    const onSelect = vi.fn()
    renderList({ onSelect })
    // its name is the stop's own name (what the card shows), so a screen reader says what a sighted user reads
    const name = within(cards()[1]!).getByRole('button', { name: cards()[1]!.querySelector('.stop-name')!.textContent! })
    expect(name).toHaveClass('stop-name')
    expect(name.querySelector('button')).toBeNull()
    expect(name.closest('button')).toBe(name)
    fireEvent.click(name)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(1)
  })

  it('without onSelect the stop name stays plain text', () => {
    renderList()
    expect(cards()[0]!.querySelector('.stop-name')!.tagName).toBe('SPAN')
  })

  it('a drag that loses its pointer capture ends like a cancelled one', () => {
    const onReorder = vi.fn()
    renderList({ stops: three(), onReorder })
    const handle = screen.getByRole('button', { name: 'Drag stop 1 to reorder' })
    fireEvent.pointerDown(handle, { pointerId: 1 })
    expect(cards()[0]).toHaveClass('dragging')
    fireEvent.lostPointerCapture(handle, { pointerId: 1 })
    expect(cards()[0]).not.toHaveClass('dragging')
    expect(onReorder).not.toHaveBeenCalled()
  })
})

describe('stop card: kept', () => {
  it('the next stop is highlighted and every card wears its location color', () => {
    renderList({ nextIndex: 1 })
    const [first, second] = cards()
    expect(second).toHaveClass('next')
    expect(first).not.toHaveClass('next')
    expect(first!.style.getPropertyValue('--tag')).not.toBe('')
  })
})
