import ReactThreeTestRenderer from '@react-three/test-renderer'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Bay, BoxPlacement, HoldBox, ShipHold } from '@core/hold/types'
import { HoldScene } from '../../src/client/components/hold/HoldCanvas'
import css from '../../src/client/theme.css?raw'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the real drei Html (the DOM it builds is what is under test); only the WebGL-bound parts are stand-ins
vi.mock('@react-three/drei', async (orig) => ({ ...(await orig<object>()), OrbitControls: () => null }))
// the mark label draws on a 2D canvas, which jsdom lacks
vi.mock('../../src/client/components/hold/markLabel', async () => {
  const { Texture } = await import('three')
  return { markLabelTexture: () => new Texture() }
})

const bay: Bay = {
  id: 'b1', name: 'Bay', x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0,
  autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0]
}
const hold: ShipHold = { ship: 'Test', totalScu: 128, loadableScu: 128, layout: 'sccargo', anchored: false, bays: [bay] }
const box = (id: string, destId: string | null): HoldBox => ({ id, size: 4, objectiveId: 'o', contractId: 'c', destId, commodity: 'x' })
const place = (boxId: string, bayId: string, x: number): BoxPlacement => ({ boxId, bayId, x, y: 0, z: 0, w: 2, l: 2, h: 1, rotated: false })

beforeAll(() => {
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
})

let mounted: { unmount: () => Promise<void> } | null = null
afterEach(async () => {
  await mounted?.unmount()
  mounted = null
  document.querySelectorAll('.hold-canvas').forEach((e) => e.remove())
})

/** what a browser's hit test sees at an element: none when it and every box above it up to the canvas wrapper let the pointer through */
const takesPointer = (el: Element, until: Element): boolean => {
  for (let e: Element | null = el; e && e !== until; e = e.parentElement) if (getComputedStyle(e).pointerEvents !== 'none') return true
  return false
}

describe('the hold DOM over the canvas lets clicks through to the boxes (the map badge bug)', () => {
  it('badges, ruler labels and the OFF-GRID label take no pointer, drei wrapper divs included; there is no EXIT label', async () => {
    const wrapper = document.createElement('div')
    wrapper.className = 'hold-canvas'
    document.body.appendChild(wrapper)
    const off = place('z', 'offgrid', 0)
    const r = await ReactThreeTestRenderer.create(
      <HoldScene
        hold={hold}
        placements={[place('a', 'b1', 0)]}
        boxes={[box('a', 'seraphim'), box('z', 'seraphim')]}
        highlight={{ a: 'A', z: 'B' }}
        dimOthers
        view="iso"
        offGrid={[off]}
        htmlTarget={{ current: wrapper }}
      />
    )
    await ReactThreeTestRenderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    mounted = r
    expect(wrapper.querySelectorAll('.hold-exit-label')).toHaveLength(0)
    expect(wrapper.textContent).not.toContain('EXIT')
    for (const cls of ['.hold-badge', '.hold-ruler-label', '.hold-offgrid-label']) {
      const found = [...wrapper.querySelectorAll(cls)]
      expect(found.length, cls).toBeGreaterThan(0)
      for (const el of found) expect(takesPointer(el, wrapper), cls).toBe(false)
    }
  })
})
