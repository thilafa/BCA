import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Location } from '@core/data/reference'
import type { AppState, StopRecord } from '@core/model/types'
import { useBca } from '../../src/client/BcaProvider'
import type { MapCanvasProps } from '../../src/client/components/map/MapCanvas'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { bcaApi, LOCATIONS, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
// the canvas needs WebGL: a stand-in records what the screen gives it
const map = vi.hoisted(() => ({ props: null as null | MapCanvasProps, webgl: true }))
vi.mock('../../src/client/components/map/LazyMapCanvas', () => ({
  LazyMapCanvas: (props: MapCanvasProps) => {
    map.props = props
    return <div data-testid="map" />
  }
}))
vi.mock('../../src/client/components/map/webgl', () => ({ hasWebGL: () => map.webgl }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

/** Port Tressler (stop 1) is in Stanton, Seraphim (stop 2) in Pyro; only Seraphim has a map position */
const PLACED: Location[] = LOCATIONS.map((l) => (l.id === 'seraphim' ? { ...l, system: 'pyro', pos: { x: 1e9, y: 0, z: 0 } } : l))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  map.props = null
  map.webgl = true
  Element.prototype.scrollIntoView = vi.fn()
})

const stopCards = (): HTMLElement[] => screen.getAllByRole('listitem').filter((li) => li.classList.contains('stop-card'))

describe('the stop list on the Route screen', () => {
  it('puts a JUMP TO divider between stops of different systems, and none between stops of one system', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const divider = screen.getByRole('separator')
    expect(divider).toHaveTextContent('— JUMP TO PYRO —')
    // between stop 1 and stop 2
    expect(divider.previousElementSibling).toBe(stopCards()[0])
    expect(divider.nextElementSibling).toBe(stopCards()[1])
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it('has no divider when every stop is in one system', () => {
    mockBca({ locations: LOCATIONS })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('a divider does not shift which card is selected or scrolled into view', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(stopCards()[1]!).getByText('Seraphim Station'))
    expect(stopCards()[1]).toHaveClass('selected')
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(stopCards()[1])
  })

  it('marks a stop without a map position with NO MAP POSITION, and only that stop', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(within(stopCards()[0]!).getByText('NO MAP POSITION')).toBeInTheDocument()
    expect(within(stopCards()[1]!).queryByText('NO MAP POSITION')).toBeNull()
  })
})

describe('the map and its 2D fallback', () => {
  it('shows the 3D map beside the list with WebGL', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByTestId('map')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'System chart' })).toBeNull()
  })

  it('without WebGL the 2D SystemChart is drawn with the same list (and no map notes)', () => {
    map.webgl = false
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByTestId('map')).toBeNull()
    expect(screen.getByRole('region', { name: 'System chart' })).toBeInTheDocument()
    expect(stopCards()).toHaveLength(2)
    expect(screen.getByRole('separator')).toHaveTextContent('— JUMP TO PYRO —')
    expect(screen.queryByText('NO MAP POSITION')).toBeNull()
  })

  it('a lost WebGL context switches to the 2D chart without a crash, the list unchanged', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(stopCards()[1]!).getByText('Seraphim Station'))
    act(() => map.props!.onContextLost!())
    expect(screen.queryByTestId('map')).toBeNull()
    expect(screen.getByRole('region', { name: 'System chart' })).toBeInTheDocument()
    expect(stopCards()).toHaveLength(2)
    expect(screen.getAllByText('Seraphim Station').length).toBeGreaterThan(0)
    // the list is the 2D chart's: nothing is selected there
    expect(stopCards()[1]).not.toHaveClass('selected')
  })
})

describe('ALL view', () => {
  it('draws the three system clusters with their summary tags', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }))
    expect(map.props!.view).toEqual({ mode: 'all' })
    expect(map.props!.model.clusters?.map((c) => c.summary)).toEqual(['STANTON · 1 STOP · 0 SCU DROP', 'PYRO · 1 STOP · 64 SCU DROP', 'NYX · —'])
  })

  it('opening a cluster shows that system and its tab', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }))
    act(() => map.props!.onOpenSystem!('nyx'))
    expect(map.props!.view).toEqual({ mode: 'system', system: 'nyx' })
    expect(screen.getByRole('button', { name: 'NYX' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('past stops P10: the map opens a done stop', () => {
  const local = (h: number, m: number): string => new Date(2026, 11, 7, h, m).toISOString()
  const STOPS: StopRecord[] = [
    { place: 'tressler', at: local(13, 2), cargo: [{ contractId: 'C1', side: 'pick', scu: 64, boxes: 4 }], leg: null },
    { place: 'seraphim', at: local(13, 21), cargo: [{ contractId: 'C1', side: 'drop', scu: 32, boxes: 2 }], leg: null }
  ]
  const withRun = (): Partial<AppState> => ({ run: { id: 'r', startedAt: local(12, 0), stops: STOPS, contractIds: ['C1'] } })
  const doneItems = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.stop-scroll .done-item'))
  const doneRow = (i: number): HTMLElement => doneItems()[i]!.querySelector<HTMLElement>('.done-row')!

  beforeEach(() => localStorage.clear())

  it('gives the map each done stop’s words and the open one', () => {
    mockBca({ locations: PLACED }, withRun())
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(map.props!.doneText!(1)).toBe('✓ 13:21 · DROP 32 SCU')
    // Seraphim, the only placed one, is in Pyro
    fireEvent.click(screen.getByRole('button', { name: 'PYRO' }))
    expect(map.props!.model.done!.map((d) => [d.locationId, d.stops])).toEqual([['seraphim', [1]]])
    expect(map.props!.openDone ?? null).toBeNull()
  })

  it('OPEN from the map opens the done row in the list and scrolls it into view', () => {
    // the owner had hidden the done stops: OPEN shows them
    localStorage.setItem('bca.routeShowDone', 'hidden')
    mockBca({ locations: PLACED }, withRun())
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(doneItems()).toHaveLength(0)
    act(() => map.props!.onOpenDone!(1))
    expect(doneRow(1)).toHaveAttribute('aria-expanded', 'true')
    expect(doneRow(0)).toHaveAttribute('aria-expanded', 'false')
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(doneItems()[1])
    // OPEN again on the open stop keeps it open and scrolls to it again
    vi.mocked(Element.prototype.scrollIntoView).mockClear()
    act(() => map.props!.onOpenDone!(1))
    expect(doneRow(1)).toHaveAttribute('aria-expanded', 'true')
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(doneItems()[1])
  })

  it('a reveal is used once: the last stop done keeps the list in the side column, keeps HIDE and does not scroll again', () => {
    mockBca({ locations: PLACED }, withRun())
    const { rerender } = render(<RouteScreen onOpenManifest={() => {}} />)
    act(() => map.props!.onOpenDone!(1))
    expect(doneItems()).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: /^HIDE DONE/ }))
    expect(doneItems()).toHaveLength(0)
    vi.mocked(Element.prototype.scrollIntoView).mockClear()
    const toggle = screen.getByRole('button', { name: /^SHOW DONE/ })
    // no stop left: the done list stays where it was, in the side column (route layout: fixed zones)
    mockBca({ locations: PLACED, plan: planView({ stops: [], nextStop: null }) }, withRun())
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.getByRole('button', { name: /^SHOW DONE/ })).toBe(toggle)
    expect(toggle.closest('.route-side .stop-scroll')).not.toBeNull()
    expect(document.querySelectorAll('.done-item')).toHaveLength(0)
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
  })

  it('a map OPEN carries the stop identity: a shifted index never opens another stop', () => {
    mockBca({ locations: PLACED }, withRun())
    const { rerender } = render(<RouteScreen onOpenManifest={() => {}} />)
    act(() => map.props!.onOpenDone!(1))
    expect(map.props!.openDone).toBe(1)
    // the first stop removed, and another stop recorded after: index 1 is a different stop now
    const later: StopRecord = { place: 'tressler', at: local(14, 0), cargo: [{ contractId: 'C1', side: 'drop', scu: 32, boxes: 2 }], leg: null }
    mockBca({ locations: PLACED }, { run: { id: 'r', startedAt: local(12, 0), stops: [STOPS[1]!, later], contractIds: ['C1'] } })
    rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(map.props!.openDone ?? null).toBeNull()
    expect(document.querySelectorAll('.stop-scroll .done-row[aria-expanded="true"]')).toHaveLength(0)
  })

  it('opening a done row marks its DoneMark active', () => {
    mockBca({ locations: PLACED }, withRun())
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(doneRow(1))
    expect(map.props!.openDone).toBe(1)
    fireEvent.click(doneRow(1))
    expect(map.props!.openDone ?? null).toBeNull()
  })
})

describe('the map pane never scrolls with the page (MP-R20)', () => {
  it('the map is outside the only scroller, which holds the stop list', () => {
    mockBca({ locations: PLACED })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const scroller = document.querySelector('.stop-scroll')!
    expect(scroller.querySelector('.stop-list')).not.toBeNull()
    expect(scroller.contains(screen.getByTestId('map'))).toBe(false)
    expect(screen.getByTestId('map').closest('.route-chart')).not.toBeNull()
    expect(document.querySelector('.route-screen')).toHaveClass('route-fixed')
  })
})
