// The ABOVE GROUND glitch filter: low over a moon the game's radar altitude jumps to the sea-level altitude for a frame
// or two (reported by community projects). Such a reading is held back for up to 1.5 s.
import { describe, expect, it } from 'vitest'
import { RADAR_HOLD_MS, createRadarHold } from '@core/flight/radarHold'

describe('the radar altitude hold', () => {
  it('passes good readings and nulls through', () => {
    const hold = createRadarHold()
    expect(hold(120, 900, 0)).toBe(120)
    expect(hold(130, 910, 100)).toBe(130)
    expect(hold(null, 910, 200)).toBeNull()
    expect(hold(140, null, 300)).toBe(140)
  })

  it('holds the last good value when the radar jumps to the absolute altitude, for at most 1.5 s', () => {
    const hold = createRadarHold()
    expect(RADAR_HOLD_MS).toBe(1500)
    expect(hold(40, 2400, 0)).toBe(40)
    expect(hold(2400.5, 2400, 100)).toBe(40)
    expect(hold(2399.2, 2399.8, 600)).toBe(40)
    expect(hold(2399, 2399, 1599)).toBe(40)
    // still glitched after 1.5 s: the reading is taken as real
    expect(hold(2399, 2399, 1600)).toBe(2399)
    expect(hold(2398, 2398, 1700)).toBe(2398)
  })

  it('a good reading during the hold ends it; the next glitch starts a fresh 1.5 s', () => {
    const hold = createRadarHold()
    hold(40, 2400, 0)
    expect(hold(2400, 2400, 100)).toBe(40)
    expect(hold(42, 2400, 200)).toBe(42)
    expect(hold(2400, 2400, 1000)).toBe(42)
    expect(hold(2400, 2400, 2499)).toBe(42)
    expect(hold(2400, 2400, 2500)).toBe(2400)
  })

  it('does not hold a reading near the absolute altitude when the last good one was not much lower', () => {
    const hold = createRadarHold()
    hold(2350, 2400, 0)
    expect(hold(2400, 2400.5, 100)).toBe(2400)
    // no last good reading to hold
    const fresh = createRadarHold()
    expect(fresh(2400, 2400, 0)).toBe(2400)
  })

  it('does not hold a reading more than 1 m from the absolute altitude', () => {
    const hold = createRadarHold()
    hold(40, 2400, 0)
    expect(hold(2398.5, 2400, 100)).toBe(2398.5)
  })

  it('a missing reading forgets the last good one', () => {
    const hold = createRadarHold()
    hold(40, 2400, 0)
    expect(hold(null, 2400, 100)).toBeNull()
    expect(hold(2400, 2400, 200)).toBe(2400)
  })
})
