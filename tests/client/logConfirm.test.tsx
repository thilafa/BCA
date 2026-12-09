// Polish 2 §1-2 on the Route and Settings screens: the GAME LOG line, its CONFIRM, START from the log.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AppState, LogCompletion, PickupLeg } from '@core/model/types'
import type { PublicSettings } from '@shared/protocol'
import { DEFAULT_COSTS } from '@core/plan/travel'
import { RouteScreen } from '../../src/client/screens/RouteScreen'
import { SettingsScreen } from '../../src/client/screens/SettingsScreen'
import { logClock } from '../../src/client/components/route/routeModel'
import { useBca } from '../../src/client/BcaProvider'
import { bcaApi, FLIGHT_SETTINGS, OVERLAY_SETTINGS, contract, line, planView } from './bcaFixtures'
import { objective } from '../builders'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const mockBca = (...args: Parameters<typeof bcaApi>): ReturnType<typeof bcaApi> => {
  const api = bcaApi(...args)
  vi.mocked(useBca).mockReturnValue(api)
  return api
}

const AT = '2026-11-27T01:30:00.000Z'
const completion = (side: LogCompletion['side'], index = 0, handled = false, stop: string | null = 'tressler'): Record<string, LogCompletion> => ({
  [`C1/${side}/${index}`]: { missionId: 'C1', side, index, at: AT, handled, stop }
})
const LEG = 'C1:0~p0'
/** the fixture's run with real leg ids on its pick lines: Port Tressler (pick 64) > Seraphim (drop 64) */
const legPlan = () =>
  planView({
    stops: planView().stops.map((s, i) => (i === 0 ? { ...s, picks: [line({ legId: LEG })] } : s))
  })
const PICKUP_LINE = /GAME LOG: PICKUP DONE ✓ — CONFIRM/
/** the next stop's card in the side column: the GAME LOG lines live there (route layout spec) */
const nextCard = (): HTMLElement => document.querySelector('.route-side .stop-card.next') as HTMLElement

beforeEach(() => vi.mocked(useBca).mockReset())

describe('the GAME LOG line', () => {
  it('shows on the next stop card only (route layout: not in the NEXT STOP header), cyan-outlined, 56 px', () => {
    mockBca({ plan: legPlan() }, { logCompletions: completion('pickup') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: PICKUP_LINE })).toBeNull()
    const inCard = within(nextCard()).getByRole('button', { name: PICKUP_LINE })
    expect(inCard).toHaveClass('log-hint', 'touch-target')
    expect(inCard).toHaveTextContent('Agricium · CX-2291')
    // only the next stop asks
    expect(document.querySelectorAll('.stop-card:not(.next) .log-hint')).toHaveLength(0)
  })

  it('shows nothing without an open completion for the next stop', () => {
    mockBca({ plan: legPlan() }, { logCompletions: completion('pickup', 0, true) })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByRole('button', { name: /GAME LOG/ })).toBeNull()
  })

  it('a tap opens the STOP DONE panel for that part; CONFIRM STOP sends one batch with the pickup and the completion confirmed', async () => {
    const api = mockBca({ plan: legPlan() }, { logCompletions: completion('pickup') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(nextCard()).getByRole('button', { name: PICKUP_LINE }))
    expect(api.sendBatch).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    const batch = vi.mocked(api.sendBatch).mock.calls[0]![0]
    expect(batch).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'cargo.pickedUp', objectiveId: 'C1:0', scu: 64, boxIds: [`${LEG}#0`, `${LEG}#1`, `${LEG}#2`, `${LEG}#3`] }),
        { type: 'log.completionHandled', origin: 'user', key: 'C1/pickup/0' },
        // the visit at the log's completion time, START moved by stop.done (SA-R1, SA-R2)
        expect.objectContaining({ type: 'stop.done', id: 'tressler#1', place: 'tressler', start: true })
      ])
    )
    await waitFor(() => expect(within(nextCard()).getByRole('button', { name: PICKUP_LINE })).toBeEnabled())
  })

  it('a leg with only an estimate opens the same panel (Polish 3: never the Hold screen)', () => {
    const legs: PickupLeg[] = [
      { id: LEG, location: 'tressler', rawLocation: null, scu: null, source: 'log' },
      { id: 'C1:0~p1', location: 'everus', rawLocation: null, scu: null, source: 'log' }
    ]
    const c = contract({ objectives: [objective({ id: 'C1:0', commodity: 'Agricium', scuTotal: 64, pickups: legs, destination: 'seraphim' })] })
    const api = mockBca({ plan: planView({ stops: planView().stops.map((s, i) => (i === 0 ? { ...s, picks: [line({ legId: LEG, scu: 32, boxes: [16, 16], estimated: true })] } : s)) }) }, { contracts: { C1: c }, logCompletions: completion('pickup') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(nextCard()).getByRole('button', { name: PICKUP_LINE }))
    expect(screen.getByRole('dialog', { name: 'STOP DONE' })).toHaveTextContent('PICK 32 SCU · 2 BOX (EST)')
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('names the contract only when the log does not say which part', () => {
    const c = contract()
    const second = objective({ ...c.objectives[0]!, pickups: undefined, id: 'C1:1', commodity: 'Gold', pickup: 'tressler' })
    mockBca({ plan: legPlan() }, { contracts: { C1: { ...c, objectives: [c.objectives[0]!, second] } }, logCompletions: completion('pickup') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    // the commodities tell two contracts with the same title apart
    const line = within(nextCard()).getByRole('button', { name: /^GAME LOG: PICKUP DONE FOR CX-2291 — CONFIRM/ })
    expect(line.querySelector('.log-hint-detail')).toHaveTextContent('Agricium')
  })

  it('a line that names the contract only shows at the stop it was raised for', () => {
    const c = contract()
    const second = objective({ ...c.objectives[0]!, pickups: undefined, id: 'C1:1', commodity: 'Gold', pickup: 'tressler' })
    mockBca({ plan: legPlan() }, { contracts: { C1: { ...c, objectives: [c.objectives[0]!, second] } }, logCompletions: completion('pickup', 0, false, 'seraphim') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(screen.queryByRole('button', { name: /GAME LOG/ })).toBeNull()
  })

  it('an unbound contract-only completion is a muted note in the message stack over the map only: nothing to tap', () => {
    const c = contract()
    const second = objective({ ...c.objectives[0]!, pickups: undefined, id: 'C1:1', commodity: 'Gold', pickup: 'tressler' })
    const api = mockBca({ plan: legPlan() }, { contracts: { C1: { ...c, objectives: [c.objectives[0]!, second] } }, logCompletions: completion('pickup', 0, false, null) })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const note = within(document.querySelector('.route-map-zone .route-messages') as HTMLElement).getByText('GAME LOG: A PICKUP FOR CX-2291 FINISHED')
    expect(within(screen.getByRole('banner')).queryByText(/GAME LOG/)).toBeNull()
    expect(note).toHaveClass('log-note')
    expect(note.closest('button')).toBeNull()
    expect(screen.queryByRole('button', { name: /GAME LOG/ })).toBeNull()
    expect(document.querySelector('.stop-card .log-note')).toBeNull()
    expect(api.sendBatch).not.toHaveBeenCalled()
  })

  it('a line another device already confirmed fails quietly: no red banner', async () => {
    const api = mockBca({ plan: legPlan(), sendBatch: vi.fn().mockResolvedValue({ ok: false, error: '0: ALREADY CONFIRMED' }) }, { logCompletions: completion('pickup') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(nextCard()).getByRole('button', { name: PICKUP_LINE }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(api.sendBatch).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(within(nextCard()).getByRole('button', { name: PICKUP_LINE })).toBeEnabled())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('any other refusal still shows in the red banner', async () => {
    mockBca({ plan: legPlan(), sendBatch: vi.fn().mockResolvedValue({ ok: false, error: '2: delivered more than is aboard' }) }, { logCompletions: completion('pickup') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    fireEvent.click(within(nextCard()).getByRole('button', { name: PICKUP_LINE }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'STOP DONE' })).getByRole('button', { name: 'DONE AS PLANNED' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('delivered more than is aboard')
  })

  it('says DROP-OFF DONE for a delivery the log reports', () => {
    const stops = planView().stops
    mockBca({ plan: planView({ stops: [stops[1]!], nextStop: stops[1]! }) }, { aboard: { 'C1:0': 64 }, logCompletions: completion('dropoff') })
    render(<RouteScreen onOpenManifest={() => {}} />)
    expect(within(nextCard()).getByRole('button', { name: /GAME LOG: DROP-OFF DONE ✓ — CONFIRM/ })).toBeInTheDocument()
  })
})

describe('START from the game log', () => {
  it('says FROM GAME LOG with its age when the log set the start (Polish 3: the clock time is its tooltip)', () => {
    const at = new Date(Date.now() - 12 * 60_000 - 5_000).toISOString()
    mockBca({}, { currentLocation: 'seraphim', currentLocationSet: { origin: 'log', at } } as Partial<AppState>)
    render(<RouteScreen onOpenManifest={() => {}} />)
    const start = screen.getByRole('region', { name: 'START' })
    expect(start).toHaveTextContent(`START · Seraphim Station`)
    expect(start).toHaveTextContent('FROM GAME LOG · 12 MIN AGO')
    expect(start.querySelector('.start-source')).toHaveAttribute('title', `GAME LOG · ${logClock(at)}`)
    expect(logClock(AT)).toMatch(/^\d\d:\d\d$/)
    expect(within(start).getByRole('button', { name: 'CHANGE' })).toBeInTheDocument()
  })

  it('a manual start says SET BY YOU, nothing about the log', () => {
    mockBca({}, { currentLocation: 'seraphim', currentLocationSet: { origin: 'user', at: AT } })
    render(<RouteScreen onOpenManifest={() => {}} />)
    const start = screen.getByRole('region', { name: 'START' })
    expect(start).not.toHaveTextContent('FROM GAME LOG')
    expect(start).toHaveTextContent('SET BY YOU')
  })
})

describe('CONFIRM STOPS FROM THE GAME LOG setting', () => {
  const settings = (over: Partial<PublicSettings> = {}): PublicSettings => ({
    logPath: null, channel: 'LIVE', costs: { ...DEFAULT_COSTS }, lanEnabled: false, lanHttps: true, lanPort: 4787,
    capture: { displayId: null, crop: null, freightCrop: null, hotkey: 'Ctrl+Shift+F9', storeCaptures: true, autoAddClean: true, autoScanOnAccept: true, shutterSound: true },
    reader: { provider: 'ocr', claudeModel: 'm', claudeWorkspaceIdSet: false, openaiModel: null },
    logConfirm: 'ask', guideShown: false, overlay: OVERLAY_SETTINGS, flight: FLIGHT_SETTINGS,
    ...over
  })

  it('is ASK by default; AUTOMATIC sends the patch, from a tablet too', async () => {
    const api = mockBca({ settings: settings(), local: false })
    render(<SettingsScreen />)
    const group = screen.getByRole('group', { name: 'Confirm stops from the game log' })
    expect(within(group).getByRole('button', { name: 'ASK' })).toHaveAttribute('aria-pressed', 'true')
    const automatic = within(group).getByRole('button', { name: 'AUTOMATIC' })
    expect(automatic).toHaveAttribute('aria-pressed', 'false')
    expect(automatic).toBeEnabled()
    fireEvent.click(automatic)
    expect(api.updateSettings).toHaveBeenCalledWith({ logConfirm: 'automatic' })
    await waitFor(() => expect(within(group).getByRole('button', { name: 'ASK' })).toBeEnabled())
  })

  it('shows AUTOMATIC when it is on', () => {
    mockBca({ settings: settings({ logConfirm: 'automatic' }) })
    render(<SettingsScreen />)
    const group = screen.getByRole('group', { name: 'Confirm stops from the game log' })
    expect(within(group).getByRole('button', { name: 'AUTOMATIC' })).toHaveAttribute('aria-pressed', 'true')
  })
})
