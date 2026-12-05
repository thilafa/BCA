// The wiring between the telemetry reader, the setting and the action gate, as src/main/index.ts uses it: the stream
// going live asks for the action list once, dropping forgets it, the setting turned off cancels, and a newly lit
// warning chimes once.
import { describe, expect, it, vi } from 'vitest'
import { WARNING_IDS, type HudFrame, type ShipFrame, type WarnState } from '@shared/telemetry'
import type { ActionGate } from '../../src/main/telemetry/actionGate'
import { createActionWiring } from '../../src/main/telemetry/actionWiring'

function fakeGate() {
  return {
    connected: vi.fn(() => Promise.resolve()),
    disconnected: vi.fn(),
    cancel: vi.fn(),
    frame: vi.fn()
  }
}

/** a frame whose warnings are all nominal, or PWR lit major */
const withWarnings = (pwr: WarnState): HudFrame => {
  const warnings = Object.fromEntries(WARNING_IDS.map((id) => [id, id === 'pwr' ? pwr : 'nominal'])) as ShipFrame['warnings']
  return { ship: { warnings } as ShipFrame, actor: null }
}
const quiet = 'nominal'
const lit = (): WarnState => 'major'

function setup() {
  const gate = fakeGate()
  const onWarning = vi.fn()
  const onError = vi.fn()
  const wiring = createActionWiring(gate as unknown as ActionGate, { onWarning, onError })
  return { gate, onWarning, onError, wiring }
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
    const { gate, onWarning, wiring } = setup()
    wiring.status('connected')
    const first = withWarnings(quiet)
    wiring.frame(first)
    expect(gate.frame).toHaveBeenCalledWith(first)
    wiring.frame(withWarnings(lit()))
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(1)
    wiring.status('waiting')
    wiring.status('connected')
    // after a drop the first frame is a baseline: a warning already lit does not chime
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(1)
    wiring.frame(withWarnings(quiet))
    wiring.frame(withWarnings(lit()))
    expect(onWarning).toHaveBeenCalledTimes(2)
  })
})
