// SHOW IN HOLD (spec 2026-12-07-past-stops §5.3, P8, P9): the Hold opens on the next stop BEFORE LOADING with the boxes
// loaded at a done stop lit, a bar naming the stop by place and clock (no stop number) with CLEAR, and a side panel.
import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Location } from '@core/data/reference'
import type { HeldStop } from '@core/hold/stopWork'
import type { BoxPlacement, HoldView, ShipHold } from '@core/hold/types'
import type { PastStopRef } from '@core/model/pastStops'
import type { AppState, StopRecord } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { useBca } from '../../src/client/BcaProvider'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, LOCATIONS, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
const canvas = vi.hoisted(() => ({ props: [] as HoldCanvasProps[] }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({
  LazyHoldCanvas: (props: HoldCanvasProps) => {
    canvas.props.push(props)
    return <div data-testid="hold-canvas" />
  }
}))
const last = (): HoldCanvasProps => canvas.props[canvas.props.length - 1]!
const bright = (): string[] => [...(last().bright ?? [])].sort()

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  canvas.props = []
  localStorage.clear()
})

const local = (h: number, m: number): string => new Date(2026, 11, 7, h, m).toISOString()

const place = (id: string, name: string): Location => ({ ...LOCATIONS[0]!, id, name })
const locations = [...LOCATIONS, place('hdms-edmond', 'HDMS-Edmond'), place('baijini', 'Baijini Point')]

const ship: ShipHold = {
  ship: 'Test', totalScu: 256, loadableScu: 256, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 8, l: 16, h: 4, scu: 256, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const at = (boxId: string, i: number): BoxPlacement => ({ boxId, bayId: 'bay', x: (i % 4) * 2, y: 0, z: Math.floor(i / 4) * 4, w: 2, l: 4, h: 2, rotated: false })

const C2 = contract({ id: 'C2', title: 'CX-3300', objectives: [objective({ id: 'C2:0', commodity: 'Stims', scuTotal: 64, destination: 'baijini' })] })
const C3 = contract({ id: 'C3', title: 'CX-4400', objectives: [objective({ id: 'C3:0', commodity: 'Gold', scuTotal: 16, destination: 'everus' })] })
const stims = line({ contractId: 'C2', objectiveId: 'C2:0', commodity: 'Stims', scu: 32, boxes: [8, 8, 8, 8] })
const gold = line({ contractId: 'C3', objectiveId: 'C3:0', commodity: 'Gold', scu: 16, boxes: [8, 8] })
const STIMS = ['C2:0#0', 'C2:0#1', 'C2:0#2', 'C2:0#3']

/** aboard now: 4 Stims boxes for Baijini Point (the next stop) and 2 Gold boxes for Everus Harbor (the one after) */
function aboard(): { stops: PlanStop[]; hold: HoldView } {
  const [first] = planView().stops as [PlanStop]
  const stops: PlanStop[] = [
    { ...first, locationId: 'baijini', picks: [], drops: [stims] },
    { ...first, locationId: 'everus', picks: [], drops: [gold] }
  ]
  const view = holdViewOf(stops)
  const ids = view.boxes.map((b) => b.id)
  const hold: HoldView = {
    ...view,
    hold: ship,
    initial: { ...view.initial, placements: ids.map(at) },
    steps: view.steps.map((s, i) => ({ ...s, placements: ids.slice(i === 0 ? 4 : 6).map(at) })),
    boxes: view.boxes.map((b) => ({ ...b, destId: b.objectiveId === 'C2:0' ? 'baijini' : 'everus' }))
  }
  return { stops, hold }
}

type Move = [objectiveId: string, side: 'pick' | 'drop', scu: number, boxes: number]
/** a done stop with its moves and the cargo entries they add up to */
const done = (place: string, atTime: string, moves: Move[]): StopRecord => {
  const cargo = new Map<string, { contractId: string; side: 'pick' | 'drop'; scu: number; boxes: number }>()
  for (const [objectiveId, side, scu, boxes] of moves) {
    const contractId = objectiveId.split(':')[0]!
    const key = contractId + '/' + side
    const c = cargo.get(key) ?? { contractId, side, scu: 0, boxes: 0 }
    cargo.set(key, { ...c, scu: c.scu + scu, boxes: c.boxes + boxes })
  }
  return {
    place,
    at: atTime,
    cargo: [...cargo.values()],
    moves: moves.map(([objectiveId, side, scu, boxes]) => ({ contractId: objectiveId.split(':')[0]!, objectiveId, legId: null, side, scu, boxes })),
    leg: null
  }
}

/**
 * The run: Stims picked at Everus Harbor 13:00; at HDMS-Edmond 13:21 the other half of the Stims (still aboard) and
 * Agricium (delivered at Port Tressler 13:44)
 */
const EVERUS = done('everus', local(13, 0), [['C2:0', 'pick', 32, 2]])
const EDMOND = done('hdms-edmond', local(13, 21), [['C2:0', 'pick', 32, 2], ['C1:0', 'pick', 64, 2]])
const TRESSLER = done('tressler', local(13, 44), [['C1:0', 'drop', 64, 2]])
const RUN = [EVERUS, EDMOND, TRESSLER]
/** SHOW IN HOLD on HDMS-Edmond */
const REF: PastStopRef = { index: 1, at: local(13, 21) }

const stateOf = (run: StopRecord[], aboard: Record<string, number> = { 'C2:0': 32, 'C3:0': 16 }): Partial<AppState> => ({
  contracts: { C1: contract(), C2, C3 },
  aboard,
  run: { id: 'r', startedAt: local(12, 0), stops: run, contractIds: ['C1', 'C2', 'C3'] }
})

const api = (stops: PlanStop[], hold: HoldView, state: Partial<AppState> = stateOf(RUN)): ReturnType<typeof bcaApi> =>
  bcaApi({ locations, plan: planView({ stops, nextStop: stops[0] ?? null, hold }) }, state)

function mount(pastStop: PastStopRef | null = REF, onClearPastStop = vi.fn()): ReturnType<typeof render> & { onClearPastStop: typeof onClearPastStop } {
  const { stops, hold } = aboard()
  vi.mocked(useBca).mockReturnValue(api(stops, hold))
  return { ...render(<HoldScreen pastStop={pastStop} onClearPastStop={onClearPastStop} />), onClearPastStop }
}

const bar = (): HTMLElement => screen.getByText(/^BOXES LOADED AT /).closest('.banner') as HTMLElement
const panel = (): HTMLElement => screen.getByRole('region', { name: 'LOADED HERE' })

describe('SHOW IN HOLD', () => {
  it('opens on the next stop BEFORE LOADING', () => {
    const clear = vi.fn()
    const { rerender } = mount(null, clear)
    // ▶ on the next stop asks FINISH; SKIP previews the stop after it (spec stop-advance §3.1)
    fireEvent.click(screen.getByRole('button', { name: 'Finish this stop' }))
    fireEvent.click(screen.getByRole('button', { name: 'SKIP' }))
    fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
    expect(screen.getByRole('button', { name: 'AFTER LOADING' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Previous stop (view only)' })).not.toBeDisabled()
    rerender(<HoldScreen pastStop={REF} onClearPastStop={clear} />)
    expect(screen.getByRole('button', { name: 'BEFORE' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Previous stop (view only)' })).toBeDisabled()
    expect(bright()).toEqual(STIMS)
  })

  it("lights the boxes of the stop's objectives and dims the rest", () => {
    mount()
    expect(bright()).toEqual(STIMS)
    expect(last().fadeOthers).toBe(true)
  })

  it('bar reads BOXES LOADED AT HDMS-EDMOND · 13:21 and CLEAR ends the highlight', () => {
    const { onClearPastStop } = mount()
    expect(bar()).toHaveTextContent('BOXES LOADED AT HDMS-EDMOND · 13:21')
    expect(bar()).not.toHaveTextContent(/STOP \d/)
    fireEvent.click(within(bar()).getByRole('button', { name: 'CLEAR' }))
    expect(onClearPastStop).toHaveBeenCalledTimes(1)
    expect(bright()).toEqual([])
    expect(last().fadeOthers).toBe(false)
  })

  it('side panel lists LOADED HERE and ALREADY DELIVERED', () => {
    mount()
    const loaded = panel()
    const aboardLine = within(loaded).getByText('4 BOXES ABOARD → BAIJINI POINT').closest('li')!
    expect(aboardLine.querySelector('.cargo-mark')?.textContent).toMatch(/^\S{2}$/)
    expect(within(aboardLine).getByText('PART LOADED HERE (32 OF 64 SCU)')).toBeInTheDocument()
    const delivered = screen.getByRole('region', { name: 'ALREADY DELIVERED' })
    const deliveredLine = within(delivered).getByText('2 BOXES · DELIVERED AT PORT TRESSLER 13:44').closest('li')!
    expect(deliveredLine.querySelector('.cargo-mark')?.textContent).toMatch(/^\S{2}$/)
  })

  it('with no remaining stops the panel still renders', () => {
    const { hold } = aboard()
    const empty: HoldView = { ...hold, initial: { ...hold.initial, placements: [] }, steps: [] }
    const run = [done('hdms-edmond', local(13, 21), [['C1:0', 'pick', 64, 2]]), TRESSLER]
    vi.mocked(useBca).mockReturnValue(api([], empty, stateOf(run, {})))
    render(<HoldScreen pastStop={{ index: 0, at: local(13, 21) }} onClearPastStop={vi.fn()} />)
    expect(bar()).toHaveTextContent('BOXES LOADED AT HDMS-EDMOND · 13:21')
    expect(within(screen.getByRole('region', { name: 'ALREADY DELIVERED' })).getByText('2 BOXES · DELIVERED AT PORT TRESSLER 13:44')).toBeInTheDocument()
    expect(within(panel()).getByText('—')).toBeInTheDocument()
  })

  it('another focus choice ends the stop highlight', () => {
    const { onClearPastStop } = mount()
    const chips = screen.getByRole('navigation', { name: 'Destinations' })
    const everus = within(chips).getAllByRole('button').find((b) => /EVERUS/i.test(b.textContent ?? ''))!
    fireEvent.click(everus)
    expect(onClearPastStop).toHaveBeenCalledTimes(1)
    expect(bright()).toEqual(['C3:0#0', 'C3:0#1'])
    expect(screen.queryByText(/^BOXES LOADED AT /)).toBeNull()
  })

  it('objective aboard with no box counted reads its SCU', () => {
    const edmond = done('hdms-edmond', local(13, 21), [['C2:0', 'pick', 32, 2], ['C1:0', 'pick', 64, 2], ['C3:0', 'pick', 16, 2]])
    const { stops, hold } = aboard()
    vi.mocked(useBca).mockReturnValue(api(stops, { ...hold, boxes: hold.boxes.filter((b) => b.objectiveId !== 'C3:0') }, stateOf([EVERUS, edmond, TRESSLER])))
    render(<HoldScreen pastStop={REF} onClearPastStop={vi.fn()} />)
    expect(within(panel()).getByText('16 SCU ABOARD → EVERUS HARBOR')).toBeInTheDocument()
  })

  it('reads the stop live: a later delivery updates the panel', () => {
    const { stops, hold } = aboard()
    const { rerender } = mount()
    expect(screen.queryByText(/DELIVERED AT BAIJINI POINT/)).toBeNull()
    // the Stims delivered at Baijini Point 14:02 (another device, an AUTOMATIC log confirmation)
    const baijini = done('baijini', local(14, 2), [['C2:0', 'drop', 64, 4]])
    vi.mocked(useBca).mockReturnValue(api(stops, hold, stateOf([...RUN, baijini], { 'C3:0': 16 })))
    rerender(<HoldScreen pastStop={REF} onClearPastStop={vi.fn()} />)
    const delivered = screen.getByRole('region', { name: 'ALREADY DELIVERED' })
    expect(within(delivered).getByText('4 BOXES · DELIVERED AT BAIJINI POINT 14:02')).toBeInTheDocument()
  })

  it('the stop gone (UNDO) ends the bar, the panel and the highlight, and tells the opener', () => {
    const { stops, hold } = aboard()
    const { rerender, onClearPastStop } = mount()
    expect(bright()).toEqual(STIMS)
    vi.mocked(useBca).mockReturnValue(api(stops, hold, stateOf([EVERUS])))
    rerender(<HoldScreen pastStop={REF} onClearPastStop={onClearPastStop} />)
    expect(screen.queryByText(/^BOXES LOADED AT /)).toBeNull()
    expect(screen.queryByRole('region', { name: 'LOADED HERE' })).toBeNull()
    expect(bright()).toEqual([])
    expect(onClearPastStop).toHaveBeenCalledTimes(1)
  })

  it('another stop at its position (a contract removed shifted the list) ends it too', () => {
    const { stops, hold } = aboard()
    const { rerender, onClearPastStop } = mount()
    vi.mocked(useBca).mockReturnValue(api(stops, hold, stateOf([EVERUS, TRESSLER])))
    rerender(<HoldScreen pastStop={REF} onClearPastStop={onClearPastStop} />)
    expect(screen.queryByText(/^BOXES LOADED AT /)).toBeNull()
    expect(onClearPastStop).toHaveBeenCalledTimes(1)
  })

  it('lights only boxes aboard now: never a box of the objective loaded at a later stop', () => {
    const { stops, hold } = aboard()
    // a second Stims leg loads at Baijini Point (the next stop): its box is in AFTER LOADING, not aboard now
    const waiting = { ...hold.boxes.find((b) => b.objectiveId === 'C2:0')!, id: 'C2:0~p1#0' }
    const later: HoldView = {
      ...hold,
      boxes: [...hold.boxes, waiting],
      steps: hold.steps.map((s, i) => (i === 0 ? { ...s, placements: [...s.placements, at('C2:0~p1#0', 7)] } : s))
    }
    vi.mocked(useBca).mockReturnValue(api(stops, later))
    render(<HoldScreen pastStop={REF} onClearPastStop={vi.fn()} />)
    expect(bright()).toEqual(STIMS)
    fireEvent.click(screen.getByRole('button', { name: 'AFTER LOADING' }))
    expect(bar()).toBeInTheDocument()
    expect(bright()).not.toContain('C2:0~p1#0')
  })

  it('on a held stop it shows the normal view, lit, with the panel; CLEAR brings the held view back', () => {
    const held: HeldStop = {
      locationId: 'everus',
      at: '2026-12-03T10:00:00.000Z',
      work: {
        locationId: 'everus',
        unload: [],
        load: [{ id: 'L1#0', size: 8, objectiveId: 'C9:0', contractId: 'C9', destId: 'seraphim', commodity: 'Gold', placement: at('L1#0', 0), offGrid: false }]
      }
    }
    const { stops, hold } = aboard()
    vi.mocked(useBca).mockReturnValue({ ...api(stops, hold), view: { camera: null, held, arrivedSince: false } })
    const HOLDING = 'HOLDING EVERUS HARBOR · CONFIRMED FROM THE GAME'
    function Opener(): React.JSX.Element {
      const [pastStop, setPastStop] = useState<PastStopRef | null>(REF)
      return <HoldScreen pastStop={pastStop} onClearPastStop={() => setPastStop(null)} />
    }
    render(<Opener />)
    expect(screen.queryByText(HOLDING)).toBeNull()
    expect(bright()).toEqual(STIMS)
    expect(last().fadeOthers).toBe(true)
    expect(panel()).toBeInTheDocument()
    fireEvent.click(within(bar()).getByRole('button', { name: 'CLEAR' }))
    expect(screen.getByText(HOLDING)).toBeInTheDocument()
    expect(screen.queryByText(/^BOXES LOADED AT /)).toBeNull()
    expect(screen.queryByRole('region', { name: 'LOADED HERE' })).toBeNull()
    expect(bright()).toEqual(['held:L1#0'])
  })
})
