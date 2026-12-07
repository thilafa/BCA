// Slice 4: the FLIGHT tab's keys and buttons send `flight.action` (a control id, the intended half, a ping's hold),
// only when main allows them; a pending control is drawn amber and ignores presses; EJECT and EXIT need a 2 s hold on
// this PC. Each press carries the half its lamp aimed at (R22).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { initialLogFlight } from '@core/log/flightLog'
import { CONTROL_IDS, type ControlId, type FlightActions, type HudFrame, type ShipFrame } from '@shared/telemetry'
import { useBca } from '../../src/client/BcaProvider'
import { ShipView } from '../../src/client/components/flight/ShipView'
import { bcaApi, fakeTelemetry, shipFrame } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const frameOf = (over: Partial<ShipFrame> = {}): HudFrame => ({ ship: shipFrame(over), actor: null })
const ALL_ON: FlightActions = { allowed: true, available: [...CONTROL_IDS], pending: [] }

function setup(frame: HudFrame | null, actions: FlightActions = ALL_ON, local = true) {
  const flightAction = vi.fn().mockResolvedValue({ ok: true })
  const telemetry = fakeTelemetry(frame)
  const flight = { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, log: initialLogFlight(), speeds: null, actions }
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, flight, local, flightAction }))
  return { flightAction, telemetry }
}

const slot = (id: string): HTMLElement => document.querySelector<HTMLElement>(`.deck [data-id="${id}"], .reqsplit [data-id="${id}"]`)!
const allButtons = (): HTMLButtonElement[] => Array.from(document.querySelectorAll<HTMLButtonElement>('.deck button, .reqsplit button'))
/** lets the ack's promise settle */
const settle = () => act(async () => undefined)
/** the hinged cover over a guarded key (physicality pass, 2026-12-07) */
const cover = (name: 'EJECT' | 'EXIT'): HTMLElement => screen.getByRole('button', { name: `Lift the ${name} guard` })
/** lifts a guarded key's cover, as a tap on it does */
const lift = (name: 'EJECT' | 'EXIT'): void => {
  fireEvent.click(cover(name))
}

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('keys send their control id and the half their lamp aims at', () => {
  it('allowed and available: GEAR is enabled; a click sends once, the half opposite to the lamp', async () => {
    const { flightAction } = setup(frameOf({ gear: 'deployed' }))
    render(<ShipView />)
    expect(slot('gear')).toBeEnabled()
    fireEvent.click(slot('gear'))
    // a second click before the ack is not a second action
    fireEvent.click(slot('gear'))
    await settle()
    expect(flightAction).toHaveBeenCalledTimes(1)
    expect(flightAction.mock.calls[0]).toEqual(['gear', 'off', undefined])
  })

  it('a dark key sends `on`; ESP with a known lamp sends its target', async () => {
    const { flightAction } = setup(frameOf({ lights: false, assists: { decoupled: false, gSafe: true, proximity: true, esp: true } }))
    render(<ShipView />)
    fireEvent.click(slot('lights'))
    fireEvent.click(slot('esp'))
    await settle()
    expect(flightAction.mock.calls).toEqual([
      ['lights', 'on', undefined],
      ['esp', 'off', undefined]
    ])
  })

  it('an unknown state: the key is inert even when allowed and available; pressing sends nothing and never sinks', async () => {
    const { flightAction } = setup(null)
    render(<ShipView />)
    for (const id of ['gear', 'doors', 'locks', 'all', 'esp']) {
      const key = slot(id)
      expect(key).toHaveAttribute('data-s', 'na')
      expect(key).toBeDisabled()
      fireEvent.pointerDown(key)
      expect(key).not.toHaveClass('down')
      fireEvent.click(key)
    }
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('master mode unknown: both rocker halves stay unlit and each sends its own half', async () => {
    const { flightAction } = setup(frameOf({ masterMode: null }))
    render(<ShipView />)
    const rock = within(screen.getByRole('group', { name: 'MASTER MODE' }))
    for (const name of ['NAV', 'SCM']) {
      expect(rock.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false')
      expect(rock.getByRole('button', { name })).toBeEnabled()
    }
    fireEvent.click(rock.getByRole('button', { name: 'NAV' }))
    await settle()
    fireEvent.click(rock.getByRole('button', { name: 'SCM' }))
    await settle()
    expect(flightAction.mock.calls).toEqual([
      ['mode', 'nav', undefined],
      ['mode', 'scm', undefined]
    ])
  })

  it('the NAV half of the rocker sends `{ id: mode, half: nav }`', async () => {
    const { flightAction } = setup(frameOf({ masterMode: 'scm' }))
    render(<ShipView />)
    fireEvent.click(within(screen.getByRole('group', { name: 'MASTER MODE' })).getByRole('button', { name: 'NAV' }))
    await settle()
    expect(flightAction.mock.calls).toEqual([['mode', 'nav', undefined]])
  })

  it('a key sinks while held, only when it can be pressed', () => {
    setup(frameOf())
    render(<ShipView />)
    fireEvent.pointerDown(slot('gear'))
    expect(slot('gear')).toHaveClass('down')
    fireEvent.pointerUp(slot('gear'))
    expect(slot('gear')).not.toHaveClass('down')
  })

  it('a key travels under the keyboard too: down while Enter or Space is held, up on release or blur', () => {
    setup(frameOf())
    render(<ShipView />)
    for (const key of ['Enter', ' ']) {
      fireEvent.keyDown(slot('gear'), { key })
      expect(slot('gear')).toHaveClass('down')
      fireEvent.keyUp(slot('gear'), { key })
      expect(slot('gear')).not.toHaveClass('down')
    }
    fireEvent.keyDown(slot('gear'), { key: ' ' })
    fireEvent.blur(slot('gear'))
    expect(slot('gear')).not.toHaveClass('down')
    fireEvent.keyDown(slot('gear'), { key: 'a' })
    expect(slot('gear')).not.toHaveClass('down')
    const atc = screen.getByRole('button', { name: 'ATC' })
    fireEvent.keyDown(atc, { key: 'Enter' })
    expect(atc).toHaveClass('down')
    fireEvent.keyUp(atc, { key: 'Enter' })
    expect(atc).not.toHaveClass('down')
  })

  it('a key that cannot be pressed never travels, by pointer or keyboard', () => {
    setup(frameOf(), { allowed: false, available: [], pending: [] })
    render(<ShipView />)
    fireEvent.pointerDown(slot('gear'))
    fireEvent.keyDown(slot('gear'), { key: 'Enter' })
    expect(slot('gear')).not.toHaveClass('down')
  })
})

describe('what main does not allow stays as slice 2 drew it', () => {
  it('not allowed: every control is disabled and nothing is sent', async () => {
    const { flightAction } = setup(frameOf(), { allowed: false, available: [], pending: [] })
    render(<ShipView />)
    const buttons = allButtons()
    expect(buttons.length).toBeGreaterThan(20)
    for (const b of buttons) expect(b).toBeDisabled()
    fireEvent.click(slot('gear'))
    fireEvent.pointerDown(slot('gear'))
    expect(slot('gear')).not.toHaveClass('down')
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('allowed, but a control the game did not list is disabled', () => {
    setup(frameOf(), { allowed: true, available: ['lights'], pending: [] })
    render(<ShipView />)
    expect(slot('lights')).toBeEnabled()
    expect(slot('gear')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'ATC' })).toBeDisabled()
  })
})

describe('pending', () => {
  it('a pending key is amber and pulsing, and ignores presses', async () => {
    const { flightAction } = setup(frameOf({ gear: 'deployed' }), { ...ALL_ON, pending: ['gear'] as ControlId[] })
    render(<ShipView />)
    expect(slot('gear')).toHaveAttribute('data-s', 'amber')
    expect(slot('gear')).toHaveClass('pend')
    fireEvent.click(slot('gear'))
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('a pending rocker pulses too, and ignores presses', async () => {
    const { flightAction } = setup(null, { ...ALL_ON, pending: ['mode'] as ControlId[] })
    render(<ShipView />)
    expect(screen.getByRole('group', { name: 'MASTER MODE' })).toHaveClass('pend')
    fireEvent.click(screen.getByRole('button', { name: 'NAV' }))
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  // R27: amber only while waiting for the game covers the requests, FLIGHT READY, PING and the guarded keys too
  it('pending requests, FLIGHT READY and PING pulse amber (`pend`) and ignore presses', async () => {
    const { flightAction } = setup(frameOf(), { ...ALL_ON, pending: ['atc', 'dock', 'hail', 'fltready', 'ping'] as ControlId[] })
    render(<ShipView />)
    for (const name of ['ATC', 'DOCKING', 'HAIL']) {
      const button = screen.getByRole('button', { name })
      expect(button.closest('.req')).toHaveClass('pend')
      fireEvent.click(button)
    }
    expect(screen.getByRole('button', { name: 'FLIGHT READY' })).toHaveClass('pend')
    fireEvent.click(screen.getByRole('button', { name: 'FLIGHT READY' }))
    const ping = screen.getByRole('button', { name: 'PING' })
    expect(ping).toHaveClass('pend')
    fireEvent.pointerDown(ping)
    expect(ping).not.toHaveClass('down')
    fireEvent.pointerUp(ping)
    fireEvent.click(ping)
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('a request not pending has no `pend`', () => {
    setup(frameOf(), { ...ALL_ON, pending: ['hail'] as ControlId[] })
    render(<ShipView />)
    expect(screen.getByRole('button', { name: 'ATC' }).closest('.req')).not.toHaveClass('pend')
    expect(screen.getByRole('button', { name: 'EJECT' })).not.toHaveClass('pend')
  })

  it('pending EJECT and EXIT pulse amber and a 2 s hold sends nothing', async () => {
    const { flightAction } = setup(frameOf(), { ...ALL_ON, pending: ['eject', 'exit'] as ControlId[] })
    render(<ShipView />)
    for (const name of ['EJECT', 'EXIT'] as const) {
      expect(cover(name)).toBeDisabled()
      lift(name)
      expect(cover(name)).toHaveAttribute('aria-expanded', 'false')
      const button = screen.getByRole('button', { name })
      expect(button).toHaveClass('pend')
      fireEvent.pointerDown(button)
      expect(button).not.toHaveClass('hold')
      act(() => vi.advanceTimersByTime(2500))
      fireEvent.pointerUp(button)
    }
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })
})

describe('requests', () => {
  it('ATC sends its id alone and rings once main accepts it', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    fireEvent.click(screen.getByRole('button', { name: 'ATC' }))
    await settle()
    expect(flightAction.mock.calls).toEqual([['atc', undefined, undefined]])
    const req = screen.getByRole('button', { name: 'ATC' }).closest('.req')!
    expect(req).toHaveClass('sent')
    act(() => vi.advanceTimersByTime(900))
    expect(req).not.toHaveClass('sent')
  })

  it('a refused request does not ring', async () => {
    const { flightAction } = setup(frameOf())
    flightAction.mockResolvedValue({ ok: false, error: 'WAITING FOR THE GAME' })
    render(<ShipView />)
    fireEvent.click(screen.getByRole('button', { name: 'HAIL' }))
    await settle()
    expect(flightAction).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'HAIL' }).closest('.req')).not.toHaveClass('sent')
  })

  it('FLIGHT READY sends `fltready`', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    fireEvent.click(screen.getByRole('button', { name: 'FLIGHT READY' }))
    await settle()
    expect(flightAction.mock.calls).toEqual([['fltready', undefined, undefined]])
    expect(screen.getByRole('button', { name: 'FLIGHT READY' })).toHaveClass('sent')
  })
})

describe('ping', () => {
  const ping = (): HTMLElement => screen.getByRole('button', { name: 'PING' })
  const holdFor = async (ms: number) => {
    fireEvent.pointerDown(ping())
    act(() => vi.advanceTimersByTime(ms))
    fireEvent.pointerUp(ping())
    fireEvent.click(ping())
    await settle()
  }

  it('a tap sends no hold time', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    await holdFor(100)
    expect(flightAction.mock.calls).toEqual([['ping', undefined, undefined]])
  })

  it('an 800 ms hold sends holdMs 800, charging while held; a long hold is capped at 2000', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    fireEvent.pointerDown(ping())
    expect(ping()).toHaveClass('down', 'charging')
    act(() => vi.advanceTimersByTime(800))
    fireEvent.pointerUp(ping())
    fireEvent.click(ping())
    await settle()
    expect(flightAction.mock.calls).toEqual([['ping', undefined, 800]])
    expect(ping()).toHaveClass('fire', 'strong')
    act(() => vi.advanceTimersByTime(1300))
    expect(ping()).not.toHaveClass('fire')
    await holdFor(3500)
    expect(flightAction.mock.calls.at(-1)).toEqual(['ping', undefined, 2000])
  })

  it('a keyboard press is a tap', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    fireEvent.click(ping())
    await settle()
    expect(flightAction.mock.calls).toEqual([['ping', undefined, undefined]])
  })
})

describe('guarded keys', () => {
  const eject = (): HTMLElement => screen.getByRole('button', { name: 'EJECT' })

  it('on a tablet EJECT and EXIT stay disabled', () => {
    setup(frameOf(), ALL_ON, false)
    render(<ShipView />)
    expect(eject()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'EXIT' })).toBeDisabled()
  })

  it('on the PC: 1999 ms of hold sends nothing, 2000 ms sends once; a click never sends', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    expect(eject()).toBeEnabled()
    fireEvent.click(eject())
    fireEvent.pointerDown(eject())
    expect(eject()).toHaveClass('hold')
    act(() => vi.advanceTimersByTime(1999))
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    await settle()
    expect(flightAction.mock.calls).toEqual([['eject', undefined, undefined]])
    expect(eject()).not.toHaveClass('hold')
    fireEvent.pointerUp(eject())
    act(() => vi.advanceTimersByTime(5000))
    await settle()
    expect(flightAction).toHaveBeenCalledTimes(1)
  })

  it('releasing before 2 s cancels', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EXIT')
    fireEvent.pointerDown(screen.getByRole('button', { name: 'EXIT' }))
    act(() => vi.advanceTimersByTime(1500))
    fireEvent.pointerUp(screen.getByRole('button', { name: 'EXIT' }))
    expect(screen.getByRole('button', { name: 'EXIT' })).not.toHaveClass('hold')
    act(() => vi.advanceTimersByTime(5000))
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })
})

describe('a guarded hold is abandoned when its continuity is lost (I3)', () => {
  const eject = (): HTMLElement => screen.getByRole('button', { name: 'EJECT' })
  const holdPast2s = async (): Promise<void> => {
    act(() => vi.advanceTimersByTime(2100))
    await settle()
  }

  it('the window loses focus (Alt-Tab to the game): nothing at 2.1 s', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    fireEvent.pointerDown(eject())
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    expect(eject()).not.toHaveClass('hold')
    await holdPast2s()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('the document is hidden: nothing at 2.1 s', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    fireEvent.pointerDown(eject())
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    visibility.mockRestore()
    await holdPast2s()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('the key loses its pointer capture: nothing at 2.1 s', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    fireEvent.pointerDown(eject())
    fireEvent.lostPointerCapture(eject())
    await holdPast2s()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('the key becomes disabled mid-hold: nothing; re-enabled without a new press: still nothing', async () => {
    const { flightAction } = setup(frameOf())
    const { rerender } = render(<ShipView />)
    lift('EJECT')
    fireEvent.pointerDown(eject())
    act(() => vi.advanceTimersByTime(1000))
    setup(frameOf(), { ...ALL_ON, available: CONTROL_IDS.filter((id) => id !== 'eject') })
    rerender(<ShipView />)
    expect(eject()).toBeDisabled()
    act(() => vi.advanceTimersByTime(500))
    const again = setup(frameOf())
    rerender(<ShipView />)
    // disabled closed the cover: the key stays covered until it is lifted again
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'false')
    expect(eject()).toBeDisabled()
    expect(eject()).not.toHaveClass('hold')
    await holdPast2s()
    expect(flightAction).not.toHaveBeenCalled()
    expect(again.flightAction).not.toHaveBeenCalled()
    // a new lift and a new press start a new hold
    lift('EJECT')
    fireEvent.pointerDown(eject())
    await holdPast2s()
    expect(again.flightAction.mock.calls).toEqual([['eject', undefined, undefined]])
  })

  it('the key goes pending mid-hold (the other screen pressed it): nothing, and not after pending clears', async () => {
    const { flightAction } = setup(frameOf())
    const { rerender } = render(<ShipView />)
    lift('EJECT')
    fireEvent.pointerDown(eject())
    act(() => vi.advanceTimersByTime(1000))
    setup(frameOf(), { ...ALL_ON, pending: ['eject'] as ControlId[] })
    rerender(<ShipView />)
    act(() => vi.advanceTimersByTime(500))
    const again = setup(frameOf())
    rerender(<ShipView />)
    await holdPast2s()
    expect(flightAction).not.toHaveBeenCalled()
    expect(again.flightAction).not.toHaveBeenCalled()
  })
})

describe('the guard cover (physicality pass, 2026-12-07)', () => {
  const eject = (): HTMLElement => screen.getByRole('button', { name: 'EJECT' })
  const holdPast2s = async (): Promise<void> => {
    act(() => vi.advanceTimersByTime(2100))
    await settle()
  }

  it('starts closed over each guarded key, named for it; the covered key is unreachable', () => {
    setup(frameOf())
    render(<ShipView />)
    for (const name of ['EJECT', 'EXIT'] as const) {
      expect(cover(name)).toBeEnabled()
      expect(cover(name)).toHaveAttribute('aria-expanded', 'false')
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
  })

  it('a hold on the key under a closed cover never sends', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    fireEvent.pointerDown(eject())
    expect(eject()).not.toHaveClass('hold')
    await holdPast2s()
    fireEvent.pointerUp(eject())
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('lifting the cover enables the key; the 2 s hold then sends once and the cover closes', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'true')
    expect(eject()).toBeEnabled()
    // only the lifted cover's key: EXIT stays covered
    expect(screen.getByRole('button', { name: 'EXIT' })).toBeDisabled()
    fireEvent.pointerDown(eject())
    await holdPast2s()
    expect(flightAction.mock.calls).toEqual([['eject', undefined, undefined]])
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'false')
    expect(eject()).toBeDisabled()
  })

  it('the keyboard lifts the cover (Enter or Space on it is a click); a click on a lifted cover closes it', () => {
    setup(frameOf())
    render(<ShipView />)
    // a native button turns Enter / Space into a click; jsdom does not, so the click stands for it
    lift('EXIT')
    expect(cover('EXIT')).toHaveAttribute('aria-expanded', 'true')
    lift('EXIT')
    expect(cover('EXIT')).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes by itself 5 s after it is lifted when no hold starts', () => {
    setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    act(() => vi.advanceTimersByTime(4999))
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'true')
    act(() => vi.advanceTimersByTime(1))
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'false')
    expect(eject()).toBeDisabled()
  })

  it('a hold keeps it open past 5 s; released early, the 5 s start again', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    act(() => vi.advanceTimersByTime(4000))
    fireEvent.pointerDown(eject())
    act(() => vi.advanceTimersByTime(1500))
    fireEvent.pointerUp(eject())
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'true')
    act(() => vi.advanceTimersByTime(4999))
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'true')
    act(() => vi.advanceTimersByTime(1))
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'false')
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('closes when the window loses focus, and the hold under it ends', async () => {
    const { flightAction } = setup(frameOf())
    render(<ShipView />)
    lift('EJECT')
    fireEvent.pointerDown(eject())
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'false')
    await holdPast2s()
    expect(flightAction).not.toHaveBeenCalled()
  })

  it('closes when the document is hidden', () => {
    setup(frameOf())
    render(<ShipView />)
    lift('EXIT')
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    visibility.mockRestore()
    expect(cover('EXIT')).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes when the key becomes disabled or pending, and cannot be lifted then', () => {
    setup(frameOf())
    const { rerender } = render(<ShipView />)
    lift('EJECT')
    setup(frameOf(), { ...ALL_ON, pending: ['eject'] as ControlId[] })
    rerender(<ShipView />)
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'false')
    expect(cover('EJECT')).toBeDisabled()
    setup(frameOf())
    rerender(<ShipView />)
    lift('EJECT')
    setup(frameOf(), { ...ALL_ON, available: CONTROL_IDS.filter((id) => id !== 'eject') })
    rerender(<ShipView />)
    expect(cover('EJECT')).toHaveAttribute('aria-expanded', 'false')
    expect(cover('EJECT')).toBeDisabled()
  })

  it('on a tablet the covers stay closed and cannot be lifted', () => {
    setup(frameOf(), ALL_ON, false)
    render(<ShipView />)
    for (const name of ['EJECT', 'EXIT'] as const) {
      expect(cover(name)).toBeDisabled()
      lift(name)
      expect(cover(name)).toHaveAttribute('aria-expanded', 'false')
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
  })
})

describe('ENGAGE', () => {
  const q = (over: Partial<NonNullable<ShipFrame['quantum']>>) => frameOf({ quantum: { state: 'aligning', spool: 1, calibration: 1, destination: null, etaSeconds: null, ...over } })
  const engage = (): HTMLElement => document.querySelector<HTMLElement>('.qk')!

  it('amber (spooling): disabled', () => {
    setup(q({ spool: 0.5, calibration: 0 }))
    render(<ShipView />)
    expect(engage()).toHaveAttribute('data-s', 'amber')
    expect(engage()).toBeDisabled()
  })

  it('green: enabled, sends no half', async () => {
    const { flightAction } = setup(q({}))
    render(<ShipView />)
    expect(engage()).toHaveAttribute('data-s', 'on')
    fireEvent.click(engage())
    await settle()
    expect(flightAction.mock.calls).toEqual([['engage', undefined, undefined]])
  })

  it('no quantum data: the ENGAGE key keeps its off look (na), inert', async () => {
    const { flightAction } = setup(frameOf({ quantum: null }))
    render(<ShipView />)
    expect(engage()).toHaveAttribute('data-s', 'na')
    expect(engage()).toHaveTextContent('ENGAGE')
    expect(engage()).toBeDisabled()
    fireEvent.pointerDown(engage())
    expect(engage()).not.toHaveClass('down')
    fireEvent.click(engage())
    await settle()
    expect(flightAction).not.toHaveBeenCalled()
  })
})
