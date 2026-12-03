import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { HeldStop } from '@core/hold/stopWork'
import type { BoxPlacement, ShipHold } from '@core/hold/types'
import type { PlanStop } from '@core/plan/buildPlan'
import type { ViewState } from '@shared/protocol'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import type { HoldCanvasProps } from '../../src/client/components/hold/HoldCanvas'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, holdViewOf, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

// three stays out of jsdom: the screen's canvas is a stub that records what it was given
const canvas = vi.hoisted(() => ({ props: [] as HoldCanvasProps[] }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({
  LazyHoldCanvas: (props: HoldCanvasProps) => {
    canvas.props.push(props)
    return <div data-testid="hold-canvas" />
  }
}))
const lastCanvas = (): HoldCanvasProps => canvas.props[canvas.props.length - 1]!

const ship: ShipHold = {
  ship: 'Test', totalScu: 64, loadableScu: 64, layout: 'sccargo', anchored: false,
  bays: [{ id: 'bay', name: 'Bay', x: 0, y: 0, z: 0, w: 2, l: 16, h: 2, scu: 64, maxSize: null, group: 0, autoLoad: true, moduleId: null, exit: { axis: 'z', dir: -1 }, floor: 'y-', rot: [0, 0, 0] }]
}
const box16 = (boxId: string, z: number): BoxPlacement => ({ boxId, bayId: 'bay', x: 0, y: 0, z, w: 2, l: 4, h: 2, rotated: false })

/** the game confirmed Everus Harbor's pickup: one 16-SCU box of Gold for Seraphim, loaded at the bay's front */
const held: HeldStop = {
  locationId: 'everus',
  at: '2026-12-03T10:00:00.000Z',
  work: {
    locationId: 'everus',
    unload: [],
    load: [{ id: 'L1#0', size: 16, objectiveId: 'C9:0', contractId: 'C9', destId: 'seraphim', commodity: 'Gold', placement: box16('L1#0', 0), offGrid: false }]
  }
}

/** the route's next stop is Port Tressler (then Seraphim), on a ship with a hold; or other stops, or no ship */
const mockBca = (heldStop: HeldStop | null, over: { stops?: PlanStop[]; noShip?: boolean } = {}): ReturnType<typeof bcaApi> => {
  const stops = over.stops ?? planView().stops
  const view: ViewState = { camera: null, held: heldStop, arrivedSince: false }
  const api = bcaApi({ plan: planView({ stops, nextStop: stops[0] ?? null, hold: { ...holdViewOf(stops), hold: over.noShip ? null : ship } }), view })
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

const BANNER = 'HOLDING EVERUS HARBOR · CONFIRMED FROM THE GAME'

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  canvas.props = []
})

describe('HoldScreen with a held stop', () => {
  it('shows the held stop instead of the next stop', () => {
    mockBca(held)
    render(<HoldScreen />)
    expect(screen.getByText(BANNER)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /STOP COMPLETE/ })).toBeNull()
    // the held stop's step, not the next stop's checklists
    expect(screen.getByText('A · SERAPHIM STATION')).toBeTruthy()
    expect(screen.getByText('Gold · 1 × 16 SCU')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'LOAD HERE' })).toBeNull()
  })

  it('lights the held loads on the canvas', () => {
    mockBca(held)
    render(<HoldScreen />)
    const props = lastCanvas()
    expect(props.bright).toContain('held:L1#0')
    expect(props.placements.map((p) => p.boxId)).toContain('held:L1#0')
    expect(props.boxes.map((b) => b.id)).toContain('held:L1#0')
    expect(props.dimOthers).toBe(true)
    expect(props.onMoveBox).toBeUndefined()
  })

  it('NEXT STOP releases', async () => {
    const api = mockBca(held)
    render(<HoldScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'NEXT STOP' }))
    await waitFor(() => expect(api.releaseHeld).toHaveBeenCalledTimes(1))
  })

  it('NEXT STOP refused shows why', async () => {
    const api = mockBca(held)
    vi.mocked(api.releaseHeld).mockResolvedValue({ ok: false, error: 'NOTHING HELD' })
    render(<HoldScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'NEXT STOP' }))
    expect(await screen.findByText('NOTHING HELD')).toBeTruthy()
  })

  it('a later stop still previews', () => {
    mockBca(held)
    render(<HoldScreen />)
    fireEvent.click(screen.getByRole('button', { name: 'Next stop' }))
    expect(screen.queryByText(BANNER)).toBeNull()
    expect(screen.getByText('PREVIEW')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'UNLOAD HERE' })).toBeTruthy()
    expect(lastCanvas().bright).not.toContain('held:L1#0')
    // back on the first position the held stop shows again
    fireEvent.click(screen.getByRole('button', { name: 'Previous stop' }))
    expect(screen.getByText(BANNER)).toBeTruthy()
  })

  it('the stop header names the held place first, marked HELD; later stops are unchanged', () => {
    mockBca(held)
    const { container } = render(<HoldScreen />)
    const heading = (): string => container.querySelector('.stop-heading-name')!.textContent!
    expect(heading()).toBe('Everus Harbor')
    expect(screen.getByText('HELD')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next stop' }))
    expect(heading()).toBe('Seraphim Station')
    expect(screen.queryByText('HELD')).toBeNull()
  })

  it('PARTIAL TURN-IN is disabled while a stop is held', () => {
    mockBca(held)
    render(<HoldScreen />)
    expect((screen.getByRole('button', { name: 'PARTIAL TURN-IN' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the held stop when no stop is left on the route', () => {
    mockBca(held, { stops: [] })
    render(<HoldScreen />)
    expect(screen.getByText(BANNER)).toBeTruthy()
    // the held load's step (no route left to letter its destination)
    expect(screen.getByText(/· SERAPHIM STATION$/)).toBeTruthy()
    expect(screen.getByText('Gold · 1 × 16 SCU')).toBeTruthy()
    expect(screen.queryByText('NO ACTIVE CONTRACTS')).toBeNull()
    expect(screen.queryByRole('button', { name: /STOP COMPLETE/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'PARTIAL TURN-IN' })).toBeNull()
    expect(screen.getByRole('button', { name: 'NEXT STOP' })).toBeTruthy()
  })

  it('with no ship selected the held view says so and draws no hold', () => {
    mockBca(held, { noShip: true })
    render(<HoldScreen />)
    expect(screen.getByText(BANNER)).toBeTruthy()
    expect(screen.getByText('NO SHIP · CHECKLISTS ONLY')).toBeTruthy()
    expect(canvas.props).toEqual([])
  })

  it('a camera turn that goes through clears a camera error, not another one', async () => {
    const api = mockBca(held)
    vi.mocked(api.setCamera).mockResolvedValueOnce({ ok: false, error: 'CAMERA BROKE' })
    render(<HoldScreen />)
    act(() => lastCanvas().onDirection!([1, 0, 0]))
    expect(await screen.findByText('CAMERA BROKE')).toBeTruthy()
    act(() => lastCanvas().onDirection!([0, 0, 1]))
    await waitFor(() => expect(screen.queryByText('CAMERA BROKE')).toBeNull())
    // an error that is not the camera's stays
    vi.mocked(api.releaseHeld).mockResolvedValueOnce({ ok: false, error: 'NOTHING HELD' })
    fireEvent.click(screen.getByRole('button', { name: 'NEXT STOP' }))
    expect(await screen.findByText('NOTHING HELD')).toBeTruthy()
    act(() => lastCanvas().onDirection!([0, 1, 1]))
    await waitFor(() => expect(api.setCamera).toHaveBeenCalledTimes(3))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('NOTHING HELD')).toBeTruthy()
  })

  it('without a hold nothing changes', () => {
    mockBca(null)
    render(<HoldScreen />)
    expect(screen.queryByText(/^HOLDING /)).toBeNull()
    expect(screen.queryByRole('button', { name: 'NEXT STOP' })).toBeNull()
    expect(screen.getByRole('button', { name: /STOP COMPLETE/ })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'LOAD HERE' })).toBeTruthy()
  })
})
