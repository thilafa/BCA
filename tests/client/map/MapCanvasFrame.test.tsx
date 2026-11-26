import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MapModel } from '../../../src/client/components/map/mapModel'

// the real fiber module's CJS dependencies require() three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

// the real Canvas needs WebGL: the frame around it is what is under test here
vi.mock('@react-three/fiber', async (importOriginal) => ({ ...(await importOriginal<object>()), Canvas: () => <canvas /> }))
vi.mock('@react-three/drei', () => ({ Html: () => null, Line: () => null, OrbitControls: () => null }))

const { default: MapCanvas } = await import('../../../src/client/components/map/MapCanvas')

const empty: MapModel = { markers: [], bodies: [], routeSegments: [], exits: [], unplaced: [], bounds: { min: [0, 0, 0], max: [0, 0, 0] } }

describe('MapCanvas frame', () => {
  it('suppresses the browser context menu over the map (right-drag rotates)', () => {
    const { container } = render(<MapCanvas model={empty} view={{ mode: 'system', system: 'pyro' }} />)
    const frame = container.querySelector('.map-canvas')!
    // fireEvent returns false when the default was prevented
    expect(fireEvent.contextMenu(frame.querySelector('canvas')!)).toBe(false)
  })
})
