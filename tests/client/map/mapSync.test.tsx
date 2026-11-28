import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import type { Body } from '@core/data/bodies'
import type { Location } from '@core/data/reference'
import { useBca } from '../../../src/client/BcaProvider'
import type { MapCanvasProps, MapCommands } from '../../../src/client/components/map/MapCanvas'
import { buildMapModel, type MapView } from '../../../src/client/components/map/mapModel'
import { viewForStop } from '../../../src/client/components/map/mapSync'
import { useRouteMap } from '../../../src/client/components/map/RouteMap'
import { RouteScreen } from '../../../src/client/screens/RouteScreen'
import { bcaApi, line, LOCATIONS, planView } from '../bcaFixtures'

vi.mock('../../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
// the canvas needs WebGL: a stand-in records what the screen gives it and plays the map's clicks
const map = vi.hoisted(() => ({ props: null as null | MapCanvasProps, framed: [] as number[], fits: 0, resets: 0, zoomed: [] as string[], bodies: [] as string[] }))
vi.mock('../../../src/client/components/map/LazyMapCanvas', async () => {
  const { useImperativeHandle } = await import('react')
  return {
    LazyMapCanvas: (props: MapCanvasProps) => {
      map.props = props
      useImperativeHandle(props.ref, (): MapCommands => ({
        fitRoute: () => void map.fits++,
        resetView: () => void map.resets++,
        frameStop: (n) => void map.framed.push(n),
        zoomToPlace: (id) => void map.zoomed.push(id),
        frameBody: (id) => void map.bodies.push(id)
      }))
      return (
        <div data-testid="map">
          <button type="button" onClick={() => props.onSelectStop?.(1)}>
            MAP STOP 1
          </button>
          <button type="button" onClick={() => props.onSelectStop?.(2)}>
            MAP STOP 2
          </button>
          <button type="button" onClick={() => props.onFocus?.('microtech')}>
            MAP FOCUS MICROTECH
          </button>
          {props.card}
        </div>
      )
    }
  }
})
vi.mock('../../../src/client/components/map/webgl', () => ({ hasWebGL: () => true }))

const body = (id: string, name: string, x: number, y: number, radius: number, kind: Body['kind'] = 'planet'): Body => ({
  id,
  name,
  system: 'stanton',
  kind,
  parent: null,
  x,
  y,
  z: 0,
  radius,
  approx: false
})
const BODIES: Body[] = [body('stanton-star', 'Stanton', 0, 0, 7e8, 'star'), body('crusader', 'Crusader', 19e9, 0, 7.45e6), body('microtech', 'microTech', 22e9, 37e9, 1e6)]
// Port Tressler orbits microTech, Seraphim orbits Crusader (between 1.05 and 2 radii: stations, not outposts)
const PLACED: Location[] = LOCATIONS.map((l) =>
  l.id === 'tressler'
    ? { ...l, body: 'microTech', pos: { x: 22e9 + 1.5e6, y: 37e9, z: 0 } }
    : l.id === 'seraphim'
      ? { ...l, body: 'Crusader', pos: { x: 19e9 + 1e7, y: 0, z: 0 } }
      : l
)

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  map.props = null
  map.framed = []
  map.fits = 0
  map.resets = 0
  map.bodies = []
  Element.prototype.scrollIntoView = vi.fn()
})

const stopItem = (n: number): HTMLElement => screen.getAllByRole('listitem').filter((li) => li.classList.contains('stop-card'))[n - 1]!

describe('list ↔ map sync on the Route screen', () => {
  it('opens on the system of the next stop with nothing selected', () => {
    mockBca({ locations: PLACED, bodies: BODIES })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(map.props!.view).toEqual({ mode: 'system', system: 'stanton' })
    expect(map.props!.selectedStop ?? null).toBeNull()
    expect(map.props!.model.markers.map((m) => m.stopNumbers)).toContainEqual([2])
  })

  it('FOCUS on a body keeps the system view and flies the camera to the body (no separate focus view); a stop picked in the list then is selected and framed', () => {
    mockBca({ locations: PLACED, bodies: BODIES })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'MAP FOCUS MICROTECH' }))
    expect(map.props!.view).toEqual({ mode: 'system', system: 'stanton' })
    expect(map.bodies).toEqual(['microtech'])
    expect(screen.queryByRole('button', { name: '◂ BACK TO SYSTEM' })).toBeNull()
    // pressed again: it just flies there again
    fireEvent.click(screen.getByRole('button', { name: 'MAP FOCUS MICROTECH' }))
    expect(map.bodies).toEqual(['microtech', 'microtech'])
    fireEvent.click(within(stopItem(2)).getByText('Seraphim Station'))
    expect(map.props!.view).toEqual({ mode: 'system', system: 'stanton' })
    expect(map.props!.selectedStop).toBe(2)
    expect(map.framed).toEqual([2])
    expect(stopItem(2)).toHaveClass('selected')
  })

  it("FOCUS from ALL or another system's view opens the body's system view first, then flies to the body", () => {
    mockBca({ locations: PLACED, bodies: BODIES })
    render(<RouteScreen onOpenManifest={() => {}} />)
    for (const tab of ['ALL', 'PYRO']) {
      fireEvent.click(screen.getByRole('button', { name: tab }))
      expect(map.props!.view).not.toEqual({ mode: 'system', system: 'stanton' })
      fireEvent.click(screen.getByRole('button', { name: 'MAP FOCUS MICROTECH' }))
      expect(map.props!.view).toEqual({ mode: 'system', system: 'stanton' })
    }
    expect(map.bodies).toEqual(['microtech', 'microtech'])
  })

  it("the list's buttons do not select their stop", () => {
    mockBca({ locations: PLACED, bodies: BODIES })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Move stop 1 down' }))
    expect(map.props!.selectedStop ?? null).toBeNull()
    expect(map.framed).toEqual([])
  })

  it('a stop picked on the map is highlighted in the list and scrolled into view', () => {
    mockBca({ locations: PLACED, bodies: BODIES })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'MAP STOP 2' }))
    expect(stopItem(2)).toHaveClass('selected')
    expect(stopItem(1)).not.toHaveClass('selected')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(stopItem(2))
    // picked on the map: the camera stays where the owner put it
    expect(map.framed).toEqual([])
  })

  it("the map's stop card: OPEN CONTRACTS opens the contract detail panel", () => {
    const api = mockBca({ locations: PLACED, bodies: BODIES })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'MAP STOP 2' }))
    const card = screen.getByRole('region', { name: 'STOP 2' })
    fireEvent.click(within(card).getByRole('button', { name: 'OPEN CONTRACTS' }))
    expect(api.openContractDetail).toHaveBeenCalledWith('C1')
    fireEvent.click(within(card).getByRole('button', { name: 'Close stop card' }))
    expect(screen.queryByRole('region', { name: 'STOP 2' })).toBeNull()
    expect(stopItem(2)).not.toHaveClass('selected')
  })

  it("SCU HERE? on the next stop's card opens the STOP DONE panel's ADJUST SCU list (Polish 3: never the Hold screen)", () => {
    const unknown = planView({
      stops: [
        { ...planView().stops[0]!, picks: [line({ legId: 'C1:0~p0', scu: 100, estimated: true })] },
        { ...planView().stops[1]!, drops: [line({ scu: 100, estimated: true })] }
      ]
    })
    mockBca({ locations: PLACED, bodies: BODIES, plan: unknown })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'MAP STOP 1' }))
    const card = screen.getByRole('region', { name: 'STOP 1' })
    expect(card).toHaveTextContent('PICK ? SCU AGRICIUM (EST 100)')
    fireEvent.click(within(card).getByRole('button', { name: 'SCU HERE?' }))
    const panel = screen.getByRole('dialog', { name: 'STOP DONE' })
    expect(within(panel).getByRole('button', { name: 'CONFIRM & NEXT' })).toBeInTheDocument()
  })

  it("another stop's card starts with its contract chooser closed", () => {
    const two = [line(), line({ contractId: 'C2', objectiveId: 'C2:0', commodity: 'Tin' })]
    const plan = planView({ stops: [{ ...planView().stops[0]!, picks: two }, { ...planView().stops[1]!, drops: two }] })
    mockBca({ locations: PLACED, bodies: BODIES, plan })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'MAP STOP 1' }))
    fireEvent.click(within(screen.getByRole('region', { name: 'STOP 1' })).getByRole('button', { name: 'OPEN CONTRACTS' }))
    expect(within(screen.getByRole('region', { name: 'STOP 1' })).getByRole('button', { name: 'Open contract C2' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'MAP STOP 2' }))
    expect(within(screen.getByRole('region', { name: 'STOP 2' })).queryByRole('button', { name: 'Open contract C2' })).toBeNull()
  })

  it('builds no 3D model without WebGL (the 2D chart is shown instead)', () => {
    const plan = planView()
    const state = bcaApi().state
    const off = renderHook(() => useRouteMap(plan, state, PLACED, BODIES, false))
    expect(off.result.current.model.markers).toEqual([])
    const on = renderHook(() => useRouteMap(plan, state, PLACED, BODIES, true))
    expect(on.result.current.model.markers.length).toBeGreaterThan(0)
  })

  it('FIT ROUTE and RESET VIEW drive the map; a tab changes the view', () => {
    mockBca({ locations: PLACED, bodies: BODIES })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'FIT ROUTE' }))
    fireEvent.click(screen.getByRole('button', { name: 'RESET VIEW' }))
    expect([map.fits, map.resets]).toEqual([1, 1])
    fireEvent.click(screen.getByRole('button', { name: 'PYRO' }))
    expect(map.props!.view).toEqual({ mode: 'system', system: 'pyro' })
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }))
    expect(map.props!.view).toEqual({ mode: 'all' })
  })
})

describe('viewForStop', () => {
  const plan = planView()
  const at = (view: MapView, n: number): MapView => viewForStop(view, buildMapModel(plan, PLACED, BODIES, view), n, plan, PLACED)

  it('keeps a view that shows the stop', () => {
    expect(at({ mode: 'system', system: 'stanton' }, 2)).toEqual({ mode: 'system', system: 'stanton' })
    expect(at({ mode: 'all' }, 2)).toEqual({ mode: 'all' })
    expect(at({ mode: 'focus', system: 'stanton', bodyId: 'microtech' }, 1)).toEqual({ mode: 'focus', system: 'stanton', bodyId: 'microtech' })
  })

  it("returns to the stop's system view from another body's focus or another system", () => {
    expect(at({ mode: 'focus', system: 'stanton', bodyId: 'microtech' }, 2)).toEqual({ mode: 'system', system: 'stanton' })
    expect(at({ mode: 'system', system: 'pyro' }, 2)).toEqual({ mode: 'system', system: 'stanton' })
  })

  it('leaves the view alone for a stop with no map position', () => {
    const unplaced = PLACED.map((l) => (l.id === 'seraphim' ? { ...l, pos: null, body: null } : l))
    const view: MapView = { mode: 'focus', system: 'stanton', bodyId: 'microtech' }
    expect(viewForStop(view, buildMapModel(plan, unplaced, BODIES, view), 2, plan, unplaced)).toBe(view)
  })
})
