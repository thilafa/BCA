import { act, fireEvent, render, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Body } from '@core/data/bodies'
import { normalizeLocations } from '@core/data/reference'
import { emptyState } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import type { MapCanvasProps } from '../../../src/client/components/map/MapCanvas'
import { RouteMap, useRouteMap } from '../../../src/client/components/map/RouteMap'
import bodiesJson from '../../../data/reference/bodies.json?raw'
import locationsJson from '../../../data/reference/locations.json?raw'
import { planView } from '../bcaFixtures'

// the canvas needs WebGL: a stand-in records what the map gives it
const map = vi.hoisted(() => ({ props: null as null | MapCanvasProps }))
vi.mock('../../../src/client/components/map/LazyMapCanvas', () => ({
  LazyMapCanvas: (props: MapCanvasProps) => {
    map.props = props
    return <div data-testid="map" />
  }
}))

// MC-R15: a station (or a stop at a place of a body) leads to its body: the real reference data
const locations = normalizeLocations((JSON.parse(locationsJson) as { locations: unknown }).locations)
const bodies = (JSON.parse(bodiesJson) as { bodies: Body[] }).bodies
const idOf = (name: string): string => locations.find((l) => l.name === name)!.id
const stopAt = (locationId: string): PlanStop => ({
  locationId,
  picks: [],
  drops: [],
  loadAfter: 0,
  loadRange: { min: 0, max: 0 },
  mayNotFit: false,
  loadPct: 0,
  hasElevator: true,
  legGm: 1,
  flags: []
})
const plan = planView({ stops: [stopAt(idOf('Area18'))], stopCount: 1 })
const state = emptyState()

function Host(): React.JSX.Element {
  const sync = useRouteMap(plan, state, locations, bodies)
  return <RouteMap sync={sync} plan={plan} state={state} locations={locations} bodies={bodies} onOpenContract={() => {}} scuHereStop={null} onScuHere={() => {}} onContextLost={() => {}} />
}

beforeEach(() => {
  map.props = null
})

/** the body section of a tooltip or card: <BODY> with FOCUS, then its surface places */
function expectArcCorp(el: HTMLElement): HTMLElement {
  const section = within(el).getByRole('group', { name: /arccorp/i })
  expect(within(section).getByText(/^arccorp$/i)).toBeInTheDocument()
  // §11: the body's whole row is its FOCUS button, with the planet icon; each surface place has its icon
  const row = within(section).getByRole('button', { name: 'FOCUS ARCCORP' })
  expect(row).toHaveClass('map-row')
  expect(row.querySelector('svg.kind-icon')?.getAttribute('data-kind')).toBe('planet')
  expect(within(section).getAllByRole('listitem').every((li) => li.querySelector('svg.kind-icon[data-kind="surface"]') !== null)).toBe(true)
  const places = within(section).getAllByRole('listitem').map((li) => li.textContent)
  expect(places).toEqual(expect.arrayContaining([expect.stringMatching(/area18/i), expect.stringMatching(/riker memorial spaceport/i)]))
  return section
}

describe('MC-R15: a station leads to its body', () => {
  it("ArcCorp: Baijini Point's tooltip carries ARCCORP with FOCUS and its places (Area18, Riker Memorial Spaceport); FOCUS flies to ArcCorp in the same system view", () => {
    render(<Host />)
    const framed: string[] = []
    ;(map.props!.ref as { current: unknown }).current = { fitRoute: () => {}, resetView: () => {}, frameStop: () => {}, zoomToPlace: () => {}, frameBody: (id: string) => void framed.push(id) }
    expect(map.props!.view).toEqual({ mode: 'system', system: 'stanton' })
    const baijini = map.props!.model.markers.find((m) => m.name === 'Baijini Point')!
    const tip = render(<>{map.props!.placeTooltip!(baijini, () => {})}</>)
    expect(tip.container.querySelector('.map-tooltip-line')).toHaveTextContent(/^BAIJINI POINT$/)
    expect(tip.container).not.toHaveTextContent(/NO STOP|MAX BOX/)
    const section = expectArcCorp(tip.container)
    // the stop at Area18 has its badge in the list
    expect(within(section).getByText('1')).toHaveClass('map-badge')
    act(() => fireEvent.click(within(section).getByRole('button', { name: 'FOCUS ARCCORP' })))
    expect(map.props!.view).toEqual({ mode: 'system', system: 'stanton' })
    expect(framed).toEqual(['stanton-arccorp'])
  })

  it("a stop's waypoint card at a place of a body carries the same body section", () => {
    render(<Host />)
    act(() => map.props!.onSelectStop!(1))
    const card = render(<>{map.props!.card}</>)
    expectArcCorp(card.container)
  })

  it('fix round 1: the surface places are rows too: one zooms the map there, a stop also selects it', () => {
    render(<Host />)
    const zoomed: string[] = []
    const commands = map.props!.ref as { current: unknown }
    commands.current = { fitRoute: () => {}, resetView: () => {}, frameStop: () => {}, zoomToPlace: (id: string) => void zoomed.push(id), frameBody: () => {} }
    const baijini = map.props!.model.markers.find((m) => m.name === 'Baijini Point')!
    const tip = render(<>{map.props!.placeTooltip!(baijini, () => {})}</>)
    const section = expectArcCorp(tip.container)
    const rows = within(section).getAllByRole('listitem').map((li) => li.querySelector('button.map-row')!)
    expect(rows.every((b) => b !== null)).toBe(true)
    act(() => fireEvent.click(within(section).getByRole('button', { name: 'ZOOM TO RIKER MEMORIAL SPACEPORT' })))
    expect(zoomed).toEqual([idOf('Riker Memorial Spaceport')])
    act(() => fireEvent.click(within(section).getByRole('button', { name: /^STOP 1 AREA18$/ })))
    expect(zoomed).toEqual([idOf('Riker Memorial Spaceport'), idOf('Area18')])
    expect(map.props!.selectedStop).toBe(1)
  })

  it('past stops P10: a tooltip, its body section and a stop’s card list the done stops there; OPEN opens them', () => {
    const at = new Date(2026, 11, 7, 13, 21).toISOString()
    const done = (place: string, scu: number) => ({ place: idOf(place), at, cargo: [{ contractId: 'C1', side: 'pick' as const, scu, boxes: 1 }], leg: null })
    const withRun = { ...state, run: { id: 'r', startedAt: at, stops: [done('Baijini Point', 8), done('Riker Memorial Spaceport', 16), done('Area18', 32)], contractIds: ['C1'] } }
    const opened: number[] = []
    function RunHost(): React.JSX.Element {
      const sync = useRouteMap(plan, withRun, locations, bodies, true, { open: null, onOpen: (i) => void opened.push(i) })
      return <RouteMap sync={sync} plan={plan} state={withRun} locations={locations} bodies={bodies} onOpenContract={() => {}} scuHereStop={null} onScuHere={() => {}} onContextLost={() => {}} />
    }
    render(<RunHost />)
    const baijini = map.props!.model.markers.find((m) => m.name === 'Baijini Point')!
    const closed: number[] = []
    const tip = render(<>{map.props!.placeTooltip!(baijini, (i) => void closed.push(i))}</>)
    const texts = (el: HTMLElement): string[] => [...el.querySelectorAll('.map-done-text')].map((e) => e.textContent!)
    // the place's own, then its body's surface places' (Area18, a stop ahead, first)
    expect(texts(tip.container)).toEqual(['✓ 13:21 · PICK 8 SCU', '✓ 13:21 · PICK 32 SCU', '✓ 13:21 · PICK 16 SCU'])
    fireEvent.click(within(tip.container).getByRole('button', { name: 'OPEN ✓ 13:21 · PICK 16 SCU' }))
    expect(closed).toEqual([1])
    tip.unmount()
    // the waypoint card of Area18 (stop 1 ahead) lists its done stop; OPEN closes the card and opens it
    act(() => map.props!.onSelectStop!(1))
    const card = render(<>{map.props!.card}</>)
    const own = [...card.container.querySelector('.map-card')!.children].find((c) => c.classList.contains('map-done-rows'))!
    expect(texts(own as HTMLElement)).toEqual(['✓ 13:21 · PICK 32 SCU'])
    // the card's own place is not listed again under its body's surface places (carried (a))
    expect(texts(card.container)).toEqual(['✓ 13:21 · PICK 32 SCU', '✓ 13:21 · PICK 16 SCU'])
    act(() => fireEvent.click(within(own as HTMLElement).getByRole('button', { name: /^OPEN/ })))
    expect(opened).toEqual([2])
    expect(map.props!.selectedStop).toBeNull()
    expect(map.props!.doneText!(0)).toBe('✓ 13:21 · PICK 8 SCU')
  })

  it('a place without a body has no body section', () => {
    render(<Host />)
    const free = map.props!.model.markers.find((m) => m.name === 'Checkmate Station' || m.name.startsWith('ARC-L1'))!
    const tip = render(<>{map.props!.placeTooltip!(free, () => {})}</>)
    expect(within(tip.container).queryByRole('button', { name: /^FOCUS/ })).toBeNull()
    expect(within(tip.container).queryAllByRole('group')).toEqual([])
  })
})
