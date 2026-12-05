// The key row and bottom row of the FLIGHT tab: every key and button shows the state the game reports and sends
// nothing (slice 2 is read-only); an unavailable state takes the split keycap form (R10, its legend as a small label
// on the bezel, R13), never a guess.
import { Profiler } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import { initialLogFlight } from '@core/log/flightLog'
import type { HudFrame, LogFlightState, ShipFrame } from '@shared/telemetry'
import { useBca } from '../../src/client/BcaProvider'
import { QuantumPanel } from '../../src/client/components/flight/QuantumPanel'
import { ShipView } from '../../src/client/components/flight/ShipView'
import { bcaApi, fakeTelemetry, NO_FLIGHT_ACTIONS, shipFrame } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

/** the shared ship with the gear down, so GEAR is the lit key */
const fullShip = (over: Partial<ShipFrame> = {}): ShipFrame => shipFrame({ gear: 'deployed', ...over })
const frameOf = (ship: ShipFrame): HudFrame => ({ ship, actor: null })
/** what LIVE sends: no shields, hull, master mode or quantum (5.0 fields) */
const liveShip = (): ShipFrame => fullShip({ shields: null, hull: null, masterMode: null, quantum: null })

function setup(initial: HudFrame | null = null, log: LogFlightState | null = null) {
  const telemetry = fakeTelemetry(initial)
  const flight = log ? { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, log, speeds: null, actions: NO_FLIGHT_ACTIONS } : null
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, flight }))
  return telemetry
}

/** a key's slot in the deck or bottom row (the matrix cells carry data-ids too) */
const slot = (id: string): HTMLElement => document.querySelector<HTMLElement>(`.deck [data-id="${id}"], .reqsplit [data-id="${id}"]`)!
const buttonsIn = (selector: string): HTMLButtonElement[] => Array.from(document.querySelectorAll<HTMLButtonElement>(`${selector} button`))
const engage = (): HTMLElement => document.querySelector<HTMLElement>('.qk')!

beforeEach(() => vi.mocked(useBca).mockReset())

describe('key row and bottom row', () => {
  it('every key and button is disabled, in both forms', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    let buttons = [...buttonsIn('.deck'), ...buttonsIn('.reqsplit')]
    expect(buttons.length).toBeGreaterThan(20)
    for (const b of buttons) expect(b).toBeDisabled()
    act(() => telemetry.push(null))
    buttons = [...buttonsIn('.deck'), ...buttonsIn('.reqsplit')]
    expect(buttons.length).toBeGreaterThan(20)
    for (const b of buttons) expect(b).toBeDisabled()
  })

  it('keys show the reported state', () => {
    setup(frameOf(fullShip()))
    render(<ShipView />)
    expect(slot('gear')).toHaveAttribute('data-s', 'on')
    expect(slot('gear')).toHaveAttribute('aria-pressed', 'true')
    expect(slot('gear')).toHaveTextContent('GEAR')
    expect(slot('lights')).toHaveAttribute('data-s', 'off')
    expect(slot('lights')).toHaveAttribute('aria-pressed', 'false')
    expect(slot('gsafe')).toHaveTextContent('G-SAFE')
    expect(slot('gsafe').querySelector('.lampbar')).not.toBeNull()
  })

  it('unavailable keys become split keycaps, one half per action; ESP a single keycap', () => {
    setup()
    render(<ShipView />)
    const gear = within(slot('gear'))
    expect(gear.getByRole('button', { name: 'UP' })).toBeDisabled()
    expect(gear.getByRole('button', { name: 'DOWN' })).toBeDisabled()
    const doors = within(slot('doors'))
    expect(doors.getByRole('button', { name: 'OPEN' })).toBeInTheDocument()
    expect(doors.getByRole('button', { name: 'CLOSE' })).toBeInTheDocument()
    expect(within(slot('locks')).getByRole('button', { name: 'UNLOCK' })).toBeInTheDocument()
    // a split keycap: the first action of the pair on top, each half a button; a single keycap for ESP
    expect(slot('gear')).toHaveClass('keyslot')
    expect(slot('gear')).not.toHaveClass('single')
    expect(gear.getAllByRole('button').map((b) => b.textContent)).toEqual(['UP', 'DOWN'])
    expect(within(slot('locks')).getAllByRole('button').map((b) => b.textContent)).toEqual(['LOCK', 'UNLOCK'])
    const esp = within(slot('esp')).getAllByRole('button')
    expect(esp).toHaveLength(1)
    expect(esp[0]).toHaveTextContent('ESP')
    expect(slot('esp')).toHaveClass('keyslot', 'single')
    for (const id of ['gear', 'doors', 'esp']) {
      expect(slot(id).querySelector('.lampbar')).toBeNull()
      expect(slot(id).hasAttribute('data-s')).toBe(false)
      expect(slot(id).querySelector('[data-s]')).toBeNull()
    }
  })

  it('ALL follows its members', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    expect(slot('all')).toHaveAttribute('data-s', 'on')
    act(() => telemetry.push(frameOf(fullShip({ power: { all: true, shields: true, thrusters: false, weapons: true } }))))
    expect(slot('all')).toHaveAttribute('data-s', 'off')
    act(() => telemetry.push(frameOf(fullShip({ power: { all: true, shields: true, thrusters: true, weapons: null } }))))
    const all = within(slot('all'))
    expect(all.getByRole('button', { name: 'ON' })).toBeInTheDocument()
    expect(all.getByRole('button', { name: 'OFF' })).toBeInTheDocument()
    expect(slot('all').hasAttribute('data-s')).toBe(false)
  })

  it('master mode: the reported half is pressed; a LIVE-shaped frame presses neither', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    const rock = within(screen.getByRole('group', { name: 'MASTER MODE' }))
    expect(rock.getByRole('button', { name: 'SCM' })).toHaveAttribute('aria-pressed', 'true')
    expect(rock.getByRole('button', { name: 'NAV' })).toHaveAttribute('aria-pressed', 'false')
    act(() => telemetry.push(frameOf(fullShip({ masterMode: 'nav' }))))
    expect(rock.getByRole('button', { name: 'NAV' })).toHaveAttribute('aria-pressed', 'true')
    expect(rock.getByRole('button', { name: 'SCM' })).toHaveAttribute('aria-pressed', 'false')
    act(() => telemetry.push(frameOf(liveShip())))
    expect(rock.getByRole('button', { name: 'NAV' })).toHaveAttribute('aria-pressed', 'false')
    expect(rock.getByRole('button', { name: 'SCM' })).toHaveAttribute('aria-pressed', 'false')
    for (const b of rock.getAllByRole('button')) expect(b).toBeDisabled()
  })

  it('quantum from the log: the destination shows, ENGAGE takes its single keycap form', () => {
    const log = initialLogFlight()
    log.quantum.destination = 'ArcCorp'
    setup(null, log)
    render(<ShipView />)
    expect(screen.getByTestId('q-dest')).toHaveTextContent('ArcCorp')
    expect(screen.getByTestId('q-dest')).not.toHaveClass('na')
    expect(document.querySelector('.qk')).toBeNull()
    const eng = within(slot('engage')).getAllByRole('button')
    expect(eng).toHaveLength(1)
    expect(eng[0]).toHaveTextContent('ENGAGE')
    expect(eng[0]).toBeDisabled()
    expect(slot('engage')).toHaveClass('keyslot', 'single')
    for (const bar of document.querySelectorAll('.qm')) {
      expect(bar).toHaveClass('na')
      expect(bar.querySelector('b')).not.toHaveAttribute('style')
    }
  })

  it('quantum states: off, aligning amber, ready green, traveling with the ETA in cyan, cooldown', () => {
    const q = (over: Partial<NonNullable<ShipFrame['quantum']>>) => frameOf(fullShip({ quantum: { state: 'idle', spool: 0, calibration: 0, destination: null, etaSeconds: null, ...over } }))
    const telemetry = setup(q({}))
    render(<ShipView />)
    expect(engage()).toHaveAttribute('data-s', 'off')
    expect(engage()).toHaveTextContent('ENGAGE')
    expect(engage()).toBeDisabled()
    expect(screen.getByTestId('q-dest')).toHaveTextContent('—')
    expect(screen.getByTestId('q-dest')).toHaveClass('na')
    act(() => telemetry.push(q({ state: 'aligning', spool: 0.5, calibration: 0, destination: 'Everus Harbor' })))
    expect(engage()).toHaveAttribute('data-s', 'amber')
    expect(screen.getByTestId('q-dest')).toHaveTextContent('Everus Harbor')
    expect(screen.getByTestId('q-spool').querySelector('b')).toHaveStyle({ width: '50%' })
    expect(screen.getByTestId('q-spool')).not.toHaveClass('na')
    act(() => telemetry.push(q({ state: 'aligning', spool: 1, calibration: 1, destination: 'Everus Harbor' })))
    expect(engage()).toHaveAttribute('data-s', 'on')
    expect(engage()).toHaveTextContent('ENGAGE')
    act(() => telemetry.push(q({ state: 'traveling', spool: 1, calibration: 1, destination: 'Everus Harbor', etaSeconds: 75 })))
    expect(engage()).toHaveAttribute('data-s', 'go')
    expect(engage().querySelector('.legend')).toHaveTextContent('ETA 1:15')
    act(() => telemetry.push(q({ state: 'cooldown', spool: 0, calibration: 0 })))
    expect(engage().querySelector('.legend')).toHaveTextContent('COOLDOWN')
    expect(engage()).toHaveAttribute('data-s', 'amber')
    // full ratios while idle are not "ready": green only while aligning
    act(() => telemetry.push(q({ state: 'idle', spool: 1, calibration: 1 })))
    expect(engage()).toHaveAttribute('data-s', 'off')
    expect(engage()).toHaveTextContent('ENGAGE')
  })

  it('fractional ETAs within the same second do not re-render the quantum panel (R11)', () => {
    const q = (eta: number) => frameOf(fullShip({ quantum: { state: 'traveling', spool: 1, calibration: 1, destination: 'Everus Harbor', etaSeconds: eta } }))
    const telemetry = setup(q(75))
    const onRender = vi.fn()
    render(
      <Profiler id="quantum" onRender={onRender}>
        <QuantumPanel />
      </Profiler>
    )
    const mounts = onRender.mock.calls.length
    expect(engage().querySelector('.legend')).toHaveTextContent('ETA 1:15')
    act(() => telemetry.push(q(74.9)))
    act(() => telemetry.push(q(74.8)))
    expect(onRender.mock.calls.length).toBe(mounts)
    act(() => telemetry.push(q(74.4)))
    expect(onRender.mock.calls.length).toBe(mounts + 1)
    expect(engage().querySelector('.legend')).toHaveTextContent('ETA 1:14')
  })

  it('requests, radar and guarded keys are drawn and inert', () => {
    setup(frameOf(fullShip()))
    render(<ShipView />)
    for (const name of ['ATC', 'DOCKING', 'HAIL', 'PING']) expect(screen.getByRole('button', { name })).toBeDisabled()
    expect(document.querySelectorAll('.reqs.r3 .req .btn')).toHaveLength(3)
    expect(document.querySelector('.radar .scope')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'FLIGHT READY' })).toHaveClass('start')
    const grds = document.querySelectorAll('.grds .grd')
    expect(Array.from(grds, (g) => g.textContent)).toEqual(['EJECT', 'EXIT'])
    for (const g of grds) expect(g).toBeDisabled()
  })
})

describe('split keycaps keep their names (R13)', () => {
  it('a split keycap carries its legend above the halves; the group and the halves keep their names', () => {
    setup()
    render(<ShipView />)
    for (const [id, legend] of [['gear', 'GEAR'], ['locks', 'LOCKS'], ['gsafe', 'G-SAFE'], ['all', 'ALL']] as const) {
      const s = slot(id)
      expect(s).toHaveClass('keyslot')
      expect(s).toHaveAttribute('aria-label', legend)
      expect(s.querySelector('.legend')).toHaveTextContent(legend)
      expect(s.firstElementChild).toHaveClass('legend')
    }
    expect(within(slot('locks')).getAllByRole('button').map((b) => b.textContent)).toEqual(['LOCK', 'UNLOCK'])
    // the single forms are their own legend
    expect(slot('esp').querySelector('.legend')).toBeNull()
    expect(within(slot('esp')).getByRole('button')).toHaveTextContent('ESP')
  })
})
