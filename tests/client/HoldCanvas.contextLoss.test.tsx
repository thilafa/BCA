import { act, render, screen } from '@testing-library/react'
import { BoxGeometry, Mesh } from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HoloEntry } from '@core/hold/holoCalibration'
import type { ShipHold } from '@core/hold/types'
import type { HoldSceneProps } from '../../src/client/components/hold/HoldCanvas'

// the test renderer's CJS build require()s three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the WebGL Canvas is a stand-in: a plain <canvas> handed to onCreated; what it was given is recorded
const fiber = vi.hoisted(() => ({ dpr: [] as unknown[], scenes: [] as HoldSceneProps[], canvases: [] as HTMLCanvasElement[] }))
vi.mock('@react-three/fiber', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Canvas: ({ onCreated, dpr, children }: { onCreated?: (s: unknown) => void; dpr: unknown; children: React.ReactNode }) => {
    fiber.dpr.push(dpr)
    const scene = (Array.isArray(children) ? children : [children]).find((c) => (c as { props?: { hold?: unknown } })?.props?.hold) as { props: HoldSceneProps }
    fiber.scenes.push(scene.props)
    return (
      <canvas
        ref={(el) => {
          if (el && !el.dataset.created) {
            el.dataset.created = '1'
            fiber.canvases.push(el)
            onCreated?.({ gl: { domElement: el } })
          }
        }}
      />
    )
  }
}))
vi.mock('@react-three/drei', () => ({ Html: () => null, Edges: () => null, OrbitControls: () => null }))
// the hull is "loaded" at once
const holo = vi.hoisted(() => ({ status: 'ready' as 'ready' | 'loading' }))
vi.mock('../../src/client/components/hold/holoHull', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/client/components/hold/holoHull')>()
  const hull = real.prepareHull(new Mesh(new BoxGeometry(1, 1, 1)))
  return { ...real, useHoloHull: (slug: string | null) => (slug ? { status: holo.status, hull: holo.status === 'ready' ? hull : null } : { status: 'off', hull: null }) }
})

const { default: HoldCanvas } = await import('../../src/client/components/hold/HoldCanvas')

const hold: ShipHold = {
  ship: 'Test', totalScu: 128, loadableScu: 128, layout: 'sccargo', anchored: false,
  bays: [{ id: 'b1', name: 'Bay', x: 0, y: 0, z: 0, w: 4, l: 8, h: 4, scu: 128, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const entry: HoloEntry = { slug: 'test-ship', verified: false, model: { scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] }, grids: { b1: { x: 0, y: 0, z: 0, rotY: 0 } } }
const props = { hold, placements: [], boxes: [], highlight: {}, dimOthers: false, view: 'iso' as const }
const lastScene = (): HoldSceneProps => fiber.scenes[fiber.scenes.length - 1]!
const loseContext = (canvas: HTMLCanvasElement) => act(() => void canvas.dispatchEvent(new Event('webglcontextlost')))

beforeEach(() => {
  fiber.dpr = []
  fiber.scenes = []
  fiber.canvases = []
  holo.status = 'ready'
})

describe('the hold canvas (Polish 2 §3 fix round)', () => {
  it('caps the pixel ratio while the hull is drawn', () => {
    const { rerender } = render(<HoldCanvas {...props} hologram={entry} />)
    expect(fiber.dpr.at(-1)).toEqual([1, 1.5])
    rerender(<HoldCanvas {...props} hologram={null} />)
    expect(fiber.dpr.at(-1)).toEqual([1, 2])
  })

  it('a lost WebGL context brings the hold back without the hologram; a second loss shows a plain message, never a blank', () => {
    const statuses: string[] = []
    render(<HoldCanvas {...props} hologram={entry} onHologram={(s) => statuses.push(s)} />)
    expect(lastScene().holo?.hull).toBeTruthy()
    loseContext(fiber.canvases[0]!)
    // a fresh canvas, the hold drawn as today
    expect(fiber.canvases).toHaveLength(2)
    expect(lastScene().holo).toBeUndefined()
    expect(lastScene().hold).toBe(hold)
    expect(statuses.at(-1)).toBe('off')
    loseContext(fiber.canvases[1]!)
    expect(document.querySelector('canvas')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('3D HOLD UNAVAILABLE · USE THE LISTS')
  })

  it('a loss on a canvas already replaced (or torn down) changes nothing', () => {
    render(<HoldCanvas {...props} hologram={entry} />)
    const first = fiber.canvases[0]!
    loseContext(first)
    loseContext(first)
    expect(fiber.canvases).toHaveLength(2)
    expect(document.querySelector('canvas')).not.toBeNull()
  })
})
