import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import { useBca } from '../../src/client/BcaProvider'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { bcaApi, LOCATIONS, planView } from './bcaFixtures'

// the real fiber module's CJS dependencies require() three, which logs a one-off deprecation warning
vi.hoisted(() => {
  ;(globalThis as unknown as { process: { noDeprecation: boolean } }).process.noDeprecation = true
})

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
vi.mock('../../src/client/components/map/webgl', async (orig) => ({ ...(await orig<object>()), hasWebGL: () => true }))
// the real MapCanvas behind the real lazy import; only the WebGL Canvas is a stand-in (onCreated hands it the canvas)
vi.mock('@react-three/fiber', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Canvas: ({ onCreated }: { onCreated?: (state: unknown) => void }) => (
    <canvas
      ref={(el) => {
        if (el && !el.dataset.created) {
          el.dataset.created = '1'
          onCreated?.({ gl: { domElement: el } })
        }
      }}
    />
  )
}))
vi.mock('@react-three/drei', () => ({ Html: () => null, Line: () => null, OrbitControls: () => null }))

/** Seraphim is placed (Pyro); the ship ends the run at an unplaced location */
const PLACED: Location[] = [...LOCATIONS.map((l) => (l.id === 'seraphim' ? { ...l, system: 'pyro' as const, pos: { x: 1e9, y: 0, z: 0 } } : l)), { ...LOCATIONS[0]!, id: 'nowhere', name: 'ArcCorp Mining 045', pos: null }]

// the lazy chunk transforms three, R3F and drei on a cold run: load it once up front, so the
// waits below measure the remount, not the first import (the lazy() call still goes through it)
beforeAll(async () => {
  await import('../../src/client/components/map/MapCanvas')
}, 30_000)

/** generous: a loaded CI runner can still take a while to resolve the lazy component */
const LONG = { timeout: 10_000 }

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  Element.prototype.scrollIntoView = vi.fn()
})

describe('the map unmounting while the Route screen stays (I1)', () => {
  it("R3F's teardown losing the context does not switch the next run to the 2D chart", async () => {
    vi.mocked(useBca).mockReturnValue(bcaApi({ locations: PLACED }))
    const { rerender, container } = render(<RouteScreen onOpenManifest={() => {}} />)
    const canvas = await waitFor(() => {
      const c = container.querySelector('canvas')
      expect(c).not.toBeNull()
      return c!
    }, LONG)
    // the last stop is done at a place without a map position: no stops, no chart, the map unmounts
    vi.mocked(useBca).mockReturnValue(bcaApi({ locations: PLACED, plan: planView({ stops: [], stopCount: 0 }) }, { currentLocation: 'nowhere' }))
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(container.querySelector('canvas')).toBeNull()
    act(() => void canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })))
    // the owner accepts the next contracts without leaving ROUTE: the 3D map again
    vi.mocked(useBca).mockReturnValue(bcaApi({ locations: PLACED }))
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    await waitFor(() => expect(container.querySelector('canvas')).not.toBeNull(), LONG)
    expect(screen.queryByRole('region', { name: 'System chart' })).toBeNull()
  }, 30_000)
})
