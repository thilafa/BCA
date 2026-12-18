// The instrument row of the FLIGHT tab: speed, heading · altitude, warnings · status and shields · hull · fuel
// filled from live frames; an unavailable reading shows `—`, never a number.
import { Profiler } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { initialLogFlight } from '@core/log/flightLog'
import type { HudFrame, LogFlightState, ShipFrame } from '@shared/telemetry'
import { useBca } from '../../src/client/BcaProvider'
import { ShipView } from '../../src/client/components/flight/ShipView'
import { WarningMatrix } from '../../src/client/components/flight/WarningMatrix'
import { bcaApi, fakeTelemetry, NO_FLIGHT_ACTIONS } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))

const fullShip = (over: Partial<ShipFrame> = {}): ShipFrame => ({
  name: 'Ironclad Assault',
  className: 'DRAK_Ironclad',
  speed: 212.4,
  heading: 66.2,
  altitude: 1840.3,
  radarAltitude: 312.2,
  verticalSpeed: 4.21,
  g: 1.24,
  gMax: 2.08,
  hydrogen: 0.62,
  quantumFuel: 0.21,
  boost: { engaged: false, reserves: 0.95 },
  landed: false,
  gear: 'retracted',
  vtol: 'retracted',
  doorsOpen: false,
  doorsLocked: true,
  lights: false,
  power: { all: true, shields: true, thrusters: true, weapons: true },
  assists: { decoupled: false, gSafe: true, proximity: true, esp: true },
  warnings: { pwr: 'nominal', wpn: 'nominal', thr: 'nominal', shld: 'nominal', cool: 'nominal', qdrv: 'off', radr: 'nominal', prox: 'nominal', hit: 'major', misl: 'off' },
  shields: { level: 0.82, faces: [1, 0.86, 1, 0.41] },
  hull: 0.87,
  masterMode: 'scm',
  quantum: { state: 'idle', spool: 0, calibration: 0, destination: null, etaSeconds: null },
  ...over
})
const frameOf = (ship: ShipFrame): HudFrame => ({ ship, actor: null })
/** what LIVE sends: no shields, hull, master mode or quantum (5.0 fields), and no quantum fuel (T2) */
const liveShip = (): ShipFrame => fullShip({ shields: null, hull: null, masterMode: null, quantum: null, quantumFuel: null })

function setup(initial: HudFrame | null = null, log: LogFlightState | null = null) {
  const telemetry = fakeTelemetry(initial)
  const flight = log ? { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log, speeds: null, actions: NO_FLIGHT_ACTIONS } : null
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, flight }))
  return telemetry
}

const WINDOWS = ['spd-value', 'hdg-value', 'alt-value', 'ro-ground', 'ro-vspeed', 'ro-g', 'ro-gmax'] as const
/** the reading of a window: its text without the unit */
const value = (testId: string): string => screen.getByTestId(testId).childNodes[0]!.textContent ?? ''
const meter = (testId: string): HTMLElement => screen.getByTestId(testId)
const meterValue = (testId: string): string => meter(testId).querySelector('.win')!.textContent ?? ''
const lit = (testId: string): number => meter(testId).querySelectorAll('.track i.on').length
const cell = (id: string): HTMLElement => document.querySelector<HTMLElement>(`.cell[data-id="${id}"]`)!
const ring = (): HTMLElement => document.querySelector<HTMLElement>('.ring')!

beforeEach(() => vi.mocked(useBca).mockReset())

describe('instrument row', () => {
  it('a full frame fills every window, meter and tape', () => {
    const telemetry = setup()
    render(<ShipView />)
    act(() => telemetry.push(frameOf(fullShip())))
    expect(value('spd-value')).toBe('212')
    expect(value('hdg-value')).toBe('066°')
    expect(value('alt-value')).toBe('1 840')
    expect(value('ro-ground')).toBe('312')
    expect(value('ro-vspeed')).toBe('+4.2')
    expect(value('ro-g')).toBe('1.2')
    expect(value('ro-gmax')).toBe('2.1')
    expect(meterValue('m-hull')).toBe('87%')
    expect(lit('m-hull')).toBe(9)
    expect(meterValue('m-h2')).toBe('62%')
    expect(lit('m-h2')).toBe(6)
    expect(meterValue('m-qt')).toBe('21%')
    expect(lit('m-boost')).toBe(19)
    expect(meter('m-boost').querySelector('.win')).toBeNull()
    for (const id of WINDOWS) expect(screen.getByTestId(id)).not.toHaveClass('na')
    // the ground line sits at altitude − radar altitude (1 528.1 m × 0.09 px/m) and the pointers show
    const ground = screen.getByTestId('alt-ground')
    expect(ground).not.toHaveAttribute('visibility', 'hidden')
    expect(ground.querySelector('line')).toHaveAttribute('y1', '-137.53')
    expect(screen.getByTestId('hdg-pointer')).not.toHaveAttribute('visibility', 'hidden')
    // the shield ring: one arc per face in the game's order, the face under half in amber
    const arcs = ring().querySelectorAll('[data-face]')
    expect(arcs).toHaveLength(4)
    expect(arcs[3]).toHaveAttribute('data-low', 'true')
    expect(arcs[1]).not.toHaveAttribute('data-low')
    expect(ring()).not.toHaveClass('na')
  })

  it('a LIVE-shaped frame shows the unavailable hull, shields and quantum fuel as such, never as 0; QT ACTIVE follows the log', () => {
    const log = initialLogFlight()
    log.quantum.destination = 'Everus Harbor'
    const telemetry = setup(null, log)
    render(<ShipView />)
    act(() => telemetry.push(frameOf(liveShip())))
    expect(cell('qtActive')).toHaveAttribute('data-state', 'on')
    expect(meterValue('m-hull')).toBe('—')
    expect(meter('m-hull')).toHaveClass('na')
    expect(lit('m-hull')).toBe(0)
    expect(ring()).toHaveClass('na')
    expect(ring().querySelectorAll('[data-face]')).toHaveLength(0)
    expect(value('spd-value')).toBe('212')
    expect(meterValue('m-h2')).toBe('62%')
    expect(meterValue('m-qt')).toBe('—')
    expect(meter('m-qt')).toHaveClass('na')
    const zero = /^[+-]?0(\.0+)?(%|°)?$/
    for (const id of WINDOWS) expect(value(id)).not.toMatch(zero)
    for (const id of ['m-hull', 'm-h2', 'm-qt']) expect(meterValue(id)).not.toMatch(zero)
  })

  it('ABOVE GROUND holds the last good radar altitude through the moon glitch, for at most 1.5 s (T5)', () => {
    const clock = vi.spyOn(Date, 'now')
    try {
      const telemetry = setup()
      render(<ShipView />)
      const at = (ms: number, radarAltitude: number, altitude = 2400): void => {
        clock.mockReturnValue(ms)
        act(() => telemetry.push(frameOf(fullShip({ altitude, radarAltitude }))))
      }
      at(0, 40)
      expect(value('ro-ground')).toBe('40')
      at(100, 2400.4)
      expect(value('ro-ground')).toBe('40')
      // the ground line keeps the held value too: (2 400 − 40) m × 0.09 px/m
      expect(screen.getByTestId('alt-ground').querySelector('line')).toHaveAttribute('y1', '-212.4')
      at(1500, 2400)
      expect(value('ro-ground')).toBe('40')
      at(1600, 2400)
      expect(value('ro-ground')).toBe('2 400')
    } finally {
      clock.mockRestore()
    }
  })

  it('shields with no faces are unavailable (R9)', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    expect(ring()).not.toHaveClass('na')
    act(() => telemetry.push(frameOf(fullShip({ shields: { level: 0.5, faces: [] } }))))
    expect(ring()).toHaveClass('na')
    expect(ring().querySelectorAll('[data-face]')).toHaveLength(0)
    expect(ring().querySelector('path[d*="NaN"]')).toBeNull()
  })

  it('a null frame shows every window as unavailable', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    expect(value('spd-value')).toBe('212')
    act(() => telemetry.push(null))
    for (const id of WINDOWS) {
      expect(value(id)).toBe('—')
      expect(screen.getByTestId(id)).toHaveClass('na')
    }
    for (const id of ['m-hull', 'm-h2', 'm-qt']) {
      expect(meterValue(id)).toBe('—')
      expect(lit(id)).toBe(0)
      expect(meter(id)).toHaveClass('na')
    }
    expect(lit('m-boost')).toBe(0)
    expect(ring()).toHaveClass('na')
    expect(screen.getByTestId('hdg-pointer')).toHaveAttribute('visibility', 'hidden')
    expect(screen.getByTestId('alt-pointer')).toHaveAttribute('visibility', 'hidden')
    expect(screen.getByTestId('alt-ground')).toHaveAttribute('visibility', 'hidden')
  })

  it('with no telemetry at all every window is unavailable and every cell dark', () => {
    setup()
    render(<ShipView />)
    for (const id of WINDOWS) expect(value(id)).toBe('—')
    for (const id of ['pwr', 'hit', 'landed', 'armistice']) expect(cell(id)).toHaveAttribute('data-state', 'na')
  })

  it('warnings: the cells carry the game state; a warning that lights flashes once', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    expect(cell('hit')).toHaveAttribute('data-state', 'major')
    expect(cell('hit')).toHaveClass('major')
    // a warning already lit when the tab opens does not replay the alarm
    expect(cell('hit')).not.toHaveClass('flash')
    expect(cell('qdrv')).toHaveAttribute('data-state', 'off')
    expect(cell('qdrv')).toHaveClass('off')
    expect(cell('cool')).toHaveAttribute('data-state', 'nominal')
    expect(cell('cool')).not.toHaveClass('flash')
    const warnings = fullShip().warnings!
    act(() => telemetry.push(frameOf(fullShip({ warnings: { ...warnings, cool: 'minor' } }))))
    expect(cell('cool')).toHaveAttribute('data-state', 'minor')
    expect(cell('cool')).toHaveClass('minor')
    expect(cell('cool')).toHaveClass('flash')
    // a lit cell that changes level does not flash again; the game's flashing states are kept
    act(() => telemetry.push(frameOf(fullShip({ warnings: { ...warnings, cool: 'majorFlashing' } }))))
    expect(cell('cool')).toHaveAttribute('data-state', 'majorFlashing')
    expect(cell('cool')).toHaveClass('major')
    expect(cell('cool')).not.toHaveClass('flash')
    act(() => telemetry.push(frameOf(fullShip({ warnings: { ...warnings, cool: 'nominal' } }))))
    expect(cell('cool')).not.toHaveClass('flash')
    expect(cell('cool')).not.toHaveClass('major')
  })

  it('an unavailable warning lamp is drawn like the other unavailable cells, the rest keep their state (I4)', () => {
    const warnings = { ...fullShip().warnings!, pwr: null }
    setup(frameOf(fullShip({ warnings })))
    render(<ShipView />)
    expect(cell('pwr')).toHaveAttribute('data-state', 'na')
    expect(cell('pwr')).not.toHaveClass('off')
    expect(cell('hit')).toHaveAttribute('data-state', 'major')
  })

  it('the matrix lays out the ten warnings, a gap and the five status cells', () => {
    setup()
    render(<ShipView />)
    const ids = [...document.querySelectorAll<HTMLElement>('.matrix .cell')].map((c) => c.dataset.id ?? (c.classList.contains('none') ? '' : '?'))
    expect(ids).toEqual(['pwr', 'thr', 'shld', 'wpn', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl', '', 'landed', 'gearDown', 'doorsOpen', 'qtActive', 'armistice'])
    expect(cell('gearDown')).toHaveTextContent(/GEAR\s*DOWN/)
  })

  it('status cells light from the log when telemetry has nothing; a cell that lights blooms once', () => {
    const log = initialLogFlight()
    log.armistice = true
    log.quantum.destination = 'Everus Harbor'
    const telemetry = setup(null, log)
    render(<ShipView />)
    expect(cell('armistice')).toHaveAttribute('data-state', 'on')
    expect(cell('armistice')).toHaveClass('info')
    // a cell already on when the tab opens does not bloom
    expect(cell('armistice')).not.toHaveClass('bloom')
    expect(cell('qtActive')).toHaveAttribute('data-state', 'on')
    expect(cell('landed')).toHaveAttribute('data-state', 'na')
    expect(cell('landed')).not.toHaveClass('bloom')
    act(() => telemetry.push(frameOf(fullShip({ landed: true, gear: 'deployed' }))))
    expect(cell('landed')).toHaveAttribute('data-state', 'on')
    expect(cell('landed')).toHaveClass('bloom')
    expect(cell('gearDown')).toHaveAttribute('data-state', 'on')
    expect(cell('doorsOpen')).toHaveAttribute('data-state', 'off')
    // telemetry quantum present: QT ACTIVE follows the quantum state, not the log
    expect(cell('qtActive')).toHaveAttribute('data-state', 'off')
    act(() => telemetry.push(frameOf(fullShip({ landed: false }))))
    expect(cell('landed')).toHaveAttribute('data-state', 'off')
    expect(cell('landed')).not.toHaveClass('bloom')
  })

  it('fuel meters take the colour of their level', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    expect(meter('m-qt')).toHaveAttribute('data-level', 'low')
    expect(meter('m-h2')).toHaveAttribute('data-level', 'ok')
    act(() => telemetry.push(frameOf(fullShip({ quantumFuel: 0.05 }))))
    expect(meter('m-qt')).toHaveAttribute('data-level', 'critical')
    expect(meterValue('m-qt')).toBe('5%')
    act(() => telemetry.push(frameOf(fullShip({ quantumFuel: null }))))
    expect(meter('m-qt')).not.toHaveAttribute('data-level')
    expect(meter('m-qt')).toHaveClass('na')
  })

  it('speed-only frames do not re-render the matrix', () => {
    const telemetry = setup(frameOf(fullShip()))
    const onRender = vi.fn()
    render(
      <Profiler id="matrix" onRender={onRender}>
        <WarningMatrix />
      </Profiler>
    )
    const mounts = onRender.mock.calls.length
    act(() => telemetry.push(frameOf(fullShip({ speed: 220 }))))
    act(() => telemetry.push(frameOf(fullShip({ speed: 230, heading: 70 }))))
    expect(onRender.mock.calls.length).toBe(mounts)
    act(() => telemetry.push(frameOf(fullShip({ warnings: { ...fullShip().warnings!, pwr: 'minor' } }))))
    expect(onRender.mock.calls.length).toBe(mounts + 1)
    expect(cell('pwr')).toHaveAttribute('data-state', 'minor')
  })
})

describe('tapes with no reading (R14)', () => {
  it('dim their scale while the reading is unavailable, so a scale centred on N / 0 m does not read as a value', () => {
    const telemetry = setup(frameOf(fullShip()))
    render(<ShipView />)
    expect(screen.getByTestId('hdg-scale')).not.toHaveClass('na')
    expect(screen.getByTestId('alt-scale')).not.toHaveClass('na')
    act(() => telemetry.push(frameOf(fullShip({ heading: null }))))
    expect(screen.getByTestId('hdg-scale')).toHaveClass('na')
    expect(screen.getByTestId('alt-scale')).not.toHaveClass('na')
    act(() => telemetry.push(null))
    expect(screen.getByTestId('hdg-scale')).toHaveClass('na')
    expect(screen.getByTestId('alt-scale')).toHaveClass('na')
    act(() => telemetry.push(frameOf(fullShip())))
    expect(screen.getByTestId('alt-scale')).not.toHaveClass('na')
  })
})
