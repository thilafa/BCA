// The wiring between the telemetry reader, the setting and the action gate, as src/main/index.ts uses it: the stream
// going live asks for the action list once, dropping forgets it, the setting turned off cancels, and a newly lit
// warning chimes once.
import { describe, expect, it, vi } from 'vitest'
import { WARNING_IDS, type HudFrame, type ShipFrame, type WarnState } from '@shared/telemetry'
import type { ActionGate } from '../../src/main/telemetry/actionGate'
import { SETTLE_MS, createActionWiring } from '../../src/main/telemetry/actionWiring'

function fakeGate() {
  return {
    connected: vi.fn(() => Promise.resolve()),
    disconnected: vi.fn(),
    cancel: vi.fn(),
    frame: vi.fn()
  }
}

/** a frame whose warnings are all nominal, or PWR lit major; the ship's power as given (default on) */
const withWarnings = (pwr: WarnState, powered: boolean | null = true): HudFrame => {
  const warnings = Object.fromEntries(WARNING_IDS.map((id) => [id, id === 'pwr' ? pwr : 'nominal'])) as ShipFrame['warnings']
  const power = { all: powered, shields: powered, thrusters: powered, weapons: powered }
  return { ship: { warnings, power } as ShipFrame, actor: null }
}
const quiet = 'nominal'
const lit = (): WarnState => 'major'

function setup() {
  const gate = fakeGate()
  const onWarning = vi.fn()
  const onError = vi.fn()
  const clock = { now: 0 }
  const wiring = createActionWiring(gate as unknown as ActionGate, { onWarning, onError, now: () => clock.now })
  return { gate, onWarning, onError, wiring, clock }
}

describe('the action wiring', () => {
  it('asks for the list once per live stream (schema-mismatch counts as live); a drop forgets it', () => {
    const { gate, wiring } = setup()
    wiring.status('waiting')
    wiring.status('connected')
    wiring.status('schema-mismatch')
    wiring.status('connected')
    expect(gate.connected).toHaveBeenCalledTimes(1)
    expect(gate.disconnected).not.toHaveBeenCalled()
    wiring.status('waiting')
    wiring.status('off')
    expect(gate.disconnected).toHaveBeenCalledTimes(1)
    wiring.status('connected')
    expect(gate.connected).toHaveBeenCalledTimes(2)
  })

  it('a failed list request is reported, not thrown', async () => {
    const { gate, onError, wiring } = setup()
    gate.connected.mockRejectedValueOnce(new Error('boom'))
    wiring.status('connected')
    await Promise.resolve()
    await Promise.resolve()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('the setting turned off cancels; turned on does nothing', () => {
    const { gate, wiring } = setup()
    wiring.allowActions(true)
    expect(gate.cancel).not.toHaveBeenCalled()
    wiring.allowActions(false)
    expect(gate.cancel).toHaveBeenCalledTimes(1)
  })

  it('frames go to the gate; a newly lit warning chimes once, and again only after the stream dropped', () => {
    const { gate, onWarning, wiring, clock } = setup()
    wiring.status('connected')
    const first = withWarnings(quiet)
    wiring.frame(first)
    expect(gate.frame).toHaveBeenCalledWith(first)
    clock.now = SETTLE_MS
    wiring.frame(withWarnings(lit()))
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(1)
    wiring.status('waiting')
    wiring.status('connected')
    // after a drop the first frame is a baseline: a warning already lit does not chime
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(1)
    clock.now = 2 * SETTLE_MS
    wiring.frame(withWarnings(quiet))
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(2)
  })

  it('stays silent for 3 s after the vehicle section appears: the lamps flash MAJOR at power-on (T6)', () => {
    const { onWarning, wiring, clock } = setup()
    wiring.status('connected')
    wiring.frame({ ship: null, actor: null })
    clock.now = 10_000
    wiring.frame(withWarnings(quiet))
    clock.now = 10_500
    wiring.frame(withWarnings(lit()))
    clock.now = 11_000
    wiring.frame(withWarnings(quiet))
    clock.now = 12_999
    wiring.frame(withWarnings(lit()))
    expect(onWarning).not.toHaveBeenCalled()
    clock.now = 13_000
    wiring.frame(withWarnings(quiet))
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(1)
    // leaving the seat and sitting again: a new vehicle section, a new settle
    wiring.frame({ ship: null, actor: null })
    clock.now = 20_000
    wiring.frame(withWarnings(quiet))
    clock.now = 21_000
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(1)
  })

  it('a warning that lights during the power-on mute and stays lit chimes once when the mute ends (T9)', () => {
    const { onWarning, wiring, clock } = setup()
    wiring.status('connected')
    clock.now = 0
    wiring.frame(withWarnings(quiet, false))
    clock.now = 5_000
    wiring.frame(withWarnings(quiet, false))
    wiring.frame(withWarnings(quiet, true))
    clock.now = 5_500
    wiring.frame(withWarnings(lit(), true))
    clock.now = 7_999
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).not.toHaveBeenCalled()
    clock.now = 8_000
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).toHaveBeenCalledTimes(1)
    clock.now = 8_100
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).toHaveBeenCalledTimes(1)
  })

  it('a power-on transient that goes out before the mute ends never chimes (T9)', () => {
    const { onWarning, wiring, clock } = setup()
    wiring.status('connected')
    wiring.frame(withWarnings(quiet, false))
    clock.now = 5_000
    wiring.frame(withWarnings(quiet, true))
    clock.now = 5_200
    wiring.frame(withWarnings(lit(), true))
    clock.now = 7_200
    wiring.frame(withWarnings(quiet, true))
    clock.now = 8_000
    wiring.frame(withWarnings(quiet, true))
    clock.now = 9_000
    wiring.frame(withWarnings(quiet, true))
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('a ship that appears with a lamp already lit stays a baseline when the mute ends (T9)', () => {
    const { onWarning, wiring, clock } = setup()
    wiring.status('connected')
    wiring.frame({ ship: null, actor: null })
    clock.now = 10_000
    wiring.frame(withWarnings(lit()))
    clock.now = 13_000
    wiring.frame(withWarnings(lit()))
    clock.now = 14_000
    wiring.frame(withWarnings(lit()))
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('a ship that appears powered off and powers on within the mute: a lamp lit at power-on chimes when it ends', () => {
    const { onWarning, wiring, clock } = setup()
    wiring.status('connected')
    wiring.frame({ ship: null, actor: null })
    clock.now = 10_000
    // appears powered off, lamps quiet: the appearance's mute runs to 13 000
    wiring.frame(withWarnings(quiet, false))
    clock.now = 11_000
    wiring.frame(withWarnings(quiet, false))
    // power on inside that mute: the baseline is the last frame before it (quiet), the mute runs on to 14 000
    wiring.frame(withWarnings(quiet, true))
    clock.now = 11_500
    wiring.frame(withWarnings(lit(), true))
    clock.now = 13_999
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).not.toHaveBeenCalled()
    clock.now = 14_000
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).toHaveBeenCalledTimes(1)
    clock.now = 14_100
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).toHaveBeenCalledTimes(1)
  })

  it("stays silent for 3 s after the ship's power goes from off to on (T6)", () => {
    const { onWarning, wiring, clock } = setup()
    wiring.status('connected')
    wiring.frame(withWarnings(quiet, false))
    clock.now = 5_000
    wiring.frame(withWarnings(lit(), false))
    expect(onWarning).toHaveBeenCalledTimes(1)
    wiring.frame(withWarnings(quiet, false))
    clock.now = 6_000
    wiring.frame(withWarnings(quiet, true))
    clock.now = 6_100
    wiring.frame(withWarnings(lit(), true))
    clock.now = 8_999
    wiring.frame(withWarnings(quiet, true))
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).toHaveBeenCalledTimes(1)
    clock.now = 9_000
    wiring.frame(withWarnings(quiet, true))
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).toHaveBeenCalledTimes(2)
    // an unknown power state is not "off": unknown to on does not start a settle
    wiring.frame(withWarnings(quiet, null))
    clock.now = 9_100
    wiring.frame(withWarnings(quiet, true))
    wiring.frame(withWarnings(lit(), true))
    expect(onWarning).toHaveBeenCalledTimes(3)
  })
})
