import ReactThreeTestRenderer from '@react-three/test-renderer'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { isValidElement, type ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import css from '../../src/client/theme.css?raw'
import type { Bay, BoxPlacement, HoldBox, HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScene, type HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { MIXED, padAnchor, PadChipLabel, PadChips, type PadChipLabelProps } from '../../src/client/components/hold/PadChips'
import { locationColorVar } from '../../src/client/components/locationColors'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

// §7, RK-R15: a letter badge is pinned on each pad that holds cargo, in the lists' letter square: the drop letter in
// the place's colour, `A·B` on a mixed pad. Hover and pin are the destination chips' own; a display-only badge never
// takes the pointer from the boxes under it.

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// drei's Html needs a real DOM canvas parent: each Html's children are recorded instead
const html = vi.hoisted(() => ({ children: [] as unknown[], props: [] as Record<string, unknown>[] }))
vi.mock('@react-three/drei', () => ({
  Html: ({ children, ...props }: { children?: unknown }) => {
    html.children.push(children)
    html.props.push(props)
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
  html.props = []
})

const seraphim = { key: 'seraphim', letter: 'A', name: 'Seraphim Station' }
const everus = { key: 'everus', letter: 'B', name: 'Everus Harbor' }

describe('PadChipLabel', () => {
  const label = (props: Partial<PadChipLabelProps> = {}): HTMLElement => {
    render(<PadChipLabel dests={[seraphim]} {...props} />)
    return document.querySelector('.pad-chip') as HTMLElement
  }

  it('a single-destination pad shows its drop letter in its location colour, in the lists\' letter square (RK-R15)', () => {
    const chip = label()
    const letters = chip.querySelectorAll('.group-letter')
    expect(letters).toHaveLength(1)
    expect(letters[0]).toHaveTextContent(/^A$/)
    expect(letters[0]).toHaveStyle({ background: locationColorVar('seraphim') })
    // a badge, not a chip: no frame, no name, no count
    expect(chip).not.toHaveClass('hold-chip')
    expect(chip).toHaveTextContent(/^A$/)
    // the full name is for mouse hover
    expect(chip).toHaveAttribute('title', 'Seraphim Station')
  })

  it('a mixed pad shows A·B in drop order, each letter in its own colour; no MIXED text; the title names both', () => {
    const chip = label({ dests: [seraphim, everus] })
    expect(chip).toHaveTextContent(/^A·B$/)
    expect(chip.textContent).not.toContain(MIXED)
    const letters = [...chip.querySelectorAll('.group-letter')]
    expect(letters.map((l) => l.textContent)).toEqual(['A', 'B'])
    expect(letters[0]).toHaveStyle({ background: locationColorVar('seraphim') })
    expect(letters[1]).toHaveStyle({ background: locationColorVar('everus') })
    expect(chip).toHaveAttribute('title', 'MIXED: Seraphim Station · Everus Harbor')
  })

  it('an unknown destination shows the unknown swatch with no text, never a question mark', () => {
    const chip = label({ dests: [{ key: null, letter: '?', name: 'UNKNOWN DESTINATION' }] })
    const square = chip.querySelector('.group-letter')!
    expect(square).toHaveClass('unknown')
    expect(square).toHaveStyle({ background: 'var(--dest-unknown)' })
    expect(chip.textContent).toBe('')
    expect(chip).toHaveAttribute('title', 'UNKNOWN DESTINATION')
    document.body.innerHTML = ''
    // a known place with no letter: its colour, no text
    const unlettered = label({ dests: [seraphim, { key: 'everus', letter: '?', name: 'Everus Harbor' }] })
    expect(unlettered.textContent).toBe('A·')
    expect(unlettered.querySelectorAll('.group-letter')[1]).toHaveStyle({ background: locationColorVar('everus') })
    expect(unlettered.textContent).not.toContain('?')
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
    const mixed = label({ dests: [seraphim, everus], highlight: 'everus' })
    expect(mixed.tagName).toBe('SPAN')
    expect(mixed).toHaveClass('static')
    expect(mixed).toHaveClass('on')
    expect(document.querySelector('button')).toBeNull()
    // pinned by the stylesheet text (RK-R1): .hold-chip itself takes the pointer, a static one never does
    expect(css).toMatch(/\.pad-chip\.static\s*\{[^}]*pointer-events:\s*none/)
  })

  it('uses the list letter square at a compact 20 px size (RK-R17); the lists keep theirs', () => {
    const square = label().querySelector('.group-letter')!
    expect(square).toHaveClass('pad-badge')
    expect(css).toMatch(/\.group-letter\.pad-badge\s*\{[^}]*width:\s*20px;[^}]*height:\s*20px;[^}]*font-size:\s*12px/)
    expect(css).toMatch(/\.group-letter\s*\{[^}]*width:\s*36px;[^}]*height:\s*36px/)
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

  it('one badge per pad with cargo: its destinations in drop order; an empty pad has none', async () => {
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
    expect(chips.map((c) => c.dests)).toEqual([
      [{ key: 'everus', letter: 'A', name: 'Everus Harbor' }, { key: 'seraphim', letter: 'B', name: 'Seraphim Station' }],
      [{ key: 'everus', letter: 'A', name: 'Everus Harbor' }]
    ])
    // the pin is the destination chips' own
    expect(chips.every((c) => c.highlight === 'everus')).toBe(true)
  })

  it('the badge is pinned on the pad top centre: no lift, no outward push, a turned pad included', () => {
    const pad = bayAt('p1', 0)
    expect(padAnchor(pad, { position: [1, 2, 3], rotation: [0, 0, 0] }).map((v) => +v.toFixed(6))).toEqual([1, 3, 3])
    // a pad lying on its side (floor x-): its top faces +x, turned with the pad
    const wall = padAnchor({ ...pad, floor: 'x-' }, { position: [0, 0, 0], rotation: [0, Math.PI / 2, 0] })
    expect(wall.map((v) => +v.toFixed(6) || 0)).toEqual([0, 0, -1])
  })

  it('the badge is a plain Html anchor centred on that point: never moved off it on screen', async () => {
    const anchor: [number, number, number] = [1, 3, 3]
    await ReactThreeTestRenderer.create(<PadChips pads={[{ bayId: 'p1', dests: [seraphim], anchor }]} />)
    expect(html.props).toHaveLength(1)
    expect(html.props[0]).toMatchObject({ position: anchor, center: true })
    expect(html.props[0]).not.toHaveProperty('transform')
    expect(html.props[0]).not.toHaveProperty('style')
    // no usePlacedChip: the badge has no ref to push and no inline transform
    render(<>{html.children[0] as ReactElement}</>)
    expect((document.querySelector('.pad-chip') as HTMLElement).style.transform).toBe('')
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
