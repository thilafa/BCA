import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { useHoldFocus, type Focus } from '../../src/client/components/hold/holdFocus'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { useBca } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

// Polish 3: hovering a list group (or one of its box rows) brightens its boxes in 3D for as long as the pointer stays;
// selecting it pins them: they stay bright and every other box fades strongly, until unpinned.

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

/** the next stop loads C1 (4 × 16 SCU) for Seraphim (group A) and C2 (24 + 8 + 8) for Everus (group B) */
function twoDropOffs(): { stops: PlanStop[]; hold: HoldView } {
  const [pickStop, dropStop] = planView().stops as [PlanStop, PlanStop]
  const c2 = { contractId: 'C2', objectiveId: 'C2:0', scu: 40, boxes: [24, 8, 8], commodity: 'Gold' }
  const stops = [{ ...pickStop, picks: [line(), line(c2)] }, { ...dropStop, drops: [line()] }, { ...dropStop, locationId: 'everus', drops: [line(c2)] }]
  const view = holdViewOf(stops)
  // AFTER LOADING holds the 7 loads: the pinned boxes are on view
  const hold = { ...view, steps: view.steps.map((s, i) => (i === 0 ? { ...s, placements: s.load.map(at) } : s)) }
  return { stops, hold: { ...hold, hold: ship, boxes: hold.boxes.map((b) => ({ ...b, destId: b.objectiveId === 'C2:0' ? 'everus' : 'seraphim' })) } }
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
const load = (): HTMLElement => screen.getByRole('region', { name: 'LOAD HERE' })
/** a group's row (its expand button), by letter */
const group = (letter: string): HTMLElement =>
  within(load()).getAllByRole('button', { expanded: undefined }).find((b) => b.classList.contains('check-group-body') && b.querySelector('.group-letter')?.textContent === letter)!
const bright = (): string[] => [...(last().bright ?? [])].sort()
const mouse = { pointerType: 'mouse' }

describe('a list group brightens its boxes in 3D (Polish 3)', () => {
  it('hover brightens the group while the pointer stays; nothing fades; leaving clears it', () => {
    open()
    expect(bright()).toEqual([])
    fireEvent.pointerEnter(group('B'), mouse)
    expect(bright()).toEqual(B)
    expect(last().fadeOthers).toBe(false)
    fireEvent.pointerLeave(group('B'), mouse)
    expect(bright()).toEqual([])
  })

  it('a finger never hovers: only selecting does anything', () => {
    open()
    fireEvent.pointerEnter(group('B'), { pointerType: 'touch' })
    expect(bright()).toEqual([])
  })

  it('selecting (opening) a group pins it: bright, the rest faded; closing it unpins', () => {
    open()
    fireEvent.click(group('A'))
    expect(bright()).toEqual(A)
    expect(last().fadeOthers).toBe(true)
    fireEvent.click(group('A'))
    expect(bright()).toEqual([])
    expect(last().fadeOthers).toBe(false)
  })

  it('opening another group moves the pin; Esc unpins', () => {
    open()
    fireEvent.click(group('A'))
    fireEvent.click(group('B'))
    expect(bright()).toEqual(B)
    // while pinned the Esc is the hold's (the BCA menu leaves it alone)
    expect(document.querySelector('[data-esc-claim]')).not.toBeNull()
    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(bright()).toEqual([])
    expect(document.querySelector('[data-esc-claim]')).toBeNull()
    expect(last().fadeOthers).toBe(false)
  })

  it('while pinned, hovering another group brightens it too; the pin stays', () => {
    open()
    fireEvent.click(group('A'))
    fireEvent.pointerEnter(group('B'), mouse)
    expect(bright()).toEqual([...A, ...B].sort())
    expect(last().fadeOthers).toBe(true)
    fireEvent.pointerLeave(group('B'), mouse)
    expect(bright()).toEqual(A)
  })

  it('a box row inside an open group: hover brightens that box alone; selecting it pins it, selecting it again unpins', () => {
    open()
    fireEvent.click(group('B'))
    const rows = within(load()).getAllByRole('button').filter((b) => b.classList.contains('check-body'))
    const second = rows[1]!
    fireEvent.pointerEnter(second.closest('li')!, mouse)
    expect(bright()).toEqual([...B].sort())
    fireEvent.pointerLeave(second.closest('li')!, mouse)
    fireEvent.click(second)
    expect(bright()).toEqual(['C2:0#1'])
    expect(last().selected).toBe('C2:0#1')
    expect(last().fadeOthers).toBe(true)
    fireEvent.click(second)
    expect(bright()).toEqual([])
    expect(last().selected).toBeNull()
  })

  it('while a box is dragged, list hovers are ignored', () => {
    open()
    act(() => last().onDragging?.(true))
    fireEvent.pointerEnter(group('B'), mouse)
    expect(bright()).toEqual([])
    act(() => last().onDragging?.(false))
    fireEvent.pointerEnter(group('B'), mouse)
    expect(bright()).toEqual(B)
  })

  it('the list rows keep their layout: no new elements, the group letter squares stay', () => {
    open()
    expect(group('A').querySelector('.group-letter')).toHaveTextContent('A')
    expect(group('B').querySelector('.group-letter')).toHaveTextContent('B')
  })
})

describe('useHoldFocus pins (past stops §5.3)', () => {
  it('stop pins toggle like other kinds', () => {
    const { result } = renderHook(() => useHoldFocus())
    const stop: Focus = { kind: 'stop', objectiveIds: ['C1:0', 'C2:0'] }
    act(() => result.current.togglePin(stop))
    expect(result.current.pin).toEqual(stop)
    act(() => result.current.togglePin({ kind: 'stop', objectiveIds: ['C1:0', 'C2:0'] }))
    expect(result.current.pin).toBeNull()
    act(() => result.current.togglePin(stop))
    act(() => result.current.togglePin({ kind: 'dest', destId: 'everus' }))
    expect(result.current.pin).toEqual({ kind: 'dest', destId: 'everus' })
    act(() => result.current.setPin(stop))
    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(result.current.pin).toBeNull()
  })
})
