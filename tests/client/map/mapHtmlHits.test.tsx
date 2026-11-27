import ReactThreeTestRenderer from '@react-three/test-renderer'
import { fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import css from '../../../src/client/theme.css?raw'
import type { MapModel, MapView } from '../../../src/client/components/map/mapModel'
import { MapScene } from '../../../src/client/components/map/MapCanvas'
import { StopList } from '../../../src/client/components/route/StopList'
import { WaypointCard } from '../../../src/client/components/map/WaypointCard'
import { LOCATIONS, line, planView } from '../bcaFixtures'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the real drei Html (the DOM it builds is what is under test); only the WebGL-bound parts are stand-ins
vi.mock('@react-three/drei', async (orig) => ({ ...(await orig<object>()), Line: () => null, OrbitControls: () => null }))

const GM = 1e9
const model: MapModel = {
  bodies: [
    { id: 'pyro-star', name: 'Pyro', pos: [0, 0, 0], radius: 0.6e6, kind: 'star', approx: false, outposts: [], parent: null },
    { id: 'pyro-v', name: 'Pyro V', pos: [40 * GM, 0, 0], radius: 7.8e6, kind: 'planet', approx: true, outposts: [], parent: null }
  ],
  markers: [
    { locationId: 'ruin', name: 'Ruin Station', pos: [10 * GM, 5 * GM, 1 * GM], kind: 'station', stopNumbers: [1], color: '#a76b5e', approx: false },
    { locationId: 'checkmate', name: 'Checkmate', pos: [-20 * GM, 0, 0], kind: 'station', stopNumbers: [], color: null, approx: false }
  ],
  routeSegments: [],
  exits: [],
  unplaced: [],
  bounds: { min: [-20 * GM, 0, 0], max: [40 * GM, 5 * GM, 1 * GM] }
}
const view: MapView = { mode: 'system', system: 'pyro' }

beforeAll(() => {
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
})

let mounted: { unmount: () => Promise<void> } | null = null
afterEach(async () => {
  await mounted?.unmount()
  mounted = null
  document.querySelectorAll('.map-canvas').forEach((e) => e.remove())
})

/** what a browser's hit test sees at an element: none when it and every box above it up to the canvas wrapper let the pointer through */
const takesPointer = (el: Element, until: Element): boolean => {
  for (let e: Element | null = el; e && e !== until; e = e.parentElement) if (getComputedStyle(e).pointerEvents !== 'none') return true
  return false
}

async function mountScene(extra: Partial<Parameters<typeof MapScene>[0]> = {}): Promise<HTMLElement> {
  const wrapper = document.createElement('div')
  wrapper.className = 'map-canvas'
  document.body.appendChild(wrapper)
  const r = await ReactThreeTestRenderer.create(<MapScene model={model} view={view} htmlTarget={{ current: wrapper }} {...extra} />)
  // drei Html renders into its own DOM roots: let them commit
  await ReactThreeTestRenderer.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  mounted = r
  return wrapper
}

describe('the map DOM over the canvas lets clicks through to the markers (the badge bug)', () => {
  it("a stop's badge, every label and grid label take no pointer, wrappers included: the click lands on the canvas pick square", async () => {
    const wrapper = await mountScene({ selectedStop: null })
    const badges = [...wrapper.querySelectorAll('.map-badge')]
    const labels = [...wrapper.querySelectorAll('.map-label, .map-grid-label')]
    expect(badges).toHaveLength(1)
    expect(labels.length).toBeGreaterThan(0)
    // drei puts two wrapper divs around each: both must let the pointer through too
    expect(badges[0]!.parentElement!.parentElement!.parentElement).toBe(wrapper)
    for (const el of [...badges, ...labels]) expect(takesPointer(el, wrapper)).toBe(false)
  })

  it("the selected stop's card does take the pointer", async () => {
    const wrapper = await mountScene({ selectedStop: 1, card: <button type="button">CARD BUTTON</button> })
    const button = [...wrapper.querySelectorAll('button')].find((b) => b.textContent === 'CARD BUTTON')!
    expect(takesPointer(button, wrapper)).toBe(true)
    // the wrapper around the card still does not cover the canvas beyond the card
    expect(getComputedStyle(button.closest('.map-html')!).pointerEvents).toBe('none')
  })
})

describe('touch targets: a chip that is a button is 56 px', () => {
  const touch = (): string => {
    const probe = document.createElement('button')
    probe.className = 'touch-target'
    document.body.appendChild(probe)
    const h = getComputedStyle(probe).minHeight
    probe.remove()
    return h
  }

  it('the card chooser, the stop list and every other chip button get the touch-target height, not the chip 36 px', () => {
    render(
      <>
        <WaypointCard
          card={{ number: 1, locationId: 'tressler', title: 'Port Tressler', hasElevator: false, legGm: 1, drops: [], picks: [], unknownLegs: [], mayNotFit: false, loadRange: { min: 0, max: 0 } }}
          contracts={[
            { id: 'C1', title: 'CX-2291' },
            { id: 'C2', title: 'HX-0007' }
          ]}
          onOpenContract={() => {}}
          onClose={() => {}}
        />
        <StopList
          stops={[{ ...planView().stops[0]!, picks: [line({ contractId: 'C1' }), line({ contractId: 'C2' })] }]}
          locationById={new Map(LOCATIONS.map((l) => [l.id, l]))}
          nextIndex={0}
          onReorder={() => {}}
          onToggleElevator={() => {}}
          contractTitle={() => 'CX-2291'}
          onOpenContract={() => {}}
        />
      </>
    )
    fireEvent.click(document.querySelector<HTMLButtonElement>('.map-card-actions button')!)
    // the stop card's contract chooser
    fireEvent.click(document.querySelector<HTMLButtonElement>('.stop-more')!)
    const chips = [...document.querySelectorAll<HTMLElement>('button.chip.touch-target')]
    expect(chips.length).toBeGreaterThanOrEqual(4)
    expect(touch()).not.toBe('36px')
    for (const chip of chips) {
      expect(getComputedStyle(chip).minHeight).toBe(touch())
      expect(getComputedStyle(chip).lineHeight).not.toBe('36px')
    }
  })
})

describe("a body's zoom-level card beside its own stop's card (MC-R14)", () => {
  it('opens on the side the stop card leaves free, and its stops take the pointer', async () => {
    const surface: MapModel = {
      ...model,
      bodies: model.bodies.map((b) =>
        b.id === 'pyro-v' ? { ...b, outposts: [{ locationId: 'ashland', name: 'Ashland', stopNumbers: [2], hasElevator: true, color: '#5e8aa7' }] } : b
      ),
      markers: [
        ...model.markers,
        { locationId: 'body:pyro-v', name: 'Pyro V · Ashland', pos: [40 * GM, 0, 0], kind: 'outpost', stopNumbers: [2], color: '#5e8aa7', approx: false, members: ['ashland'] }
      ]
    }
    const wrapper = document.createElement('div')
    wrapper.className = 'map-canvas'
    document.body.appendChild(wrapper)
    const r = await ReactThreeTestRenderer.create(
      <MapScene model={surface} view={view} htmlTarget={{ current: wrapper }} selectedStop={2} card={<div className="probe-card">CARD</div>} />
    )
    mounted = r
    const settle = async (): Promise<void> => {
      await ReactThreeTestRenderer.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      await r.advanceFrames(2, 16)
    }
    await settle()
    const pick = r.scene.findByProps({ name: 'body:pyro-v' })
    // the planet beside its stop's square (a tap on the square itself selects the stop, I1)
    await r.fireEvent(pick, 'click', {
      delta: 0,
      intersections: [{ object: pick.instance }],
      nativeEvent: { pointerType: 'mouse', timeStamp: 1 },
      stopPropagation: () => {}
    })
    await settle()
    const card = wrapper.querySelector<HTMLElement>('.map-card-anchor')!
    const chip = wrapper.querySelector<HTMLElement>('.map-target-anchor')!
    expect(card.dataset.side).toBe('right')
    expect(chip.dataset.side).toBe('left')
    expect(takesPointer(wrapper.querySelector('.map-target-stops li button')!, wrapper)).toBe(true)
  })
})

describe('the ALL view cluster tag (M)', () => {
  it('lets the pointer through to its hit rectangle, which spans the whole tag and at least 56 px of height', async () => {
    const all: MapModel = { ...model, markers: [], bodies: [], clusters: [{ system: 'pyro', offset: [0, 0, 0], summary: 'PYRO · 2 STOPS · 64 SCU DROP' }], lanes: [] }
    const wrapper = document.createElement('div')
    wrapper.className = 'map-canvas'
    document.body.appendChild(wrapper)
    const r = await ReactThreeTestRenderer.create(<MapScene model={all} view={{ mode: 'all' }} htmlTarget={{ current: wrapper }} />)
    mounted = r
    await ReactThreeTestRenderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const tag = wrapper.querySelector<HTMLElement>('.map-cluster-tag')!
    expect(takesPointer(tag, wrapper)).toBe(false)
    // jsdom lays nothing out: the tag's box as a browser would measure it
    Object.defineProperty(tag, 'offsetWidth', { configurable: true, value: 280 })
    Object.defineProperty(tag, 'offsetHeight', { configurable: true, value: 28 })
    await r.advanceFrames(1, 16)
    const scale = (r.scene.findByProps({ name: 'cluster-tag:pyro' }).instance as unknown as { scale: { x: number; y: number } }).scale
    expect(scale.x / scale.y).toBeCloseTo(280 / 56, 6)
  })
})
