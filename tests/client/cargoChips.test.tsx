import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import css from '../../src/client/theme.css?raw'
import type { BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { useBca } from '../../src/client/BcaProvider'
import { HELP } from '../../src/client/help/helpText'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

// Cargo marks: a one-line strip of chips between the hold toolbar and the 3D view says what is inside the boxes on
// view: the commodity's mark, name, SCU and box count. Hover brightens a commodity's boxes; a click pins them.
// The strip never lies over the canvas: when its chips do not fit, it scrolls sideways.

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

/**
 * The next stop loads C1 (Agricium, 4 boxes, 64 SCU) and C2 (Gold, 24 + 8 + 8 SCU), both for Seraphim, and C3 (Gold
 * again, 1 box of 4 SCU) for Everus; AFTER LOADING holds all 8. C2 was accepted first, so Gold got its mark first.
 */
function mixedCargo(only1 = false): { stops: PlanStop[]; hold: HoldView } {
  const [pickStop, dropStop] = planView().stops as [PlanStop, PlanStop]
  const c2 = { contractId: 'C2', objectiveId: 'C2:0', scu: 40, boxes: [24, 8, 8], commodity: 'Gold' }
  const c3 = { contractId: 'C3', objectiveId: 'C3:0', scu: 4, boxes: [4], commodity: 'Gold' }
  const stops = only1
    ? [{ ...pickStop, picks: [line()] }, { ...dropStop, drops: [line()] }]
    : [{ ...pickStop, picks: [line(), line(c2), line(c3)] }, { ...dropStop, drops: [line(), line(c2)] }, { ...dropStop, locationId: 'everus', drops: [line(c3)] }]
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
const SERAPHIM = [...AGRICIUM, 'C2:0#0', 'C2:0#1', 'C2:0#2'].sort()

function open(phase: 'BEFORE' | 'AFTER LOADING' = 'AFTER LOADING', only1 = false, shipless = false): void {
  const mixed = mixedCargo(only1)
  const stops = mixed.stops
  const hold = shipless ? { ...mixed.hold, hold: null } : mixed.hold
  vi.mocked(useBca).mockReturnValue(bcaApi({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: only1 ? { C1: contracts.C1 } : contracts }))
  render(<HoldScreen />)
  fireEvent.click(screen.getByRole('button', { name: phase }))
}
const cargo = (): HTMLElement => screen.getByRole('navigation', { name: 'Cargo' })
// the commodity chips (the COLOR BY switch heads the strip)
const chips = (): HTMLElement[] => [...cargo().querySelectorAll<HTMLElement>('.hold-chip')]
const chip = (name: RegExp): HTMLElement => chips().find((c) => name.test(c.textContent ?? ''))!
const destination = (name: RegExp): HTMLElement => within(screen.getByRole('navigation', { name: 'Destinations' })).getByRole('button', { name })
const bright = (): string[] => [...(last().bright ?? [])].sort()
const mouse = { pointerType: 'mouse' }

describe('CARGO strip above the 3D hold', () => {
  it('one chip per commodity on view, in mark order: the mark in its badge, the name, the SCU total and the box count; no colour swatch in COLOR BY LOCATION', () => {
    open()
    expect(chips()).toHaveLength(2)
    const [gold, agricium] = chips() as [HTMLElement, HTMLElement]
    expect(gold.querySelector('.cargo-mark')).toHaveTextContent(/^GO$/)
    expect(gold.querySelector('.hold-chip-name')).toHaveTextContent(/^Gold$/)
    expect(gold.querySelector('.hold-chip-scu')).toHaveTextContent(/^44 SCU$/)
    expect(gold.querySelector('.hold-chip-count')).toHaveTextContent(/^4$/)
    expect(gold).toHaveAttribute('title', 'GO · Gold · 44 SCU · 4 BOXES')
    expect(agricium.querySelector('.cargo-mark')).toHaveTextContent(/^AG$/)
    expect(agricium).toHaveAttribute('title', 'AG · Agricium · 64 SCU · 4 BOXES')
    expect(cargo().querySelector('.hold-chip-swatch')).toBeNull()
  })

  it('hold cockpit: floats over the 3D view below the toolbar row (and its hint); the canvas still fills the view', () => {
    open()
    const strip = cargo()
    expect(strip).toHaveClass('cargo-strip')
    const head = strip.parentElement!
    expect(head).toHaveClass('hold-overlay-head')
    const order = [...head.children].map((n) => n.className.split(' ')[0])
    expect(order).toEqual(['hold-toolbar', 'label', 'cargo-strip'])
    // COLOR BY sits in the toolbar row, not in the strip
    expect(within(head.querySelector('.hold-toolbar') as HTMLElement).getByRole('group', { name: 'Color by' })).toBeInTheDocument()
    expect(within(strip).queryByRole('group', { name: 'Color by' })).toBeNull()
    const viewport = document.querySelector('.hold-stage .hold-viewport')!
    expect(viewport.querySelector('.hold-overlay')!.contains(strip)).toBe(true)
    expect(viewport.contains(screen.getByTestId('hold-canvas'))).toBe(true)
    expect(viewport.querySelector('.hold-overlay')!.contains(screen.getByTestId('hold-canvas'))).toBe(false)
  })

  it('the destination chips float on the right of the 3D view, in the overlay', () => {
    open()
    const destinations = screen.getByRole('navigation', { name: 'Destinations' })
    expect(destinations.parentElement).toHaveClass('hold-overlay-right')
    expect(destinations.closest('.hold-viewport')).not.toBeNull()
    expect(destinations).toHaveClass('hold-chips')
    expect(document.querySelector('.hold-chip-rows')).toBeNull()
  })

  it('is not shown without a ship (checklists only)', () => {
    open('AFTER LOADING', false, true)
    expect(screen.getByText('NO SHIP · CHECKLISTS ONLY')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Cargo' })).toBeNull()
  })

  it('is shown with a single commodity too', () => {
    open('AFTER LOADING', true)
    expect(chips()).toHaveLength(1)
    expect(chips()[0]).toHaveAttribute('title', 'AG · Agricium · 64 SCU · 4 BOXES')
  })

  it('is gone while no box is on view; the switch stays in the toolbar', () => {
    open('BEFORE')
    // BEFORE: the loads are not aboard yet
    expect(screen.queryByRole('navigation', { name: 'Cargo' })).toBeNull()
    expect(within(document.querySelector('.hold-toolbar') as HTMLElement).getByRole('group', { name: 'Color by' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
    expect(chips()).toHaveLength(2)
  })

  it('the 3D view gets the same marks the chips show', () => {
    open()
    expect([...last().codes!]).toEqual([['gold', 'GO'], ['agricium', 'AG']])
  })

  it('hover brightens that commodity only while the pointer stays; nothing fades', () => {
    open()
    fireEvent.pointerEnter(chip(/Gold/), mouse)
    expect(bright()).toEqual(GOLD)
    expect(last().fadeOthers).toBe(false)
    fireEvent.pointerLeave(chip(/Gold/), mouse)
    expect(bright()).toEqual([])
  })

  it('a click pins it (the chip pressed, the rest faded); the same chip again unpins; another chip moves the pin; Esc unpins', () => {
    open()
    fireEvent.click(chip(/Agricium/))
    expect(chip(/Agricium/)).toHaveAttribute('aria-pressed', 'true')
    expect(bright()).toEqual(AGRICIUM)
    expect(last().fadeOthers).toBe(true)
    fireEvent.click(chip(/Agricium/))
    expect(chip(/Agricium/)).toHaveAttribute('aria-pressed', 'false')
    expect(bright()).toEqual([])
    expect(last().fadeOthers).toBe(false)
    fireEvent.click(chip(/Agricium/))
    fireEvent.click(chip(/Gold/))
    expect(bright()).toEqual(GOLD)
    expect(chip(/Agricium/)).toHaveAttribute('aria-pressed', 'false')
    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(bright()).toEqual([])
    expect(chip(/Gold/)).toHaveAttribute('aria-pressed', 'false')
  })

  it('one pin, shared with the destination chips: a cargo pin replaces a destination pin, and back', () => {
    open()
    fireEvent.click(destination(/Seraphim/))
    expect(bright()).toEqual(SERAPHIM)
    fireEvent.click(chip(/Gold/))
    expect(destination(/Seraphim/)).toHaveAttribute('aria-pressed', 'false')
    expect(chip(/Gold/)).toHaveAttribute('aria-pressed', 'true')
    expect(bright()).toEqual(GOLD)
    expect(last().fadeOthers).toBe(true)
    fireEvent.click(destination(/Everus/))
    expect(chip(/Gold/)).toHaveAttribute('aria-pressed', 'false')
    expect(bright()).toEqual(['C3:0#0'])
  })

  it('while a destination is pinned, hovering a cargo chip brightens its boxes too and the pin stays', () => {
    open()
    fireEvent.click(destination(/Everus/))
    fireEvent.pointerEnter(chip(/Agricium/), mouse)
    expect(bright()).toEqual([...AGRICIUM, 'C3:0#0'].sort())
    expect(destination(/Everus/)).toHaveAttribute('aria-pressed', 'true')
  })

  it('a pinned commodity with no box on view fades nothing', () => {
    open()
    fireEvent.click(chip(/Gold/))
    fireEvent.click(screen.getByRole('button', { name: 'BEFORE' }))
    expect(last().fadeOthers).toBe(false)
  })

  it('carries one help tip: colour is where a box goes, the mark is what is inside it', () => {
    open()
    expect(within(cargo()).getByText('CARGO', { selector: '.cargo-strip-label' })).toBeInTheDocument()
    expect(HELP['hold.cargo'].title).toBe('CARGO')
    expect(HELP['hold.cargo'].body).toMatch(/colour/i)
    expect(HELP['hold.cargo'].body).toMatch(/mark/i)
  })

  it('one line only: the strip never wraps or grows, it scrolls sideways (by touch too); the destination chips keep their overlay', () => {
    const rule = (sel: string): string => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('.cargo-strip')).toMatch(/flex-wrap:\s*nowrap/)
    expect(rule('.cargo-strip')).toMatch(/overflow-x:\s*auto/)
    expect(rule('.cargo-strip')).toMatch(/flex:\s*none/)
    expect(rule('.cargo-strip')).toMatch(/touch-action:\s*pan-x/)
    // a chip keeps its width: the strip scrolls instead of squeezing it
    expect(rule('.cargo-strip > \\*')).toMatch(/flex:\s*none/)
    expect(rule('.hold-chips')).toMatch(/position:\s*absolute/)
    expect(rule('.hold-chips')).toMatch(/pointer-events:\s*none/)
    expect(css).not.toMatch(/hold-chip-rows/)
  })
})
