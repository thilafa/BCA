// The FLIGHT tab's MFD layout (spec 2026-12-20): chosen per device, roles and page keys, R keys that send through
// flight.action once, the console (toggles, covers over EJECT / EXIT), the master caution and quantum aligning in SCM.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { initialLogFlight } from '@core/log/flightLog'
import { CONTROL_IDS, type FlightActions, type HudFrame, type ShipFrame } from '@shared/telemetry'
import { useBca } from '../../src/client/BcaProvider'
import { LAYOUT_KEY, TABLET_VIEW_KEY, writeLayout } from '../../src/client/flight/mfdPrefs'
import { FlightScreen } from '../../src/client/screens/FlightScreen'
import { bcaApi, fakeTelemetry, shipFrame } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const ALL_ON: FlightActions = { allowed: true, available: [...CONTROL_IDS], pending: [] }
const frameOf = (over: Partial<ShipFrame> = {}): HudFrame => ({ ship: shipFrame(over), actor: null })

function setup(frame: HudFrame | null = frameOf(), { local = true, view = 'mfd' }: { local?: boolean; view?: 'mfd' | 'mfd+console' } = {}) {
  localStorage.setItem(LAYOUT_KEY, 'mfd')
  localStorage.setItem(TABLET_VIEW_KEY, view)
  const flightAction = vi.fn().mockResolvedValue({ ok: true })
  const telemetry = fakeTelemetry(frame)
  const flight = { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: initialLogFlight(), speeds: null, actions: ALL_ON }
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, flight, local, flightAction }))
  return { flightAction, telemetry }
}

const key = (k: string): HTMLElement => document.querySelector<HTMLElement>(`[data-k="${k}"]`)!
const rLabel = (slot: string): string => document.querySelector(`.m-lane.m-r [data-slot="${slot}"]`)!.textContent ?? ''
const settle = () => act(async () => undefined)
/** past the BLANK scan between pages */
const blank = () => act(() => vi.advanceTimersByTime(120))

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  localStorage.clear()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('the layout is chosen on this device', () => {
  it('PANELS by default; MFD when this device chose it, and back', () => {
    setup()
    localStorage.removeItem(LAYOUT_KEY)
    render(<FlightScreen />)
    expect(document.querySelector('.flight')).not.toBeNull()
    expect(document.querySelector('.mfd-layout')).toBeNull()
    act(() => writeLayout('mfd'))
    expect(document.querySelector('.mfd-layout')).not.toBeNull()
    expect(document.querySelector('.flight')).toBeNull()
    act(() => writeLayout('panels'))
    expect(document.querySelector('.flight')).not.toBeNull()
  })
})

describe('roles and page keys', () => {
  it('starts on PILOT › FLIGHT; L2 shows NAV; a role tab shows its first page and is remembered', async () => {
    setup()
    render(<FlightScreen />)
    const root = document.querySelector<HTMLElement>('.mfd-layout')!
    expect(root.dataset.role).toBe('pilot')
    expect(root.dataset.page).toBe('flight')
    fireEvent.click(key('L2'))
    blank()
    expect(root.dataset.page).toBe('nav')
    expect(key('L2')).toHaveAttribute('data-l', 'cyan')
    fireEvent.click(screen.getByRole('tab', { name: 'SYSTEMS' }))
    blank()
    expect(root.dataset.role).toBe('systems')
    expect(root.dataset.page).toBe('power')
    expect(localStorage.getItem('bca.mfdRole')).toBe('systems')
  })

  it('leaving the seat shows ON FOOT; sitting down goes back to the ship role', () => {
    const { telemetry } = setup()
    const { rerender } = render(<FlightScreen context="ship" onContext={() => {}} />)
    const root = document.querySelector<HTMLElement>('.mfd-layout')!
    fireEvent.click(screen.getByRole('tab', { name: 'COMBAT' }))
    blank()
    rerender(<FlightScreen context="foot" onContext={() => {}} />)
    blank()
    expect(root.dataset.role).toBe('foot')
    expect(root.dataset.page).toBe('vitals')
    rerender(<FlightScreen context="ship" onContext={() => {}} />)
    blank()
    expect(root.dataset.role).toBe('combat')
    void telemetry
  })
})

describe('R keys send through flight.action, once', () => {
  it('MFD alone, FLIGHT: R1 DCPL sends the half its lamp aims at, a double press is one action', async () => {
    const { flightAction } = setup(frameOf({ assists: { decoupled: false, gSafe: true, proximity: true, esp: true } }))
    render(<FlightScreen />)
    expect(rLabel('R1')).toContain('DCPL')
    fireEvent.click(key('R1'))
    fireEvent.click(key('R1'))
    await settle()
    expect(flightAction).toHaveBeenCalledTimes(1)
    expect(flightAction.mock.calls[0]).toEqual(['dcpl', 'on', undefined])
  })

  it('MFD alone: MODE on R5 switches to the other mode', async () => {
    const { flightAction } = setup(frameOf({ masterMode: 'nav' }))
    render(<FlightScreen />)
    fireEvent.click(key('R5'))
    await settle()
    expect(flightAction.mock.calls[0]).toEqual(['mode', 'scm', undefined])
  })

  it('in MFD + CONSOLE, LAND has no actions on the MFD', () => {
    setup(frameOf(), { view: 'mfd+console' })
    render(<FlightScreen />)
    fireEvent.click(key('L3'))
    blank()
    for (const s of ['R1', 'R2', 'R3', 'R4', 'R5']) expect(key(s)).toHaveAttribute('aria-disabled', 'true')
  })

  it('an unknown state never guesses: the key is inert', async () => {
    const { flightAction } = setup(null)
    render(<FlightScreen />)
    fireEvent.click(key('R1'))
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('no EJECT or EXIT key on the MFD', () => {
    setup()
    render(<FlightScreen />)
    expect(document.querySelector('.m-mfd')!.textContent).not.toMatch(/EJECT|EXIT/)
  })
})

describe('the console', () => {
  it('a toggle sends its side once; a guarded key works only with its cover open', async () => {
    const { flightAction } = setup(frameOf({ lights: false }), { view: 'mfd+console' })
    render(<FlightScreen />)
    const lights = document.querySelector<HTMLElement>('[data-tg="lights"]')!
    fireEvent.keyDown(lights, { key: 'Enter' })
    await settle()
    expect(flightAction.mock.calls[0]).toEqual(['lights', 'on', undefined])
    const eject = screen.getByRole('button', { name: 'EJECT' })
    expect(eject).toBeDisabled()
    fireEvent.click(eject)
    await settle()
    expect(flightAction).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.querySelector('[data-cov="eject"]')!, { key: 'Enter' })
    expect(eject).toBeEnabled()
    fireEvent.click(eject)
    await settle()
    expect(flightAction.mock.calls[1]).toEqual(['eject', undefined, undefined])
    // 5 s later the cover closes by itself
    act(() => vi.advanceTimersByTime(5000))
    expect(eject).toBeDisabled()
  })

  it('on a second screen EJECT stays inert even with its cover open', () => {
    setup(frameOf(), { view: 'mfd+console', local: false })
    render(<FlightScreen />)
    fireEvent.keyDown(document.querySelector('[data-cov="eject"]')!, { key: 'Enter' })
    expect(screen.getByRole('button', { name: 'EJECT' })).toBeDisabled()
  })
})

describe('master caution and quantum', () => {
  const warnings = Object.fromEntries(['pwr', 'thr', 'shld', 'wpn', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'].map((w) => [w, w === 'hit' ? 'major' : 'nominal'])) as ShipFrame['warnings']

  it('a lit warning lights MASTER CAUTION; first press goes to STATUS, the next acknowledges', () => {
    setup(frameOf({ warnings }))
    render(<FlightScreen />)
    const root = document.querySelector<HTMLElement>('.mfd-layout')!
    expect(screen.getByRole('alert')).toHaveTextContent('HIT')
    fireEvent.click(key('MASTER CAUTION'))
    blank()
    expect(root.dataset.page).toBe('status')
    fireEvent.click(key('MASTER CAUTION'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('quantum aligning in SCM: MODE says NAV NEEDED and blinks; nothing is sent by itself', async () => {
    const { flightAction } = setup(frameOf({ masterMode: 'scm', quantum: { state: 'aligning', spool: 0.2, calibration: 0, destination: 'EVERUS HARBOR', etaSeconds: null } }))
    render(<FlightScreen />)
    expect(rLabel('R5')).toContain('NAV NEEDED')
    expect(key('R5')).toHaveAttribute('data-l', 'pend')
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })
})
