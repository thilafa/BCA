import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { useBca } from '../../src/client/BcaProvider'
import { HELP } from '../../src/client/help/helpText'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

// COLOR BY · LOCATION | CARGO ends the Hold's toolbar row (LCC-R14; hold cockpit). LOCATION keeps today's screen (destination chips as the
// legend); CARGO paints boxes by commodity, and the cargo chips carry the swatches. A box tapped in 3D isolates its
// colour group (LCC-R18): its commodity in CARGO, its destination in LOCATION.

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
  localStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
})

const ship: ShipHold = {
  ship: 'Test', totalScu: 256, loadableScu: 256, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 8, l: 16, h: 4, scu: 256, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const at = (boxId: string, i: number): BoxPlacement => ({ boxId, bayId: 'bay', x: (i % 4) * 2, y: 0, z: Math.floor(i / 4) * 4, w: 2, l: 4, h: 2, rotated: false })

/** as in cargoChips.test: C1 Agricium and C2 Gold for Seraphim, C3 Gold for Everus; Gold got its mark (and colour) first */
function mixedCargo(): { stops: PlanStop[]; hold: HoldView } {
  const [pickStop, dropStop] = planView().stops as [PlanStop, PlanStop]
  const c2 = { contractId: 'C2', objectiveId: 'C2:0', scu: 40, boxes: [24, 8, 8], commodity: 'Gold' }
  const c3 = { contractId: 'C3', objectiveId: 'C3:0', scu: 4, boxes: [4], commodity: 'Gold' }
  const stops = [{ ...pickStop, picks: [line(), line(c2), line(c3)] }, { ...dropStop, drops: [line(), line(c2)] }, { ...dropStop, locationId: 'everus', drops: [line(c3)] }]
  const view = holdViewOf(stops)
  const steps = view.steps.map((s, i) => (i === 0 ? { ...s, placements: s.load.map(at) } : s))
  return { stops, hold: { ...view, hold: ship, steps, boxes: view.boxes.map((b) => ({ ...b, destId: b.objectiveId === 'C3:0' ? 'everus' : 'seraphim' })) } }
}
const contracts = {
  C1: contract(),
  C2: contract({ id: 'C2', title: 'CX-3000', acceptedAt: '2026-11-26T09:00:00.000Z', objectives: [objective({ id: 'C2:0', scuTotal: 40, commodity: 'Gold', destination: 'seraphim' })] }),
  C3: contract({ id: 'C3', title: 'CX-4000', acceptedAt: '2026-11-26T11:00:00.000Z', objectives: [objective({ id: 'C3:0', scuTotal: 4, commodity: 'Gold', destination: 'everus' })] })
}
const AGRICIUM = ['C1:0#0', 'C1:0#1', 'C1:0#2', 'C1:0#3']
const GOLD = ['C2:0#0', 'C2:0#1', 'C2:0#2', 'C3:0#0']

function open(phase: 'BEFORE' | 'AFTER LOADING' = 'AFTER LOADING'): void {
  const { stops, hold } = mixedCargo()
  vi.mocked(useBca).mockReturnValue(bcaApi({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts }))
  render(<HoldScreen />)
  fireEvent.click(screen.getByRole('button', { name: phase }))
}
const strip = (): HTMLElement => screen.getByRole('navigation', { name: 'Cargo' })
// hold cockpit: COLOR BY sits in the toolbar row over the 3D view, the cargo chips below it
const toolbar = (): HTMLElement => document.querySelector<HTMLElement>('.hold-stage .hold-toolbar')!
const colorBy = (): HTMLElement => within(toolbar()).getByRole('group', { name: 'Color by' })
const mode = (name: 'LOCATION' | 'CARGO'): HTMLElement => within(colorBy()).getByRole('button', { name })
const chips = (): HTMLElement[] => [...strip().querySelectorAll<HTMLElement>('.hold-chip')]
const chip = (name: RegExp): HTMLElement => chips().find((c) => name.test(c.textContent ?? ''))!
const destinations = (): HTMLElement | null => screen.queryByRole('navigation', { name: 'Destinations' })
const bright = (): string[] => [...(last().bright ?? [])].sort()

describe('COLOR BY · LOCATION | CARGO on the Hold screen', () => {
  it('the switch ends the toolbar row (hold cockpit), LOCATION pressed by default, both buttons at least touch-target', () => {
    open()
    const switchEl = toolbar().lastElementChild!.firstElementChild!
    expect(switchEl).toHaveClass('color-by')
    expect(switchEl).toHaveTextContent(/^COLOR BY/)
    expect(within(strip()).queryByRole('group', { name: 'Color by' })).toBeNull()
    expect(mode('LOCATION')).toHaveAttribute('aria-pressed', 'true')
    expect(mode('CARGO')).toHaveAttribute('aria-pressed', 'false')
    expect(mode('LOCATION')).toHaveClass('touch-target')
    expect(mode('CARGO')).toHaveClass('touch-target')
    expect(colorBy()).toHaveClass('segmented')
    expect(last().colorBy).toBe('location')
  })

  it("CARGO: the canvas gets colorBy cargo and the run's commodity colours; the chips show a swatch in the commodity's colour; the destination chips are gone", () => {
    open()
    fireEvent.click(mode('CARGO'))
    expect(mode('CARGO')).toHaveAttribute('aria-pressed', 'true')
    expect(mode('LOCATION')).toHaveAttribute('aria-pressed', 'false')
    expect(last().colorBy).toBe('cargo')
    expect([...last().cargoColors!]).toEqual([['gold', 1], ['agricium', 2]])
    const gold = chip(/Gold/).querySelector<HTMLElement>('.hold-chip-swatch')!
    const agricium = chip(/Agricium/).querySelector<HTMLElement>('.hold-chip-swatch')!
    expect(gold.style.background).toBe('var(--loc-1)')
    expect(agricium.style.background).toBe('var(--loc-2)')
    // the swatch leads the chip, before the mark
    expect(chip(/Gold/).firstElementChild).toBe(gold)
    expect(destinations()).toBeNull()
  })

  it('LOCATION again: the destination chips come back, no swatch on the cargo chips', () => {
    open()
    fireEvent.click(mode('CARGO'))
    fireEvent.click(mode('LOCATION'))
    expect(last().colorBy).toBe('location')
    expect(destinations()).not.toBeNull()
    expect(strip().querySelector('.hold-chip-swatch')).toBeNull()
  })

  it('the choice survives a remount (this device), and a storage that throws still switches', () => {
    open()
    fireEvent.click(mode('CARGO'))
    cleanup()
    open()
    expect(mode('CARGO')).toHaveAttribute('aria-pressed', 'true')
    expect(last().colorBy).toBe('cargo')
    cleanup()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refused')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('refused')
    })
    open()
    expect(mode('LOCATION')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(mode('CARGO'))
    expect(mode('CARGO')).toHaveAttribute('aria-pressed', 'true')
    expect(last().colorBy).toBe('cargo')
  })

  it('switching mode drops a pin', () => {
    open()
    fireEvent.click(chip(/Gold/))
    expect(last().fadeOthers).toBe(true)
    fireEvent.click(mode('CARGO'))
    expect(bright()).toEqual([])
    expect(last().fadeOthers).toBe(false)
    expect(chip(/Gold/)).toHaveAttribute('aria-pressed', 'false')
  })

  it('a box tapped in 3D in CARGO pins its commodity (its chip pressed, the canvas fades the rest); the same box again unpins; an empty spot unpins', () => {
    open()
    fireEvent.click(mode('CARGO'))
    act(() => last().onPickBox!('C3:0#0'))
    expect(chip(/Gold/)).toHaveAttribute('aria-pressed', 'true')
    expect(bright()).toEqual(GOLD)
    expect(last().fadeOthers).toBe(true)
    act(() => last().onPickBox!('C3:0#0'))
    expect(chip(/Gold/)).toHaveAttribute('aria-pressed', 'false')
    expect(bright()).toEqual([])
    act(() => last().onPickBox!('C1:0#2'))
    expect(bright()).toEqual(AGRICIUM)
    act(() => last().onPickBox!(null))
    expect(bright()).toEqual([])
    expect(last().fadeOthers).toBe(false)
  })

  it('a box tapped in 3D in LOCATION pins its destination chip', () => {
    open()
    act(() => last().onPickBox!('C3:0#0'))
    const everus = within(destinations()!).getByRole('button', { name: /Everus/ })
    expect(everus).toHaveAttribute('aria-pressed', 'true')
    expect(bright()).toEqual(['C3:0#0'])
    expect(last().fadeOthers).toBe(true)
  })

  it('with no box on view there is no Cargo strip; the switch stays in the toolbar', () => {
    open('BEFORE')
    expect(screen.queryByRole('navigation', { name: 'Cargo' })).toBeNull()
    expect(colorBy()).toBeInTheDocument()
    expect(screen.queryByText('CARGO', { selector: '.cargo-strip-label' })).toBeNull()
  })

  it("the switch and its tip: HELP['hold.colorBy'] is used", () => {
    open()
    expect(within(toolbar()).getByText('COLOR BY')).toBeInTheDocument()
    expect(HELP['hold.colorBy'].title).toBe('COLOR BY')
    expect(HELP['hold.colorBy'].body).toMatch(/LOCATION/)
    expect(HELP['hold.colorBy'].body).toMatch(/CARGO/)
  })
})
