// Polish 3 STOP DONE flow (owner-designed): STOP DONE, a GAME LOG line's CONFIRM and the map card's SCU HERE? open a
// panel on the Route screen — CONFIRM STOP records the stop as planned (an estimated pickup at its planned amount:
// this overrides MP-R27), ADJUST SCU enters what really moved per pickup leg and per drop, as a total or as box
// counts. It never goes to the Hold screen; the Hold opens on the next stop.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Command } from '@core/model/commands'
import type { LogCompletion, PickupLeg } from '@core/model/types'
import type { PlanStop } from '@core/plan/buildPlan'
import type { StopDoneRow } from '@core/plan/stopDone'
import { App } from '../../src/client/App'
import { useBca } from '../../src/client/BcaProvider'
import { StopDonePanel } from '../../src/client/components/route/StopDonePanel'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { objective } from '../builders'
import { bcaApi, contract, goTo, holdViewOf, line, planView } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({
  useBca: vi.fn(),
  BcaProvider: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('../../src/client/screens/ManifestScreen', () => ({ ManifestScreen: () => <div>MANIFEST SCREEN</div> }))
vi.mock('../../src/client/components/hold/LazyHoldCanvas', () => ({ LazyHoldCanvas: () => <div data-testid="hold-canvas" /> }))

beforeEach(() => vi.mocked(useBca).mockReset())

const leg = (id: string, location: string, scu: number | null = null): PickupLeg => ({ id, location, rawLocation: null, scu, source: 'log' })
const LEGS = [leg('M:0~p0', 'tressler'), leg('M:0~p1', 'everus'), leg('M:0~p2', 'seraphim')]
const multi = () =>
  contract({ id: 'M', title: 'MULTI-1', maxBoxSize: 16, objectives: [objective({ id: 'M:0', commodity: 'Gold', scuTotal: 300, destination: 'seraphim', pickups: LEGS })] })
const stopAt = (locationId: string, over: Partial<PlanStop> = {}): PlanStop => ({
  locationId, picks: [], drops: [], loadAfter: 0, loadRange: { min: 0, max: 0 }, mayNotFit: false, loadPct: 0, hasElevator: true, legGm: 1, flags: [], ...over
})
const EST_100 = [16, 16, 16, 16, 16, 16, 4]

/** the next stop, Tressler, loads leg p0 (an estimate of 100 in 7 boxes) and unloads 16 of C1 (one box) */
function mock(logCompletions: Record<string, LogCompletion> = {}) {
  const stops = [
    stopAt('tressler', {
      picks: [line({ contractId: 'M', objectiveId: 'M:0', legId: 'M:0~p0', commodity: 'Gold', scu: 100, boxes: EST_100, estimated: true })],
      drops: [line({ scu: 16, boxes: [16] })],
      loadAfter: 100
    }),
    stopAt('seraphim', { drops: [line({ contractId: 'M', objectiveId: 'M:0', commodity: 'Gold', scu: 100, boxes: EST_100 })] })
  ]
  const api = bcaApi({ plan: planView({ stops, nextStop: stops[0]!, hold: holdViewOf(stops) }) }, { contracts: { M: multi(), C1: contract() }, aboard: { 'C1:0': 16 }, logCompletions })
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

const panel = (): HTMLElement => screen.getByRole('dialog', { name: 'STOP DONE' })
const sent = (api: ReturnType<typeof mock>): Command[] => vi.mocked(api.sendBatch).mock.calls[0]![0]
const openStopDone = (): void => void fireEvent.click(screen.getByRole('button', { name: 'STOP DONE' }))

describe('STOP DONE opens the panel', () => {
  it('summarizes what will be recorded, with CONFIRM STOP (cyan, primary) and ADJUST SCU, both 56 px; nothing is sent yet', () => {
    const api = mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    openStopDone()
    expect(panel()).toHaveTextContent('PICK 100 SCU · 7 BOX (EST)')
    expect(panel()).toHaveTextContent('DROP 16 SCU · 1 BOX')
    const confirm = within(panel()).getByRole('button', { name: 'DONE AS PLANNED' })
    expect(confirm).toHaveClass('primary', 'touch-target')
    expect(within(panel()).getByRole('button', { name: 'ADJUST' })).toHaveClass('touch-target')
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('CONFIRM STOP records the estimate as the amount loaded and the stop as planned, in one batch, and closes', async () => {
    const api = mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    openStopDone()
    fireEvent.click(within(panel()).getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const batch = sent(api)
    expect(batch).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 100 })
    expect(batch).toContainEqual(expect.objectContaining({ type: 'cargo.pickedUp', objectiveId: 'M:0', legId: 'M:0~p0', scu: 100 }))
    expect(batch).toContainEqual(expect.objectContaining({ type: 'cargo.delivered', objectiveId: 'C1:0', scu: 16 }))
    expect(batch.at(-1)).toEqual(expect.objectContaining({ type: 'stop.done', place: 'tressler' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull())
  })

  it('CANCEL closes it without sending anything', () => {
    const api = mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    openStopDone()
    fireEvent.click(within(panel()).getByRole('button', { name: 'SKIP' }))
    expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull()
    expect(api.sendBatch).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
  })
})

describe('ADJUST SCU', () => {
  const adjust = (): void => {
    openStopDone()
    fireEvent.click(within(panel()).getByRole('button', { name: 'ADJUST' }))
  }
  const field = (name: RegExp): HTMLInputElement => within(panel()).getByRole('textbox', { name }) as HTMLInputElement

  it('lists one row per pickup leg and per drop, each a total in SCU (select-all on focus), prefilled with the plan', () => {
    mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    adjust()
    expect(field(/PICK Gold SCU/)).toHaveValue('100')
    expect(field(/DROP Agricium SCU/)).toHaveValue('16')
    const select = vi.spyOn(field(/PICK Gold SCU/), 'select')
    fireEvent.focus(field(/PICK Gold SCU/))
    expect(select).toHaveBeenCalled()
  })

  it('by total: CONFIRM & NEXT records the entered amounts as SCU HERE? CONFIRM would, with the stop', () => {
    const api = mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    adjust()
    fireEvent.change(field(/PICK Gold SCU/), { target: { value: '150' } })
    fireEvent.click(within(panel()).getByRole('button', { name: 'CONFIRM & NEXT' }))
    const batch = sent(api)
    expect(batch).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 150 })
    expect(batch).toContainEqual(expect.objectContaining({ type: 'cargo.pickedUp', legId: 'M:0~p0', scu: 150 }))
    expect(batch.at(-1)).toEqual(expect.objectContaining({ type: 'stop.done', place: 'tressler' }))
  })

  it('by box counts: a stepper per box size the contract allows, the SCU total live', () => {
    const api = mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    adjust()
    fireEvent.click(within(panel()).getByRole('button', { name: 'BOX COUNT' }))
    const row = within(panel()).getByRole('group', { name: 'PICK Gold' })
    // the total so far, as boxes: 100 = 6 x 16 + 4
    expect(row).toHaveTextContent('= 100 SCU')
    expect(within(row).getAllByRole('button', { name: /^More / }).map((b) => b.getAttribute('aria-label'))).toEqual([16, 8, 4, 2, 1].map((s) => `More ${s} SCU boxes`))
    fireEvent.click(within(row).getByRole('button', { name: 'More 16 SCU boxes' }))
    fireEvent.click(within(row).getByRole('button', { name: 'More 8 SCU boxes' }))
    fireEvent.click(within(row).getByRole('button', { name: 'Fewer 4 SCU boxes' }))
    expect(row).toHaveTextContent('= 120 SCU')
    fireEvent.click(within(panel()).getByRole('button', { name: 'CONFIRM & NEXT' }))
    expect(sent(api)).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 120 })
  })

  it('says in amber what is wrong, and CONFIRM & NEXT waits', () => {
    const api = mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    adjust()
    fireEvent.change(field(/PICK Gold SCU/), { target: { value: '400' } })
    expect(within(panel()).getByText('MORE THAN THE 300 SCU THIS LEG CAN HOLD (CONTRACT TOTAL 300 SCU)')).toHaveClass('amber')
    fireEvent.change(field(/PICK Gold SCU/), { target: { value: '100' } })
    fireEvent.change(field(/DROP Agricium SCU/), { target: { value: '10' } })
    expect(within(panel()).getByText('NO BOXES HERE MAKE 10 SCU (16)')).toHaveClass('amber')
    const next = within(panel()).getByRole('button', { name: 'CONFIRM & NEXT' })
    expect(next).toBeDisabled()
    fireEvent.click(next)
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('CANCEL closes the adjust list without changes', () => {
    const api = mock()
    render(<RouteScreen onOpenManifest={() => {}} />)
    adjust()
    fireEvent.change(field(/PICK Gold SCU/), { target: { value: '150' } })
    fireEvent.click(within(panel()).getByRole('button', { name: 'CANCEL' }))
    expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })
})

describe('the GAME LOG line opens the same panel, for its part', () => {
  const PICKUP: Record<string, LogCompletion> = { 'M/pickup/0': { missionId: 'M', side: 'pickup', index: 0, at: '2026-11-27T01:30:00.000Z', handled: false, stop: 'tressler' } }

  it('scoped to the part; CONFIRM STOP records it with the line confirmed, the stop stays next', () => {
    const api = mock(PICKUP)
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(document.querySelector('.route-side .stop-card.next') as HTMLElement).getByRole('button', { name: /GAME LOG: PICKUP DONE/ }))
    expect(panel()).toHaveTextContent('PICK 100 SCU · 7 BOX (EST)')
    expect(panel()).toHaveTextContent('DROP —')
    expect(api.sendBatch).not.toHaveBeenCalled()
    fireEvent.click(within(panel()).getByRole('button', { name: 'DONE AS PLANNED' }))
    const batch = sent(api)
    expect(batch[0]).toEqual({ type: 'log.completionHandled', origin: 'user', key: 'M/pickup/0' })
    expect(batch).toContainEqual({ type: 'leg.setScu', origin: 'user', objectiveId: 'M:0', legId: 'M:0~p0', scu: 100 })
    expect(batch.some((c) => c.type === 'location.setCurrent' || c.type === 'cargo.delivered')).toBe(false)
  })
})

describe('never the Hold screen', () => {

  it('STOP DONE with an estimate stays on the Route screen, with the panel', () => {
    const api = mock()
    render(<App />)
    goTo('ROUTE')
    openStopDone()
    expect(screen.getByTestId('view-label')).toHaveTextContent('CARGO › ROUTE')
    expect(panel()).toBeInTheDocument()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('the Hold screen opens on the next stop, whatever stop it previewed before', () => {
    mock()
    render(<App />)
    goTo('HOLD')
    expect(screen.getByText('STOP 1 / 2')).toBeInTheDocument()
    // ▶ on the next stop asks FINISH first; SKIP previews the stop after it (spec stop-advance §3.1)
    fireEvent.click(screen.getByRole('button', { name: 'Finish this stop' }))
    fireEvent.click(screen.getByRole('button', { name: 'SKIP' }))
    expect(screen.getByText(/STOP 2 \/ 2/)).toBeInTheDocument()
    goTo('ROUTE')
    goTo('HOLD')
    expect(screen.getByText('STOP 1 / 2')).toBeInTheDocument()
  })
})

describe('fix round 1 minors', () => {
  const row = (over: Partial<StopDoneRow> = {}): StopDoneRow => ({
    key: 'pick:M:0~p0', side: 'pick', objectiveId: 'M:0', legId: 'M:0~p0', contractId: 'M', title: 'MULTI-1', commodity: 'Gold',
    planned: 100, boxes: EST_100, estimated: true, initial: 100, legAmount: true, max: 300,
    maxText: 'MORE THAN THE 300 SCU THIS LEG CAN HOLD (CONTRACT TOTAL 300 SCU)', sizes: [16, 8, 4, 2, 1], ...over
  })
  const renderPanel = (rows: StopDoneRow[]) =>
    render(<StopDonePanel place="Port Tressler" rows={rows} busy={false} onConfirm={vi.fn()} onCancel={vi.fn()} />)

  it('M1: CONFIRM STOP waits while what it would record is refused (a typed amount over the leg), saying why in amber', () => {
    renderPanel([row({ initial: 350 })])
    expect(within(panel()).getByRole('button', { name: 'DONE AS PLANNED' })).toBeDisabled()
    expect(within(panel()).getByText('MORE THAN THE 300 SCU THIS LEG CAN HOLD (CONTRACT TOTAL 300 SCU)')).toHaveClass('amber')
    expect(within(panel()).getByRole('button', { name: 'ADJUST' })).toBeEnabled()
  })

  it('M6: the panel takes the focus on CONFIRM STOP; with nothing to adjust there is no ADJUST SCU', () => {
    renderPanel([])
    expect(document.activeElement).toBe(within(panel()).getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(within(panel()).queryByRole('button', { name: 'ADJUST' })).toBeNull()
  })

  it('route layout: both action rows (CONFIRM STOP and CONFIRM & NEXT) carry the sticky action row class', () => {
    renderPanel([row()])
    const actions = () => within(panel()).getByRole('button', { name: 'CANCEL' }).parentElement!
    expect(actions()).toHaveClass('stop-done-actions', 'sticky-actions')
    expect(within(actions()).getByRole('button', { name: 'DONE AS PLANNED' })).toBeInTheDocument()
    fireEvent.click(within(panel()).getByRole('button', { name: 'ADJUST' }))
    expect(actions()).toHaveClass('stop-done-actions', 'sticky-actions')
    expect(within(actions()).getByRole('button', { name: 'CONFIRM & NEXT' })).toBeInTheDocument()
  })

  it('M5: box counts of a known amount say the planned boxes making that total are recorded', () => {
    renderPanel([row({ key: 'drop:C1:0', side: 'drop', legId: null, objectiveId: 'C1:0', commodity: 'Agricium', planned: 16, boxes: [16], estimated: false, initial: 16, legAmount: false, max: 16 })])
    fireEvent.click(within(panel()).getByRole('button', { name: 'ADJUST' }))
    fireEvent.click(within(panel()).getByRole('button', { name: 'BOX COUNT' }))
    expect(within(panel()).getByRole('group', { name: 'DROP Agricium' })).toHaveTextContent('THE PLANNED BOXES MAKING THIS TOTAL ARE RECORDED')
  })

  it('M2: a panel whose stop was done elsewhere is gone, and does not come back when the route returns there', () => {
    const api = mock()
    const view = render(<RouteScreen onOpenManifest={() => {}} />)
    openStopDone()
    // another device completes Tressler: Seraphim is next
    const plan = api.plan!
    vi.mocked(useBca).mockReturnValue({ ...api, plan: { ...plan, stops: plan.stops.slice(1), nextStop: plan.stops[1]!, hold: { ...plan.hold, steps: plan.hold.steps.slice(1) } } })
    view.rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull()
    // UNDO there: Tressler is next again, and nobody asked for the panel
    vi.mocked(useBca).mockReturnValue(api)
    view.rerender(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull()
  })
})

describe('owner bug: CONFIRM STOP on the plan the client gets (JSON: nextStop is a copy of stops[0])', () => {
  /** the snapshot as the client has it: nextStop is no longer the same object as stops[0] */
  const onWire = <T,>(api: T & { plan: unknown }): T => {
    const copy = { ...api, plan: JSON.parse(JSON.stringify(api.plan)) as typeof api.plan }
    vi.mocked(useBca).mockReturnValue(copy as unknown as ReturnType<typeof bcaApi>)
    return copy
  }

  it('sends the stop (never an empty batch) and closes', async () => {
    const api = onWire(mock())
    expect(api.plan!.nextStop).not.toBe(api.plan!.stops[0])
    render(<RouteScreen onOpenManifest={() => {}} />)
    openStopDone()
    fireEvent.click(within(panel()).getByRole('button', { name: 'DONE AS PLANNED' }))
    const batch = sent(api)
    expect(batch.length).toBeGreaterThan(0)
    expect(batch).toContainEqual(expect.objectContaining({ type: 'cargo.delivered', objectiveId: 'C1:0', scu: 16 }))
    expect(batch.at(-1)).toEqual(expect.objectContaining({ type: 'stop.done', place: 'tressler' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'STOP DONE' })).toBeNull())
  })

  it('a GAME LOG line on the same plan records its part', () => {
    const api = onWire(mock({ 'M/pickup/0': { missionId: 'M', side: 'pickup', index: 0, at: '2026-11-27T01:30:00.000Z', handled: false, stop: 'tressler' } }))
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(document.querySelector('.route-side .stop-card.next') as HTMLElement).getByRole('button', { name: /GAME LOG: PICKUP DONE/ }))
    fireEvent.click(within(panel()).getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(sent(api)).toContainEqual(expect.objectContaining({ type: 'cargo.pickedUp', legId: 'M:0~p0', scu: 100 }))
  })

  it('with nothing to record the panel says so in amber and CONFIRM STOP waits', () => {
    render(<StopDonePanel place="Port Tressler" rows={[]} busy={false} nothingToRecord onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(within(panel()).getByText('NOTHING TO RECORD AT THIS STOP')).toHaveClass('amber')
    expect(within(panel()).getByRole('button', { name: 'DONE AS PLANNED' })).toBeDisabled()
  })
})
