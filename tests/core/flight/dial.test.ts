import { describe, expect, it } from 'vitest'
import type { ShipSpeeds } from '@core/data/reference'
import { WARNING_IDS, type ShipFrame, type WarnState } from '@shared/telemetry'
import {
  NAV_HOLD_MS,
  SCM_HOLD_MS,
  dialScale,
  effectiveMode,
  initialMode,
  modeFromQdrv,
  stepMode,
  type ModeState
} from '@core/flight/dial'

const C2: ShipSpeeds = { className: 'CRUS_Starlifter_C2', name: 'C2 Hercules Starlifter', scm: 160, boost: 320, max: 950 }
const GLADIUS: ShipSpeeds = { className: 'AEGS_Gladius', name: 'Gladius', scm: 226, boost: 520, max: 1193 }
const IRONCLAD: ShipSpeeds = { className: 'DRAK_Ironclad', name: 'Ironclad', scm: 145, boost: 290, max: 1000 }

describe('dialScale', () => {
  it('C2 in SCM: top is boost, red line at SCM, band SCM to boost', () => {
    expect(dialScale(C2, 'scm')).toEqual({ end: 400, major: 100, minor: 20, redLine: 160, band: [160, 320] })
  })

  it('C2 in NAV: top is max, red line at max, no band', () => {
    expect(dialScale(C2, 'nav')).toEqual({ end: 1000, major: 200, minor: 40, redLine: 950, band: null })
  })

  it('Gladius SCM (top 520) rounds up to 600 by hundreds', () => {
    expect(dialScale(GLADIUS, 'scm')).toMatchObject({ end: 600, major: 100 })
  })

  it('Gladius NAV (top 1193) rounds up to 1200 by two hundreds', () => {
    expect(dialScale(GLADIUS, 'nav')).toMatchObject({ end: 1200, major: 200 })
  })

  it('Ironclad SCM (top 290) takes the 50 step', () => {
    expect(dialScale(IRONCLAD, 'scm')).toMatchObject({ major: 50, end: 300 })
  })
})

describe('inferred master mode', () => {
  function run(start: ModeState, samples: Array<[number | null, number]>, speeds: ShipSpeeds = C2): ModeState {
    return samples.reduce((s, [speed, at]) => stepMode(s, speed, speeds, at), start)
  }

  it('starts in SCM with no candidate pending', () => {
    expect(initialMode()).toEqual({ mode: 'scm', candidate: 'scm', since: null })
  })

  it('exposes the hold times from the constraints', () => {
    expect(NAV_HOLD_MS).toBe(1000)
    expect(SCM_HOLD_MS).toBe(2000)
  })

  it('switches to NAV only after speed stays above boost for 1 s', () => {
    const held = run(initialMode(), [[330, 0], [330, 999]])
    expect(held.mode).toBe('scm')
    expect(run(held, [[330, 1000]]).mode).toBe('nav')
  })

  it('does not flap to NAV on spikes around boost (330/300/330 every 400 ms)', () => {
    const samples: Array<[number, number]> = []
    for (let i = 0; i < 12; i++) samples.push([i % 2 === 0 ? 330 : 300, i * 400])
    const s = run(initialMode(), samples)
    expect(s.mode).toBe('scm')
  })

  it('switches back to SCM only after speed stays below SCM for 2 s', () => {
    const nav: ModeState = { mode: 'nav', candidate: 'nav', since: null }
    const held = run(nav, [[150, 0], [150, 1999]])
    expect(held.mode).toBe('nav')
    expect(run(held, [[150, 2000]]).mode).toBe('scm')
  })

  it('a speed between SCM and boost resets the candidate to the current mode', () => {
    const pending = run(initialMode(), [[330, 0]])
    expect(pending).toEqual({ mode: 'scm', candidate: 'nav', since: 0 })
    expect(run(pending, [[200, 500]])).toEqual({ mode: 'scm', candidate: 'scm', since: null })
  })

  it('the thresholds are strict: a speed exactly at boost or at SCM counts as between and resets the candidate', () => {
    const pendingNav = run(initialMode(), [[330, 0]])
    expect(run(pendingNav, [[C2.boost, 500]])).toEqual({ mode: 'scm', candidate: 'scm', since: null })
    expect(stepMode(initialMode(), C2.boost, C2, 0)).toEqual({ mode: 'scm', candidate: 'scm', since: null })
    const nav: ModeState = { mode: 'nav', candidate: 'nav', since: null }
    const pendingScm = run(nav, [[150, 0]])
    expect(pendingScm).toEqual({ mode: 'nav', candidate: 'scm', since: 0 })
    expect(run(pendingScm, [[C2.scm, 500]])).toEqual({ mode: 'nav', candidate: 'nav', since: null })
    expect(stepMode(nav, C2.scm, C2, 0)).toEqual({ mode: 'nav', candidate: 'nav', since: null })
  })

  it('a drop below SCM cancels a pending NAV candidate; the hold starts over when speed climbs again', () => {
    const pending = run(initialMode(), [[330, 0], [330, 600]])
    expect(pending).toEqual({ mode: 'scm', candidate: 'nav', since: 0 })
    const cancelled = run(pending, [[100, 700]])
    expect(cancelled).toEqual({ mode: 'scm', candidate: 'scm', since: null })
    const again = run(cancelled, [[330, 800], [330, 1700]])
    expect(again).toEqual({ mode: 'scm', candidate: 'nav', since: 800 })
    expect(run(again, [[330, 1800]]).mode).toBe('nav')
  })

  it('a null speed keeps the mode and resets the candidate', () => {
    const nav: ModeState = { mode: 'nav', candidate: 'scm', since: 100 }
    expect(stepMode(nav, null, C2, 900)).toEqual({ mode: 'nav', candidate: 'nav', since: null })
  })

  it('the reported mode wins over the QDRV lamp, which wins over the inferred one', () => {
    expect(effectiveMode('scm', 'nav', 'nav')).toBe('scm')
    expect(effectiveMode('nav', 'scm', 'scm')).toBe('nav')
    expect(effectiveMode(null, 'scm', 'nav')).toBe('scm')
    expect(effectiveMode(null, 'nav', 'scm')).toBe('nav')
    expect(effectiveMode(null, null, 'nav')).toBe('nav')
  })
})

describe('the dial mode from the QDRV annunciator', () => {
  const lamps = (qdrv: WarnState | null): ShipFrame['warnings'] =>
    ({ ...Object.fromEntries(WARNING_IDS.map((id) => [id, 'nominal'])), qdrv }) as ShipFrame['warnings']

  it('QDRV off is SCM; any other known state (nominal, minor, major, flashing) is NAV', () => {
    expect(modeFromQdrv(lamps('off'))).toBe('scm')
    for (const s of ['nominal', 'minor', 'minorFlashing', 'major', 'majorFlashing'] as const) expect(modeFromQdrv(lamps(s))).toBe('nav')
  })

  it('says nothing without the warnings or with the QDRV lamp unavailable', () => {
    expect(modeFromQdrv(null)).toBeNull()
    expect(modeFromQdrv(lamps(null))).toBeNull()
  })
})
