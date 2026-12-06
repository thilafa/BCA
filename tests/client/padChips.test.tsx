import ReactThreeTestRenderer from '@react-three/test-renderer'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { isValidElement, type ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import css from '../../src/client/theme.css?raw'
import type { Bay, BoxPlacement, HoldBox, HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScene, type HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { MIXED, padAnchor, PadChipLabel, type PadChipLabelProps } from '../../src/client/components/hold/PadChips'
import { locationColorVar } from '../../src/client/components/locationColors'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

// §7: a destination chip floats above each pad that holds cargo, in the destination chips' own style: the place's
// colour, letter and name, MIXED when the pad holds more than one destination. Hover and pin are the destination
// chips' own; a display-only chip never takes the pointer from the boxes under it.

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// drei's Html needs a real DOM canvas parent: each Html's children are recorded instead
const html = vi.hoisted(() => ({ children: [] as unknown[] }))
vi.mock('@react-three/drei', () => ({
  Html: ({ children }: { children?: unknown }) => {
    html.children.push(children)
    return null
  },
  Edges: () => null,
  OrbitControls: () => null
}))
vi.mock('../../src/client/components/hold/markLabel', async () => {
  const { Texture } = await import('three')
  return { markLabelTexture: () => new Texture() }
})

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
  html.children = []
})

const seraphim = { key: 'seraphim', letter: 'A', name: 'Seraphim Station' }

describe('PadChipLabel', () => {
  const label = (props: Partial<PadChipLabelProps> = {}): HTMLElement => {
    render(<PadChipLabel dest={seraphim} {...props} />)
    return document.querySelector('.pad-chip') as HTMLElement
  }

  it('shows the place in its location colour, letter and name, in the destination chip style', () => {
    const chip = label()
    expect(chip).toHaveClass('hold-chip')
    expect(chip.querySelector('.hold-chip-swatch')).toHaveStyle({ background: locationColorVar('seraphim') })
    expect(chip.querySelector('.hold-chip-letter')).toHaveTextContent(/^A$/)
    expect(chip.querySelector('.hold-chip-name')).toHaveTextContent(/^Seraphim Station$/)
    expect(chip).toHaveAttribute('title', 'A · Seraphim Station')
    // no box count, no NEXT: the destination chips above the view say those
    expect(chip.querySelector('.hold-chip-count')).toBeNull()
  })

  it('a pad with more than one destination shows MIXED: no swatch, no letter, no question mark', () => {
    const chip = label({ dest: null })
    expect(chip).toHaveTextContent(/^MIXED$/)
    expect(MIXED).toBe('MIXED')
    expect(chip.querySelector('.hold-chip-swatch')).toBeNull()
    expect(chip.textContent).not.toContain('?')
  })

  it('an unknown destination keeps the legend\'s unknown swatch and name, without a question mark', () => {
    const chip = label({ dest: { key: null, letter: '?', name: 'UNKNOWN DESTINATION' } })
    expect(chip.querySelector('.hold-chip-swatch')).toHaveClass('unknown')
    expect(chip.querySelector('.hold-chip-letter')).toBeNull()
    expect(chip.textContent).not.toContain('?')
  })

  it('is always display-only (RK-R8): a span, never a button, that takes no pointer; the destination pinned or hovered on the destination chips lights it', () => {
    const pinned = label({ highlight: 'seraphim' })
    expect(pinned.tagName).toBe('SPAN')
    expect(pinned).toHaveClass('static')
    expect(pinned).toHaveClass('on')
    document.body.innerHTML = ''
    const other = label({ highlight: 'everus' })
    expect(other).toHaveClass('static')
    expect(other).not.toHaveClass('on')
    document.body.innerHTML = ''
    const mixed = label({ dest: null, highlight: 'seraphim' })
    expect(mixed.tagName).toBe('SPAN')
    expect(mixed).toHaveClass('static')
    expect(document.querySelector('button')).toBeNull()
    // pinned by the stylesheet text (RK-R1): .hold-chip itself takes the pointer, a static one never does
    expect(css).toMatch(/\.pad-chip\.static\s*\{[^}]*pointer-events:\s*none/)
  })
})

describe('PadChips in the 3D hold', () => {
  const bayAt = (id: string, x: number): Bay => ({
    id, name: id, x, y: 0, z: 0, w: 2, l: 4, h: 2, scu: 16, maxSize: null, group: 0,
    autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0]
  })
  const hold: ShipHold = { ship: 'Hull', totalScu: 48, loadableScu: 48, layout: 'sccargo', anchored: false, bays: [bayAt('p1', 0), bayAt('p2', 3), bayAt('p3', 6)] }
  const hb = (id: string, destId: string): HoldBox => ({ id, size: 1, objectiveId: id, contractId: 'c', destId, commodity: 'Gold' })
  const at = (boxId: string, bayId: string, x: number): BoxPlacement => ({ boxId, bayId, x, y: 0, z: 0, w: 1, l: 1, h: 1, rotated: false })
  const names: Record<string, string> = { seraphim: 'Seraphim Station', everus: 'Everus Harbor' }
  /** the pad chips the scene drew: what each says */
  const drawn = (): PadChipLabelProps[] =>
    html.children.filter((c): c is ReactElement<PadChipLabelProps> => isValidElement(c) && c.type === PadChipLabel).map((c) => c.props)

  it('one chip per pad with cargo, above it: its one destination, or MIXED; an empty pad has none', async () => {
    await ReactThreeTestRenderer.create(
      <HoldScene
        hold={hold}
        placements={[at('a', 'p1', 0), at('b', 'p1', 1), at('c', 'p2', 0)]}
        boxes={[hb('a', 'seraphim'), hb('b', 'everus'), hb('c', 'everus')]}
        highlight={{}}
        dimOthers={false}
        view="iso"
        pads={{ letters: new Map([['everus', 'A'], ['seraphim', 'B']]), nameOf: (id) => names[id] ?? id, highlight: 'everus' }}
      />
    )
    const chips = drawn()
    expect(chips).toHaveLength(2)
    expect(chips.map((c) => c.dest)).toEqual([null, { key: 'everus', letter: 'A', name: 'Everus Harbor' }])
    // the pin is the destination chips' own
    expect(chips.every((c) => c.highlight === 'everus')).toBe(true)
  })

  it('the chip stands above the pad top centre and is pushed off along its up direction, a turned pad included', () => {
    const pad = bayAt('p1', 0)
    const { anchor, out } = padAnchor(pad, { position: [1, 2, 3], rotation: [0, 0, 0] })
    expect(anchor.map((v) => +v.toFixed(6))).toEqual([1, 3.3, 3])
    expect(out.map((v) => +v.toFixed(6))).toEqual([0, 1, 0])
    // a pad lying on its side (floor x-): its top faces +x, turned with the pad
    const wall = padAnchor({ ...pad, floor: 'x-' }, { position: [0, 0, 0], rotation: [0, Math.PI / 2, 0] })
    expect(wall.out.map((v) => +v.toFixed(6) || 0)).toEqual([0, 0, -1])
    expect(wall.anchor.map((v) => +v.toFixed(6) || 0)).toEqual([0, 0, -1.3])
  })

  it('no pad chips without a source (the calibration tool)', async () => {
    await ReactThreeTestRenderer.create(
      <HoldScene hold={hold} placements={[at('a', 'p1', 0)]} boxes={[hb('a', 'seraphim')]} highlight={{}} dimOthers={false} view="iso" />
    )
    expect(drawn()).toHaveLength(0)
  })
})

describe('the Hold screen gives the canvas its pad chips', () => {
  const ship: ShipHold = {
    ship: 'Test', totalScu: 256, loadableScu: 256, layout: 'sccargo', anchored: false,
    bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 8, l: 16, h: 4, scu: 256, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
  }
  const at = (boxId: string, i: number): BoxPlacement => ({ boxId, bayId: 'bay', x: (i % 4) * 2, y: 0, z: Math.floor(i / 4) * 4, w: 2, l: 4, h: 2, rotated: false })
  function open(phase: 'BEFORE' | 'AFTER LOADING'): void {
    const [pickStop, dropStop] = planView().stops as [PlanStop, PlanStop]
    const stops = [{ ...pickStop, picks: [line()] }, { ...dropStop, drops: [line()] }]
    const view = holdViewOf(stops)
    const steps = view.steps.map((s, i) => (i === 0 ? { ...s, placements: s.load.map(at) } : s))
    const hold: HoldView = { ...view, hold: ship, steps, boxes: view.boxes.map((b) => ({ ...b, destId: 'seraphim' })) }
    vi.mocked(useBca).mockReturnValue(bcaApi({ plan: planView({ stops, nextStop: stops[0]!, hold }) }, { contracts: { C1: contract() } }))
    render(<HoldScreen />)
    fireEvent.click(screen.getByRole('button', { name: phase }))
  }
  const destination = (): HTMLElement => within(screen.getByRole('navigation', { name: 'Destinations' })).getAllByRole('button')[0]!

  it('BEFORE and AFTER LOADING: the drop letters and names; the destination pinned, else hovered, on the destination chips lights them', () => {
    open('AFTER LOADING')
    const pads = last().pads!
    expect(pads.letters.get('seraphim')).toBe('A')
    expect(pads.nameOf('seraphim')).not.toBe('')
    expect(pads.highlight).toBeUndefined()
    // the pad chips take no pointer (RK-R8): they get nothing to call
    expect(Object.keys(pads).sort()).toEqual(['highlight', 'letters', 'nameOf'])
    fireEvent.click(destination())
    expect(destination()).toHaveAttribute('aria-pressed', 'true')
    expect(last().pads!.highlight).toBe('seraphim')
    // the pin is the screen's: BEFORE gets the pad chips with it too
    fireEvent.click(screen.getByRole('button', { name: 'BEFORE' }))
    expect(last().pads!.letters.get('seraphim')).toBe('A')
    expect(last().pads!.highlight).toBe('seraphim')
    fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
    fireEvent.click(destination())
    expect(last().pads!.highlight).toBeUndefined()
    // a hover lights them while nothing is pinned
    fireEvent.pointerEnter(destination(), { pointerType: 'mouse' })
    expect(last().pads!.highlight).toBe('seraphim')
    fireEvent.pointerLeave(destination(), { pointerType: 'mouse' })
    expect(last().pads!.highlight).toBeUndefined()
  })
})
