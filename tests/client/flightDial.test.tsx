// The SPEED dial's per-ship scale: ticks, labels, red line and band from the current ship's speeds and the master
// mode, the needle (Keycaps) and pointer arc (Tiles) clamped at the end of the sweep while the number stays exact,
// and a scale that is rebuilt only when the ship or the mode changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { ShipSpeeds } from '@core/data/reference'
import { initialLogFlight } from '@core/log/flightLog'
import { WARNING_IDS, type HudFrame, type ShipFrame, type WarnState } from '@shared/telemetry'
import { useBca } from '../../src/client/BcaProvider'
import { SCALE_FADE_MS, SpeedDial } from '../../src/client/components/flight/SpeedDial'
import { dialScale } from '@core/flight/dial'
import { bcaApi, fakeTelemetry, NO_FLIGHT_ACTIONS, shipFrame } from './bcaFixtures'

vi.mock('../../src/client/BcaProvider', () => ({ useBca: vi.fn() }))
// the real dial.ts, with dialScale counted: the scale must be computed only when the ship or the mode changes
vi.mock('@core/flight/dial', async (importOriginal) => {
  const real = await importOriginal<typeof import('@core/flight/dial')>()
  return { ...real, dialScale: vi.fn(real.dialScale) }
})

/** the CRUS_Starlifter_C2 row of data/reference/ship-speeds.json */
const C2: ShipSpeeds = { className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }
/** the AEGS_Gladius row: a different ship, so the scale is rebuilt */
const GLADIUS: ShipSpeeds = { className: 'AEGS_Gladius', name: 'Gladius', scm: 226, boost: 520, max: 1193 }

/** the ten lamps nominal, QDRV as given */
const lamps = (qdrv: WarnState | null): ShipFrame['warnings'] =>
  ({ ...Object.fromEntries(WARNING_IDS.map((id) => [id, 'nominal'])), qdrv }) as ShipFrame['warnings']
const frameOf = (over: Partial<ShipFrame> = {}): HudFrame => ({ ship: shipFrame({ className: 'CRUS_Starlifter_C2', masterMode: 'scm', ...over }), actor: null })

/** the dial's BcaApi: `initial` opens a new telemetry store, a store keeps the subscription (no frame is re-sent) */
function setup(speeds: ShipSpeeds | null, initial: HudFrame | null | ReturnType<typeof fakeTelemetry> = null) {
  const telemetry = initial !== null && 'push' in initial ? initial : fakeTelemetry(initial)
  const flight = { telemetry: { state: 'connected' as const, port: 2942, build: null, changed: [], error: null }, passphrase: { source: 'profile' as const, profileMiss: null, unreadable: false }, log: initialLogFlight(), speeds, actions: NO_FLIGHT_ACTIONS }
  vi.mocked(useBca).mockReturnValue(bcaApi({ telemetry, flight }))
  return telemetry
}

const labels = (): string[] => [...document.querySelectorAll('[data-testid="spd-scale"] [data-testid="spd-label"]')].map((t) => t.textContent ?? '')
const value = (): string => screen.getByTestId('spd-value').childNodes[0]!.textContent ?? ''
const needle = (): HTMLElement | null => screen.queryByTestId('spd-needle')
const needleAngle = (): number => Number(/rotate\((-?[\d.]+) 145 138\)/.exec(needle()!.getAttribute('transform') ?? '')![1])
const query = (testId: string): Element | null => document.querySelector(`[data-testid="${testId}"]`)
/** a part of the scale on show (not of one fading out) */
const inScale = (testId: string): Element | null => document.querySelector(`[data-testid="spd-scale"] [data-testid="${testId}"]`)

beforeEach(() => {
  vi.mocked(useBca).mockReset()
  vi.mocked(dialScale).mockClear()
})
afterEach(() => vi.useRealTimers())

describe('the speed dial with the ship speeds known', () => {
  it('draws the SCM scale of the C2 with the needle at the speed and the counter reading it', () => {
    setup(C2, frameOf({ speed: 156 }))
    render(<SpeedDial />)
    // boost 320 → major 100, end 400: labels every 100, ticks every 20
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
    expect(query('spd-scale')!.querySelectorAll('line').length).toBeGreaterThan(20)
    expect(inScale('spd-redline')).not.toBeNull()
    expect(inScale('spd-band')).not.toBeNull()
    expect(needle()).not.toHaveAttribute('visibility', 'hidden')
    expect(needleAngle()).toBeCloseTo(-135 + (270 * 156) / 400, 5)
    expect(screen.getByTestId('spd-counter').textContent).toBe('156')
    expect(value()).toBe('156')
    expect(screen.getByTestId('spd-value')).not.toHaveClass('na')
    // Keycaps shows the counter window, not the big number (the prototype's `t-only` number)
    expect(screen.getByTestId('spd-value')).toHaveClass('t-only')
  })

  it('a speed past the end of the scale stops the needle at +135° while the number stays exact (Review Focus 4)', () => {
    setup(C2, frameOf({ speed: 1500 }))
    render(<SpeedDial />)
    expect(needleAngle()).toBe(135)
    expect(value()).toBe('1 500')
    expect(screen.getByTestId('spd-counter').textContent).toBe('1500')
    // the Tiles pointer arc ends at the end of the sweep too
    const d = query('spd-arc')!.getAttribute('d') ?? ''
    expect(d).not.toContain('NaN')
    expect(d.endsWith('227.73 220.73')).toBe(true)
  })

  it('a reported NAV mode draws the NAV scale: labels to 1000 and no band', () => {
    setup(C2, frameOf({ speed: 600, masterMode: 'nav' }))
    render(<SpeedDial />)
    // max 950 → major 200, end 1000
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
    expect(inScale('spd-band')).toBeNull()
    expect(inScale('spd-redline')).not.toBeNull()
    // the dial opens in the reported mode: nothing fades out
    expect(query('spd-scale-out')).toBeNull()
  })

  it('with no reported mode, a speed above boost held for 1 s infers NAV', () => {
    vi.useFakeTimers()
    const telemetry = setup(C2, frameOf({ speed: 330, masterMode: null }))
    render(<SpeedDial />)
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
    act(() => vi.advanceTimersByTime(999))
    act(() => telemetry.push(frameOf({ speed: 330, masterMode: null })))
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
    act(() => vi.advanceTimersByTime(1))
    act(() => telemetry.push(frameOf({ speed: 330, masterMode: null })))
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
  })

  it('QDRV off draws the SCM scale even at a NAV speed, held for long (no reported mode)', () => {
    vi.useFakeTimers()
    const telemetry = setup(C2, frameOf({ speed: 900, masterMode: null, warnings: lamps('off') }))
    render(<SpeedDial />)
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
    act(() => vi.advanceTimersByTime(5000))
    act(() => telemetry.push(frameOf({ speed: 900, masterMode: null, warnings: lamps('off') })))
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
  })

  it('QDRV lit (nominal) draws the NAV scale even when slow, held for long', () => {
    vi.useFakeTimers()
    const telemetry = setup(C2, frameOf({ speed: 20, masterMode: null, warnings: lamps('nominal') }))
    render(<SpeedDial />)
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
    act(() => vi.advanceTimersByTime(5000))
    act(() => telemetry.push(frameOf({ speed: 20, masterMode: null, warnings: lamps('nominal') })))
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
  })

  it('a QDRV change switches the scale at once, with no hold', () => {
    const telemetry = setup(C2, frameOf({ speed: 100, masterMode: null, warnings: lamps('off') }))
    render(<SpeedDial />)
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
    act(() => telemetry.push(frameOf({ speed: 100, masterMode: null, warnings: lamps('minor') })))
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
    act(() => telemetry.push(frameOf({ speed: 100, masterMode: null, warnings: lamps('off') })))
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
  })

  it('the reported mode wins over QDRV', () => {
    setup(C2, frameOf({ speed: 100, masterMode: 'scm', warnings: lamps('nominal') }))
    render(<SpeedDial />)
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
  })

  it('with the warnings unavailable, or the QDRV lamp unavailable, the speed inference decides as before', () => {
    vi.useFakeTimers()
    const telemetry = setup(C2, frameOf({ speed: 330, masterMode: null, warnings: lamps(null) }))
    render(<SpeedDial />)
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
    act(() => vi.advanceTimersByTime(1000))
    act(() => telemetry.push(frameOf({ speed: 330, masterMode: null, warnings: null })))
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
  })

  it('an inferred NAV does not outlive the ship: a new ship whose boost is above the speed shows its SCM scale', () => {
    vi.useFakeTimers()
    const telemetry = setup(C2, frameOf({ speed: 330, masterMode: null }))
    const { rerender } = render(<SpeedDial />)
    act(() => vi.advanceTimersByTime(1000))
    act(() => telemetry.push(frameOf({ speed: 330, masterMode: null })))
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
    // the Gladius boosts to 520: 330 m/s is below it, so its dial starts in SCM (boost 520 → end 600)
    setup(GLADIUS, telemetry.telemetryFrame)
    rerender(<SpeedDial />)
    act(() => telemetry.push(frameOf({ speed: 330, masterMode: null, className: 'AEGS_Gladius' })))
    expect(labels()).toEqual(['0', '100', '200', '300', '400', '500', '600'])
    act(() => vi.advanceTimersByTime(SCALE_FADE_MS))
    act(() => telemetry.push(frameOf({ speed: 330, masterMode: null, className: 'AEGS_Gladius' })))
    expect(labels()).toEqual(['0', '100', '200', '300', '400', '500', '600'])
  })

  it('an inferred NAV is reset when the ship changes through the log with no frame in between', () => {
    vi.useFakeTimers()
    const telemetry = setup(C2, frameOf({ speed: 330, masterMode: null }))
    const { rerender } = render(<SpeedDial />)
    act(() => vi.advanceTimersByTime(1000))
    act(() => telemetry.push(frameOf({ speed: 330, masterMode: null })))
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
    // the speeds change (the log's ship) on the same telemetry store, no frame arriving: the Gladius opens in SCM
    // (boost 520 → end 600)
    setup(GLADIUS, telemetry)
    rerender(<SpeedDial />)
    expect(labels()).toEqual(['0', '100', '200', '300', '400', '500', '600'])
  })

  it('a new speeds object for the same ship and mode neither recomputes nor replaces the scale', () => {
    const telemetry = setup(C2, frameOf({ speed: 100 }))
    const { rerender } = render(<SpeedDial />)
    const scale = query('spd-scale')!
    const firstLabel = scale.querySelector('[data-testid="spd-label"]')!
    const computed = vi.mocked(dialScale).mock.calls.length
    expect(computed).toBeGreaterThan(0)
    // every `flight` message delivers a fresh FlightView, with a fresh speeds object of the same values
    for (let i = 0; i < 3; i++) {
      setup({ ...C2 }, telemetry)
      rerender(<SpeedDial />)
    }
    expect(vi.mocked(dialScale).mock.calls.length).toBe(computed)
    expect(query('spd-scale')).toBe(scale)
    expect(scale.querySelector('[data-testid="spd-label"]')).toBe(firstLabel)
    expect(query('spd-scale-out')).toBeNull()
  })

  it('keeps the same scale nodes across frames of the same ship and mode', () => {
    const telemetry = setup(C2, frameOf({ speed: 100 }))
    render(<SpeedDial />)
    const scale = query('spd-scale')!
    const firstLabel = scale.querySelector('[data-testid="spd-label"]')!
    for (let i = 0; i < 20; i++) act(() => telemetry.push(frameOf({ speed: 100 + i * 7 })))
    expect(query('spd-scale')).toBe(scale)
    expect(scale.querySelector('[data-testid="spd-label"]')).toBe(firstLabel)
    expect(document.querySelectorAll('[data-testid="spd-scale"]')).toHaveLength(1)
    expect(query('spd-scale-out')).toBeNull()
  })

  it('a mode change cross-fades the old scale out and drops it after the fade', () => {
    vi.useFakeTimers()
    const telemetry = setup(C2, frameOf({ speed: 100 }))
    render(<SpeedDial />)
    const scm = query('spd-scale')!
    act(() => telemetry.push(frameOf({ speed: 600, masterMode: 'nav' })))
    const out = query('spd-scale-out')!
    expect(out).not.toBeNull()
    expect(out).toHaveClass('out')
    expect([...out.querySelectorAll('[data-testid="spd-label"]')].map((t) => t.textContent)).toEqual(['0', '100', '200', '300', '400'])
    expect(labels()).toEqual(['0', '200', '400', '600', '800', '1000'])
    expect(query('spd-scale')).not.toBe(scm)
    expect(query('spd-scale')).toHaveClass('in')
    act(() => vi.advanceTimersByTime(SCALE_FADE_MS))
    expect(query('spd-scale-out')).toBeNull()
    expect(query('spd-scale')).not.toHaveClass('in')
  })

  it('a ship change rebuilds the scale; under reduced motion the old one goes at once', () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    try {
      const telemetry = setup(C2, frameOf({ speed: 100 }))
      const { rerender } = render(<SpeedDial />)
      expect(labels()).toEqual(['0', '100', '200', '300', '400'])
      setup(GLADIUS, telemetry.telemetryFrame)
      rerender(<SpeedDial />)
      // boost 520 → major 100, end 600
      expect(labels()).toEqual(['0', '100', '200', '300', '400', '500', '600'])
      expect(query('spd-scale-out')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a null speed hides the needle and the arc and shows — in the number and the counter', () => {
    const telemetry = setup(C2, frameOf({ speed: 156 }))
    render(<SpeedDial />)
    act(() => telemetry.push(frameOf({ speed: null })))
    expect(needle()).toHaveAttribute('visibility', 'hidden')
    expect(query('spd-arc')).toHaveAttribute('visibility', 'hidden')
    expect(value()).toBe('—')
    expect(screen.getByTestId('spd-value')).toHaveClass('na')
    expect(screen.getByTestId('spd-counter').textContent).toBe('—')
    expect(labels()).toEqual(['0', '100', '200', '300', '400'])
  })

  it('in the Tiles skin the pointer arc is drawn and the needle is a Keycaps-only part', () => {
    setup(C2, frameOf({ speed: 156 }))
    render(
      <div className="flight" data-skin="tiles">
        <SpeedDial />
      </div>
    )
    const arcPath = query('spd-arc')!
    expect(arcPath).toHaveClass('t-only')
    expect(arcPath).not.toHaveAttribute('visibility', 'hidden')
    expect(arcPath.getAttribute('d')).toMatch(/^M/)
    expect(needle()!.querySelector('path')!.closest('.c-only')).not.toBeNull()
    expect(screen.getByTestId('spd-counter').closest('.c-only')).not.toBeNull()
    expect(value()).toBe('156')
  })
})

describe('the speed dial with the ship speeds unknown', () => {
  it('shows the number and M/S only, as slice 2 (no ticks, needle, arc or counter)', () => {
    setup(null, frameOf({ speed: 212.4 }))
    render(<SpeedDial />)
    expect(value()).toBe('212')
    expect(screen.getByTestId('spd-value')).not.toHaveClass('t-only')
    expect(labels()).toEqual([])
    expect(query('spd-scale')).toBeNull()
    expect(needle()).toBeNull()
    expect(query('spd-arc')).toBeNull()
    expect(query('spd-counter')).toBeNull()
    expect(query('spd-redline')).toBeNull()
  })

  it('degenerate speeds (a zero top) draw no scale either', () => {
    setup({ ...C2, boost: 0 }, frameOf({ speed: 10 }))
    render(<SpeedDial />)
    expect(query('spd-scale')).toBeNull()
    expect(value()).toBe('10')
  })
})
