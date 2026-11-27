// MP-R27: no STOP button records an estimate as a known leg amount. Route STOP DONE at a stop that
// loads a leg whose amount is only estimated sends to the Hold screen's SCU HERE?; typed amounts are
// kept app-wide until the leg is confirmed or the stop completes.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { Command } from '@core/model/commands'
import type { PickupLeg } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { HoldScreen } from '../../src/client/screens/HoldScreen'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { objective } from '../builders'
import { bcaApi, contract, holdViewOf, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({ LazyHoldCanvas: () => <div data-testid="hold-canvas" /> }))

beforeEach(() => vi.mocked(useBca).mockReset())

const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'log' })
const LEGS = [leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus'), leg('M:0~p2', 'seraphim')]
const multi = (legs: PickupLeg[] = LEGS) =>
  contract({ id: 'M', title: 'MULTI-1', maxBoxSize: 16, objectives: [objective({ id: 'M:0', commodity: 'Gold', scuTotal: 300, destination: 'seraphim', pickups: legs })] })
const stopAt = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({
  locationId, picks: [], drops: [], loadAfter: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false, loadPct: 0, hasElevator: true, legGm: 1, flags: [], ...over
})
const EST_100 = [16, 16, 16, 16, 16, 16, 4]
const boxIds = EST_100.map((_, k) => `M:0~p0#${k}`)

/** the next stop, Tressler, loads leg p0 (`scu`, estimated or not) and unloads 16 of C1 */
function mock(legs: PickupLeg[] = LEGS, scu = 100, estimated = true, boxes = EST_100) {
  const stops = [
    stopAt('tressler', {
      picks: [line({ contractId: 'M', objectiveId: 'M:0', legId: 'M:0~p0', commodity: 'Gold', scu, boxes, estimated })],
      drops: [line({ scu: 16, boxes: [16] })],
      loadAfter: scu
    }),
    stopAt('seraphim', { drops: [line({ contractId: 'M', objectiveId: 'M:0', commodity: 'Gold', scu, boxes })] })
  ]
  const api = bcaApi({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { contracts: { M: multi(legs), C1: contract() }, aboard: { 'C1:0': 16 } })
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

const tab = (name: string): HTMLElement => within(screen.getByRole('navigation', { name: 'Screens' })).getByRole('button', { name })
const scuInput = (): HTMLInputElement => within(screen.getByRole('region', { name: 'SCU HERE?' })).getByRole('textbox', { name: /SCU here value/i }) as HTMLInputElement
const typeScu = (value: string): void => {
  fireEvent.change(scuInput(), { target: { value } })
  fireEvent.keyDown(scuInput(), { key: 'Enter' })
}

describe('Route STOP DONE never records an estimate as known (MP-R27)', () => {
  it('at a stop loading an estimated leg it sends nothing and asks for SCU HERE?', () => {
    const api = mock()
    const onEnterScuHere = vi.fn()
    render(<RouteScreen onOpenManifest={() => {}} onEnterScuHere={onEnterScuHere} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
    expect(onEnterScuHere).toHaveBeenCalledTimes(1)
  })

  it('in the app it switches to HOLD at that stop with ENTER SCU HERE FIRST and the card focused', () => {
    const api = mock()
    render(<App />)
    fireEvent.click(tab('ROUTE'))
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(tab('HOLD')).toHaveAttribute('aria-current', 'page')
    expect(screen.getAllByRole('alert').some((a) => a.textContent === 'ENTER SCU HERE FIRST')).toBe(true)
    expect(document.activeElement).toBe(scuInput())
  })

  it('with every leg known it completes the stop as before', () => {
    const api = mock([leg('M:0~p0', 'tressler', 100), leg('M:0~p1', 'everus'), leg('M:0~p2', 'seraphim')], 100, false)
    const onEnterScuHere = vi.fn()
    render(<RouteScreen onOpenManifest={() => {}} onEnterScuHere={onEnterScuHere} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    expect(onEnterScuHere).not.toHaveBeenCalled()
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0].map((c) => c.type)).toEqual(['cargo.delivered', 'cargo.pickedUp', 'location.setCurrent'])
  })

  it('a deduced amount is not an estimate: STOP DONE records it', () => {
    const api = mock([leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus', 150), leg('M:0~p2', 'seraphim', 120)], 30, false, [16, 8, 4, 2])
    render(<RouteScreen onOpenManifest={() => {}} onEnterScuHere={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    expect(vi.mocked(api.sendBatch).mock.calls[0]![0]).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 30 })
  })
})

describe('typed SCU HERE? amounts are kept app-wide (MP-R27)', () => {
  it('survive HOLD → MANIFEST → HOLD, and Route STOP DONE records them as CONFIRM would', () => {
    const api = mock()
    render(<App />)
    fireEvent.click(tab('HOLD'))
    typeScu('150')
    fireEvent.click(tab('MANIFEST'))
    expect(screen.getByText('MANIFEST SCREEN')).toBeInTheDocument()
    fireEvent.click(tab('HOLD'))
    expect(scuInput()).toHaveValue('150')
    fireEvent.click(tab('ROUTE'))
    fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))
    const cmds = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(cmds.filter((c) => c.type === 'cargo.pickedUp' || c.type === 'leg.setScu')).toEqual([
      { type: 'cargo.pickedUp', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150, boxIds, placements: [] },
      { type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150 }
    ] satisfies Command[])
  })

  it('are forgotten once the leg is recorded (here or on another device)', () => {
    mock()
    const view = render(<App />)
    fireEvent.click(tab('HOLD'))
    typeScu('150')
    // another device records 120 at Tressler: the card goes
    mock([leg('M:0~p0', 'tressler', 120), leg('M:0~p1', 'everus'), leg('M:0~p2', 'seraphim')], 120, false)
    view.rerender(<App />)
    expect(screen.queryByRole('region', { name: 'SCU HERE?' })).toBeNull()
    // and is undone there: the card asks the estimate again, not the old typed amount
    mock()
    view.rerender(<App />)
    expect(scuInput()).toHaveValue('100')
  })
})

describe('Hold STOP COMPLETE never records an estimate as known (MP-R27)', () => {
  it('with an untouched estimate it sends nothing, says ENTER SCU HERE FIRST and focuses the card', () => {
    const api = mock()
    render(<HoldScreen />)
    fireEvent.click(screen.getByRole('button', { name: /STOP COMPLETE/ }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(screen.getAllByRole('alert').some((a) => a.textContent === 'ENTER SCU HERE FIRST')).toBe(true)
    expect(document.activeElement).toBe(scuInput())
  })
})
