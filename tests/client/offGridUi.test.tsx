import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { useBca } from '../../src/client/BcaProvider'
import { HoldIssues } from '../../src/client/components/hold/HoldIssues'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { HoldLoad } from '../../src/client/components/manifest/SidePanels'
import { UNMATCHED, holdSegments } from '../../src/client/components/manifest/manifestModel'
import { HoldTimeline } from '../../src/client/components/route/HoldTimeline'
import { RouteHeader } from '../../src/client/components/route/RouteHeader'
import { StopList } from '../../src/client/components/route/StopList'
import { TopBand } from '../../src/client/components/TopBand'
import { objective } from '../builders'
import { LOCATIONS, bcaApi, contract, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
const canvas = vi.hoisted(() => ({ props: [] as HoldCanvasProps[] }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({
  LazyHoldCanvas: (props: HoldCanvasProps) => {
    canvas.props.push(props)
    return <div data-testid="hold-canvas" />
  }
}))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  canvas.props = []
})

const locations = new Map(LOCATIONS.map((l) => [l.id, l]))

describe('hold bar', () => {
  it('shows the load range when estimates are involved, and MAY NOT FIT in amber', () => {
    render(<HoldLoad load={224} capacity={696} segments={[]} locations={locations} range={{ min: 224, max: 310 }} mayNotFit />)
    expect(screen.getByText('224–310 SCU')).toHaveClass('amber')
    expect(screen.getByText('MAY NOT FIT')).toHaveClass('amber')
  })

  it('shows no range when it is closed and no MAY NOT FIT when it fits', () => {
    render(<HoldLoad load={224} capacity={696} segments={[]} locations={locations} range={{ min: 224, max: 224 }} mayNotFit={false} />)
    expect(screen.queryByText(/–/)).toBeNull()
    expect(screen.queryByText('MAY NOT FIT')).toBeNull()
  })

  it('over 100% overflows red with +N SCU OFF-GRID', () => {
    render(<HoldLoad load={760} capacity={696} segments={[{ key: 'seraphim', scu: 760 }]} locations={locations} />)
    expect(screen.getByText('+64 SCU OFF-GRID')).toHaveClass('red-text')
    // the bar is the hold after the next stop
    expect(screen.getByText('+64 SCU OFF-GRID')).toHaveAttribute('title', '+64 SCU OFF-GRID AFTER THIS STOP')
    expect(screen.getByRole('img', { name: '760 of 696 SCU' })).toHaveClass('over')
    expect(screen.queryByText(/OFF-GRID/, { selector: '.red-text' })).toBeInTheDocument()
  })

  it('on the grid there is no off-grid line', () => {
    render(<HoldLoad load={696} capacity={696} segments={[{ key: 'seraphim', scu: 696 }]} locations={locations} />)
    expect(screen.queryByText(/OFF-GRID/)).toBeNull()
    expect(screen.getByRole('img', { name: '696 of 696 SCU' })).not.toHaveClass('over')
  })

  it('segments count cargo aboard with no routable destination as UNMATCHED, so they add up to the load', () => {
    const lost = contract({
      id: 'L',
      objectives: [objective({ id: 'L:0', scuTotal: 40, destination: null, rawDestination: 'Somewhere' })]
    })
    const state = { ...bcaApi().state!, contracts: { C1: contract(), L: lost }, aboard: { 'L:0': 40 } }
    const stops = [
      { ...planView().stops[0]!, loadAfter: 104 },
      { ...planView().stops[1]!, loadAfter: 40 }
    ]
    const plan = planView({ stops, nextStop: stops[0]!, unmatched: [{ contractId: 'L', objectiveId: 'L:0', field: 'destination', raw: 'Somewhere' }] })
    const segments = holdSegments(state, plan)
    expect(segments).toHaveLength(2)
    expect(segments).toEqual(expect.arrayContaining([{ key: UNMATCHED, scu: 40 }, { key: 'seraphim', scu: 64 }]))
    expect(segments.reduce((a, s) => a + s.scu, 0)).toBe(stops[0]!.loadAfter)
  })
})

describe('route header banners', () => {
  const header = (over: Parameters<typeof planView>[0]) =>
    render(
      <RouteHeader plan={planView(over)} locationById={locations} manual={false} busy={false} emptyText="" onStopDone={vi.fn()} onAuto={vi.fn()} onManual={vi.fn()} />
    )

  it('OFF-GRID — DROP FIRST in red while cargo is off the grid', () => {
    header({ offGridScu: 64 })
    const banner = screen.getByText('OFF-GRID — DROP FIRST').closest('.banner')
    expect(banner).toHaveClass('red')
    expect(screen.queryByText('NO ROUTE WITHOUT LOADING OVER THE GRID')).toBeNull()
  })

  it('NO ROUTE WITHOUT LOADING OVER THE GRID in red when the route has to', () => {
    header({ offGridScu: 64, overflowForced: true })
    expect(screen.getByText('NO ROUTE WITHOUT LOADING OVER THE GRID').closest('.banner')).toHaveClass('red')
    expect(screen.getByText('OFF-GRID — DROP FIRST')).toBeInTheDocument()
  })

  it('in MANUAL mode the forced banner names the owner order as the cause (M-6)', () => {
    render(
      <RouteHeader plan={planView({ offGridScu: 64, overflowForced: true, method: 'manual' })} locationById={locations} manual busy={false} emptyText="" onStopDone={vi.fn()} onAuto={vi.fn()} onManual={vi.fn()} />
    )
    const banner = screen.getByText('NO ROUTE WITHOUT LOADING OVER THE GRID').closest('.banner')
    expect(banner).toHaveTextContent('YOUR ORDER LOADS OVER THE GRID')
  })

  it('in automatic mode the forced banner has no manual-order line', () => {
    header({ offGridScu: 64, overflowForced: true })
    expect(screen.queryByText('YOUR ORDER LOADS OVER THE GRID')).toBeNull()
  })

  it('no banner on the grid', () => {
    header({})
    expect(screen.queryByText(/OFF-GRID|OVER THE GRID/)).toBeNull()
  })
})

describe('top band', () => {
  it('shows an OFF-GRID chip in red while cargo is off the grid', () => {
    const { rerender } = render(<TopBand active="hold" log={null} ship="C2" offGrid />)
    expect(screen.getByText('OFF-GRID')).toHaveClass('chip', 'bad')
    rerender(<TopBand active="hold" log={null} ship="C2" offGrid={false} />)
    expect(screen.queryByText('OFF-GRID')).toBeNull()
  })
})

// the next stop delivers C1:0's two 16s; a third C2:0 box rides along
const ship: ShipHold = {
  ship: 'Test', totalScu: 64, loadableScu: 64, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 16, h: 2, scu: 64, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const at = (boxId: string, z: number): BoxPlacement => ({ boxId, bayId: 'bay', x: 0, y: 0, z, w: 2, l: 4, h: 2, rotated: false })
const pad = (boxId: string, slot: number): BoxPlacement => ({ boxId, bayId: 'offgrid', x: slot, y: 0, z: 0, w: 2, l: 4, h: 2, rotated: false })

function offGridHold(over: { offGrid?: BoxPlacement[]; moveBack?: string[] } = {}): { stops: PlanStop[]; hold: HoldView } {
  const stops: PlanStop[] = [{ ...planView().stops[1]!, drops: [line({ scu: 32, boxes: [16, 16] })] }]
  const offGrid = over.offGrid ?? []
  const off = new Set(offGrid.map((p) => p.boxId))
  const onGrid = [at('C1:0#0', 0), at('C1:0#1', 4), at('C2:0#0', 8)].filter((p) => !off.has(p.boxId))
  const box = (id: string, objectiveId: string, contractId: string) => ({ id, size: 16, objectiveId, contractId, destId: 'seraphim', commodity: 'Agricium' })
  const hold: HoldView = {
    hold: ship,
    boxes: [box('C1:0#0', 'C1:0', 'C1'), box('C1:0#1', 'C1:0', 'C1'), box('C2:0#0', 'C2:0', 'C2')],
    boxSizes: { 'C1:0': [16, 16], 'C2:0': [16] },
    current: onGrid,
    initial: { placements: onGrid, offGrid, moveBack: [], unplaced: [], concessions: [] },
    steps: [
      {
        stopIndex: 0,
        placements: onGrid.filter((p) => p.boxId === 'C2:0#0'),
        load: [],
        unload: [{ boxId: 'C1:0#0', order: 1 }, { boxId: 'C1:0#1', order: 2 }],
        offGrid: offGrid.filter((p) => p.boxId === 'C2:0#0'),
        moveBack: over.moveBack ?? [],
        unplaced: [],
        concessions: []
      }
    ],
    warnings: []
  }
  return { stops, hold }
}

const c2 = contract({ id: 'C2', title: 'CX-3000', objectives: [objective({ id: 'C2:0', scuTotal: 16, commodity: 'Agricium', destination: 'tressler' })] })

function mountHold(over: Parameters<typeof offGridHold>[0] = {}, toggled: string[] = []) {
  const { stops, hold } = offGridHold(over)
  const api = mockBca(
    { plan: planView({ stops, nextStop: stops[0]!, hold }) },
    { contracts: { C1: contract(), C2: c2 }, aboard: { 'C1:0': 32, 'C2:0': 16 }, boxOffGrid: toggled }
  )
  render(<HoldScreen />)
  return api
}

describe('off-grid in the stop view', () => {
  it('the OFF-GRID toggle of an aboard box sends box.setOffGrid', () => {
    const api = mountHold()
    const unload = screen.getByRole('region', { name: 'UNLOAD HERE' })
    const toggle = within(unload).getByRole('button', { name: 'Off-grid box 2 Agricium' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(toggle).toHaveClass('touch-target')
    fireEvent.click(toggle)
    expect(api.send).toHaveBeenCalledWith({ type: 'box.setOffGrid', origin: 'user', boxIds: ['C1:0#1'], offGrid: true })
  })

  it('a toggled box is pressed and toggles back onto the grid', () => {
    const api = mountHold({ offGrid: [pad('C1:0#1', 0)] }, ['C1:0#1'])
    const toggle = within(screen.getByRole('region', { name: 'UNLOAD HERE' })).getByRole('button', { name: 'Off-grid box 2 Agricium' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(api.send).toHaveBeenCalledWith({ type: 'box.setOffGrid', origin: 'user', boxIds: ['C1:0#1'], offGrid: false })
  })

  it('a box off the grid because the hold is full is shown pressed and cannot be toggled', () => {
    mountHold({ offGrid: [pad('C1:0#1', 0)] })
    const toggle = within(screen.getByRole('region', { name: 'UNLOAD HERE' })).getByRole('button', { name: 'Off-grid box 2 Agricium' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toBeDisabled()
  })

  it('lists the boxes off the grid, with their own toggle, and draws them on the pad', () => {
    const api = mountHold({ offGrid: [pad('C2:0#0', 0)] }, ['C2:0#0'])
    const list = screen.getByRole('region', { name: 'OFF-GRID' })
    expect(list).toHaveTextContent('CX-3000')
    fireEvent.click(within(list).getByRole('button', { name: /Off-grid box/ }))
    expect(api.send).toHaveBeenCalledWith({ type: 'box.setOffGrid', origin: 'user', boxIds: ['C2:0#0'], offGrid: false })
    expect(canvas.props[canvas.props.length - 1]!.offGrid).toEqual([pad('C2:0#0', 0)])
  })

  it('MOVE BACK TO GRID lists the boxes the stop says fit again', () => {
    const api = mountHold({ offGrid: [pad('C2:0#0', 0)], moveBack: ['C2:0#0'] }, ['C2:0#0'])
    const list = screen.getByRole('region', { name: 'MOVE BACK TO GRID' })
    expect(list).toHaveTextContent('16 SCU')
    expect(list).toHaveTextContent('CX-3000')
    fireEvent.click(within(list).getByRole('button', { name: 'MOVE BACK TO GRID' }))
    expect(api.send).toHaveBeenCalledWith({ type: 'box.setOffGrid', origin: 'user', boxIds: ['C2:0#0'], offGrid: false })
  })

  it('no off-grid list and no MOVE BACK while everything is on the grid', () => {
    mountHold()
    expect(screen.queryByRole('region', { name: 'OFF-GRID' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'MOVE BACK TO GRID' })).toBeNull()
  })
})

describe('layout misses near full (MP-R9)', () => {
  const info = () => ({ id: 'b', objectiveId: 'o', contractId: 'c', size: 16, commodity: 'Gold', contract: 'CX', destination: null, destId: null })

  it('below 90% a box without a spot is the red layout warning', () => {
    render(<HoldIssues issues={[{ boxId: 'b', kind: 'unplaced' }]} info={info} nearFull={false} />)
    const li = screen.getByText(/DOESN'T FIT THE DELIVERY-ORDER LAYOUT/)
    expect(li).toHaveClass('red')
  })

  it('at 90% or more it is amber: NO PLANNED SPOT — PLACE WHERE IT FITS', () => {
    render(<HoldIssues issues={[{ boxId: 'b', kind: 'unplaced' }]} info={info} nearFull />)
    const li = screen.getByText(/NO PLANNED SPOT — PLACE WHERE IT FITS/)
    expect(li).toHaveClass('amber')
    expect(screen.queryByText(/DELIVERY-ORDER LAYOUT/)).toBeNull()
  })

  it('the stop view counts 90% of the ship from the load on arrival or after the stop', () => {
    const { stops, hold } = offGridHold()
    const step = { ...hold.steps[0]!, unplaced: ['C2:0#0'] }
    const full = { ...stops[0]!, loadAfter: 16, loadPct: 0.25 }
    // 48 aboard on arrival of a 50 SCU ship: 96%
    mockBca(
      { plan: planView({ stops: [full], nextStop: full, capacity: 50, hold: { ...hold, steps: [step] } }) },
      { contracts: { C1: contract(), C2: c2 }, aboard: { 'C1:0': 32, 'C2:0': 16 } }
    )
    render(<HoldScreen />)
    expect(screen.getByText(/NO PLANNED SPOT — PLACE WHERE IT FITS/)).toHaveClass('amber')
  })
})

describe('load range and MAY NOT FIT per stop on the Route screen (M-2)', () => {
  const ranged = (): PlanStop[] => {
    const [a, b] = planView().stops
    return [
      { ...a!, loadAfter: 224, loadRange: { min: 224, max: 310 }, mayNotFit: false },
      { ...b!, loadAfter: 640, loadPct: 0.92, loadRange: { min: 640, max: 760 }, mayNotFit: true },
      { ...b!, loadAfter: 0, loadPct: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false }
    ]
  }

  it('each stop card shows its load range in amber and MAY NOT FIT where the worst case would not fit', () => {
    render(<StopList stops={ranged()} capacity={696} locationById={locations} nextIndex={0} onReorder={() => {}} onToggleElevator={() => {}} />)
    const [first, second, third] = screen.getAllByRole('listitem')
    expect(within(first!).getByText('224–310 / 696')).toHaveClass('amber')
    expect(within(first!).queryByText('MAY NOT FIT')).toBeNull()
    expect(within(second!).getByText('640–760 / 696')).toHaveClass('amber')
    expect(within(second!).getByText('MAY NOT FIT')).toHaveClass('chip', 'amber')
    // a known load keeps its plain "load / capacity"
    expect(within(third!).getByText('0 / 696')).not.toHaveClass('amber')
    expect(within(third!).queryByText('MAY NOT FIT')).toBeNull()
  })

  it('the hold timeline outlines a MAY NOT FIT stop in amber and gives its range in the tooltip', () => {
    render(<HoldTimeline stops={ranged()} capacity={696} />)
    const [first, second, third] = screen.getAllByTestId('hold-bar')
    expect(second).toHaveClass('may-not-fit')
    expect(second).toHaveAttribute('title', 'Stop 2: 640–760 / 696 SCU · MAY NOT FIT')
    expect(first).not.toHaveClass('may-not-fit')
    expect(first).toHaveAttribute('title', 'Stop 1: 224–310 / 696 SCU')
    expect(third).toHaveAttribute('title', 'Stop 3: 0 / 696 SCU')
  })
})
