/** How long a glitched radar altitude is held back before it is taken as real. */
export const RADAR_HOLD_MS = 1500
/** A radar altitude within this of the absolute altitude is the glitch's shape. */
const SAME_AS_ALTITUDE_M = 1
/** …when the last good radar altitude was at least this much lower. */
const GLITCH_JUMP_M = 200

/**
 * The radar altitude to show as ABOVE GROUND. Low over a moon the game's radar altitude jumps to the absolute
 * altitude for a frame or two (reported by community projects). Such a reading — within 1 m of the absolute
 * altitude while the last good one was much lower — is replaced by the last good one for up to 1.5 s; still there
 * after that, it is taken as real. A missing reading passes through and forgets the last good one.
 * Limits: with no previous good reading (the first reading, or the first after a missing one) a glitch passes
 * through; over terrain less than 200 m above the datum the jump is too small to be recognised.
 */
export function createRadarHold(): (radar: number | null, altitude: number | null, now: number) => number | null {
  let good: number | null = null
  let glitchSince: number | null = null
  return (radar, altitude, now) => {
    if (radar === null) {
      good = null
      glitchSince = null
      return null
    }
    const glitch =
      good !== null && altitude !== null && Math.abs(radar - altitude) <= SAME_AS_ALTITUDE_M && radar - good >= GLITCH_JUMP_M
    if (glitch) {
      glitchSince ??= now
      if (now - glitchSince < RADAR_HOLD_MS) return good
    }
    good = radar
    glitchSince = null
    return radar
  }
}
