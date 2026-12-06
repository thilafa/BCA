import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import css from '../../src/client/theme.css?raw'
import type { BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { DestinationChips } from '../../src/client/components/hold/DestinationChips'
import { useBca } from '../../src/client/BcaProvider'
import { locationColorVar } from '../../src/client/components/locationColors'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

// Polish 3: the destination legend is a row of chips over the 3D view (the only list of destinations in the hold):
// colour, name, box count, NEXT on the next drop-off. Hover brightens a destination's boxes; a click pins them.

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
const canvas = vi.hoisted(() => ({ props: [] as HoldCanvasProps[] }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({
  LazyHoldCanvas: (props: HoldCanvasProps) => {
    canvas.props.push(props)
    return <div data-testid="hold-canvas" />
  }
}))
const last = (): HoldCanvasProps => canvas.props[canvas.props.length - 1]!

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  canvas.props = []
})

const ship: ShipHold = {
  ship: 'Test', totalScu: 256, loadableScu: 256, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 8, l: 16, h: 4, scu: 256, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const at = (boxId: string, i: number): BoxPlacement => ({ boxId, bayId: 'bay', x: (i % 4) * 2, y: 0, z: Math.floor(i / 4) * 4, w: 2, l: 4, h: 2, rotated: false })

/** the next stop loads C1 (4 boxes) for Seraphim, dropped first (A), and C2 (3 boxes) for Everus (B); AFTER LOADING holds all 7 */
function twoDropOffs(): { stops: PlanStop[]; hold: HoldView } {
  const [pickStop, dropStop] = planView().stops as [PlanStop, PlanStop]
  const c2 = { contractId: 'C2', objectiveId: 'C2:0', scu: 40, boxes: [24, 8, 8], commodity: 'Gold' }
  const stops = [{ ...pickStop, picks: [line(), line(c2)] }, { ...dropStop, drops: [line()] }, { ...dropStop, locationId: 'everus', drops: [line(c2)] }]
  const view = holdViewOf(stops)
  const steps = view.steps.map((s, i) => (i === 0 ? { ...s, placements: s.load.map(at) } : s))
  return { stops, hold: { ...view, hold: ship, steps, boxes: view.boxes.map((b) => ({ ...b, destId: b.objectiveId === 'C2:0' ? 'everus' : 'seraphim' })) } }
}
const c2Contract = contract({ id: 'C2', title: 'CX-3000', objectives: [objective({ id: 'C2:0', scuTotal: 40, commodity: 'Gold', destination: 'everus' })] })
const A = ['C1:0#0', 'C1:0#1', 'C1:0#2', 'C1:0#3']
const B = ['C2:0#0', 'C2:0#1', 'C2:0#2']

function open(): void {
  const { stops, hold } = twoDropOffs()
  vi.mocked(useBca).mockReturnValue(bcaApi({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract(), C2: c2Contract } }))
  render(<HoldScreen />)
  fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
}
const legend = (): HTMLElement => screen.getByRole('navigation', { name: 'Destinations' })
const chips = (): HTMLElement[] => within(legend()).getAllByRole('button')
const chip = (name: RegExp): HTMLElement => within(legend()).getByRole('button', { name })
const bright = (): string[] => [...(last().bright ?? [])].sort()
const mouse = { pointerType: 'mouse' }

describe('destination chips over the 3D hold (Polish 3)', () => {
  it('one chip per destination on view, in drop order: colour, letter, name (full in its title), box count; NEXT on the next drop-off', () => {
    open()
    expect(chips()).toHaveLength(2)
    const [a, b] = chips() as [HTMLElement, HTMLElement]
    expect(a).toHaveTextContent('Seraphim Station')
    expect(a).toHaveAttribute('title', 'A · Seraphim Station · 4 BOXES · NEXT DROP-OFF')
    expect(a.querySelector('.hold-chip-count')).toHaveTextContent(/^4$/)
    expect(a.querySelector('.hold-chip-next')).toHaveTextContent('NEXT')
    expect((a.querySelector('.hold-chip-swatch') as HTMLElement).style.background).toBe(locationColorVar('seraphim'))
    expect(b).toHaveTextContent('Everus Harbor')
    expect(b.querySelector('.hold-chip-count')).toHaveTextContent(/^3$/)
    expect(b.querySelector('.hold-chip-next')).toBeNull()
  })

  it('hover brightens that destination only while the pointer stays; nothing fades', () => {
    open()
    fireEvent.pointerEnter(chip(/Everus/), mouse)
    expect(bright()).toEqual(B)
    expect(last().fadeOthers).toBe(false)
    fireEvent.pointerLeave(chip(/Everus/), mouse)
    expect(bright()).toEqual([])
  })

  it('a click pins it (the chip pressed, the rest faded); the same chip again unpins; another chip moves the pin; Esc unpins', () => {
    open()
    fireEvent.click(chip(/Seraphim/))
    expect(chip(/Seraphim/)).toHaveAttribute('aria-pressed', 'true')
    expect(bright()).toEqual(A)
    expect(last().fadeOthers).toBe(true)
    fireEvent.click(chip(/Seraphim/))
    expect(chip(/Seraphim/)).toHaveAttribute('aria-pressed', 'false')
    expect(last().fadeOthers).toBe(false)
    fireEvent.click(chip(/Seraphim/))
    fireEvent.click(chip(/Everus/))
    expect(bright()).toEqual(B)
    expect(chip(/Seraphim/)).toHaveAttribute('aria-pressed', 'false')
    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(bright()).toEqual([])
    expect(chip(/Everus/)).toHaveAttribute('aria-pressed', 'false')
  })

  it('while pinned, hovering another chip brightens it too and the pin stays', () => {
    open()
    fireEvent.click(chip(/Seraphim/))
    fireEvent.pointerEnter(chip(/Everus/), mouse)
    expect(bright()).toEqual([...A, ...B].sort())
    expect(last().fadeOthers).toBe(true)
  })

  it('the lists and the chips share one pin', () => {
    open()
    const load = screen.getByRole('region', { name: 'LOAD HERE' })
    const groupB = within(load).getAllByRole('button').find((b) => b.classList.contains('check-group-body') && b.querySelector('.group-letter')?.textContent === 'B')!
    fireEvent.click(chip(/Seraphim/))
    // opening a list group moves the pin there
    fireEvent.click(groupB)
    expect(bright()).toEqual(B)
    expect(chip(/Seraphim/)).toHaveAttribute('aria-pressed', 'false')
    // and a chip takes it back
    fireEvent.click(chip(/Seraphim/))
    expect(bright()).toEqual(A)
  })

  it('a pin whose boxes are not on view fades nothing (a group pinned, then BEFORE / AFTER switched)', () => {
    open()
    const load = screen.getByRole('region', { name: 'LOAD HERE' })
    const groupB = within(load).getAllByRole('button').find((b) => b.classList.contains('check-group-body') && b.querySelector('.group-letter')?.textContent === 'B')!
    fireEvent.click(groupB)
    expect(last().fadeOthers).toBe(true)
    // BEFORE: the loads are not aboard yet, so none of B's boxes is on view
    fireEvent.click(screen.getByRole('button', { name: 'BEFORE' }))
    expect(last().fadeOthers).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
    expect(last().fadeOthers).toBe(true)
  })

  it('there is exactly one destination legend: the chips; the corner key keeps the scale alone', () => {
    open()
    expect(screen.getAllByRole('navigation', { name: 'Destinations' })).toHaveLength(1)
    const key = screen.getByRole('complementary', { name: 'Hold legend' })
    expect(key).toHaveTextContent('1 SQUARE = 1 SCU')
    expect(within(key).queryByText('DESTINATION')).toBeNull()
    expect(within(key).queryAllByRole('listitem')).toHaveLength(0)
  })

  it('the chips never block a drag: only the chips take the pointer, a full touch target (56 px) on touch', () => {
    const rule = (sel: string): string => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('.hold-chips')).toMatch(/pointer-events:\s*none/)
    expect(rule('.hold-chip')).toMatch(/pointer-events:\s*auto/)
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.hold-chip \{[^}]*min-height:\s*var\(--touch\)/)
  })
})

describe('DestinationChips: an unknown destination', () => {
  it('shows its swatch and name with no question-mark letter, in the chip and its title', () => {
    render(<DestinationChips entries={[{ key: null, letter: '?', name: 'UNKNOWN DESTINATION', count: 2, next: false }]} onHover={() => {}} onToggle={() => {}} />)
    const unknown = chips()[0]!
    expect(unknown.querySelector('.hold-chip-swatch')).toHaveClass('unknown')
    expect(unknown.querySelector('.hold-chip-letter')).toBeNull()
    expect(unknown.textContent).not.toContain('?')
    expect(unknown).toHaveAttribute('title', 'UNKNOWN DESTINATION · 2 BOXES')
  })
})
