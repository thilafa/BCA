import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MapModel } from '../../../src/client/components/map/mapModel'

// the real fiber module's CJS dependencies require() three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the real Canvas needs WebGL: the frame around it is what is under test here
// (onCreated is what the real Canvas calls with its renderer, whose element is the canvas)
const frame = vi.hoisted(() => ({ canvas: null as HTMLCanvasElement | null, frameloop: [] as unknown[] }))
vi.mock('@react-three/fiber', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Canvas: ({ onCreated, frameloop }: { onCreated?: (state: unknown) => void; frameloop?: unknown }) => (
    frame.frameloop.push(frameloop),
    <canvas
      ref={(el) => {
        if (el && frame.canvas !== el) {
          frame.canvas = el
          onCreated?.({ gl: { domElement: el } })
        }
      }}
    />
  )
}))
vi.mock('@react-three/drei', () => ({ Html: () => null, Line: () => null, OrbitControls: () => null }))

const { default: MapCanvas } = await import('../../../src/client/components/map/MapCanvas')

const empty: MapModel = { markers: [], bodies: [], routeSegments: [], exits: [], unplaced: [], bounds: { min: [0, 0, 0], max: [0, 0, 0] } }

describe('MapCanvas frame', () => {
  it('draws nothing until the shaders are compiled: no frame loop yet, and LOADING MAP… over the canvas', () => {
    frame.frameloop = []
    const { container } = render(<MapCanvas model={empty} view={{ mode: 'system', system: 'pyro' }} />)
    expect(frame.frameloop.at(-1)).toBe('never')
    expect(container.querySelector('.map-canvas canvas')).not.toBeNull()
    expect(container.querySelector('.map-loading-over')?.textContent).toBe('LOADING MAP…')
  })

  it('suppresses the browser context menu over the map (right-drag rotates)', () => {
    const { container } = render(<MapCanvas model={empty} view={{ mode: 'system', system: 'pyro' }} />)
    const frame = container.querySelector('.map-canvas')!
    // fireEvent returns false when the default was prevented
    expect(fireEvent.contextMenu(frame.querySelector('canvas')!)).toBe(false)
  })

  it('reports a lost WebGL context, with the latest callback', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { container, rerender } = render(<MapCanvas model={empty} view={{ mode: 'system', system: 'pyro' }} onContextLost={first} />)
    rerender(<MapCanvas model={empty} view={{ mode: 'system', system: 'pyro' }} onContextLost={second} />)
    fireEvent(container.querySelector('canvas')!, new Event('webglcontextlost', { cancelable: true }))
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it("stops listening when the map unmounts: R3F's own teardown loses the context, and that is no loss", () => {
    const onContextLost = vi.fn()
    const { container, unmount } = render(<MapCanvas model={empty} view={{ mode: 'system', system: 'pyro' }} onContextLost={onContextLost} />)
    const canvas = container.querySelector('canvas')!
    unmount()
    // what gl.forceContextLoss() does on the detached canvas
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
    expect(onContextLost).not.toHaveBeenCalled()
  })
})
